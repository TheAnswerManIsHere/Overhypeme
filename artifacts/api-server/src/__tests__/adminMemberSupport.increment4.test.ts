/**
 * @purpose Admin → Users as a support desk, increment 4 (plan docs/plans/PLAN_ADMIN_USERS_SUPPORT.md): the Content and safety tab's read — a member's pictures, uploads and Overhypes, where only a live item has an image address and every quarantined, child-safety-held, preserved, restricted, rejected, deleted or friend item is a state line with none (the plan's "the admin listing returns no image address for quarantined, restricted or preserved content"), and the admin image route refuses each of those and another member's item; picture attempts in progress or failed with their credit outcome; counts; reports about and by them, strikes, quarantine records and cases; and report decisions naming the member, so they reach History, with the purge keeping the report they belong to.
 * @subsystem legal-safety
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express, { type Express } from "express";
import request from "supertest";
import { eq, inArray, like, or, sql } from "drizzle-orm";

import { db } from "@workspace/db";
import {
  adminActionsTable,
  contentReportsTable,
  contentRestrictionsTable,
  copyrightNoticesTable,
  copyrightStrikesTable,
  creditLedgerTable,
  factsTable,
  imageGenerationRequestsTable,
  imagePromptAttemptsTable,
  overhypesTable,
  ncmecReportsTable,
  preservationClaimsTable,
  quarantinedOverhypesTable,
  uploadImageMetadataTable,
  userAiImagesTable,
  usersTable,
  type ContentReport,
} from "@workspace/db/schema";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, EMPTY_VISUAL_STRATEGY_OVERRIDE } from "@workspace/api-zod";

import { authMiddleware } from "../middlewares/authMiddleware.js";
import adminMemberSupportRouter from "../routes/adminMemberSupport.js";
import { createSession, type SessionData } from "../lib/auth.js";
import { itemIsLiveFor } from "../lib/adminMemberContent.js";
import { record } from "../lib/reports/common.js";
import { restrictCopy } from "../lib/reports/copyMatching.js";
import { scrubMemberActionsAtPurge } from "../lib/memberAudit.js";
import { liftOneRestriction } from "../lib/reports/actions.js";
import { traceIdOrLink } from "../lib/provenance/trace.js";
import { submitReport, type ReportSubmission } from "../lib/reports/intake.js";
import type { Request } from "express";
import { withCast } from "./helpers/gagCast.js";

const RUN = randomUUID().slice(0, 8);
const PREFIX = `tam4-${RUN}-`;
let n = 0;
const factIds: number[] = [];

function makeApp(): Express {
  const app = express();
  app.use(express.json());
  app.use(authMiddleware);
  app.use(adminMemberSupportRouter);
  return app;
}

async function member(values: Partial<typeof usersTable.$inferInsert> = {}): Promise<string> {
  const id = `${PREFIX}${n++}`;
  await db.insert(usersTable).values({ id, email: `${id}@test.local`, emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(), dateOfBirth: "1990-01-01", ...values } as typeof usersTable.$inferInsert);
  return id;
}

async function fact(): Promise<number> {
  const f = await insertLiveFact(
    { text: `{NAME} out-supports a help desk ${randomUUID().slice(0, 6)}`, enrichment: buildPlaceholderFactEnrichment() },
    withCast({ ...EMPTY_VISUAL_STRATEGY_OVERRIDE, coreSceneOverride: "{NAME} answers every ticket." }),
  );
  factIds.push(f.id);
  return f.id;
}

const slug = () => randomUUID().replace(/-/g, "").slice(0, 12);
const past = () => new Date(Date.now() - 86_400_000);

async function aiImage(userId: string, factId: number, extra: Partial<typeof userAiImagesTable.$inferInsert> = {}): Promise<string> {
  const [r] = await db.insert(userAiImagesTable).values({ userId, factId, gender: "neutral", storagePath: `/objects/${PREFIX}${randomUUID()}.png`, imageType: "member_picture", permalinkSlug: slug(), ...extra } as never).returning({ id: userAiImagesTable.id });
  return String(r!.id);
}

async function overhype(userId: string, factId: number, extra: Partial<typeof overhypesTable.$inferInsert> = {}): Promise<string> {
  const s = slug();
  const [r] = await db.insert(overhypesTable).values({ factId, createdById: userId, templateId: "classic", imageUrl: `/api/overhypes/${s}/image`, permalinkSlug: s, isPublic: true, ...extra } as never).returning({ id: overhypesTable.id });
  return String(r!.id);
}

async function upload(userId: string, extra: Partial<typeof uploadImageMetadataTable.$inferInsert> = {}): Promise<string> {
  const objectPath = `/objects/uploads/${PREFIX}${randomUUID()}.jpg`;
  await db.insert(uploadImageMetadataTable).values({ objectPath, width: 800, height: 800, fileSizeBytes: 1000, userId, ...extra } as never);
  return objectPath;
}

async function report(kind: ContentReport["targetKind"], key: string, ownerId: string | null, extra: Partial<typeof contentReportsTable.$inferInsert> = {}): Promise<ContentReport> {
  const [r] = await db.insert(contentReportsTable).values({
    targetKind: kind, targetKey: key, targetSnapshot: ownerId ? { ownerId } : {}, category: "spam", intimate: false, intake: "member", ...extra,
  } as never).returning();
  return r!;
}

async function attempt(userId: string, factId: number, extra: Partial<typeof imagePromptAttemptsTable.$inferInsert> = {}): Promise<number> {
  const [row] = await db.insert(imagePromptAttemptsTable).values({
    factId, userId, generationMode: "t2i", subjectRenderMode: "human_subject_i2i", targetEngine: "test",
    sourceImageAnalysis: {}, identityPolicy: {}, renderControls: {}, factEnrichmentSnapshot: {}, archetypeStrategyVersion: "test",
    memberRequestId: randomUUID(), memberRequestFingerprint: "x", ...extra,
  } as never).returning({ id: imagePromptAttemptsTable.id });
  return Number(row!.id);
}

let app: Express;
let adminSid: string;
let adminId: string;
const asAdmin = (req: request.Test) => req.set("authorization", `Bearer ${adminSid}`);
const reportIds: number[] = [];

// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("adminMemberSupport.increment4", () => {
before(async () => {
  app = makeApp();
  adminId = await member({ isAdmin: true, displayName: `Admin ${RUN}` });
  adminSid = await createSession({ user: { id: adminId } as unknown as SessionData["user"], access_token: "t" }, adminId);
});

after(async () => {
  const users = (await db.select({ id: usersTable.id }).from(usersTable).where(like(usersTable.id, `${PREFIX}%`))).map((r) => r.id);
  for (const id of users) await db.delete(adminActionsTable).where(or(eq(adminActionsTable.subjectMemberId, id), eq(adminActionsTable.actorId, id)));
  const reports = (await db.select({ id: contentReportsTable.id }).from(contentReportsTable).where(or(
    like(contentReportsTable.targetKey, `%${PREFIX}%`), inArray(contentReportsTable.id, reportIds.length ? reportIds : [-1]),
  ))).map((r) => r.id);
  if (reports.length) {
    // Entries about these reports that name no member of this run (an owner with no account).
    await db.delete(adminActionsTable).where(sql`(${adminActionsTable.detail}->>'reportId')::bigint IN (${sql.join(reports.map((r) => sql`${r}`), sql`, `)})`);
    await db.delete(copyrightStrikesTable).where(inArray(copyrightStrikesTable.noticeId, (await db.select({ id: copyrightNoticesTable.id }).from(copyrightNoticesTable).where(inArray(copyrightNoticesTable.reportId, reports))).map((r) => r.id).concat(-1)));
    await db.delete(copyrightNoticesTable).where(inArray(copyrightNoticesTable.reportId, reports));
    await db.delete(preservationClaimsTable).where(inArray(preservationClaimsTable.reportId, reports));
    await db.delete(contentRestrictionsTable).where(inArray(contentRestrictionsTable.reportId, reports));
    await db.delete(contentReportsTable).where(inArray(contentReportsTable.id, reports));
  }
  await db.delete(contentRestrictionsTable).where(like(contentRestrictionsTable.targetKey, `%${PREFIX}%`));
  if (users.length) {
    await db.delete(ncmecReportsTable).where(inArray(ncmecReportsTable.userId, users));
    await db.delete(quarantinedOverhypesTable).where(inArray(quarantinedOverhypesTable.userId, users));
    // credit_ledger is append-only; its rows go with their member by the cascade.
    const attemptIds = (await db.select({ id: imagePromptAttemptsTable.id }).from(imagePromptAttemptsTable).where(inArray(imagePromptAttemptsTable.userId, users))).map((r) => Number(r.id));
    if (attemptIds.length) await db.delete(imageGenerationRequestsTable).where(inArray(imageGenerationRequestsTable.attemptId, attemptIds));
    await db.delete(imagePromptAttemptsTable).where(inArray(imagePromptAttemptsTable.userId, users));
    await db.delete(overhypesTable).where(inArray(overhypesTable.createdById, users));
    await db.delete(userAiImagesTable).where(inArray(userAiImagesTable.userId, users));
    await db.delete(uploadImageMetadataTable).where(inArray(uploadImageMetadataTable.userId, users));
  }
  await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`));
  if (factIds.length) await db.delete(factsTable).where(inArray(factsTable.id, factIds));
});

describe("Content and safety: the image boundary", () => {
  it("only a live item carries an image address; every other state is a line without one", async () => {
    const id = await member();
    const other = await member();
    const f = await fact();

    const live = await aiImage(id, f);
    const deleted = await aiImage(id, f, { deletedAt: past(), purgeAfter: new Date(Date.now() + 86_400_000) });
    const restricted = await aiImage(id, f);
    await db.insert(contentRestrictionsTable).values({ targetKind: "ai_image", targetKey: restricted, cause: "member_threshold" });
    const held = await aiImage(id, f);
    await db.insert(contentRestrictionsTable).values({ targetKind: "ai_image", targetKey: held, cause: "child_safety" });
    const preserved = await aiImage(id, f);
    const pr = await report("ai_image", preserved, id);
    await db.insert(preservationClaimsTable).values({ targetKind: "ai_image", targetKey: preserved, reportId: pr.id, kind: "copy" } as never);
    await aiImage(other, f); // another member's: never listed

    const liveOverhype = await overhype(id, f);
    const quarantinedOverhype = await overhype(id, f, { status: "quarantined" });
    const rejectedOverhype = await overhype(id, f, { status: "rejected" });

    const liveUpload = await upload(id);
    const matchedUpload = await upload(id, { arachnidMatchType: "exact", arachnidClassification: "csam" });
    const friendUpload = await upload(id, { purpose: "friend", friendDeadline: new Date(Date.now() + 3_600_000) } as never);

    const res = await asAdmin(request(app).get(`/admin/users/${id}/content`));
    assert.equal(res.status, 200, res.text);
    const byKey = (list: Array<{ key: string; state: string; imageUrl: string | null; reportId: number | null }>) => new Map(list.map((i) => [i.key, i]));

    const pictures = byKey(res.body.pictures.rows);
    assert.equal(res.body.pictures.total, 5, "only their own pictures");
    assert.equal(pictures.get(live)?.state, "live");
    assert.equal(pictures.get(live)?.imageUrl, `/api/admin/users/${encodeURIComponent(id)}/content/image?kind=ai_image&key=${live}`);
    for (const [key, state] of [[deleted, "deleted"], [restricted, "restricted"], [held, "child_safety"], [preserved, "preserved"]] as const) {
      assert.equal(pictures.get(key)?.state, state, `${state} reads as such`);
      assert.equal(pictures.get(key)?.imageUrl, null, `${state} has no image address`);
    }
    assert.equal(pictures.get(preserved)?.reportId, pr.id, "a preserved item names the report holding it");

    const overhypes = byKey(res.body.overhypes.rows);
    assert.ok(overhypes.get(liveOverhype)?.imageUrl, "a live Overhype has its admin address");
    assert.deepEqual([overhypes.get(quarantinedOverhype)?.state, overhypes.get(quarantinedOverhype)?.imageUrl], ["quarantined", null]);
    assert.deepEqual([overhypes.get(rejectedOverhype)?.state, overhypes.get(rejectedOverhype)?.imageUrl], ["rejected", null]);

    const uploads = byKey(res.body.uploads.rows);
    assert.ok(uploads.get(liveUpload)?.imageUrl);
    assert.deepEqual([uploads.get(matchedUpload)?.state, uploads.get(matchedUpload)?.imageUrl], ["quarantined", null]);
    assert.deepEqual([uploads.get(friendUpload)?.state, uploads.get(friendUpload)?.imageUrl], ["friend", null]);

    // Nothing in the whole read carries an image address outside the admin route.
    const addresses = JSON.stringify(res.body).match(/"imageUrl":"[^"]+"/g) ?? [];
    assert.equal(addresses.length, 3);
    assert.ok(addresses.every((a) => a.includes("/api/admin/users/")));

    // The image route's own test agrees with the listing, item by item.
    assert.equal(await itemIsLiveFor(id, "ai_image", live), true);
    for (const key of [deleted, restricted, held, preserved]) assert.equal(await itemIsLiveFor(id, "ai_image", key), false);
    assert.equal(await itemIsLiveFor(id, "overhype", quarantinedOverhype), false);
    assert.equal(await itemIsLiveFor(id, "photo", matchedUpload), false);
    assert.equal(await itemIsLiveFor(other, "ai_image", live), false, "another member's id never reaches this member's item");
  });

  it("the image route refuses a held item, another member's item and an unknown kind before reading any file", async () => {
    const id = await member();
    const other = await member();
    const f = await fact();
    const restricted = await aiImage(id, f);
    await db.insert(contentRestrictionsTable).values({ targetKind: "ai_image", targetKey: restricted, cause: "report" });
    const live = await aiImage(id, f);
    for (const url of [
      `/admin/users/${id}/content/image?kind=ai_image&key=${restricted}`,
      `/admin/users/${other}/content/image?kind=ai_image&key=${live}`,
      `/admin/users/${id}/content/image?kind=fact&key=${live}`,
      `/admin/users/${id}/content/image?kind=ai_image`,
    ]) {
      const res = await asAdmin(request(app).get(url));
      assert.equal(res.status, 404, url);
      assert.equal(res.headers["cache-control"], "private, no-store");
    }
    const signedOut = await request(app).get(`/admin/users/${id}/content/image?kind=ai_image&key=${live}`);
    assert.ok(signedOut.status === 401 || signedOut.status === 403, `signed out: ${signedOut.status}`);
  });
});

describe("Content and safety: attempts, counts and safety records", () => {
  it("lists attempts in progress or failed with their credit outcome, and never a delivered one", async () => {
    const id = await member();
    const f = await fact();
    const inProgress = await attempt(id, f);
    const failedReturned = await attempt(id, f, { error: "engine down", errorCode: "engine_error" });
    const failedKept = await attempt(id, f, { error: "blocked", errorCode: "safety_block" });
    const delivered = await attempt(id, f);
    await aiImage(id, f, { attemptId: delivered } as never);
    const [lot] = await db.insert(creditLedgerTable).values({ userId: id, kind: "admin_grant", credits: 5, ref: `${PREFIX}${randomUUID()}`, note: "t", actorLabel: "t" }).returning({ id: creditLedgerTable.id });
    for (const a of [failedReturned, failedKept, inProgress]) await db.insert(creditLedgerTable).values({ userId: id, kind: "picture_spend", credits: -1, ref: `picture:${a}`, lotId: lot!.id });
    await db.insert(creditLedgerTable).values({ userId: id, kind: "picture_return", credits: 1, ref: `picture:${failedReturned}`, lotId: lot!.id });

    const res = await asAdmin(request(app).get(`/admin/users/${id}/lists/attempts`));
    assert.equal(res.status, 200, res.text);
    const byId = new Map((res.body.rows as Array<{ id: number; status: string; credit: string }>).map((a) => [a.id, a]));
    assert.equal(res.body.total, 3);
    assert.ok(!byId.has(delivered), "a delivered attempt is a picture, not an attempt");
    assert.deepEqual([byId.get(inProgress)?.status, byId.get(inProgress)?.credit], ["in_progress", "spent"]);
    assert.deepEqual([byId.get(failedReturned)?.status, byId.get(failedReturned)?.credit], ["failed", "returned"]);
    assert.deepEqual([byId.get(failedKept)?.status, byId.get(failedKept)?.credit], ["failed", "spent"]);
  });

  it("finds reports about their content and by them, strikes, quarantine records and cases, and pages each", async () => {
    const id = await member();
    const reporter = await member();
    const f = await fact();
    const m = await overhype(id, f);
    const about = await report("overhype", m, id);
    const by = await report("overhype", `${PREFIX}other`, null, { reporterUserId: id } as never);
    await report("overhype", `${PREFIX}x`, reporter); // someone else's
    const notice = await report("overhype", m, id, { category: "copyright", intake: "legal" } as never);
    const [cn] = await db.insert(copyrightNoticesTable).values({ reportId: notice.id, receivedAt: new Date(), channel: "email" } as never).returning({ id: copyrightNoticesTable.id });
    await db.insert(copyrightStrikesTable).values({ noticeId: cn!.id, userId: id });
    const [q] = await db.insert(quarantinedOverhypesTable).values({ userId: id, evidenceObjectPath: `restricted/quarantine/${PREFIX}.png`, source: "arachnid" } as never).returning({ id: quarantinedOverhypesTable.id });
    const [c] = await db.insert(ncmecReportsTable).values({ userId: id, matchSource: "arachnid", evidenceUri: `restricted/quarantine/${PREFIX}.png`, quarantineId: q!.id } as never).returning({ id: ncmecReportsTable.id });

    const res = await asAdmin(request(app).get(`/admin/users/${id}/content`));
    assert.equal(res.status, 200, res.text);
    assert.deepEqual((res.body.reportsAbout.rows as Array<{ id: number }>).map((r) => r.id).sort(), [about.id, notice.id].sort());
    assert.deepEqual((res.body.reportsBy.rows as Array<{ id: number }>).map((r) => r.id), [by.id]);
    assert.deepEqual(res.body.strikes.rows.map((s: { reportId: number; voidedAt: string | null }) => [s.reportId, s.voidedAt]), [[notice.id, null]]);
    assert.deepEqual(res.body.quarantines.rows.map((r: { id: number; caseId: number | null }) => [r.id, r.caseId]), [[Number(q!.id), Number(c!.id)]]);
    assert.deepEqual(res.body.cases.rows.map((r: { id: number; status: string }) => [r.id, r.status]), [[Number(c!.id), "pending"]]);
    assert.equal(JSON.stringify(res.body).includes("restricted/quarantine"), false, "never the evidence's address");

    const page = await asAdmin(request(app).get(`/admin/users/${id}/lists/reports-about?offset=1&limit=1`));
    assert.equal(page.status, 200);
    assert.deepEqual([page.body.rows.length, page.body.total], [1, 2]);
  });

  it("counts what they have made and done", async () => {
    const id = await member();
    const res = await asAdmin(request(app).get(`/admin/users/${id}/content`));
    assert.equal(res.status, 200, res.text);
    assert.deepEqual(res.body.counts, { submissionsPending: 0, submissionsRejected: 0, facts: 0, comments: 0, reactions: 0, shares: 0, someonePermissions: 0 });
  });

  it("answers 404 for no member", async () => {
    const res = await asAdmin(request(app).get(`/admin/users/${PREFIX}nobody/content`));
    assert.equal(res.status, 404);
  });
});

describe("report decisions about a member's content reach their History", () => {
  it("names the item's owner, else the owner the report recorded, else no one", async () => {
    const id = await member();
    const f = await fact();
    const m = await overhype(id, f);
    const aboutLive = await report("overhype", m, id);
    const aboutGone = await report("overhype", `${PREFIX}gone`, id); // the item is gone; the snapshot names them
    const unowned = await report("overhype", `${PREFIX}nobody`, `${PREFIX}never-a-member`);
    reportIds.push(aboutLive.id, aboutGone.id, unowned.id);
    await db.transaction(async (tx) => {
      await record(tx, adminId, "report_upheld", aboutLive, { note: "kept" });
      await record(tx, adminId, "report_dismissed", aboutGone);
      await record(tx, adminId, "report_dismissed", unowned);
    });
    const rows = await db.select().from(adminActionsTable).where(inArray(adminActionsTable.action, ["report_upheld", "report_dismissed"]));
    const forReport = (rid: number) => rows.find((r) => (r.detail as { reportId?: number }).reportId === rid);
    assert.equal(forReport(aboutLive.id)?.subjectMemberId, id);
    assert.equal(forReport(aboutGone.id)?.subjectMemberId, id);
    assert.equal(forReport(unowned.id)?.subjectMemberId, null, "an owner with no account leaves it unnamed, and the decision stands");

    const history = await asAdmin(request(app).get(`/admin/users/${id}/lists/history`));
    assert.equal(history.status, 200, history.text);
    assert.ok((history.body.rows as Array<{ action: string }>).some((e) => e.action === "report_upheld"), "the decision is in their History");
  });

  it("a known copy restricted by the system names the copy's owner", async () => {
    const id = await member();
    const f = await fact();
    const copy = await aiImage(id, f);
    const original = await report("ai_image", `${PREFIX}original`, null);
    reportIds.push(original.id);
    await db.transaction((tx) => restrictCopy(tx, original.id, "ai_image", copy));
    const [row] = await db.select().from(adminActionsTable).where(eq(adminActionsTable.subjectMemberId, id));
    assert.equal(row?.action, "known_copy_restricted");
  });

  it("the purge scrub keeps the report a decision belongs to, and nothing personal", async () => {
    const id = await member();
    const r = await report("overhype", `${PREFIX}purged`, id);
    reportIds.push(r.id);
    await db.transaction((tx) => record(tx, adminId, "report_upheld", r, { note: "personal words" }));
    await db.transaction((tx) => scrubMemberActionsAtPurge(tx, id));
    const [row] = await db.select().from(adminActionsTable).where(eq(adminActionsTable.action, "report_upheld")).then((rs) => rs.filter((x) => (x.detail as { reportId?: number }).reportId === r.id));
    assert.equal(row?.subjectMemberId, null);
    assert.deepEqual(row?.detail, { fields: [], memberPurged: true, reportId: r.id });
  });
});

describe("an unfinished attempt's trace link (Codex round 1, 4814107045)", () => {
  it("shows a failed or pending attempt's own record and its requests, and never calls it pre-tracing", async () => {
    const id = await member();
    const f = await fact();
    const failed = await attempt(id, f, { error: "engine down", errorCode: "engine_error" });
    await db.insert(imageGenerationRequestsTable).values({
      producer: "product_render", endpointId: "fal-ai/test", request: { prompt: "x" }, actorKind: "member", attemptId: failed, vendorStatus: "FAILED",
    } as never);
    const pending = await attempt(id, f);
    const drawn = await attempt(id, f, { generatedImageObjectPath: `/objects/${PREFIX}drawn.png` } as never);

    const t = await traceIdOrLink(`/api/admin/eval/attempts/${failed}/image`);
    assert.equal(t.matches.length, 0);
    assert.deepEqual([t.attempt?.status, t.attempt?.errorCode, t.attempt?.requests.map((r) => r.vendorStatus)], ["failed", "engine_error", ["FAILED"]]);
    assert.match(t.note ?? "", /failed before a picture was made/);

    const p = await traceIdOrLink(`/api/admin/eval/attempts/${pending}/image`);
    assert.deepEqual([p.attempt?.status, p.attempt?.requests.length], ["in_progress", 0]);
    assert.match(p.note ?? "", /has not made a picture yet/);

    const d = await traceIdOrLink(`/api/admin/eval/attempts/${drawn}/image`);
    assert.equal(d.attempt, null, "an attempt that made a picture is not unfinished");
    assert.match(d.note ?? "", /before image tracing/);
  });
});

describe("a lifted restriction names the member (Codex round 1, 4814107050)", () => {
  it("names the report's recorded owner once the item is gone, and never puts a copy's lift on the original's owner", async () => {
    const owner = await member();
    const other = await member();
    const f = await fact();
    // The reported item, purged after its report kept a copy; the account remains.
    const gone = await overhype(owner, f);
    const r = await report("overhype", gone, owner);
    reportIds.push(r.id);
    const [own] = await db.insert(contentRestrictionsTable).values({ targetKind: "overhype", targetKey: gone, cause: "report", reportId: r.id }).returning({ id: contentRestrictionsTable.id });
    // A known copy of it, also gone, held under the same report.
    const copy = await overhype(other, f);
    const [ofCopy] = await db.insert(contentRestrictionsTable).values({ targetKind: "overhype", targetKey: copy, cause: "known_copy", reportId: r.id }).returning({ id: contentRestrictionsTable.id });
    await db.delete(overhypesTable).where(inArray(overhypesTable.id, [Number(gone), Number(copy)]));

    await liftOneRestriction(own!.id, adminId, "lifted in a test");
    await liftOneRestriction(ofCopy!.id, adminId, "lifted in a test");
    const lifts = await db.select().from(adminActionsTable).where(eq(adminActionsTable.action, "restriction_lifted"));
    const forRestriction = (rid: number) => lifts.find((a) => (a.detail as { restrictionId?: number }).restrictionId === rid);
    assert.equal(forRestriction(own!.id)?.subjectMemberId, owner, "the report's own item: its recorded owner");
    assert.equal(forRestriction(ofCopy!.id)?.subjectMemberId, null, "a copy is never attributed to the original's owner");
  });
});

describe("reports they made include legal ones made signed in (Codex round 2, 4818914135)", () => {
  it("lists a legal report made signed in, and never one made signed out or as someone else", async () => {
    const id = await member();
    const someoneElse = await member();
    const owner = await member();
    const f = await fact();
    const target = await overhype(owner, f);
    const [m] = await db.select({ slug: overhypesTable.permalinkSlug }).from(overhypesTable).where(eq(overhypesTable.id, Number(target)));
    const asReq = (userId: string | null) => ({ user: userId ? { id: userId, isRealAdmin: false } : undefined }) as unknown as Request;
    const legal = (reporterUserId: string | null): ReportSubmission => ({
      kind: "overhype", key: m!.slug!, category: "about_me", intimate: false, details: null, form: { relationship: "me" },
      intake: "legal", reporterUserId, reporterName: "R", reporterEmail: `${PREFIX}r@test.local`, addressHash: `addr-${randomUUID()}`, networkHash: null,
    });
    for (const by of [id, null, someoneElse]) await submitReport(legal(by), asReq(by));
    const mine = await db.select({ id: contentReportsTable.id, reporterUserId: contentReportsTable.reporterUserId }).from(contentReportsTable)
      .where(sql`${contentReportsTable.form}->>'signedInAs' = ${id}`);
    assert.equal(mine.length, 1, "intake recorded the signed-in report");
    assert.equal(mine[0]!.reporterUserId, null, "legal intake keeps the column empty");
    reportIds.push(...(await db.select({ id: contentReportsTable.id }).from(contentReportsTable).where(eq(contentReportsTable.targetKey, target))).map((r) => r.id));

    const res = await asAdmin(request(app).get(`/admin/users/${id}/content`));
    assert.equal(res.status, 200, res.text);
    assert.deepEqual((res.body.reportsBy.rows as Array<{ id: number }>).map((r) => r.id), [mine[0]!.id]);
    const page = await asAdmin(request(app).get(`/admin/users/${id}/lists/reports-by`));
    assert.deepEqual([page.body.total, page.body.rows.length], [1, 1]);
  });
});
});
