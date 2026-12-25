/**
 * @purpose Proves the item status record (Phase 17, increment 2; plan docs/plans/PLAN_PHASE17_UX_POLISH.md, Testing Plan): a public item followed through its maker's delete, the restore window, a restore and the purge ("Delete now" included) answers correctly at each stage; a takedown survives the media purge and the maker's account deletion; an item going from public to under review to removed keeps its public evidence and gets the removed answer with its one public reason; a dismissal clears it only when nothing else still hides it; an item never publicly available (private, restricted at creation, never approved) answers exactly as one that never existed, to a stranger, throughout; and no status answer changes whether the picture is served.
 * @subsystem moderation
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";

import { db } from "@workspace/db";
import { activityFeedTable, contentReportsTable, contentRestrictionsTable, factsTable, imagePromptAttemptsTable, itemStatusRecordsTable, overhypesTable, userAiImagesTable, usersTable } from "@workspace/db/schema";
import { and, eq, inArray, like } from "drizzle-orm";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, buildPlaceholderGag } from "@workspace/api-zod";

import factsRouter from "../routes/facts.js";
import overhypesRouter from "../routes/overhypes.js";
import usersRouter from "../routes/users.js";
import aiImagesRouter from "../routes/aiImages.js";
import adminProvenanceRouter from "../routes/adminProvenance.js";
import { buildTestApp } from "./helpers/buildTestApp.js";
import { photoBackgrounds } from "./helpers/photoBackground.js";
import { createOverhypeRecord, type OverhypeAuthorizationDecisions } from "../lib/createOverhypeRecord.js";
import { placeRestriction } from "../lib/reports/restrictions.js";
import { dismissReport, upholdReport } from "../lib/reports/actions.js";
import { runContentPurger } from "../jobs/contentPurger.js";
import { deactivateFact, reactivateFact } from "../lib/factLifecycle.js";
import { dropOnPurge, statusAnswer, withItemStatus } from "../lib/itemStatus.js";
import { takeDownContent } from "../lib/contentTakedown.js";

const PREFIX = "t-itemstatus-";
const ALLOW_ALL: OverhypeAuthorizationDecisions = { overhype_private_visibility: true, overhype_rate_limit_high: true, remove_watermark: false };
const photos = photoBackgrounds();
const factIds: number[] = [];
const reportIds: number[] = [];
const overhypeIds: number[] = [];
const aiImageIds: number[] = [];
let factId = 0;
let owner = "";
let admin = "";
let stranger = "";

async function user(name: string, isAdmin = false): Promise<string> {
  const id = `${PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({
    id, email: `${id}@test.local`, displayName: name, pronouns: "they/them", membershipTier: "legendary", isAdmin,
    emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(),
  });
  return id;
}

function app(userId: string | null): express.Express {
  const auth = userId ? { kind: "authenticated" as const, userId } : { kind: "unauthenticated" as const };
  return buildTestApp(auth, express.Router().use(usersRouter, overhypesRouter, factsRouter, aiImagesRouter, adminProvenanceRouter));
}

async function newOverhype(isPublic = true): Promise<{ id: number; slug: string }> {
  const saved = await createOverhypeRecord({ userId: owner, factId, imageSource: { type: "upload", uploadKey: await photos.seed(owner) }, textOptions: { topText: "{NAME}" }, aspectRatio: "square", decisions: ALLOW_ALL });
  const [row] = await db.select({ id: overhypesTable.id }).from(overhypesTable).where(eq(overhypesTable.permalinkSlug, saved.permalinkSlug));
  if (!isPublic) await db.update(overhypesTable).set({ isPublic: false }).where(eq(overhypesTable.id, row!.id));
  overhypeIds.push(row!.id);
  return { id: row!.id, slug: saved.permalinkSlug };
}

/** A finished AI Image on a fact, with a public address. */
async function newAiImage(onFact: number, isPublic = true): Promise<{ id: number; slug: string }> {
  const [att] = await db.insert(imagePromptAttemptsTable).values({
    factId: onFact, userId: owner, generationMode: "i2i", subjectRenderMode: "human_identity_i2i", targetEngine: "test",
    sourceImageAnalysis: {}, identityPolicy: {}, renderControls: {}, factEnrichmentSnapshot: {}, archetypeStrategyVersion: "test",
    memberRequestId: randomUUID(), memberRequestFingerprint: "x", memberSubject: { kind: "me", name: "Owner", pronouns: "they/them" },
  } as never).returning({ id: imagePromptAttemptsTable.id });
  const slug = randomUUID().replace(/-/g, "").slice(0, 12);
  const [img] = await db.insert(userAiImagesTable).values({
    userId: owner, factId: onFact, gender: "neutral", storagePath: `/objects/${slug}.png`, imageType: "member_picture", attemptId: att!.id, permalinkSlug: slug, isPublic,
  } as never).returning({ id: userAiImagesTable.id });
  aiImageIds.push(img!.id);
  return { id: img!.id, slug };
}

/** A report about an Overhype, open, as intake would leave it. */
async function openReport(overhypeId: number, category: string): Promise<number> {
  const [r] = await db.insert(contentReportsTable).values({
    targetKind: "overhype", targetKey: String(overhypeId), targetSnapshot: { existed: true } as never, category, intimate: false,
    intake: "member", status: "open", reporterEmail: "r@test.local", addressHash: `addr-${randomUUID()}`,
  } as never).returning({ id: contentReportsTable.id });
  reportIds.push(r!.id);
  return r!.id;
}

const page = (slug: string, who: string | null = stranger) => request(app(who)).get(`/api/overhypes/${slug}`);

// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("itemStatus", () => {
before(async () => {
  photos.setUp();
  owner = await user("Owner");
  admin = await user("Admin", true);
  stranger = await user("Stranger");
  const f = await insertLiveFact({ text: `${PREFIX}{NAME} vanishes`, enrichment: buildPlaceholderFactEnrichment(), canonicalText: `${PREFIX}They vanish`, legacyAiImages: null }, buildPlaceholderGag());
  factIds.push(f!.id);
  factId = f!.id;
});

after(async () => {
  if (overhypeIds.length) await db.delete(contentRestrictionsTable).where(and(eq(contentRestrictionsTable.targetKind, "overhype"), inArray(contentRestrictionsTable.targetKey, overhypeIds.map(String))));
  if (factIds.length) await db.delete(contentRestrictionsTable).where(and(eq(contentRestrictionsTable.targetKind, "fact"), inArray(contentRestrictionsTable.targetKey, factIds.map(String))));
  if (reportIds.length) await db.delete(contentReportsTable).where(inArray(contentReportsTable.id, reportIds));
  await db.delete(overhypesTable).where(like(overhypesTable.createdById, `${PREFIX}%`));
  if (aiImageIds.length) {
    await db.delete(itemStatusRecordsTable).where(and(eq(itemStatusRecordsTable.itemKind, "ai_image"), inArray(itemStatusRecordsTable.itemKey, aiImageIds.map(String))));
    await db.delete(userAiImagesTable).where(inArray(userAiImagesTable.id, aiImageIds));
    await db.delete(imagePromptAttemptsTable).where(like(imagePromptAttemptsTable.userId, `${PREFIX}%`));
  }
  if (overhypeIds.length) await db.delete(itemStatusRecordsTable).where(and(eq(itemStatusRecordsTable.itemKind, "overhype"), inArray(itemStatusRecordsTable.itemKey, overhypeIds.map(String))));
  if (factIds.length) await db.delete(itemStatusRecordsTable).where(and(eq(itemStatusRecordsTable.itemKind, "fact"), inArray(itemStatusRecordsTable.itemKey, factIds.map(String))));
  if (factIds.length) await db.delete(factsTable).where(inArray(factsTable.id, factIds));
  // Status changes tell owners in Activity (Phase 17, increment 6b); their entries go before they do.
  await db.delete(activityFeedTable).where(like(activityFeedTable.userId, `${PREFIX}%`));
  await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`));
  await photos.tearDown();
});

describe("the item status record (Phase 17, increment 2)", () => {
  it("a maker's delete: deleted while restorable, back when restored, neutral after the purge", async () => {
    const m = await newOverhype();
    assert.equal((await request(app(owner)).delete(`/api/overhypes/${m.slug}`)).status, 200);
    const gone = await page(m.slug);
    assert.equal(gone.status, 410);
    assert.equal(gone.body.code, "ITEM_DELETED");
    assert.equal((await request(app(null)).get(`/api/overhypes/${m.slug}/image`)).status, 404, "the answer serves no picture");

    assert.equal((await request(app(owner)).post(`/api/overhypes/${m.slug}/restore`)).status, 200);
    assert.equal((await page(m.slug)).status, 200, "restored: the record is gone");
    assert.equal(await statusAnswer("overhype", m.slug), null);

    // Deleted again, then "Delete now": the purge drops a maker's record (Q60: 1).
    assert.equal((await request(app(owner)).delete(`/api/overhypes/${m.slug}`)).status, 200);
    assert.equal((await request(app(owner)).post("/api/users/me/recently-deleted/purge").send({ kind: "overhype", key: m.slug })).status, 200);
    await runContentPurger({ overhypeIds: [m.id] });
    const after = await page(m.slug);
    assert.equal(after.status, 404, "after the purge, the neutral answer");
  });

  it("a takedown says removed, and survives the purge and the maker's later account deletion", async () => {
    const m = await newOverhype();
    const res = await request(app(admin)).post("/api/admin/content/takedown").send({ kind: "overhype", key: m.slug, reason: "test" });
    assert.equal(res.status, 200);
    assert.equal((await page(m.slug)).body.code, "ITEM_REMOVED");
    await runContentPurger({ overhypeIds: [m.id] });
    const [row] = await db.select().from(overhypesTable).where(eq(overhypesTable.id, m.id));
    assert.equal(row, undefined, "the media and row are purged");
    // The account-deletion purge drops only records that are not removals.
    await dropOnPurge(db, "overhype", [m.id]);
    const after = await page(m.slug);
    assert.equal(after.status, 410);
    assert.equal(after.body.code, "ITEM_REMOVED");
    assert.equal(after.body.reason, null);
  });

  it("public, then under review, then removed: keeps its public evidence and gives the one public reason", async () => {
    const m = await newOverhype();
    const reportId = await openReport(m.id, "copyright");
    await placeRestriction(db, { kind: "overhype", key: m.id, cause: "report", reportId });
    const review = await page(m.slug);
    assert.equal(review.status, 410);
    assert.equal(review.body.code, "ITEM_UNDER_REVIEW");

    // The decision commits before its mail is sent, so a mail this environment cannot send does not undo it.
    await upholdReport(reportId, admin, null).catch(() => undefined);
    const [closed] = await db.select({ resolution: contentReportsTable.resolution }).from(contentReportsTable).where(eq(contentReportsTable.id, reportId));
    assert.equal(closed?.resolution, "upheld");
    const removed = await page(m.slug);
    assert.equal(removed.status, 410);
    assert.equal(removed.body.code, "ITEM_REMOVED");
    assert.equal(removed.body.reason, "copyright");
  });

  it("a dismissal clears the record only when nothing else still hides the item", async () => {
    const m = await newOverhype();
    const first = await openReport(m.id, "harassment");
    const second = await openReport(m.id, "spam");
    await placeRestriction(db, { kind: "overhype", key: m.id, cause: "report", reportId: first });
    await placeRestriction(db, { kind: "overhype", key: m.id, cause: "member_threshold", reportId: second });
    await dismissReport(first, admin, null);
    assert.equal((await page(m.slug)).body.code, "ITEM_UNDER_REVIEW", "another restriction still hides it");
    await dismissReport(second, admin, null);
    assert.equal((await page(m.slug)).status, 200, "nothing hides it: shown again, the record gone");
    assert.equal(await statusAnswer("overhype", m.slug), null);
  });

  it("an item never publicly available answers as one that never existed, throughout", async () => {
    const m = await newOverhype(false);
    const reportId = await openReport(m.id, "harassment");
    await placeRestriction(db, { kind: "overhype", key: m.id, cause: "report", reportId });
    assert.equal((await page(m.slug)).status, 404, "private, then restricted: no record");
    await upholdReport(reportId, admin, null);
    assert.equal((await page(m.slug)).status, 404, "removed after a decision: still no record, nothing revealed");
    assert.equal((await page(m.slug, null)).status, 404, "signed out too");

    // An Overhype restricted before it was ever seen (its admission check) is the same.
    const born = await newOverhype();
    await db.update(overhypesTable).set({ status: "quarantined" }).where(eq(overhypesTable.id, born.id));
    await placeRestriction(db, { kind: "overhype", key: born.id, cause: "same_photo" });
    assert.equal((await page(born.slug)).status, 404);
    assert.equal(await statusAnswer("overhype", born.slug), null);
  });

  it("a fact taken off the site says removed; one put back answers again; a never-approved fact is never answered", async () => {
    // Its own fact: the shared one stays live for the tests after it.
    const own = await insertLiveFact({ text: `${PREFIX}{NAME} retires ${randomUUID().slice(0, 6)}`, enrichment: buildPlaceholderFactEnrichment(), canonicalText: `${PREFIX}retires`, legacyAiImages: null }, buildPlaceholderGag());
    factIds.push(own!.id);
    const factId = own!.id;
    const pub = await request(app(stranger)).get(`/api/facts/${factId}`);
    assert.equal(pub.status, 200);
    await deactivateFact(factId, admin);
    const off = await request(app(stranger)).get(`/api/facts/${factId}`);
    assert.equal(off.status, 410);
    assert.equal(off.body.code, "ITEM_REMOVED");
    const back = await reactivateFact(factId, admin);
    if (back.kind === "done") assert.equal((await request(app(stranger)).get(`/api/facts/${factId}`)).status, 200);

    const [draft] = await db.insert(factsTable).values({ text: `${PREFIX}{NAME} drafts`, canonicalText: `${PREFIX}draft`, isActive: false } as never).returning({ id: factsTable.id });
    factIds.push(draft!.id);
    await placeRestriction(db, { kind: "fact", key: draft!.id, cause: "member_threshold" });
    assert.equal((await request(app(stranger)).get(`/api/facts/${draft!.id}`)).status, 404);
    assert.equal((await request(app(stranger)).get(`/api/facts/12abc`)).body.code, "BAD_ADDRESS");
  });

  it("a write that changed nothing leaves the record as it was (round 1, 4906331711)", async () => {
    const m = await newOverhype();
    assert.equal((await takeDownContent({ kind: "overhype", key: m.slug }, admin, "test")).status, "ok");
    assert.equal((await page(m.slug)).body.code, "ITEM_REMOVED");
    // A second takedown finds nothing to take down; it must not touch the removal's record.
    assert.equal((await takeDownContent({ kind: "overhype", key: m.slug }, admin, "again")).status, "not_found");
    // Nor may a maker's delete that changed no row.
    await db.transaction((tx) => withItemStatus(tx, "overhype", m.id, async () => [], { deletedBy: "maker", changed: (rows) => rows.length > 0 }));
    const after = await page(m.slug);
    assert.equal(after.body.code, "ITEM_REMOVED", "still a removal, so the purge keeps it");
  });

  it("a hold placed as an item is admitted never counts as public (round 1, admission)", async () => {
    const m = await newOverhype();
    await placeRestriction(db, { kind: "overhype", key: m.id, cause: "known_copy", atAdmission: true });
    assert.equal((await page(m.slug)).status, 404, "a stranger learns nothing");
    assert.equal(await statusAnswer("overhype", m.slug), null);
  });

  it("a fact pulled or held takes its public AI Images with it, and says so; private ones say nothing (round 1, 4906331726)", async () => {
    const f = await insertLiveFact({ text: `${PREFIX}{NAME} pulls ${randomUUID().slice(0, 6)}`, enrichment: buildPlaceholderFactEnrichment(), canonicalText: `${PREFIX}pulls`, legacyAiImages: null }, buildPlaceholderGag());
    factIds.push(f!.id);
    const pub = await newAiImage(f!.id);
    const priv = await newAiImage(f!.id, false);
    const ohPage = (slug: string) => request(app(stranger)).get(`/api/ai-images/${slug}`);
    assert.equal((await ohPage(pub.slug)).status, 200);

    // Held by a report: under review with its fact, never the fact's complaint as its reason.
    const hold = await placeRestriction(db, { kind: "fact", key: f!.id, cause: "member_threshold" });
    const held = await ohPage(pub.slug);
    assert.equal(held.status, 410);
    assert.equal(held.body.code, "ITEM_UNDER_REVIEW");
    assert.equal((await ohPage(priv.slug)).status, 404, "a private AI Image of a held fact answers as never existed");
    await db.update(contentRestrictionsTable).set({ liftedAt: new Date() }).where(eq(contentRestrictionsTable.id, hold));
    const { settleLifted } = await import("../lib/reports/restrictions.js");
    await settleLifted(db, [{ kind: "fact", key: String(f!.id) }]);
    assert.equal((await ohPage(pub.slug)).status, 200, "the hold lifted: shown again");

    // Pulled: removed, with no reason; put back: shown again.
    await deactivateFact(f!.id, admin);
    const pulled = await ohPage(pub.slug);
    assert.equal(pulled.status, 410);
    assert.equal(pulled.body.code, "ITEM_REMOVED");
    assert.equal(pulled.body.reason, null);
    assert.equal((await ohPage(priv.slug)).status, 404, "a private AI Image of a pulled fact answers as never existed");
    const back = await reactivateFact(f!.id, admin);
    if (back.kind === "done") assert.equal((await ohPage(pub.slug)).status, 200);
  });

  it("an AI Image's malformed address is answered as missing with its code", async () => {
    const res = await request(app(stranger)).get("/api/ai-images/bad-link");
    assert.equal(res.status, 404);
    assert.equal(res.body.code, "BAD_ADDRESS");
  });
});
});
