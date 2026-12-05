/**
 * Engine cleanup of a member's photo (plan docs/plans/PLAN_FRIEND_PHOTO_PROTECTIONS.md,
 * increment 3, product intent 8; Issue #1365; lib/vendorCleanup.ts) and
 * migration 0215's backfill. No test reaches fal: every vendor call goes
 * through the module's seam.
 */
import { describe, it, after, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { eq, inArray, sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { imageGenerationRequestsTable, imagePromptAttemptsTable, uploadImageMetadataTable, vendorFileCleanupsTable } from "@workspace/db/schema";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, buildPlaceholderGag } from "@workspace/api-zod";
import {
  __setBeforeRequestCloseForTest, __setVendorCleanupCallsForTest, __setVendorUploadStepsForTest, cleanVendorCopyNow,
  linkVendorCopyToAttempt, MEMBER_COPY_HOLD_MS, recordVendorCopy, releaseVendorCopiesForAccount,
  releaseVendorCopiesForUploads, runVendorCleanup, uploadRecordedCopy, vendorCleanupCounts,
} from "../lib/vendorCleanup.js";
import { runProvenanceRetentionPurge } from "../jobs/provenanceRetentionPurger.js";
import { MEMBER_REFERENCE_UPLOAD_LIFECYCLE } from "../lib/falRetention.js";
import { PICTURE_DEADLINE_MS } from "../lib/memberPictures/deadline.js";

const here = dirname(fileURLToPath(import.meta.url));
const RUN = randomUUID().slice(0, 8);
const urls: string[] = [];
const requestIds: number[] = [];
const attemptIds: number[] = [];
const factIds: number[] = [];
const uploadPaths: string[] = [];

const url = (tag: string) => { const u = `https://v3.fal.media/files/t-${RUN}/${tag}-${randomUUID()}.jpg`; urls.push(u); return u; };

after(async () => {
  if (urls.length) await db.delete(vendorFileCleanupsTable).where(inArray(vendorFileCleanupsTable.fileUrl, urls));
  if (requestIds.length) await db.delete(imageGenerationRequestsTable).where(inArray(imageGenerationRequestsTable.id, requestIds));
  if (uploadPaths.length) await db.delete(uploadImageMetadataTable).where(inArray(uploadImageMetadataTable.objectPath, uploadPaths));
  if (attemptIds.length) await db.delete(imagePromptAttemptsTable).where(inArray(imagePromptAttemptsTable.id, attemptIds));
  if (factIds.length) await db.execute(sql`DELETE FROM facts WHERE id IN (${sql.join(factIds.map((i) => sql`${i}`), sql`, `)})`);
});

let factId: number | null = null;
async function fact(): Promise<number> {
  if (factId) return factId;
  const f = await insertLiveFact({ text: `{NAME} cleans up ${RUN}.`, canonicalText: `{NAME} cleans up ${RUN}.`, enrichment: buildPlaceholderFactEnrichment() }, buildPlaceholderGag());
  factIds.push(f.id);
  factId = f.id;
  return f.id;
}

/** A member's picture in one of three states: still being drawn, delivered, or failed. */
async function attempt(state: "drawing" | "delivered" | "failed" | "expired", extra: Record<string, unknown> = {}): Promise<number> {
  const [row] = await db.insert(imagePromptAttemptsTable).values({
    factId: await fact(), generationMode: "i2i", subjectRenderMode: "photo", targetEngine: "nano-banana-2-1-edit",
    sourceImageAnalysis: {}, identityPolicy: {}, renderControls: {}, factEnrichmentSnapshot: {}, archetypeStrategyVersion: "t",
    memberRequestId: `t-${randomUUID()}`,
    generatedImageObjectPath: state === "delivered" ? `/objects/t-${RUN}/${randomUUID()}.png` : null,
    error: state === "failed" ? "the picture failed" : null,
    createdAt: state === "expired" ? new Date(Date.now() - PICTURE_DEADLINE_MS - 60_000) : new Date(),
    ...extra,
  } as never).returning({ id: imagePromptAttemptsTable.id });
  attemptIds.push(row!.id);
  return row!.id;
}

async function request(over: Partial<typeof imageGenerationRequestsTable.$inferInsert>): Promise<number> {
  const [row] = await db.insert(imageGenerationRequestsTable).values({
    producer: "product_render", engineId: "nano-banana-2-1-edit", endpointId: "fal-ai/test-edit",
    request: { prompt: `t ${randomUUID()}` }, actorKind: "member", vendorCleanup: "pending", ...over,
  }).returning({ id: imageGenerationRequestsTable.id });
  requestIds.push(row!.id);
  return row!.id;
}

const fileRow = async (u: string) => (await db.select().from(vendorFileCleanupsTable).where(eq(vendorFileCleanupsTable.fileUrl, u)))[0];
const requestRow = async (id: number) => (await db.select().from(imageGenerationRequestsTable).where(eq(imageGenerationRequestsTable.id, id)))[0]!;

interface Fake { deletedFiles: string[]; deletedRequests: string[]; failFile: Set<string>; requestAnswer: Map<string, "deleted" | "gone" | Error>; statuses: Map<string, string> }
let fake: Fake;
beforeEach(() => {
  fake = { deletedFiles: [], deletedRequests: [], failFile: new Set(), requestAnswer: new Map(), statuses: new Map() };
  __setVendorCleanupCallsForTest({
    deleteFile: async (u) => { if (fake.failFile.has(u)) throw new Error("fal refused the delete: 500"); fake.deletedFiles.push(u); },
    deletePayloads: async (id) => {
      const a = fake.requestAnswer.get(id) ?? "deleted";
      if (a instanceof Error) throw a;
      fake.deletedRequests.push(id);
      return a;
    },
    status: async (_e, id) => fake.statuses.get(id) ?? "COMPLETED",
  });
});
afterEach(() => { __setVendorCleanupCallsForTest(null); __setVendorUploadStepsForTest(null); __setBeforeRequestCloseForTest(null); });

/**
 * The sweep never deletes a copy in its first 10 minutes (an upload may still
 * be sending). Tests about what is due age this file's rows past that first.
 */
async function sweep() {
  await db.execute(sql`UPDATE vendor_file_cleanups SET created_at = now() - interval '11 minutes' WHERE file_url LIKE ${`%/t-${RUN}/%`} AND created_at > now() - interval '11 minutes'`);
  return runVendorCleanup();
}

/** Only this file's rows: other suites share the database, so a run is judged by what happened to ours. */
const ours = (list: string[]) => list.filter((u) => u.includes(`t-${RUN}`));

describe("no copy exists at the engine without a record (intent 8)", () => {
  it("the record is written after fal names the address and before the photo's bytes are sent", async () => {
    const u = url("ordered");
    const seen: string[] = [];
    __setVendorUploadStepsForTest({
      initiate: async (_ct, seconds) => {
        seen.push(`initiate ${seconds}`);
        return { uploadUrl: "https://upload.test/put", fileUrl: u };
      },
      put: async () => { seen.push(`put recorded=${!!(await fileRow(u))}`); },
    });
    const got = await uploadRecordedCopy(new Uint8Array([1]), "image/jpeg", MEMBER_REFERENCE_UPLOAD_LIFECYCLE.expiresIn,
      { kind: "member_photo", userId: "u-1", uploadObjectPath: "/objects/uploads/x", holdMs: MEMBER_COPY_HOLD_MS }, null);
    assert.equal(got, u);
    assert.deepEqual(seen, [`initiate ${3 * 24 * 60 * 60}`, "put recorded=true"]);
    const row = await fileRow(u);
    assert.equal(row?.kind, "member_photo");
    assert.equal(row?.uploadObjectPath, "/objects/uploads/x");
  });

  it("a send that fails after the record leaves the record, which the cleanup then deletes", async () => {
    const u = url("crash");
    __setVendorUploadStepsForTest({
      initiate: async () => ({ uploadUrl: "https://upload.test/put", fileUrl: u }),
      put: async () => { throw new Error("connection reset"); },
    });
    await assert.rejects(uploadRecordedCopy(new Uint8Array([1]), "image/jpeg", 60, { kind: "member_photo", userId: null, uploadObjectPath: null, holdMs: 0 }, null), /connection reset/);
    assert.ok(await fileRow(u), "recorded before the bytes");
    await sweep();
    assert.ok(fake.deletedFiles.includes(u));
    assert.ok((await fileRow(u))?.cleanedAt);
  });

  it("Me and pet copies are on the short lifetime now, the same as a friend's", () => {
    assert.equal(MEMBER_REFERENCE_UPLOAD_LIFECYCLE.expiresIn, 3 * 24 * 60 * 60);
  });
});

describe("a copy goes once its use ends, and not before", () => {
  it("unlinked: kept through its hold, deleted after it", async () => {
    const held = url("held");
    const due = url("due");
    await recordVendorCopy(held, { kind: "member_photo", userId: null, uploadObjectPath: null, holdMs: 60 * 60_000 });
    await recordVendorCopy(due, { kind: "member_photo", userId: null, uploadObjectPath: null, holdMs: 0 });
    await sweep();
    assert.ok(!fake.deletedFiles.includes(held));
    assert.ok(fake.deletedFiles.includes(due));
  });

  it("linked to a picture: kept while it is drawn even past its hold; deleted once delivered, failed, gone or past the deadline", async () => {
    const drawing = await attempt("drawing");
    const cases: Array<[string, number | null, boolean]> = [
      ["drawing", drawing, false],
      ["delivered", await attempt("delivered"), true],
      ["failed", await attempt("failed"), true],
      ["expired", await attempt("expired"), true],
      ["gone", 9_000_000_000 + Math.floor(Math.random() * 1e6), true],
    ];
    const made: Array<[string, string, boolean]> = [];
    for (const [name, attemptId, goes] of cases) {
      const u = url(`linked-${name}`);
      await recordVendorCopy(u, { kind: "member_photo", userId: null, uploadObjectPath: null, holdMs: 0 });
      await linkVendorCopyToAttempt(u, attemptId!);
      made.push([name, u, goes]);
    }
    await sweep();
    for (const [name, u, goes] of made) assert.equal(fake.deletedFiles.includes(u), goes, name);
  });

  it("a linked copy is deleted as soon as its picture is delivered, before its hold runs out", async () => {
    const id = await attempt("delivered");
    const u = url("early");
    await recordVendorCopy(u, { kind: "member_photo", userId: null, uploadObjectPath: null, holdMs: 60 * 60_000 });
    await linkVendorCopyToAttempt(u, id);
    await sweep();
    assert.ok(fake.deletedFiles.includes(u));
  });

  it("a failed delete is kept with its error, not retried inside the lease, and never marked done", async () => {
    const u = url("failing");
    await recordVendorCopy(u, { kind: "member_photo", userId: null, uploadObjectPath: null, holdMs: 0 });
    fake.failFile.add(u);
    await sweep();
    let row = await fileRow(u);
    assert.equal(row?.cleanedAt, null);
    assert.match(row?.lastError ?? "", /500/);
    assert.equal(row?.attempts, 1);
    await sweep();
    assert.equal((await fileRow(u))?.attempts, 1, "not tried again inside the lease");
    fake.failFile.delete(u);
    await db.update(vendorFileCleanupsTable).set({ lastAttemptAt: new Date(Date.now() - 11 * 60_000) }).where(eq(vendorFileCleanupsTable.fileUrl, u));
    await sweep();
    row = await fileRow(u);
    assert.ok(row?.cleanedAt);
    assert.equal(row?.lastError, null);
  });

  it("an account purge and a takedown make every outstanding copy of theirs due at once (Issue #1365, item 1)", async () => {
    const user = `u-${randomUUID()}`;
    const drawing = await attempt("drawing");
    const a = url("purge-a");
    const b = url("purge-b");
    const photo = `/objects/uploads/t-${RUN}-${randomUUID()}`;
    const c = url("takedown");
    const other = url("untouched");
    await recordVendorCopy(a, { kind: "friend_photo", userId: user, uploadObjectPath: null, holdMs: 24 * 60 * 60_000 });
    await recordVendorCopy(b, { kind: "member_photo", userId: user, uploadObjectPath: null, holdMs: 60 * 60_000 });
    await linkVendorCopyToAttempt(b, drawing);
    await recordVendorCopy(c, { kind: "member_photo", userId: "someone", uploadObjectPath: photo, holdMs: 60 * 60_000 });
    await recordVendorCopy(other, { kind: "member_photo", userId: "someone-else", uploadObjectPath: null, holdMs: 60 * 60_000 });
    assert.equal(await releaseVendorCopiesForAccount(db, user), 2);
    assert.equal(await releaseVendorCopiesForUploads(db, [photo]), 1);
    await sweep();
    assert.deepEqual(ours(fake.deletedFiles).filter((u) => [a, b, c, other].includes(u)).sort(), [a, b, c].sort());
  });

  it("a copy in its first minutes is never deleted by the sweep, even when due: its upload may still be sending", async () => {
    const u = url("young");
    await recordVendorCopy(u, { kind: "member_photo", userId: null, uploadObjectPath: null, holdMs: 0 });
    await runVendorCleanup();
    assert.ok(!fake.deletedFiles.includes(u));
    assert.equal((await fileRow(u))?.attempts, 0, "not even claimed");
    await sweep();
    assert.ok(fake.deletedFiles.includes(u));
  });

  it("a cleaned copy's record names no account, however it was written (PR #1639, round 1)", async () => {
    const swept = url("anon-swept");
    const now = url("anon-now");
    await recordVendorCopy(swept, { kind: "member_photo", userId: `gone-${randomUUID()}`, uploadObjectPath: null, holdMs: 0 });
    await sweep();
    assert.ok((await fileRow(swept))?.cleanedAt);
    assert.equal((await fileRow(swept))?.userId, null);
    await cleanVendorCopyNow(now, { kind: "friend_photo", userId: `gone-${randomUUID()}`, uploadObjectPath: null });
    assert.equal((await fileRow(now))?.userId, null);
  });

  it("cleaning a copy now records one from before this release first, and a failure leaves it outstanding", async () => {
    const u = url("now");
    fake.failFile.add(u);
    await assert.rejects(cleanVendorCopyNow(u, { kind: "friend_photo", userId: null, uploadObjectPath: null }));
    const row = await fileRow(u);
    assert.equal(row?.source, "backfill");
    assert.equal(row?.cleanedAt, null);
    fake.failFile.delete(u);
    await cleanVendorCopyNow(u, { kind: "friend_photo", userId: null, uploadObjectPath: null });
    assert.ok((await fileRow(u))?.cleanedAt);
  });
});

describe("a member's picture's request is deleted at fal once nothing of ours needs it", () => {
  it("held while its picture is drawn; a delivered, failed or gone picture's request is deleted", async () => {
    const vid = (n: string) => `v-${RUN}-${n}-${randomUUID()}`;
    const ids = { drawing: vid("drawing"), delivered: vid("delivered"), failedPicture: vid("failed-picture"), knownFailure: vid("known-failure") };
    const rDrawing = await request({ vendorRequestId: ids.drawing, vendorStatus: "COMPLETED", attemptId: await attempt("drawing") });
    const rDelivered = await request({ vendorRequestId: ids.delivered, vendorStatus: "COMPLETED", attemptId: await attempt("delivered") });
    const rFailedPicture = await request({ vendorRequestId: ids.failedPicture, vendorStatus: "COMPLETED", attemptId: await attempt("failed") });
    // A known failure is never collected again, so it goes even while its picture is still being drawn by another request.
    const rKnown = await request({ vendorRequestId: ids.knownFailure, vendorStatus: "FAILED", attemptId: await attempt("drawing") });
    await sweep();
    assert.ok(!fake.deletedRequests.includes(ids.drawing));
    assert.equal((await requestRow(rDrawing)).vendorCleanup, "pending");
    for (const id of [rDelivered, rFailedPicture, rKnown]) {
      const row = await requestRow(id);
      assert.equal(row.vendorCleanup, "cleaned", String(id));
      assert.ok(row.vendorCleanedAt);
    }
  });

  it("never sent, or lost and no longer drawn: closed with nothing asked of fal", async () => {
    const notSent = await request({ vendorStatus: "FAILED", attemptId: await attempt("drawing") });
    const paused = await request({ vendorStatus: "REFUSED", attemptId: await attempt("drawing") });
    const lost = await request({ vendorStatus: "LOST", attemptId: await attempt("failed") });
    const lostButDrawing = await request({ vendorStatus: null, attemptId: await attempt("drawing") });
    const before = fake.deletedRequests.length;
    await sweep();
    assert.equal(fake.deletedRequests.length, before);
    assert.equal((await requestRow(notSent)).vendorCleanup, "not_sent");
    assert.equal((await requestRow(paused)).vendorCleanup, "not_sent");
    assert.equal((await requestRow(lost)).vendorCleanup, "untraceable");
    assert.equal((await requestRow(lostButDrawing)).vendorCleanup, "pending", "a recovery may still find it");
  });

  it("a receipt saved after the request was closed untraceable: the next run takes it up and deletes it (PR #1639, round 2)", async () => {
    const id = await request({ vendorStatus: "LOST", attemptId: await attempt("failed") });
    await sweep();
    assert.equal((await requestRow(id)).vendorCleanup, "untraceable");
    const vid = `v-${RUN}-late-${randomUUID()}`;
    await db.update(imageGenerationRequestsTable).set({ vendorRequestId: vid, vendorStatus: "COMPLETED" }).where(eq(imageGenerationRequestsTable.id, id));
    await sweep();
    assert.ok(fake.deletedRequests.includes(vid), "deleted at fal");
    assert.equal((await requestRow(id)).vendorCleanup, "cleaned");
  });

  it("a receipt saved between the claim and the close: never closed untraceable, and deleted on a later run", async () => {
    const id = await request({ vendorStatus: null, attemptId: await attempt("failed") });
    const vid = `v-${RUN}-between-${randomUUID()}`;
    __setBeforeRequestCloseForTest(async (rid) => {
      if (rid === id) await db.update(imageGenerationRequestsTable).set({ vendorRequestId: vid, vendorStatus: "COMPLETED" }).where(eq(imageGenerationRequestsTable.id, id));
    });
    await sweep();
    __setBeforeRequestCloseForTest(null);
    assert.equal((await requestRow(id)).vendorCleanup, "pending", "the stale no-receipt decision is not written");
    await db.update(imageGenerationRequestsTable).set({ vendorCleanupTriedAt: new Date(Date.now() - 11 * 60_000) }).where(eq(imageGenerationRequestsTable.id, id));
    await sweep();
    assert.ok(fake.deletedRequests.includes(vid));
    assert.equal((await requestRow(id)).vendorCleanup, "cleaned");
  });

  it("Queue Health never counts a request that holds a receipt as untraceable", async () => {
    const before = await vendorCleanupCounts();
    await request({ vendorCleanup: "untraceable", vendorRequestId: `v-${RUN}-held-${randomUUID()}`, createdAt: new Date(Date.now() - 30 * 24 * 60 * 60_000) });
    const after = await vendorCleanupCounts();
    assert.equal(after.requestsUntraceable, before.requestsUntraceable);
    assert.equal(after.requestsPending, before.requestsPending + 1);
  });

  it("in flight at fal when last seen: left until fal says it has ended", async () => {
    const vid = `v-${RUN}-inflight-${randomUUID()}`;
    const id = await request({ vendorRequestId: vid, vendorStatus: "IN_PROGRESS", attemptId: await attempt("expired") });
    fake.statuses.set(vid, "IN_PROGRESS");
    await sweep();
    assert.equal((await requestRow(id)).vendorCleanup, "pending");
    assert.ok(!fake.deletedRequests.includes(vid));
    fake.statuses.set(vid, "COMPLETED");
    await db.update(imageGenerationRequestsTable).set({ vendorCleanupTriedAt: new Date(Date.now() - 11 * 60_000) }).where(eq(imageGenerationRequestsTable.id, id));
    await sweep();
    assert.equal((await requestRow(id)).vendorCleanup, "cleaned");
  });

  it("fal no longer has it: cleaned. A refusal (a key without the permission): kept with its error and retried", async () => {
    const gone = `v-${RUN}-gone-${randomUUID()}`;
    const refused = `v-${RUN}-refused-${randomUUID()}`;
    fake.requestAnswer.set(gone, "gone");
    fake.requestAnswer.set(refused, new Error("fal refused the request delete: 403"));
    const g = await request({ vendorRequestId: gone, vendorStatus: "COMPLETED", attemptId: await attempt("delivered") });
    const r = await request({ vendorRequestId: refused, vendorStatus: "COMPLETED", attemptId: await attempt("delivered") });
    await sweep();
    assert.equal((await requestRow(g)).vendorCleanup, "cleaned");
    const row = await requestRow(r);
    assert.equal(row.vendorCleanup, "pending");
    assert.match(row.vendorCleanupError ?? "", /403/);
    assert.equal(row.vendorCleanupAttempts, 1);
  });

  it("the provenance retention purge never deletes a request still owed its cleanup", async () => {
    const old = new Date(Date.now() - 400 * 24 * 60 * 60_000);
    const pending = await request({ vendorRequestId: `v-${RUN}-p-${randomUUID()}`, createdAt: old });
    const cleaned = await request({ vendorRequestId: `v-${RUN}-c-${randomUUID()}`, vendorCleanup: "cleaned", createdAt: old });
    await runProvenanceRetentionPurge({ retentionDays: 365 });
    assert.ok((await db.select().from(imageGenerationRequestsTable).where(eq(imageGenerationRequestsTable.id, pending)))[0], "kept");
    assert.equal((await db.select().from(imageGenerationRequestsTable).where(eq(imageGenerationRequestsTable.id, cleaned))).length, 0, "the purge still runs");
  });
});

describe("Queue Health's counts", () => {
  it("say what is in use, waiting, failing and deleted", async () => {
    const before = await vendorCleanupCounts();
    await recordVendorCopy(url("count-held"), { kind: "member_photo", userId: null, uploadObjectPath: null, holdMs: 60 * 60_000 });
    await recordVendorCopy(url("count-due"), { kind: "member_photo", userId: null, uploadObjectPath: null, holdMs: 0 });
    const after = await vendorCleanupCounts();
    assert.equal(after.filesInUse - before.filesInUse, 1);
    assert.equal(after.filesWaiting - before.filesWaiting, 1);
  });
});

describe("migration 0215's backfill", () => {
  const backfill = readFileSync(resolve(here, "../../../../lib/db/migrations/0215_vendor_cleanup.sql"), "utf8")
    .split("--> statement-breakpoint").map((s) => s.trim()).find((s) => s.startsWith("DO $$"))!;

  it("records every copy it can locate and marks member pictures' requests, once; leaves the rest alone", async () => {
    const friendUrl = url("bf-friend");
    const friendCleanedUrl = url("bf-friend-cleaned");
    const memberRefUrl = url("bf-member-ref");
    const controlsUrl = url("bf-controls");
    const requestUrl = url("bf-request");
    const adminUrl = url("bf-admin");
    const p1 = `/objects/uploads/t-${RUN}-bf1-${randomUUID()}`;
    const p2 = `/objects/uploads/t-${RUN}-bf2-${randomUUID()}`;
    uploadPaths.push(p1, p2);
    await db.insert(uploadImageMetadataTable).values([
      { objectPath: p1, width: 1, height: 1, fileSizeBytes: 1, purpose: "friend", friendReferenceUrl: friendUrl, friendDeadline: new Date(Date.now() + 60 * 60_000) },
      { objectPath: p2, width: 1, height: 1, fileSizeBytes: 1, purpose: "friend", friendReferenceUrl: friendCleanedUrl, friendCleanedAt: new Date() },
    ] as never);
    const withRef = await attempt("delivered", { memberReferenceUrl: memberRefUrl });
    const withControls = await attempt("delivered", { renderControls: { referenceImageUrl: controlsUrl } });
    const memberRequest = await request({ vendorCleanup: null, attemptId: withControls, request: { prompt: "p", image_urls: [requestUrl] } });
    const purgedRequest = await request({ vendorCleanup: null, attemptId: 9_100_000_000 + Math.floor(Math.random() * 1e6), request: { prompt: "p" } });
    const adminRequest = await request({ vendorCleanup: null, producer: "review_render", actorKind: "admin", request: { prompt: "p", image_urls: [adminUrl] } });
    const purgedUrl = url("bf-purged-account");
    await request({ vendorCleanup: null, attemptId: 9_200_000_000 + Math.floor(Math.random() * 1e6), actorUserId: `purged-${randomUUID()}`, request: { prompt: "p", image_urls: [purgedUrl] } });

    await db.execute(sql.raw(backfill));
    await db.execute(sql.raw(backfill));

    assert.equal((await fileRow(friendUrl))?.kind, "friend_photo");
    assert.equal((await fileRow(friendUrl))?.uploadObjectPath, p1);
    assert.equal(await fileRow(friendCleanedUrl), undefined, "already cleaned: not backfilled");
    assert.equal((await fileRow(memberRefUrl))?.attemptId, withRef);
    assert.equal((await fileRow(controlsUrl))?.attemptId, withControls);
    assert.equal((await fileRow(requestUrl))?.source, "backfill");
    assert.equal(await fileRow(adminUrl), undefined, "an admin render's default photo is not a member's");
    assert.ok(await fileRow(purgedUrl), "a purged account's copy is still recorded");
    assert.equal((await fileRow(purgedUrl))?.userId, null, "but names no account that no longer exists");
    assert.equal((await requestRow(memberRequest)).vendorCleanup, "pending");
    assert.equal((await requestRow(purgedRequest)).vendorCleanup, "pending", "a member's request whose attempt is gone");
    assert.equal((await requestRow(adminRequest)).vendorCleanup, null);
    const n = (await db.execute(sql`SELECT count(*)::int AS n FROM vendor_file_cleanups WHERE file_url = ANY(${`{${[friendUrl, memberRefUrl, controlsUrl, requestUrl].join(",")}}`}::text[])`)).rows[0] as { n: number };
    assert.equal(n.n, 4, "one row each after two runs");
  });
});
