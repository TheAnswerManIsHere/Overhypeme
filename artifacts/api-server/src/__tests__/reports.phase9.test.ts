/**
 * @purpose Launch Phase 9, increment 2 (plan docs/plans/PLAN_PHASE9_COMMUNITY_TAKEDOWN.md, *Testing Plan*; Issue #1512): report intake, restrictions, preservation and the child-safety hand-off, each invariant with its negative case.
 * @subsystem community
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import type { Request } from "express";

import { db } from "@workspace/db";
import {
  commentsTable, contentReportsTable, contentRestrictionsTable, factsTable, handlingCopiesTable, imageProvenanceTable,
  overhypesTable, ncmecReportsTable, preservationClaimsTable, quarantinedOverhypesTable, uploadImageMetadataTable, usersTable,
} from "@workspace/db/schema";
import { and, eq, inArray, isNull, like, sql } from "drizzle-orm";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, buildPlaceholderGag } from "@workspace/api-zod";

import reportsRouter from "../routes/reports.js";
import factsRouter from "../routes/facts.js";
import overhypesRouter from "../routes/overhypes.js";
import reactionsRouter from "../routes/reactions.js";
import { buildTestApp } from "./helpers/buildTestApp.js";
import { waitForLockWaiters } from "./helpers/lockWaiters.js";
import { photoBackgrounds, solidJpeg } from "./helpers/photoBackground.js";
import { ObjectStorageService } from "../lib/objectStorage.js";
import { postComment, deleteComment } from "../lib/comments/lifecycle.js";
import { submitReport, type ReportSubmission } from "../lib/reports/intake.js";
import { placeRestriction, liftRestrictions, isRestricted } from "../lib/reports/restrictions.js";
import { confirmChildSafety, dismissReport, notChildSafety, upholdReport, assessMinorReport, liftOneRestriction } from "../lib/reports/actions.js";
import { destroyFiles, childSafetyRefusesPath } from "../lib/reports/preservation.js";
import { makeHandlingCopy, readStored } from "../lib/reports/handlingCopies.js";
import { recoverMissingCaseRows, resumeAutomatic } from "../lib/moderation/safetyCases.js";
import { runContentPurger } from "../jobs/contentPurger.js";
import { runReportsUpkeep } from "../jobs/reportsUpkeep.js";

const PREFIX = "t-p9rep-";
const RUN = randomUUID().slice(0, 6);
const photos = photoBackgrounds();
const storage = new ObjectStorageService();
const factIds: number[] = [];
let factId = 0;
let admin = "";

async function user(opts: { isAdmin?: boolean } = {}): Promise<string> {
  const id = `${PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({
    id, email: `${id}@test.local`, displayName: "Someone", pronouns: "they/them", isAdmin: opts.isAdmin ?? false,
    membershipTier: opts.isAdmin ? "legendary" : "registered", emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(),
  });
  return id;
}

async function overhype(ownerId: string, opts: { isPublic?: boolean } = {}): Promise<{ id: number; slug: string; filePath: string }> {
  const slug = `p9${randomUUID().replace(/-/g, "").slice(0, 10)}`;
  const filePath = await storage.uploadObjectBuffer({ subPath: `memes/${slug}.jpg`, buffer: solidJpeg(64, 64), contentType: "image/jpeg" });
  const [row] = await db.insert(overhypesTable).values({
    factId, createdById: ownerId, templateId: "legacy", renderedFactText: `Someone lifts ${RUN}`, imageUrl: `/api/overhypes/${slug}/image`,
    permalinkSlug: slug, isPublic: opts.isPublic ?? true,
  } as never).returning({ id: overhypesTable.id });
  return { id: row!.id, slug, filePath };
}

async function visibleComment(authorId: string): Promise<number> {
  const c = await postComment({ factId, authorId, text: `a comment ${RUN} ${randomUUID()}`, isAdmin: true });
  return c.id;
}

async function commentCount(): Promise<number> {
  const [f] = await db.select({ n: factsTable.commentCount }).from(factsTable).where(eq(factsTable.id, factId));
  return f!.n;
}

/** A request as a member, for `viewableBy`. */
const asReq = (userId: string | null) => ({ user: userId ? { id: userId, isRealAdmin: false } : undefined }) as unknown as Request;

function legal(over: Partial<ReportSubmission>): ReportSubmission {
  return {
    kind: "overhype", key: "", category: "minor", intimate: false, details: null, form: {}, intake: "legal",
    reporterUserId: null, reporterName: "A Person", reporterEmail: "person@test.local", addressHash: `addr-${randomUUID()}`, networkHash: null,
    ...over,
  };
}

/** The intakes' counters, so a re-run inside the hour starts fresh. */
async function resetLimits(): Promise<void> {
  await db.execute(sql`DELETE FROM rate_limit_counters WHERE key_raw LIKE '%reports.%'`);
}

// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("reports.phase9", () => {
before(async () => {
  await resetLimits();
  // Earlier runs' open reports would crowd the queue's 200-row page: close them (test database only).
  await db.execute(sql`UPDATE content_reports SET status = 'closed', closed_at = now() WHERE status <> 'closed'`);
  photos.setUp();
  const f = await insertLiveFact({ text: `${PREFIX}{NAME} reports ${RUN}.`, canonicalText: "x", enrichment: buildPlaceholderFactEnrichment() }, buildPlaceholderGag());
  factId = f.id;
  factIds.push(f.id);
  admin = await user({ isAdmin: true });
});

after(async () => {
  // What references the test users, then the users.
  await db.execute(sql`DELETE FROM reactions WHERE user_id LIKE ${`${PREFIX}%`}`);
  await db.execute(sql`DELETE FROM comments WHERE author_id LIKE ${`${PREFIX}%`}`);
  await db.execute(sql`DELETE FROM overhypes WHERE created_by_id LIKE ${`${PREFIX}%`}`);
  await db.execute(sql`DELETE FROM upload_image_metadata WHERE user_id LIKE ${`${PREFIX}%`}`);
  await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`)).catch(() => undefined);
  await db.delete(factsTable).where(inArray(factsTable.id, factIds)).catch(() => undefined);
  await photos.tearDown();
});

describe("intake", () => {
  it("a member reports only what they can see, once per category, and the answer never says whether a hidden item exists", async () => {
    await resetLimits();
    const owner = await user();
    const reporter = await user();
    const pub = await overhype(owner);
    const priv = await overhype(owner, { isPublic: false });
    const app = buildTestApp({ kind: "authenticated", userId: reporter }, express.Router().use(reportsRouter));

    const first = await request(app).post("/api/reports").send({ kind: "overhype", key: pub.slug, category: "spam" });
    assert.equal(first.status, 201);
    const again = await request(app).post("/api/reports").send({ kind: "overhype", key: pub.slug, category: "spam" });
    assert.equal(again.status, 409, "the same category twice is refused");
    assert.equal((await request(app).post("/api/reports").send({ kind: "overhype", key: pub.slug, category: "other" })).status, 201, "another category is a new report");

    const hidden = await request(app).post("/api/reports").send({ kind: "overhype", key: priv.slug, category: "spam" });
    const absent = await request(app).post("/api/reports").send({ kind: "overhype", key: "nosuchslug00", category: "spam" });
    assert.equal(hidden.status, 201);
    assert.equal(absent.status, 201);
    assert.deepEqual(Object.keys(hidden.body), Object.keys(absent.body), "a private item and a missing one answer alike");
    const recorded = await db.select().from(contentReportsTable).where(and(eq(contentReportsTable.targetKind, "overhype"), eq(contentReportsTable.targetKey, String(priv.id))));
    assert.equal(recorded.length, 0, "nothing is recorded about an item the member cannot see");

    const signedOut = buildTestApp({ kind: "unauthenticated" }, express.Router().use(reportsRouter));
    assert.equal((await request(signedOut).post("/api/reports").send({ kind: "overhype", key: pub.slug, category: "spam" })).status, 401, "ordinary intake needs an account");
    assert.equal((await request(signedOut).post("/api/reports").send({ kind: "overhype", key: pub.slug, category: "minor" })).status, 401);
  });

  it("legal intake takes a signed-out report, recorded whether or not the item exists, and the answer is the same", async () => {
    await resetLimits();
    const owner = await user();
    const m = await overhype(owner, { isPublic: false });
    const app = buildTestApp({ kind: "unauthenticated" }, express.Router().use(reportsRouter));
    const body = { category: "copyright", name: "A Rights Holder", email: "rights@test.local", address: "1 Main St, Springfield", phone: "555-0100", work: "My photograph", signature: "A Rights Holder", goodFaith: true, accurate: true, captchaToken: "t" };
    const exists = await request(app).post("/api/reports/legal").send({ kind: "overhype", key: m.slug, ...body });
    const missing = await request(app).post("/api/reports/legal").send({ kind: "overhype", key: "nosuchslug01", ...body });
    assert.equal(exists.status, 201);
    assert.equal(missing.status, 201);
    assert.deepEqual(Object.keys(exists.body), Object.keys(missing.body));
    const incomplete = await request(app).post("/api/reports/legal").send({ kind: "overhype", key: m.slug, ...body, goodFaith: false });
    assert.equal(incomplete.status, 400, "the complete request is required");
    const [r] = await db.select().from(contentReportsTable).where(and(eq(contentReportsTable.targetKind, "overhype"), eq(contentReportsTable.targetKey, String(m.id))));
    assert.equal(r?.category, "copyright");
    assert.equal(await isRestricted("overhype", m.id), false, "a copyright report never hides at intake");
    const [claim] = await db.select().from(preservationClaimsTable).where(eq(preservationClaimsTable.reportId, r!.id));
    assert.ok(claim?.satisfiedAt, "its material is copied at once");
  });

  it("an intimate-image report hides at once, carries 48 clock hours, alerts, and lists known copies: an exact copy and an embedding Overhype, not a picture sharing a source photo", async () => {
    const owner = await user();
    const photo = await photos.seed(owner);
    const copyPath = await photos.seed(owner);
    const unrelated = await photos.seed(owner);
    // The same bytes, recorded under two paths; another picture with a different hash.
    const sha = `${RUN}`.padEnd(64, "a");
    await db.insert(imageProvenanceTable).values([
      { id: Date.now() * 1000 + 1, kind: "upload", actorKind: "system", snapshot: {}, byteSize: 1, objectPath: photo, sha256: sha, mime: "image/jpeg" },
      { id: Date.now() * 1000 + 2, kind: "upload", actorKind: "system", snapshot: {}, byteSize: 1, objectPath: copyPath, sha256: sha, mime: "image/jpeg" },
      { id: Date.now() * 1000 + 3, kind: "upload", actorKind: "system", snapshot: {}, byteSize: 1, objectPath: unrelated, sha256: "b".repeat(64), mime: "image/jpeg" },
    ] as never);
    const embedding = await overhype(owner);
    await db.update(overhypesTable).set({ imageSource: { type: "upload", uploadKey: photo } } as never).where(eq(overhypesTable.id, embedding.id));

    const before = Date.now();
    await submitReport(legal({ kind: "photo", key: photo, category: "about_me", intimate: true, form: { signature: "x", goodFaith: true } }), asReq(null));
    const [r] = await db.select().from(contentReportsTable).where(and(eq(contentReportsTable.targetKind, "photo"), eq(contentReportsTable.targetKey, photo)));
    assert.ok(r);
    assert.equal(await isRestricted("photo", photo), true, "hidden at once");
    assert.ok(r.deadlineAt && Math.abs(r.deadlineAt.getTime() - (before + 48 * 3_600_000)) < 60_000, "48 clock hours from receipt");
    assert.ok(r.alertedAt, "alerted");
    const keys = r.knownCopies.map((c) => `${c.kind}:${c.key}:${c.why}`).sort();
    assert.deepEqual(keys, [`overhype:${embedding.id}:embeds`, `photo:${copyPath}:exact`].sort());

    // Upholding hides the copies too; dismissing would lift only this report's restrictions.
    await upholdReport(r.id, admin, "confirmed");
    assert.equal(await isRestricted("photo", copyPath), true);
    assert.equal(await isRestricted("overhype", embedding.id), true);
    assert.equal(await isRestricted("photo", unrelated), false);
  });

  it("re-alerts an unresolved urgent report at 24 and at 40 hours, once each", async () => {
    const owner = await user();
    const m = await overhype(owner);
    await submitReport(legal({ kind: "overhype", key: m.slug, category: "minor" }), asReq(null));
    const [r] = await db.select().from(contentReportsTable).where(and(eq(contentReportsTable.targetKind, "overhype"), eq(contentReportsTable.targetKey, String(m.id))));
    const at = (h: number) => new Date(r!.createdAt.getTime() + h * 3_600_000);
    await runReportsUpkeep(at(23));
    assert.equal((await db.select().from(contentReportsTable).where(eq(contentReportsTable.id, r!.id)))[0]!.realertsSent, 0);
    await runReportsUpkeep(at(25));
    assert.equal((await runReportsUpkeep(at(26))).realerted, 0, "not alerted again");
    assert.equal((await db.select().from(contentReportsTable).where(eq(contentReportsTable.id, r!.id)))[0]!.realertsSent, 1);
    await runReportsUpkeep(at(41));
    assert.equal((await db.select().from(contentReportsTable).where(eq(contentReportsTable.id, r!.id)))[0]!.realertsSent, 2);
    assert.equal((await runReportsUpkeep(at(42))).realerted, 0, "nor after the second");
  });
});

describe("comments and restrictions", () => {
  it("three distinct members hide a comment once; the count follows; lifting one restriction never lifts another", async () => {
    const author = await user();
    const commentId = await visibleComment(author);
    const start = await commentCount();
    const members = [await user(), await user(), await user(), await user()];
    const apps = members.map((m) => buildTestApp({ kind: "authenticated", userId: m }, express.Router().use(reportsRouter)));
    await resetLimits();
    await request(apps[0]!).post("/api/reports").send({ kind: "comment", key: String(commentId), category: "spam" });
    await request(apps[0]!).post("/api/reports").send({ kind: "comment", key: String(commentId), category: "other" });
    await request(apps[1]!).post("/api/reports").send({ kind: "comment", key: String(commentId), category: "spam" });
    assert.equal(await isRestricted("comment", commentId), false, "two members is not three, however many reports");
    await request(apps[2]!).post("/api/reports").send({ kind: "comment", key: String(commentId), category: "harassment" });
    assert.equal(await isRestricted("comment", commentId), true, "the third member hides it");
    assert.equal(await commentCount(), start - 1, "the fact's count follows");

    const [threshold] = await db.select().from(contentRestrictionsTable).where(and(eq(contentRestrictionsTable.targetKind, "comment"), eq(contentRestrictionsTable.targetKey, String(commentId)), eq(contentRestrictionsTable.cause, "member_threshold")));
    // A second, independent restriction on the same comment.
    const { setCommentRestriction } = await import("../lib/comments/lifecycle.js");
    await setCommentRestriction(commentId, { place: { cause: "report", placedBy: admin } });
    await liftOneRestriction(threshold!.id, admin, "reviewed the threshold");
    assert.equal(await isRestricted("comment", commentId), true, "the other restriction still holds");
    assert.equal(await commentCount(), start - 1);
    const [other] = await db.select().from(contentRestrictionsTable).where(and(eq(contentRestrictionsTable.targetKind, "comment"), eq(contentRestrictionsTable.targetKey, String(commentId)), eq(contentRestrictionsTable.cause, "report"), isNull(contentRestrictionsTable.liftedAt)));
    await liftOneRestriction(other!.id, admin, "reviewed");
    assert.equal(await isRestricted("comment", commentId), false);
    assert.equal(await commentCount(), start, "visible again, counted again");

    // The threshold fired once: a fourth member does not re-hide what David lifted.
    await request(apps[3]!).post("/api/reports").send({ kind: "comment", key: String(commentId), category: "spam" });
    assert.equal(await isRestricted("comment", commentId), false);
  });

  it("a restricted fact leaves its public reads and a restricted comment its fact's list; a reaction on either is refused", async () => {
    const author = await user();
    const f = await insertLiveFact({ text: `${PREFIX}{NAME} is restricted ${RUN}.`, canonicalText: "x", enrichment: buildPlaceholderFactEnrichment() }, buildPlaceholderGag());
    factIds.push(f.id);
    const app = buildTestApp({ kind: "authenticated", userId: author }, express.Router().use(factsRouter, overhypesRouter));
    assert.equal((await request(app).get(`/api/facts/${f.id}`)).status, 200);
    const restriction = await placeRestriction(db, { kind: "fact", key: f.id, cause: "report" });
    // A fact that was public says only that it is under review (Phase 17, increment 2).
    const hidden = await request(app).get(`/api/facts/${f.id}`);
    assert.equal(hidden.status, 410);
    assert.equal(hidden.body.code, "ITEM_UNDER_REVIEW");
    const [stillActive] = await db.select({ a: factsTable.isActive }).from(factsTable).where(eq(factsTable.id, f.id));
    assert.equal(stillActive!.a, true, "the restriction never clears is_active");
    await liftRestrictions(db, { id: restriction }, { liftedBy: admin, reason: "test" });
    assert.equal((await request(app).get(`/api/facts/${f.id}`)).status, 200, "served again when lifted");

    const commentId = await visibleComment(author);
    const { setCommentRestriction } = await import("../lib/comments/lifecycle.js");
    await setCommentRestriction(commentId, { place: { cause: "report" } });
    const list = await request(app).get(`/api/facts/${factId}/comments`);
    assert.ok(!(list.body.comments as Array<{ id: number }>).some((c) => c.id === commentId), "not listed");
    const reactions = buildTestApp({ kind: "authenticated", userId: author }, express.Router().use(reactionsRouter));
    assert.equal((await request(reactions).put(`/api/reactions/comments/${commentId}`).send({ reaction: "love", on: true })).status, 404, "no reaction on a hidden comment");
    const r2 = await placeRestriction(db, { kind: "fact", key: f.id, cause: "report" });
    assert.equal((await request(reactions).put(`/api/reactions/facts/${f.id}`).send({ reaction: "like", on: true })).status, 404, "no reaction on a hidden fact");
    await liftRestrictions(db, { id: r2 }, { liftedBy: admin, reason: "test" });
  });

  it("a reaction racing the comment's deletion waits, never deadlocks", async () => {
    const author = await user();
    const hearter = await user();
    const commentId = await visibleComment(author);
    const { toggleReaction } = await import("../lib/reactions.js");
    // A reaction row the deletion must also take: writing it before holding the comment is what could deadlock.
    await toggleReaction(hearter, "comment", commentId, "laugh", true);
    let racing!: Array<Promise<unknown>>;
    await db.transaction(async (tx) => {
      await tx.select({ id: commentsTable.id }).from(commentsTable).where(eq(commentsTable.id, commentId)).for("update");
      const deletion = deleteComment(commentId, { admin: true });
      racing = [deletion];
      void deletion.catch(() => {});
      await waitForLockWaiters(1);
      const reaction = toggleReaction(hearter, "comment", commentId, "love", true);
      racing.push(reaction);
      void reaction.catch(() => {});
      await waitForLockWaiters(2);
    });
    // A deadlock rejects one of them; its text sits in the driver error's cause.
    assert.deepEqual((await Promise.allSettled(racing)).map((r) => (r.status === "rejected" ? String(r.reason?.cause ?? r.reason) : "done")), ["done", "done"]);
  });
});

describe("preservation", () => {
  it("a minor report's hold keeps the files through owner deletion, the purge and account deletion", async () => {
    const owner = await user();
    const m = await overhype(owner);
    await submitReport(legal({ kind: "overhype", key: m.slug, category: "minor" }), asReq(null));
    // The owner deletes it, and its window passes.
    await db.update(overhypesTable).set({ deletedAt: new Date(Date.now() - 2 * 86_400_000), purgeAfter: new Date(Date.now() - 86_400_000) }).where(eq(overhypesTable.id, m.id));
    const purge = await runContentPurger({ overhypeIds: [m.id], photoPaths: [], generatedIds: [] });
    assert.equal(purge.overhypes.purged, 0, "the purge skips a held Overhype");
    assert.ok(await storage.getObjectEntityFile(m.filePath).then(() => true, () => false), "its file is kept");
    const [row] = await db.select({ id: overhypesTable.id }).from(overhypesTable).where(eq(overhypesTable.id, m.id));
    assert.ok(row, "and its row");

    // The file sweep and account deletion go through the same boundary.
    const kept = await destroyFiles(storage, [m.filePath]);
    assert.deepEqual(kept.kept, [m.filePath]);
    assert.ok(await storage.getObjectEntityFile(m.filePath).then(() => true, () => false));
  });

  it("a copy claim is satisfied by its handling copy, after which ordinary deletion proceeds; a failed copy leaves the claim in force", async () => {
    const owner = await user();
    const m = await overhype(owner);
    await submitReport(legal({ kind: "overhype", key: m.slug, category: "about_me", intimate: false, form: { signature: "x", goodFaith: true } }), asReq(null));
    const [r] = await db.select().from(contentReportsTable).where(and(eq(contentReportsTable.targetKind, "overhype"), eq(contentReportsTable.targetKey, String(m.id))));
    const [claim] = await db.select().from(preservationClaimsTable).where(eq(preservationClaimsTable.reportId, r!.id));
    assert.ok(claim!.satisfiedAt, "copied at intake");
    const copies = await db.select().from(handlingCopiesTable).where(eq(handlingCopiesTable.claimId, claim!.id));
    assert.ok(copies.length >= 1 && copies[0]!.objectPath?.includes("/restricted/handling/"));
    await destroyFiles(storage, [m.filePath]);
    assert.equal(await storage.getObjectEntityFile(m.filePath).then(() => true, () => false), false, "the original may go once copied");

    // A claim whose material cannot be read right now (storage failing) stays in force.
    const failing = await db.insert(preservationClaimsTable).values({ targetKind: "overhype", targetKey: "999999999", kind: "copy", material: { objectPaths: [m.filePath] } }).returning();
    const broken = { getObjectEntityFile: async () => { throw new Error("storage timed out"); } } as unknown as ObjectStorageService;
    assert.equal(await makeHandlingCopy(failing[0]!.id, broken), "pending");
    const [still] = await db.select().from(preservationClaimsTable).where(eq(preservationClaimsTable.id, failing[0]!.id));
    assert.equal(still!.satisfiedAt, null);
    assert.equal(still!.unavailableAt, null);
    assert.ok(still!.lastError);

    // One whose files are verifiably gone is recorded as unavailable, not retried forever.
    const gone = await db.insert(preservationClaimsTable).values({ targetKind: "photo", targetKey: "/objects/uploads/never-was.jpg", kind: "copy", material: { objectPaths: ["/objects/uploads/never-was.jpg"] } }).returning();
    assert.equal(await makeHandlingCopy(gone[0]!.id, storage), "not_needed");
    const [recorded] = await db.select().from(preservationClaimsTable).where(eq(preservationClaimsTable.id, gone[0]!.id));
    assert.ok(recorded!.unavailableAt);
  });

  it("a copy that reaches only some of a picture's files leaves the claim in force and deletes what it uploaded (Issue #1874)", async () => {
    const owner = await user();
    const first = await overhype(owner);
    const second = await overhype(owner);
    const paths = [first.filePath, second.filePath];
    const uploaded: string[] = [];
    const tracking = { uploadRestrictedObjectBuffer: { value: async (a: Parameters<ObjectStorageService["uploadRestrictedObjectBuffer"]>[0]) => {
      const p = await storage.uploadRestrictedObjectBuffer(a);
      uploaded.push(p);
      return p;
    } } };
    // The second file cannot be read right now (null from the reader, not "missing").
    const unreadable = Object.create(storage, {
      ...tracking,
      downloadObject: { value: async (file: Parameters<ObjectStorageService["downloadObject"]>[0], ttl?: number) =>
        String(file.name).includes(second.slug) ? new Response("busy", { status: 503 }) : storage.downloadObject(file, ttl) },
    }) as ObjectStorageService;
    // The second file's upload throws after the first was copied.
    let uploads = 0;
    const throwing = Object.create(storage, {
      uploadRestrictedObjectBuffer: { value: async (a: Parameters<ObjectStorageService["uploadRestrictedObjectBuffer"]>[0]) => {
        if (++uploads === 2) throw new Error("storage timed out");
        return tracking.uploadRestrictedObjectBuffer.value(a);
      } },
    }) as ObjectStorageService;

    for (const [label, partial] of [["an unreadable file", unreadable], ["a failed upload", throwing]] as const) {
      uploaded.length = 0;
      const [claim] = await db.insert(preservationClaimsTable).values({ targetKind: "photo", targetKey: `/objects/p9-partial-${randomUUID()}`, kind: "copy", material: { objectPaths: paths } }).returning();
      assert.equal(await makeHandlingCopy(claim!.id, partial), "pending", label);
      const [still] = await db.select().from(preservationClaimsTable).where(eq(preservationClaimsTable.id, claim!.id));
      assert.equal(still!.satisfiedAt, null, `${label}: not satisfied`);
      assert.equal(still!.unavailableAt, null, `${label}: not unavailable`);
      assert.ok(still!.lastError, `${label}: the error is recorded`);
      assert.equal((await db.select().from(handlingCopiesTable).where(eq(handlingCopiesTable.claimId, claim!.id))).length, 0, `${label}: no partial copy recorded`);
      assert.ok(uploaded.length > 0, `${label}: the first file was uploaded`);
      for (const p of uploaded) assert.equal(await readStored(storage, p), null, `${label}: ${p} deleted`);
      // The reports job's retry, with storage healthy, copies every file.
      assert.equal(await makeHandlingCopy(claim!.id, storage), "made", `${label}: the retry copies`);
      assert.equal((await db.select().from(handlingCopiesTable).where(eq(handlingCopiesTable.claimId, claim!.id))).length, 2, `${label}: both files kept`);
    }
  });

  it("material that never existed is recorded as unavailable, not as a claim that blocks", async () => {
    await submitReport(legal({ kind: "overhype", key: "nosuchslug02", category: "copyright", form: {} }), asReq(null));
    const [r] = await db.select().from(contentReportsTable).where(and(eq(contentReportsTable.targetKind, "overhype"), eq(contentReportsTable.targetKey, "nosuchslug02")));
    const [claim] = await db.select().from(preservationClaimsTable).where(eq(preservationClaimsTable.reportId, r!.id));
    assert.ok(claim!.unavailableAt);
  });
});

describe("the child-safety hand-off", () => {
  it("one view to assess; confirm makes one case in manual handling that automated filing never takes; it survives recovery; tracing and restore refuse it", async () => {
    const owner = await user();
    const m = await overhype(owner);
    await submitReport(legal({ kind: "overhype", key: m.slug, category: "minor" }), asReq(null));
    await submitReport(legal({ kind: "overhype", key: m.slug, category: "minor", reporterEmail: "second@test.local" }), asReq(null));
    const reports = await db.select().from(contentReportsTable).where(and(eq(contentReportsTable.targetKind, "overhype"), eq(contentReportsTable.targetKey, String(m.id))));
    assert.equal(reports.length, 2);

    const seen = await assessMinorReport(reports[0]!.id, admin);
    assert.equal(seen.kind, "image");
    await assert.rejects(assessMinorReport(reports[0]!.id, admin), /already been viewed/);
    assert.equal(await childSafetyRefusesPath(m.filePath), true, "a held picture is refused to admin tracing");

    const first = await confirmChildSafety(reports[0]!.id, admin, null);
    const second = await confirmChildSafety(reports[1]!.id, admin, null);
    assert.ok(first.quarantineId);
    assert.equal(second.quarantineId, first.quarantineId, "a repeated confirm links to the one case");
    assert.equal(second.linked, true);

    const [q] = await db.select().from(quarantinedOverhypesTable).where(eq(quarantinedOverhypesTable.id, first.quarantineId!));
    assert.equal(q!.source, "human_report");
    const [c] = await db.select().from(ncmecReportsTable).where(eq(ncmecReportsTable.quarantineId, first.quarantineId!));
    assert.equal(c!.matchSource, "human_report");
    assert.ok(c!.manualHandlingSince, "in manual handling from creation");
    await assert.rejects(resumeAutomatic(c!.id, "try it", { userId: admin, label: "test" }), /filed by hand/);

    // Recovery keeps the source and the manual handling: a human-confirmed
    // case whose report row was never written comes back as one.
    const [orphan] = await db.insert(quarantinedOverhypesTable).values({
      evidenceObjectPath: `/objects/restricted/quarantine/${RUN}-orphan.jpg`, source: "human_report", reportIntent: true,
    }).returning({ id: quarantinedOverhypesTable.id });
    await recoverMissingCaseRows();
    const [recovered] = await db.select().from(ncmecReportsTable).where(eq(ncmecReportsTable.quarantineId, orphan!.id));
    assert.equal(recovered!.matchSource, "human_report");
    assert.ok(recovered!.manualHandlingSince, "recovered into manual handling");

    // Child safety governs: no ordinary lift releases it.
    const [x] = await db.select().from(contentRestrictionsTable).where(and(eq(contentRestrictionsTable.targetKind, "overhype"), eq(contentRestrictionsTable.targetKey, String(m.id)), eq(contentRestrictionsTable.cause, "child_safety")));
    await assert.rejects(liftOneRestriction(x!.id, admin, "trying"), /Child safety governs/);
    assert.equal(await liftRestrictions(db, { reportId: reports[0]!.id }, { liftedBy: admin, reason: "trying" }), 1, "only the report's own restriction lifts");
    assert.equal(await isRestricted("overhype", m.id), true, "still hidden");
    assert.equal(await childSafetyRefusesPath(m.filePath), true);
  });

  it("\"not a child-safety matter\" releases the hold and lifts the report's restriction", async () => {
    const owner = await user();
    const m = await overhype(owner);
    await submitReport(legal({ kind: "overhype", key: m.slug, category: "minor" }), asReq(null));
    const [r] = await db.select().from(contentReportsTable).where(and(eq(contentReportsTable.targetKind, "overhype"), eq(contentReportsTable.targetKey, String(m.id))));
    await assert.rejects(dismissReport(r!.id, admin, null), /Confirm/, "an ordinary dismissal is not offered for a minor report");
    await notChildSafety(r!.id, admin, "an adult");
    assert.equal(await isRestricted("overhype", m.id), false);
    assert.equal(await childSafetyRefusesPath(m.filePath), false);
  });

  it("a failed hand-off leaves the report restricted, claimed and awaiting", async () => {
    const owner = await user();
    const m = await overhype(owner);
    await submitReport(legal({ kind: "overhype", key: m.slug, category: "minor" }), asReq(null));
    const [r] = await db.select().from(contentReportsTable).where(and(eq(contentReportsTable.targetKind, "overhype"), eq(contentReportsTable.targetKey, String(m.id))));
    // The claim names files that cannot be read.
    await db.update(preservationClaimsTable).set({ material: { objectPaths: ["/objects/overhypes/unreadable.jpg"] } }).where(eq(preservationClaimsTable.reportId, r!.id));
    await assert.rejects(confirmChildSafety(r!.id, admin, null), /did not complete/);
    const [after] = await db.select().from(contentReportsTable).where(eq(contentReportsTable.id, r!.id));
    assert.equal(after!.status, "awaiting_handoff");
    assert.equal(await isRestricted("overhype", m.id), true);
  });
});

describe("round 1 corrections (Codex, PR #1517)", () => {
  it("two decisions on one report: one wins whole, the other changes nothing", async () => {
    const owner = await user();
    const reporter = await user();
    const m = await overhype(owner);
    await resetLimits();
    const app = buildTestApp({ kind: "authenticated", userId: reporter }, express.Router().use(reportsRouter));
    await request(app).post("/api/reports").send({ kind: "overhype", key: m.slug, category: "harassment" });
    const [r] = await db.select().from(contentReportsTable).where(and(eq(contentReportsTable.targetKind, "overhype"), eq(contentReportsTable.targetKey, String(m.id))));
    // Both are held at the report's row, so both are under way before either decides.
    let racing!: Array<Promise<unknown>>;
    await db.transaction(async (tx) => {
      await tx.select({ id: contentReportsTable.id }).from(contentReportsTable).where(eq(contentReportsTable.id, r!.id)).for("update");
      racing = [upholdReport(r!.id, admin, "a"), dismissReport(r!.id, admin, "b")];
      for (const p of racing) void p.catch(() => {});
      await waitForLockWaiters(2);
    });
    const results = await Promise.allSettled(racing);
    assert.equal(results.filter((x) => x.status === "fulfilled").length, 1, "exactly one decision lands");
    const [after] = await db.select().from(contentReportsTable).where(eq(contentReportsTable.id, r!.id));
    assert.equal(await isRestricted("overhype", m.id), after!.resolution === "upheld", "the item's state matches the recorded outcome");
    const audits = await db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM admin_actions WHERE detail->>'reportId' = ${String(r!.id)}`);
    assert.equal(audits.rows[0]!.n, 1, "one audit entry, for the decision that landed");
  });

  it("a handling copy made after child safety accepted the item is refused and never expires", async () => {
    const owner = await user();
    const m = await overhype(owner);
    await submitReport(legal({ kind: "overhype", key: m.slug, category: "minor" }), asReq(null));
    const [r] = await db.select().from(contentReportsTable).where(and(eq(contentReportsTable.targetKind, "overhype"), eq(contentReportsTable.targetKey, String(m.id))));
    await confirmChildSafety(r!.id, admin, null);
    // A later report's copy, published after the decision, with no marker.
    const [claim] = await db.insert(preservationClaimsTable).values({ targetKind: "overhype", targetKey: String(m.id), kind: "copy", material: {} }).returning();
    const latePath = `/objects/restricted/handling/${RUN}-late.jpg`;
    await db.insert(handlingCopiesTable).values({ claimId: claim!.id, targetKind: "overhype", targetKey: String(m.id), objectPath: latePath, expiresAt: new Date(Date.now() - 1000) });
    assert.equal(await childSafetyRefusesPath(latePath), true);
    const { expireHandlingCopies } = await import("../lib/reports/handlingCopies.js");
    await expireHandlingCopies(new Date());
    const [copy] = await db.select().from(handlingCopiesTable).where(eq(handlingCopiesTable.objectPath, latePath));
    assert.equal(copy!.destroyedAt, null, "child safety governs it: never expired");
  });

  it("a copy that lands after the report closed takes the closure's Q13 deadline", async () => {
    const owner = await user();
    const m = await overhype(owner);
    const broken = { getObjectEntityFile: async () => { throw new Error("storage timed out"); } } as unknown as ObjectStorageService;
    const { makeHandlingCopy: make } = await import("../lib/reports/handlingCopies.js");
    // Intake's copy fails (storage down), so the claim waits.
    await submitReport(legal({ kind: "overhype", key: m.slug, category: "about_me", intimate: false, form: {} }), asReq(null));
    const [r] = await db.select().from(contentReportsTable).where(and(eq(contentReportsTable.targetKind, "overhype"), eq(contentReportsTable.targetKey, String(m.id))));
    await db.update(preservationClaimsTable).set({ satisfiedAt: null }).where(eq(preservationClaimsTable.reportId, r!.id));
    await db.delete(handlingCopiesTable).where(eq(handlingCopiesTable.reportId, r!.id));
    const [claim] = await db.select().from(preservationClaimsTable).where(eq(preservationClaimsTable.reportId, r!.id));
    assert.equal(await make(claim!.id, broken), "pending");
    await upholdReport(r!.id, admin, null);
    assert.equal(await make(claim!.id, storage), "made");
    const [closed] = await db.select().from(contentReportsTable).where(eq(contentReportsTable.id, r!.id));
    const [copy] = await db.select().from(handlingCopiesTable).where(eq(handlingCopiesTable.reportId, r!.id));
    assert.equal(copy!.expiresAt?.getTime(), closed!.closedAt!.getTime() + 30 * 86_400_000);
  });

  it("the hand-off works after the uploader's account is gone, keeping who they were in the case", async () => {
    const owner = await user();
    const m = await overhype(owner);
    await submitReport(legal({ kind: "overhype", key: m.slug, category: "minor" }), asReq(null));
    const [r] = await db.select().from(contentReportsTable).where(and(eq(contentReportsTable.targetKind, "overhype"), eq(contentReportsTable.targetKey, String(m.id))));
    await db.update(overhypesTable).set({ createdById: null }).where(eq(overhypesTable.id, m.id));
    await db.delete(usersTable).where(eq(usersTable.id, owner));
    const { quarantineId } = await confirmChildSafety(r!.id, admin, null);
    const [q] = await db.select().from(quarantinedOverhypesTable).where(eq(quarantinedOverhypesTable.id, quarantineId!));
    assert.equal(q!.userId, null);
    assert.equal((q!.requestMetadata as Record<string, unknown>).formerOwnerId, owner);
  });

  it("the legal intake's network limit groups IPv4 by /24 (mapped included) and IPv6 by /56", async () => {
    const { networkOf } = await import("../routes/reports.js");
    assert.equal(networkOf("192.0.2.1"), networkOf("192.0.2.200"));
    assert.equal(networkOf("::ffff:192.0.2.9"), networkOf("192.0.2.1"));
    assert.notEqual(networkOf("192.0.3.1"), networkOf("192.0.2.1"));
    assert.equal(networkOf("2001:db8::1"), networkOf("2001:db8::ffff"));
  });

  it("an ordinary report's picture previews from the original; a minor report's never does", async () => {
    const owner = await user();
    const reporter = await user();
    const m = await overhype(owner);
    await resetLimits();
    const app = buildTestApp({ kind: "authenticated", userId: reporter }, express.Router().use(reportsRouter));
    await request(app).post("/api/reports").send({ kind: "overhype", key: m.slug, category: "sexual_violent" });
    await submitReport(legal({ kind: "overhype", key: m.slug, category: "minor" }), asReq(null));
    const rows = await db.select().from(contentReportsTable).where(and(eq(contentReportsTable.targetKind, "overhype"), eq(contentReportsTable.targetKey, String(m.id))));
    const adminReportsRouter = (await import("../routes/adminReports.js")).default;
    const adminApp = buildTestApp({ kind: "authenticated", userId: admin }, express.Router().use(adminReportsRouter));
    const ordinary = rows.find((x) => x.category === "sexual_violent")!;
    const minor = rows.find((x) => x.category === "minor")!;
    assert.equal((await request(adminApp).get(`/api/admin/reports/${ordinary.id}/image`)).status, 404, "held: the minor report's hold covers the same files");
    await notChildSafety(minor.id, admin, "an adult");
    assert.equal((await request(adminApp).get(`/api/admin/reports/${ordinary.id}/image`)).status, 200, "previewed from the original");
    assert.equal((await request(adminApp).get(`/api/admin/reports/${minor.id}/image`)).status, 404);
  });
});


describe("round 2 corrections (Codex, PR #1517)", () => {
  it("a decision on a report naming a fact that does not exist, or a key that is no fact id, still lands", async () => {
    for (const key of ["2000000000", "not-a-number"]) {
      const addressHash = `addr-${randomUUID()}`;
      await submitReport(legal({ kind: "fact", key, category: "copyright", addressHash, form: {} }), asReq(null));
      const [r] = await db.select().from(contentReportsTable).where(eq(contentReportsTable.reporterAddressHash, addressHash));
      await dismissReport(r!.id, admin, null);
      const [after] = await db.select().from(contentReportsTable).where(eq(contentReportsTable.id, r!.id));
      assert.equal(after!.resolution, "dismissed", key);
    }
    const commentAddress = `addr-${randomUUID()}`;
    await submitReport(legal({ kind: "comment", key: "abc", category: "about_me", intimate: true, addressHash: commentAddress, form: {} }), asReq(null));
    const [c] = await db.select().from(contentReportsTable).where(eq(contentReportsTable.reporterAddressHash, commentAddress));
    await dismissReport(c!.id, admin, null);
  });

  it("the queue previews no text of an item child safety holds, whatever the report's category", async () => {
    const author = await user();
    const reporter = await user();
    const commentId = await visibleComment(author);
    await resetLimits();
    const app = buildTestApp({ kind: "authenticated", userId: reporter }, express.Router().use(reportsRouter));
    await request(app).post("/api/reports").send({ kind: "comment", key: String(commentId), category: "harassment" });
    const adminReportsRouter = (await import("../routes/adminReports.js")).default;
    const adminApp = buildTestApp({ kind: "authenticated", userId: admin }, express.Router().use(adminReportsRouter));
    const row = async () => ((await request(adminApp).get("/api/admin/reports")).body.reports as Array<{ targetKind: string; targetKey: string; category: string; preview: unknown }>)
      .find((x) => x.targetKind === "comment" && x.targetKey === String(commentId) && x.category === "harassment")!;
    assert.notEqual((await row()).preview, null, "an ordinary report previews its text");
    await submitReport(legal({ kind: "comment", key: String(commentId), category: "minor" }), asReq(null));
    assert.equal((await row()).preview, null, "held by child safety: no preview");
  });

  it("a handling copy that loses the race to a release is deleted, not left unrecorded", async () => {
    const owner = await user();
    const m = await overhype(owner);
    await submitReport(legal({ kind: "overhype", key: m.slug, category: "copyright", form: {} }), asReq(null));
    const [r] = await db.select().from(contentReportsTable).where(and(eq(contentReportsTable.targetKind, "overhype"), eq(contentReportsTable.targetKey, String(m.id))));
    await db.delete(handlingCopiesTable).where(eq(handlingCopiesTable.reportId, r!.id));
    await db.update(preservationClaimsTable).set({ satisfiedAt: null }).where(eq(preservationClaimsTable.reportId, r!.id));
    const [claim] = await db.select().from(preservationClaimsTable).where(eq(preservationClaimsTable.reportId, r!.id));
    const uploaded: string[] = [];
    // A dismissal releases the claim while the files are being copied.
    const racing = Object.create(storage, {
      uploadRestrictedObjectBuffer: { value: async (a: Parameters<ObjectStorageService["uploadRestrictedObjectBuffer"]>[0]) => {
        const p = await storage.uploadRestrictedObjectBuffer(a);
        uploaded.push(p);
        await db.update(preservationClaimsTable).set({ releasedAt: new Date() }).where(eq(preservationClaimsTable.id, claim!.id));
        return p;
      } },
    }) as ObjectStorageService;
    assert.equal(await makeHandlingCopy(claim!.id, racing), "not_needed");
    assert.ok(uploaded.length > 0);
    const { readStored } = await import("../lib/reports/handlingCopies.js");
    for (const p of uploaded) assert.equal(await readStored(storage, p), null, `${p} deleted`);
  });

  it("a restricted profile photo is not reused as an identity source, for a preview or a saved Overhype", async () => {
    const id = await user();
    const key = await photos.seed(id);
    await db.update(usersTable).set({ profileImageUrl: `/api/storage${key}` }).where(eq(usersTable.id, id));
    await db.transaction((tx) => placeRestriction(tx, { kind: "photo", key, cause: "report", reportId: null, placedBy: admin }));
    const renderRouter = (await import("../routes/render.js")).default;
    const app = buildTestApp({ kind: "authenticated", userId: id }, express.Router().use(renderRouter, overhypesRouter));
    for (const route of ["/api/render-preview", "/api/overhypes"]) {
      const res = await request(app).post(route).send({ factId, imageSource: { type: "identity" }, name: "Alex", pronouns: "they/them" });
      assert.equal(res.status, 403, `${route} ${JSON.stringify(res.body)}`);
      assert.equal(res.body.error, "profile_photo_hidden", route);
    }
  });
});

describe("round 3 corrections (Codex, PR #1517)", () => {
  it("dismissing one urgent report never shows what another open urgent report from the same address relies on, either category first or the same category twice", async () => {
    for (const [first, second] of [["about_me", "minor"], ["minor", "about_me"], ["about_me", "about_me"]] as const) {
      const owner = await user();
      const m = await overhype(owner);
      const addressHash = `addr-${randomUUID()}`;
      await submitReport(legal({ kind: "overhype", key: m.slug, category: first, intimate: first === "about_me", addressHash, form: {} }), asReq(null));
      await submitReport(legal({ kind: "overhype", key: m.slug, category: second, intimate: second === "about_me", addressHash, form: {} }), asReq(null));
      const rows = await db.select().from(contentReportsTable).where(and(eq(contentReportsTable.targetKind, "overhype"), eq(contentReportsTable.targetKey, String(m.id)))).orderBy(contentReportsTable.id);
      const decide = (r: (typeof rows)[number]) => (r.category === "minor" ? notChildSafety(r.id, admin, "an adult") : dismissReport(r.id, admin, null));
      await decide(rows[0]!);
      assert.equal(await isRestricted("overhype", m.id), true, `${first} then ${second}: still hidden for the open one`);
      await decide(rows[1]!);
      assert.equal(await isRestricted("overhype", m.id), false, `${first} then ${second}: shown once both are decided`);
    }
  });

  it("a hidden comment stays hidden, its count unchanged, when one of two urgent reports from one address is dismissed", async () => {
    const author = await user();
    const commentId = await visibleComment(author);
    const before = await commentCount();
    const addressHash = `addr-${randomUUID()}`;
    for (let i = 0; i < 2; i++) await submitReport(legal({ kind: "comment", key: String(commentId), category: "about_me", intimate: true, addressHash, form: {} }), asReq(null));
    assert.equal(await commentCount(), before - 1);
    const rows = await db.select().from(contentReportsTable).where(and(eq(contentReportsTable.targetKind, "comment"), eq(contentReportsTable.targetKey, String(commentId)))).orderBy(contentReportsTable.id);
    await dismissReport(rows[0]!.id, admin, null);
    assert.equal(await isRestricted("comment", commentId), true);
    assert.equal(await commentCount(), before - 1);
    await dismissReport(rows[1]!.id, admin, null);
    assert.equal(await isRestricted("comment", commentId), false);
    assert.equal(await commentCount(), before);
  });

  it("a restricted friend's photo is not admitted, checked or used", async () => {
    const id = await user();
    const key = await photos.seed(id);
    await db.update(uploadImageMetadataTable).set({ purpose: "friend", friendDeadline: new Date(Date.now() + 3_600_000) }).where(eq(uploadImageMetadataTable.objectPath, key));
    const { friendPhotoState } = await import("../lib/memberPictures/friendPhoto.js");
    assert.equal(await friendPhotoState(key, id), "open");
    await db.transaction((tx) => placeRestriction(tx, { kind: "photo", key, cause: "report", reportId: null, placedBy: admin }));
    assert.equal(await friendPhotoState(key, id), null);
  });

  it("lifting an upheld report's restriction after closure restores the item and tells its owner", async () => {
    const owner = await user();
    const m = await overhype(owner);
    await submitReport(legal({ kind: "overhype", key: m.slug, category: "copyright", form: {} }), asReq(null));
    const [r] = await db.select().from(contentReportsTable).where(and(eq(contentReportsTable.targetKind, "overhype"), eq(contentReportsTable.targetKey, String(m.id))));
    await upholdReport(r!.id, admin, null);
    const [upheld] = await db.select().from(contentReportsTable).where(eq(contentReportsTable.id, r!.id));
    assert.ok(upheld!.ownerNotifiedAt, "the owner was told it was removed");
    const [x] = await db.select().from(contentRestrictionsTable).where(and(eq(contentRestrictionsTable.reportId, r!.id), isNull(contentRestrictionsTable.liftedAt)));
    await liftOneRestriction(x!.id, admin, "reversed");
    assert.equal(await isRestricted("overhype", m.id), false);
    const [after] = await db.select().from(contentReportsTable).where(eq(contentReportsTable.id, r!.id));
    assert.ok(after!.ownerNotifiedAt! > upheld!.ownerNotifiedAt!, "the owner is told it is back");
  });

  it("every kind of report mail reaches a suspended address", async () => {
    const { SUSPENSION_PERMITTED_KINDS } = await import("../lib/email.js");
    for (const kind of ["report_owner_notice", "report_outcome"]) assert.ok(SUSPENSION_PERMITTED_KINDS.has(kind), kind);
  });
});

describe("round 5 corrections (Codex, PR #1517)", () => {
  it("a storage failure during the view to assess leaves the one view unspent; once storage is back it is shown, once", async () => {
    const owner = await user();
    const m = await overhype(owner);
    await submitReport(legal({ kind: "overhype", key: m.slug, category: "minor" }), asReq(null));
    const [r] = await db.select().from(contentReportsTable).where(and(eq(contentReportsTable.targetKind, "overhype"), eq(contentReportsTable.targetKey, String(m.id)), eq(contentReportsTable.category, "minor")));
    const proto = ObjectStorageService.prototype as unknown as { getObjectEntityFile: (...a: unknown[]) => Promise<unknown> };
    const real = proto.getObjectEntityFile;
    proto.getObjectEntityFile = async () => { throw new Error("storage timed out"); };
    try {
      await assert.rejects(assessMinorReport(r!.id, admin), /could not be read just now/);
    } finally {
      proto.getObjectEntityFile = real;
    }
    const [after] = await db.select().from(contentReportsTable).where(eq(contentReportsTable.id, r!.id));
    assert.equal(after!.assessedAt, null, "the view is not spent");
    const audits = await db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM admin_actions WHERE action = 'report_assess_view' AND detail->>'reportId' = ${String(r!.id)}`);
    assert.equal(audits.rows[0]!.n, 0, "no view recorded");
    const seen = await assessMinorReport(r!.id, admin);
    assert.equal(seen.kind, "image");
    await assert.rejects(assessMinorReport(r!.id, admin), /already been viewed/);
  });
});

describe("main's heat surfaces (merge of #1523)", () => {
  it("a restricted fact leaves Hot Now", async () => {
    const { factHot } = await import("../lib/factTabs.js");
    const onHotNow = async (id: number) => (await db.select({ id: factsTable.id }).from(factsTable).where(and(factHot(), eq(factsTable.id, id)))).length === 1;
    const f = await insertLiveFact({ text: `${PREFIX}{NAME} trends ${RUN}.`, canonicalText: "x", enrichment: buildPlaceholderFactEnrichment() }, buildPlaceholderGag());
    factIds.push(f.id);
    await db.update(factsTable).set({ heat: 1e9, heatAt: new Date() }).where(eq(factsTable.id, f.id));
    assert.ok(await onHotNow(f.id), "a hot live fact is on Hot Now");
    await db.transaction((tx) => placeRestriction(tx, { kind: "fact", key: String(f.id), cause: "report", reportId: null, placedBy: admin }));
    assert.ok(!(await onHotNow(f.id)), "restricted: off Hot Now");
  });
});

describe("round 7 corrections (Codex, PR #1517)", () => {
  it("three years after closing, a legal reporter's name, email, signature, whom they act for and account go; the request itself stays; a second run clears nothing", async () => {
    const owner = await user();
    const reporter = await user();
    const m = await overhype(owner);
    const addressHash = `addr-${randomUUID()}`;
    await submitReport(legal({ kind: "overhype", key: m.slug, category: "about_me", intimate: false, addressHash, reporterUserId: reporter,
      form: { signature: "A Person", onBehalfOf: "Their Child", goodFaith: true } }), asReq(reporter));
    const copyrightAddress = `addr-${randomUUID()}`;
    await submitReport(legal({ kind: "overhype", key: m.slug, category: "copyright", addressHash: copyrightAddress,
      form: { signature: "A Person", work: "my photograph", goodFaith: true, accurate: true } }), asReq(null));
    const rows = await db.select().from(contentReportsTable).where(inArray(contentReportsTable.reporterAddressHash, [addressHash, copyrightAddress]));
    assert.equal(rows.length, 2);
    assert.equal(rows.find((r) => r.category === "about_me")!.form.signedInAs, reporter);
    const longAgo = new Date(Date.now() - 4 * 365 * 86_400_000);
    for (const r of rows) await db.update(contentReportsTable).set({ status: "closed", closedAt: longAgo, resolution: "dismissed" }).where(eq(contentReportsTable.id, r.id));
    await runReportsUpkeep();
    const after = await db.select().from(contentReportsTable).where(inArray(contentReportsTable.id, rows.map((r) => r.id)));
    for (const r of after) {
      assert.equal(r.reporterName, null);
      assert.equal(r.reporterEmail, null);
      assert.ok(r.reporterContactClearedAt);
      for (const k of ["signature", "onBehalfOf", "signedInAs"]) assert.ok(!(k in r.form), `${r.category}: ${k} cleared`);
      assert.equal(r.form.goodFaith, true, "the request's statements stay");
    }
    assert.equal(after.find((r) => r.category === "copyright")!.form.work, "my photograph", "what was claimed stays");
    const second = await runReportsUpkeep();
    assert.equal(second.contactsCleared, 0);
  });

  it("deleting the account a legal report was made from takes it out of the report's form", async () => {
    const reporter = await user();
    const owner = await user();
    const m = await overhype(owner);
    const addressHash = `addr-${randomUUID()}`;
    await submitReport(legal({ kind: "overhype", key: m.slug, category: "copyright", addressHash, reporterUserId: reporter,
      form: { signature: "A Person", work: "w", goodFaith: true, accurate: true } }), asReq(reporter));
    const [before] = await db.select().from(contentReportsTable).where(eq(contentReportsTable.reporterAddressHash, addressHash));
    assert.equal(before!.form.signedInAs, reporter);
    const { adminPurgeNow } = await import("../lib/accountDeletion.js");
    await adminPurgeNow(reporter, { takeOver: true });
    const [u] = await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.id, reporter));
    assert.equal(u, undefined, "the account is gone");
    const [r] = await db.select().from(contentReportsTable).where(eq(contentReportsTable.reporterAddressHash, addressHash));
    assert.ok(!("signedInAs" in r!.form), "and so is the report's link to it");
    assert.equal(r!.form.work, "w");
  });
});

describe("round 8 corrections (Codex, PR #1517)", () => {
  it("a member's over-long details are refused with a length message; at the limit they are taken", async () => {
    const owner = await user();
    const reporter = await user();
    const m = await overhype(owner);
    await resetLimits();
    const app = buildTestApp({ kind: "authenticated", userId: reporter }, express.Router().use(reportsRouter));
    const long = await request(app).post("/api/reports").send({ kind: "overhype", key: m.slug, category: "spam", details: "x".repeat(1001) });
    assert.equal(long.status, 400);
    assert.match(long.body.error, /1,000 characters/);
    const ok = await request(app).post("/api/reports").send({ kind: "overhype", key: m.slug, category: "spam", details: "x".repeat(1000) });
    assert.equal(ok.status, 201);
  });
});

describe("round 9 corrections (Codex, PR #1517)", () => {
  it("a report about a slug that never existed names no item, even when the slug reads as another Overhype's id", async () => {
    const owner = await user();
    const m = await overhype(owner);
    // A real intimate-image report on the Overhype, and a report about a slug that is the Overhype's id.
    await submitReport(legal({ kind: "overhype", key: m.slug, category: "about_me", intimate: true, form: {} }), asReq(null));
    const nothingAddress = `addr-${randomUUID()}`;
    await submitReport(legal({ kind: "overhype", key: String(m.id), category: "minor", addressHash: nothingAddress }), asReq(null));
    const [nothing] = await db.select().from(contentReportsTable).where(eq(contentReportsTable.reporterAddressHash, nothingAddress));
    assert.equal(nothing!.targetSnapshot.existed, false);
    assert.equal(nothing!.targetKey, String(m.id), "its key reads as the Overhype's id");
    const [real] = await db.select().from(contentReportsTable).where(and(eq(contentReportsTable.targetKind, "overhype"), eq(contentReportsTable.targetKey, String(m.id)), eq(contentReportsTable.category, "about_me")));
    await assert.rejects(confirmChildSafety(nothing!.id, admin, null), /Nothing by that name existed/);
    assert.equal((await assessMinorReport(nothing!.id, admin)).kind, "gone", "the view shows nothing, not the Overhype");
    await dismissReport(real!.id, admin, null);
    assert.equal(await isRestricted("overhype", m.id), false, "dismissing the real report is not held up by the report about nothing");
  });

  it("files a claim kept through an account purge are queued to go once no claim names them", async () => {
    const owner = await user();
    const m = await overhype(owner);
    await submitReport(legal({ kind: "overhype", key: m.slug, category: "copyright", form: {} }), asReq(null));
    const [r] = await db.select().from(contentReportsTable).where(and(eq(contentReportsTable.targetKind, "overhype"), eq(contentReportsTable.targetKey, String(m.id)), eq(contentReportsTable.category, "copyright")));
    // The copy has not been made yet: the claim keeps the original.
    await db.delete(handlingCopiesTable).where(eq(handlingCopiesTable.reportId, r!.id));
    await db.update(preservationClaimsTable).set({ satisfiedAt: null }).where(eq(preservationClaimsTable.reportId, r!.id));
    const { adminPurgeNow } = await import("../lib/accountDeletion.js");
    await adminPurgeNow(owner, { takeOver: true });
    const queued = await db.execute<{ path: string; reason: string }>(sql`SELECT path, reason FROM stored_file_deletions WHERE path = ${m.filePath} AND done_at IS NULL`);
    assert.equal(queued.rows[0]?.reason, "account_purge_preserved", "the kept original is queued");
  });
});
});
