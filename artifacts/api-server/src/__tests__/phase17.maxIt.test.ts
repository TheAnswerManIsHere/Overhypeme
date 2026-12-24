/**
 * @purpose "Max it" (launch Phase 17, plan 3, increment 3; docs/plans/PLAN_PHASE17_LOOKS_MAXIT.md M1-M12, Testing Plan "Max it"): only an entitled owner of an eligible picture starts a run; a second press and a resend answer the same run; the allowance holds under concurrent presses and survives permanent deletion; the job enlarges by the pinned recipe, falls back to Bria on a SeedVR2 refusal within one run, collects rather than pays twice after a restart, publishes both larger files with their provenance in one step, and publishes nothing for a bad result or a picture removed meanwhile; a stranded run settles failed; the larger files follow the picture (its file inventory, its storage-object owner, its report target); the full representation serves only the full-screen view and a download, and the page keeps the screen-size picture.
 * @subsystem studio
 */
import { describe, it, before, beforeEach, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import request from "supertest";
import { ValidationError } from "@fal-ai/client";
import { and, eq, inArray, isNull, like, sql } from "drizzle-orm";

import { db } from "@workspace/db";
import {
  asyncJobsTable, contentReportsTable, factsTable, imageGenerationRequestsTable, imageProvenanceTable, membershipEntitlementsTable, membershipHistoryTable,
  pictureEnlargementsTable, preservationClaimsTable, storedFileDeletionsTable, userAiImagesTable, usersTable, vendorFileCleanupsTable,
} from "@workspace/db/schema";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, EMPTY_VISUAL_STRATEGY_OVERRIDE } from "@workspace/api-zod";

import adminReportsRouter from "../routes/adminReports.js";
import overhypesRouter from "../routes/overhypes.js";
import memesRouter from "../routes/memes.js";
import { recomputeMembership } from "../lib/membershipSources.js";
import { ObjectStorageService } from "../lib/objectStorage.js";
import { aiImageObjectPaths, contentRowOfObject, enlargedPathsSql } from "../lib/objectAccess.js";
import { assessMinorReport, confirmChildSafety } from "../lib/reports/actions.js";
import { resolveTarget } from "../lib/reports/targets.js";
import { readVersion, recordedVersions } from "../lib/reports/representation.js";
import { currentCostContext } from "../lib/costLedger/context.js";
import { enlargementHandler } from "../lib/enlargements/job.js";
import { runEnlargementSettlementPass, ENLARGEMENT_FAILURES, ENLARGEMENT_STRANDED_AFTER_MS } from "../lib/enlargements/settlement.js";
import { enlargementAllowance, periodAt } from "../lib/enlargements/allowance.js";
import { BRIA_ENDPOINT, ENLARGEMENT_ENDPOINTS, SEEDVR_ENDPOINT, enlargementFactor, resultSizeOk } from "../lib/enlargements/recipe.js";
import { CODE_SETTINGS } from "../lib/codeSettings.js";
import { __setRenderFalForTest } from "../lib/renderFalTransport.js";
import { __setRecoveryClockForTest } from "../lib/renderRequestRecovery.js";
import { __setVendorCleanupCallsForTest, releaseVendorCopiesForUploads, runVendorCleanup, vendorCleanupCounts } from "../lib/vendorCleanup.js";
import { __setOutputClassifierForTest } from "../lib/memberPictures/outputCheck.js";
import { __setReferenceFalUploadForTest } from "../lib/defaultReferenceResolver.js";
import { buildTestApp } from "./helpers/buildTestApp.js";
import { withCast } from "./helpers/gagCast.js";
import { photoBackgrounds } from "./helpers/photoBackground.js";
import { upscalerReturns } from "./helpers/upscalerDouble.js";
import { unmarkedPictures } from "./helpers/unmarkedPictures.js";

const photos = photoBackgrounds();

const PREFIX = `t-maxit-${randomUUID().slice(0, 6)}-`;
const storage = new ObjectStorageService();
const factIds: number[] = [];
let factId = 0;
const SRC = { width: 640, height: 512 };

const token = async () => Number((await db.execute<{ t: string }>(sql`SELECT nextval('membership_source_state_seq') AS t`)).rows[0]!.t);

async function member(): Promise<string> {
  const id = `${PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({
    id, email: `${id}@test.local`, displayName: "Member", pronouns: "they/them",
    emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(), dateOfBirth: "1990-01-01",
  });
  return id;
}

async function legendary(): Promise<string> {
  const id = await member();
  await db.insert(membershipEntitlementsTable).values({
    userId: id, sourceType: "admin_grant", lifecycleStatus: "active", grantedByAdminLabel: "test admin", grantReason: "max it test",
    sourceStateAsOf: await token(),
  });
  await db.transaction((tx) => recomputeMembership(tx, id, { asOf: new Date() }));
  return id;
}

async function stored(bytes: Buffer, ext: string): Promise<string> {
  return storage.uploadObjectBuffer({ subPath: `ai-bg-v2/test/${randomUUID()}.${ext}`, buffer: bytes, contentType: ext === "png" ? "image/png" : "image/jpeg" });
}

const pngOf = (size: { width: number; height: number }, color = "#468") =>
  sharp({ create: { ...size, channels: 3, background: color } }).png().toBuffer();

/** A delivered Overhype of `userId`, its original and marked copy stored. */
async function overhype(userId: string, opts: { isPublic?: boolean } = {}): Promise<{ id: number; slug: string; storagePath: string; markedPath: string }> {
  const slug = randomUUID().replace(/-/g, "").slice(0, 12);
  const storagePath = await stored(await pngOf(SRC), "png");
  const markedPath = await stored(await sharp(await pngOf(SRC)).jpeg().toBuffer(), "jpg");
  const [row] = await db.insert(userAiImagesTable).values({
    userId, factId, gender: "neutral", storagePath, markedPath, imageType: "member_picture", permalinkSlug: slug, isPublic: opts.isPublic ?? true,
  } as never).returning({ id: userAiImagesTable.id });
  return { id: row!.id, slug, storagePath, markedPath };
}

const app = (userId: string | null) => buildTestApp(userId ? { kind: "authenticated", userId } : { kind: "unauthenticated" }, overhypesRouter);
const press = (userId: string, slug: string, requestId = randomUUID()) => request(app(userId)).post(`/api/overhypes/${slug}/max`).send({ requestId });

async function runOf(id: number) {
  const [r] = await db.select().from(pictureEnlargementsTable).where(eq(pictureEnlargementsTable.id, id));
  return r!;
}

type Answer = "picture" | "refuse" | "wrong-size" | "flaky" | Error;
/** Run the job with each endpoint answering as `answer` says. Counts submissions per endpoint. */
async function runJob(runId: number, answer: (endpoint: string) => Answer = () => "picture") {
  const submits: string[] = [];
  const answers = new Map<string, Answer>();
  const factor = Number((await runOf(runId)).factor);
  let flakyLeft = 1;
  __setRenderFalForTest({
    async submit(endpoint) {
      submits.push(endpoint);
      const a = answer(endpoint);
      if (a instanceof Error) throw a;
      const id = `req-${randomUUID()}`;
      answers.set(id, a);
      return id;
    },
    async status() { return "COMPLETED"; },
    async result(endpoint, id) {
      const a = answers.get(id) ?? "picture";
      if (a === "refuse") {
        throw new ValidationError({ message: "Unprocessable Entity", status: 422, body: { detail: [{ loc: ["body", "image_url"], msg: "flagged", type: "content_policy_violation" }] } });
      }
      if (a === "flaky" && flakyLeft-- > 0) throw new Error("connection reset while reading the result");
      const out = upscalerReturns(endpoint, SRC, factor);
      const size = a === "wrong-size" ? { width: out.width + 7, height: out.height } : out;
      return { image: { url: `data:image/png;base64,${(await pngOf(size, "#a64")).toString("base64")}` } };
    },
    async history() { return []; },
  });
  try {
    return { result: await enlargementHandler.run({ enlargementId: runId }, {} as never), submits };
  } finally {
    __setRenderFalForTest(null);
  }
}

async function bytesAt(objectPath: string): Promise<Buffer> {
  const res = await storage.downloadObject(await storage.getObjectEntityFile(storage.normalizeObjectEntityPath(objectPath)));
  return Buffer.from(await res.arrayBuffer());
}

describe('"Max it" (Phase 17 plan 3, increment 3)', () => {
  unmarkedPictures();
  before(async () => {
    photos.setUp();
    process.env["FAL_AI_API_KEY"] ??= "test-fal-key";
    const f = await insertLiveFact(
      { text: `{NAME} enlarges the moon ${randomUUID().slice(0, 6)}`, enrichment: buildPlaceholderFactEnrichment() },
      withCast({ ...EMPTY_VISUAL_STRATEGY_OVERRIDE, coreSceneOverride: "{NAME} enlarges the moon." }),
    );
    factIds.push(f.id);
    factId = f.id;
    __setReferenceFalUploadForTest(async () => `https://example.test/overhype-${randomUUID()}.png`);
    __setOutputClassifierForTest(async () => ({ outcome: "accept", score: 0.01, model: "t", raw: {}, isNsfwTag: false }) as never);
    __setRecoveryClockForTest({ sleep: async () => {} });
  });
  afterEach(() => {
    __setOutputClassifierForTest(async () => ({ outcome: "accept", score: 0.01, model: "t", raw: {}, isNsfwTag: false }) as never);
  });
  after(async () => {
    await photos.tearDown();
    __setReferenceFalUploadForTest(null);
    __setOutputClassifierForTest(null);
    __setRecoveryClockForTest(null);
    await db.delete(vendorFileCleanupsTable).where(like(vendorFileCleanupsTable.fileUrl, "https://example.test/overhype-%"));
    const runs = await db.select({ id: pictureEnlargementsTable.id }).from(pictureEnlargementsTable).where(like(pictureEnlargementsTable.userId, `${PREFIX}%`));
    if (runs.length) {
      await db.delete(asyncJobsTable).where(inArray(asyncJobsTable.dedupeKey, runs.map((r) => `enlargement:${r.id}`)));
      await db.delete(imageGenerationRequestsTable).where(inArray(imageGenerationRequestsTable.enlargementId, runs.map((r) => r.id)));
    }
    const reports = db.select({ id: contentReportsTable.id }).from(contentReportsTable).where(like(contentReportsTable.reporterUserId, `${PREFIX}%`));
    await db.delete(preservationClaimsTable).where(inArray(preservationClaimsTable.reportId, reports));
    await db.delete(contentReportsTable).where(like(contentReportsTable.reporterUserId, `${PREFIX}%`));
    await db.delete(membershipHistoryTable).where(like(membershipHistoryTable.userId, `${PREFIX}%`));
    await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`));
    if (factIds.length) await db.delete(factsTable).where(inArray(factsTable.id, factIds));
  });

  describe("the recipe", () => {
    it("accepts the planned size, up to the upscaler's own rounding, and nothing else", () => {
      const want = { width: SRC.width * 3, height: SRC.height * 3 };
      for (const endpoint of ENLARGEMENT_ENDPOINTS) {
        assert.equal(resultSizeOk(endpoint, want, want), true);
        assert.equal(resultSizeOk(endpoint, want, { width: want.width + 1, height: want.height - 1 }), true, "a pixel either way");
        assert.equal(resultSizeOk(endpoint, want, { width: want.width + 7, height: want.height }), false, "already a multiple of 16: nothing to round");
        assert.equal(resultSizeOk(endpoint, want, { width: SRC.width * 2, height: SRC.height * 2 }), false, "the wrong factor");
        assert.equal(resultSizeOk(endpoint, want, SRC), false, "the source itself");
        assert.equal(resultSizeOk(endpoint, want, { width: want.height, height: want.width }), false, "turned on its side");
      }
      // 3,000 × 2,250 rounds up to 3,008 × 2,256 at SeedVR2, and not at all at Bria.
      const photo = { width: 3000, height: 2250 };
      assert.equal(resultSizeOk(SEEDVR_ENDPOINT, photo, { width: 3008, height: 2256 }), true);
      assert.equal(resultSizeOk(BRIA_ENDPOINT, photo, { width: 3008, height: 2256 }), false);
      assert.equal(resultSizeOk(SEEDVR_ENDPOINT, photo, { width: 3024, height: 2256 }), false, "one step past the rounding");
      assert.equal(resultSizeOk(SEEDVR_ENDPOINT, photo, { width: 2992, height: 2240 }), false, "a step short: smaller than planned");
    });
    it("counts by the membership month, or by the UTC day for an account with no recorded start", () => {
      const since = new Date("2026-01-15T10:00:00Z");
      const now = new Date("2026-03-20T12:00:00Z");
      const monthly = periodAt(since, now);
      if (CODE_SETTINGS.maxItAllowance.per === "month") {
        assert.equal(monthly.periodRef, `month:${since.toISOString()}:2`);
        assert.equal(monthly.renewsAt.toISOString(), "2026-04-15T00:00:00.000Z");
      }
      const daily = periodAt(null, now);
      assert.equal(daily.periodRef, "day:2026-03-20");
      assert.equal(daily.renewsAt.toISOString(), "2026-03-21T00:00:00.000Z");
    });
  });

  describe("who may max what (M1)", () => {
    it("starts a run for a Legendary owner; a second press and a resend answer the same run", async () => {
      const id = await legendary();
      const pic = await overhype(id);
      const rid = randomUUID();
      const first = await press(id, pic.slug, rid);
      assert.equal(first.status, 202);
      assert.equal(first.body.run.state, "queued");
      assert.equal((await press(id, pic.slug, rid)).body.run.id, first.body.run.id, "a resend after a lost response");
      assert.equal((await press(id, pic.slug)).body.run.id, first.body.run.id, "a second press with a new request id");
      const runs = await db.select().from(pictureEnlargementsTable).where(eq(pictureEnlargementsTable.imageId, pic.id));
      assert.equal(runs.length, 1, "one run, one place");
      const [job] = await db.select().from(asyncJobsTable).where(eq(asyncJobsTable.dedupeKey, `enlargement:${first.body.run.id}`));
      assert.equal((job!.costContext as { kind?: string }).kind, "picture_enlargement", "unpaid work named as Max it (M8)");
      assert.equal((job!.costContext as { funding?: string }).funding, "unpaid");
    });

    it("refuses a member without Legendary with the offer's flag, another member's picture as not found, and a signed-out caller", async () => {
      const owner = await member();
      const pic = await overhype(owner);
      const locked = await press(owner, pic.slug);
      assert.equal(locked.status, 403);
      assert.equal(locked.body.reason, "not_entitled");
      assert.equal(locked.body.upgradeRequired, true);
      const stranger = await legendary();
      assert.equal((await press(stranger, pic.slug)).status, 404);
      assert.equal((await request(app(null)).post(`/api/overhypes/${pic.slug}/max`).send({ requestId: randomUUID() })).status, 401);
      assert.equal((await db.select().from(pictureEnlargementsTable).where(eq(pictureEnlargementsTable.imageId, pic.id))).length, 0);
    });

    it("refuses a deleted picture as not found and one whose fact is off the site as not available", async () => {
      const id = await legendary();
      const gone = await overhype(id);
      await db.update(userAiImagesTable).set({ deletedAt: new Date(), purgeAfter: new Date(Date.now() + 86_400_000) }).where(eq(userAiImagesTable.id, gone.id));
      assert.equal((await press(id, gone.slug)).status, 404);
      const otherFact = await insertLiveFact(
        { text: `{NAME} pulls a fact ${randomUUID().slice(0, 6)}`, enrichment: buildPlaceholderFactEnrichment() },
        withCast({ ...EMPTY_VISUAL_STRATEGY_OVERRIDE, coreSceneOverride: "{NAME} pulls." }),
      );
      factIds.push(otherFact.id);
      const pic = await overhype(id);
      await db.update(userAiImagesTable).set({ factId: otherFact.id }).where(eq(userAiImagesTable.id, pic.id));
      await db.update(factsTable).set({ isActive: false }).where(eq(factsTable.id, otherFact.id));
      const res = await press(id, pic.slug);
      assert.equal(res.status, 403);
      assert.equal(res.body.reason, "not_available");
    });
  });

  describe("the allowance (M2)", () => {
    async function fillPeriod(userId: string, n: number) {
      const a = await enlargementAllowance(userId);
      for (let i = 0; i < n; i++) {
        const p = await overhype(userId);
        await db.insert(pictureEnlargementsTable).values({ imageId: p.id, userId, requestId: randomUUID(), state: "queued", periodRef: a.periodRef, factor: 3 });
      }
    }

    it("refuses past the limit with when it renews, and a failed run gives its place back", async () => {
      const id = await legendary();
      await fillPeriod(id, CODE_SETTINGS.maxItAllowance.count);
      const pic = await overhype(id);
      const over = await press(id, pic.slug);
      assert.equal(over.status, 403);
      assert.equal(over.body.reason, "over_limit");
      assert.ok(over.body.renewsAt, "says when it renews");
      const [one] = await db.select({ id: pictureEnlargementsTable.id }).from(pictureEnlargementsTable).where(eq(pictureEnlargementsTable.userId, id)).limit(1);
      await db.update(pictureEnlargementsTable).set({ state: "failed", finishedAt: new Date() }).where(eq(pictureEnlargementsTable.id, one!.id));
      assert.equal((await press(id, pic.slug)).status, 202, "the failed run's place is free again");
    });

    it("holds under concurrent presses on different pictures", async () => {
      const id = await legendary();
      await fillPeriod(id, CODE_SETTINGS.maxItAllowance.count - 1);
      const pics = await Promise.all([overhype(id), overhype(id), overhype(id)]);
      const answers = await Promise.all(pics.map((p) => press(id, p.slug)));
      assert.equal(answers.filter((r) => r.status === 202).length, 1, "exactly one more place");
      assert.equal(answers.filter((r) => r.body.reason === "over_limit").length, 2);
    });

    it("keeps a maxed picture's place after the picture is permanently deleted", async () => {
      const id = await legendary();
      const pic = await overhype(id);
      const run = (await press(id, pic.slug)).body.run.id as number;
      await db.delete(userAiImagesTable).where(eq(userAiImagesTable.id, pic.id));
      const r = await runOf(run);
      assert.equal(r.imageId, null, "the run outlives its picture");
      assert.equal((await enlargementAllowance(id)).used, 1, "and keeps counting");
    });
  });

  describe("the job (M3-M5)", () => {
    it("enlarges from the unmarked original, stores both larger files with their provenance, and publishes them with done", async () => {
      const id = await legendary();
      const pic = await overhype(id);
      const originalBefore = await bytesAt(pic.storagePath);
      const markedBefore = await bytesAt(pic.markedPath);
      const runId = (await press(id, pic.slug)).body.run.id as number;
      const { result, submits } = await runJob(runId);
      assert.equal(result.ok, true, JSON.stringify(result));
      assert.deepEqual(submits, [SEEDVR_ENDPOINT], "SeedVR2 alone when it does not refuse");
      const r = await runOf(runId);
      assert.equal(r.state, "done");
      const factor = enlargementFactor();
      assert.deepEqual([r.outputWidth, r.outputHeight], [SRC.width * factor, SRC.height * factor]);
      const big = await sharp(await bytesAt(r.enlargedPath!)).metadata();
      assert.deepEqual([big.width, big.height], [SRC.width * factor, SRC.height * factor]);
      const bigMarked = await sharp(await bytesAt(r.enlargedMarkedPath!)).metadata();
      assert.equal(bigMarked.format, "jpeg");
      assert.deepEqual([bigMarked.width, bigMarked.height], [SRC.width * factor, SRC.height * factor], "the marks scaled with the picture, the size kept");
      const [orig] = await db.select().from(imageProvenanceTable).where(eq(imageProvenanceTable.objectPath, r.enlargedPath!));
      const [copy] = await db.select().from(imageProvenanceTable).where(eq(imageProvenanceTable.objectPath, r.enlargedMarkedPath!));
      assert.equal(orig!.kind, "ai_enlarged");
      assert.equal(copy!.kind, "ai_marked");
      assert.equal(copy!.sourceProvenanceId, orig!.id, "the larger marked copy is chained to the larger original");
      assert.ok((await bytesAt(pic.storagePath)).equals(originalBefore), "the original is untouched");
      assert.ok((await bytesAt(pic.markedPath)).equals(markedBefore), "the screen-size marked copy is untouched");
      const [req] = await db.select().from(imageGenerationRequestsTable).where(eq(imageGenerationRequestsTable.enlargementId, runId));
      assert.equal(req!.producer, "picture_enlargement");
      assert.equal(req!.attemptId, null, "found by its run, never through the drawing attempt (M3)");
      assert.equal(req!.vendorCleanup, "pending", "its payloads at fal are cleaned (M9)");
      assert.equal((await runJob(runId)).submits.length, 0, "a done run is final: a rerun submits nothing");
    });

    it("hands a picture SeedVR2 refuses to Bria within the same run (Q91: 1)", async () => {
      const id = await legendary();
      const pic = await overhype(id);
      const runId = (await press(id, pic.slug)).body.run.id as number;
      const { result, submits } = await runJob(runId, (e) => (e === SEEDVR_ENDPOINT ? "refuse" : "picture"));
      assert.equal(result.ok, true);
      assert.deepEqual(submits, [SEEDVR_ENDPOINT, BRIA_ENDPOINT]);
      const r = await runOf(runId);
      assert.equal(r.state, "done");
      assert.equal(r.endpointId, BRIA_ENDPOINT);
      assert.equal(r.recipe.fellBack, true);
      assert.equal((await enlargementAllowance(id)).used, 1, "one run, one place, whichever endpoint made it");
    });

    it("fails and gives the place back when both refuse", async () => {
      const id = await legendary();
      const pic = await overhype(id);
      const runId = (await press(id, pic.slug)).body.run.id as number;
      const { result } = await runJob(runId, () => "refuse");
      assert.equal(result.ok, false);
      const r = await runOf(runId);
      assert.equal(r.state, "failed");
      assert.equal(r.failureCode, ENLARGEMENT_FAILURES.refused);
      assert.equal((await enlargementAllowance(id)).used, 0);
    });

    it("publishes nothing for a result of the wrong size", async () => {
      const id = await legendary();
      const pic = await overhype(id);
      const runId = (await press(id, pic.slug)).body.run.id as number;
      await runJob(runId, () => "wrong-size");
      const r = await runOf(runId);
      assert.equal(r.state, "failed");
      assert.equal(r.failureCode, ENLARGEMENT_FAILURES.wrongSize);
      assert.equal(r.enlargedPath, null, "nothing was named, nothing stored");
    });

    it("collects the submission after an interrupted run instead of paying again", async () => {
      const id = await legendary();
      const pic = await overhype(id);
      const runId = (await press(id, pic.slug)).body.run.id as number;
      const answers: Answer[] = ["flaky"];
      // First run: submitted, then the result read fails (nothing learned): a retry.
      let first = await runJob(runId, () => answers[0]!);
      assert.equal(first.result.ok, false);
      assert.equal(first.submits.length, 1);
      // Second run: the request is collected; nothing new is submitted.
      const [req] = await db.select().from(imageGenerationRequestsTable).where(eq(imageGenerationRequestsTable.enlargementId, runId));
      __setRenderFalForTest(null);
      first = await runJob(runId, () => "picture");
      assert.equal(first.submits.length, 0, `collected request ${req!.id}, never paid twice`);
      assert.equal((await runOf(runId)).state, "done");
    });

    it("publishes nothing for a picture deleted while it was being maxed, and queues the files it stored", async () => {
      const id = await legendary();
      const pic = await overhype(id);
      const runId = (await press(id, pic.slug)).body.run.id as number;
      __setOutputClassifierForTest(async () => {
        await db.update(userAiImagesTable).set({ deletedAt: new Date(), purgeAfter: new Date(Date.now() + 86_400_000) }).where(eq(userAiImagesTable.id, pic.id));
        return { outcome: "accept", score: 0.01, model: "t", raw: {}, isNsfwTag: false } as never;
      });
      await runJob(runId);
      const r = await runOf(runId);
      assert.equal(r.state, "failed");
      assert.equal(r.failureCode, ENLARGEMENT_FAILURES.pictureGone);
      const queued = await db.select().from(storedFileDeletionsTable)
        .where(inArray(storedFileDeletionsTable.path, [r.enlargedPath!, r.enlargedMarkedPath!]));
      assert.equal(queued.length, 2, "both stored files are queued from the worker's own names");
    });

    it("stores nothing when its run was ended before the files were named (Codex, PR #1990 round 1)", async () => {
      const id = await legendary();
      const pic = await overhype(id);
      const runId = (await press(id, pic.slug)).body.run.id as number;
      __setOutputClassifierForTest(async () => {
        // The deadline pass ends the run while its worker is still checking the result.
        await db.update(pictureEnlargementsTable).set({ state: "failed", failureCode: ENLARGEMENT_FAILURES.deadline }).where(eq(pictureEnlargementsTable.id, runId));
        return { outcome: "accept", score: 0.01, model: "t", raw: {}, isNsfwTag: false } as never;
      });
      const { result } = await runJob(runId);
      assert.equal(result.ok, false);
      const r = await runOf(runId);
      assert.equal(r.enlargedPath, null, "no name was recorded, so nothing was uploaded under one");
      const files = await db.select().from(imageProvenanceTable).where(like(imageProvenanceTable.objectPath, `%-maxed-${runId}-%`));
      assert.equal(files.length, 0, "no larger file was stored");
    });

    it("records the output check's cost as \"Max it\", never as a new picture (Codex, PR #1990 round 1)", async () => {
      const id = await legendary();
      const pic = await overhype(id);
      const runId = (await press(id, pic.slug)).body.run.id as number;
      const kinds: string[] = [];
      __setOutputClassifierForTest(async () => {
        kinds.push(String(currentCostContext().kind));
        return { outcome: "accept", score: 0.01, model: "t", raw: {}, isNsfwTag: false } as never;
      });
      await runJob(runId);
      assert.deepEqual(kinds, ["picture_enlargement"]);
    });

    it("goes straight to Bria on a retry after SeedVR2 refused, never submitting SeedVR2 again (Codex, PR #1990 round 1)", async () => {
      const id = await legendary();
      const pic = await overhype(id);
      const runId = (await press(id, pic.slug)).body.run.id as number;
      const first = await runJob(runId, (e) => (e === SEEDVR_ENDPOINT ? "refuse" : new Error("connection reset")));
      assert.equal(first.result.ok, false, "Bria's submission failed: a retry");
      assert.equal((await runOf(runId)).recipe.fellBack, true, "the switch to Bria is kept on the run at the refusal");
      const second = await runJob(runId, () => "picture");
      assert.deepEqual(second.submits, [BRIA_ENDPOINT]);
      const r = await runOf(runId);
      assert.equal(r.state, "done");
      assert.equal(r.endpointId, BRIA_ENDPOINT);
    });

    it("publishes nothing when the output check refuses the larger picture", async () => {
      const id = await legendary();
      const pic = await overhype(id);
      const runId = (await press(id, pic.slug)).body.run.id as number;
      __setOutputClassifierForTest(async () => ({ outcome: "reject", score: 0.99, model: "t", raw: {} }) as never);
      await runJob(runId);
      assert.equal((await runOf(runId)).failureCode, ENLARGEMENT_FAILURES.outputRefused);
    });

    it("settles a run whose job is gone as failed, its place given back and its named files queued", async () => {
      const id = await legendary();
      const pic = await overhype(id);
      const runId = (await press(id, pic.slug)).body.run.id as number;
      const planned = `/objects/ai-bg-v2/test/stranded-${randomUUID()}.png`;
      await db.update(pictureEnlargementsTable).set({ state: "running", enlargedPath: planned, updatedAt: new Date(Date.now() - ENLARGEMENT_STRANDED_AFTER_MS - 60_000) }).where(eq(pictureEnlargementsTable.id, runId));
      await db.delete(asyncJobsTable).where(eq(asyncJobsTable.dedupeKey, `enlargement:${runId}`));
      await runEnlargementSettlementPass();
      const r = await runOf(runId);
      assert.equal(r.state, "failed");
      assert.equal(r.failureCode, ENLARGEMENT_FAILURES.stranded);
      const queued = await db.select().from(storedFileDeletionsTable).where(eq(storedFileDeletionsTable.path, planned));
      assert.equal(queued.length, 1, "a file named but never published has an owner");
      assert.equal(queued[0]!.reason, "enlargement_unpublished");
    });
  });

  describe("the copy at fal lives as long as its run (Issue #1993)", () => {
    /** Files deleted at fal: a request naming one of them can no longer read its picture. */
    let deleted: Set<string>;
    let failDelete: boolean;
    // Before each test, not once: another suite in the same process sets and clears this double per test.
    beforeEach(() => {
      deleted = new Set();
      failDelete = false;
      __setVendorCleanupCallsForTest({
        deleteFile: async (u) => { if (failDelete) throw new Error("fal refused the delete: 500"); deleted.add(u); },
        deletePayloads: async () => "deleted", status: async () => "COMPLETED",
      });
    });
    after(() => {
      __setVendorCleanupCallsForTest(null);
      __setRecoveryClockForTest({ sleep: async () => {} });
    });

    type Fal = {
      /** What a submission does: accepted, accepted with the receipt lost, or refused by the picture check. */
      submit?: (endpoint: string) => "ok" | "lost" | "refuse";
      /** Still queued at fal, its picture not read yet. */
      queued?: boolean;
    };
    const inputs = new Map<string, { endpoint: string; url: string; refuse: boolean }>();
    /** One invocation of the job against a fal that reads the picture only when a request finishes. */
    async function invoke(runId: number, fal: Fal = {}) {
      const submitted: Array<{ endpoint: string; url: string }> = [];
      const factor = Number((await runOf(runId)).factor);
      let clock = Date.now();
      __setRecoveryClockForTest({ now: () => clock, sleep: async (ms) => { clock += ms; } });
      __setRenderFalForTest({
        async submit(endpoint, input) {
          const url = String((input as Record<string, unknown>)["image_url"]);
          submitted.push({ endpoint, url });
          const does = fal.submit?.(endpoint) ?? "ok";
          if (does === "lost") throw new Error("socket hang up");
          const id = `req-${randomUUID()}`;
          inputs.set(id, { endpoint, url, refuse: does === "refuse" });
          return id;
        },
        async status(_endpoint, id) { return fal.queued && !inputs.get(id)!.refuse ? "IN_QUEUE" : "COMPLETED"; },
        async result(endpoint, id) {
          const r = inputs.get(id)!;
          const no = (type: string) => new ValidationError({ message: "Unprocessable Entity", status: 422, body: { detail: [{ loc: ["body", "image_url"], msg: type, type }] } });
          if (r.refuse) throw no("content_policy_violation");
          if (deleted.has(r.url)) throw no("file_download_error");
          return { image: { url: `data:image/png;base64,${(await pngOf(upscalerReturns(endpoint, SRC, factor), "#a64")).toString("base64")}` } };
        },
        async history() { return []; },
      });
      try {
        return { result: await enlargementHandler.run({ enlargementId: runId }, {} as never), submitted };
      } finally {
        __setRenderFalForTest(null);
      }
    }
    const started = async () => {
      const id = await legendary();
      const pic = await overhype(id);
      return { pic, runId: (await press(id, pic.slug)).body.run.id as number };
    };
    const copies = (pic: { storagePath: string }) => db.select().from(vendorFileCleanupsTable).where(eq(vendorFileCleanupsTable.uploadObjectPath, pic.storagePath));
    /** The five-minute sweep, run once this picture's copies are past their first minutes (and their hold, when asked). */
    async function sweep(pic: { storagePath: string }, pastHold: boolean) {
      await db.update(vendorFileCleanupsTable).set({
        createdAt: new Date(Date.now() - 60 * 60_000), lastAttemptAt: null, ...(pastHold ? { holdUntil: new Date(Date.now() - 60_000) } : {}),
      }).where(and(eq(vendorFileCleanupsTable.uploadObjectPath, pic.storagePath), isNull(vendorFileCleanupsTable.cleanedAt)));
      await runVendorCleanup();
    }

    for (const endpoint of ENLARGEMENT_ENDPOINTS) {
      it(`a request still queued at ${endpoint} is collected after a retry and an expired hold, and the copy then goes at once`, async () => {
        const { pic, runId } = await started();
        const submit = (e: string) => (endpoint === BRIA_ENDPOINT && e === SEEDVR_ENDPOINT ? "refuse" as const : "ok" as const);
        const first = await invoke(runId, { submit, queued: true });
        assert.equal(first.result.ok, false, "fal is slow: a retry");
        assert.equal((await runOf(runId)).state, "running");
        const url = first.submitted.at(-1)!.url;
        assert.ok(!deleted.has(url), "the attempt that ended did not take the copy with it");
        await sweep(pic, true);
        assert.ok(!deleted.has(url), "nor did the sweep, past the hold");
        const second = await invoke(runId);
        assert.deepEqual(second.submitted, [], "collected, never paid for twice");
        const r = await runOf(runId);
        assert.equal(r.state, "done");
        assert.equal(r.endpointId, endpoint);
        const rows = await copies(pic);
        assert.ok(rows.length >= 1 && rows.every((c) => c.cleanedAt && deleted.has(c.fileUrl)), "the run ended: every copy it uploaded is deleted, though a different attempt uploaded it");
      });

      it(`a resubmission to ${endpoint} after a lost receipt uses a copy that is still there`, async () => {
        const { pic, runId } = await started();
        const submit = (e: string) => (endpoint === BRIA_ENDPOINT && e === SEEDVR_ENDPOINT ? "refuse" as const : "lost" as const);
        assert.equal((await invoke(runId, { submit })).result.ok, false);
        await sweep(pic, true);
        const second = await invoke(runId);
        assert.deepEqual(second.submitted.map((s) => s.endpoint), [endpoint]);
        assert.equal((await runOf(runId)).state, "done", "the picture it named could still be read");
        assert.ok((await copies(pic)).every((c) => c.cleanedAt));
      });
    }

    it("a run ended by settlement, with no worker left, has its copy deleted by the sweep before the hold runs out", async () => {
      const { pic, runId } = await started();
      await invoke(runId, { queued: true });
      const held = await vendorCleanupCounts();
      await db.delete(asyncJobsTable).where(eq(asyncJobsTable.dedupeKey, `enlargement:${runId}`));
      await db.update(pictureEnlargementsTable).set({ updatedAt: new Date(Date.now() - ENLARGEMENT_STRANDED_AFTER_MS - 60_000) }).where(eq(pictureEnlargementsTable.id, runId));
      await runEnlargementSettlementPass();
      assert.equal((await runOf(runId)).state, "failed");
      const due = await vendorCleanupCounts();
      assert.equal(held.filesInUse - due.filesInUse, 1, "Queue Health: in use while the run is open");
      assert.equal(due.filesWaiting - held.filesWaiting, 1, "and waiting once it has ended");
      await sweep(pic, false);
      const [c] = await copies(pic);
      assert.ok(c!.cleanedAt && deleted.has(c!.fileUrl));
    });

    it("a takedown of the source makes its copy due at once, though the run is still open", async () => {
      const { pic, runId } = await started();
      await invoke(runId, { queued: true });
      assert.equal(await releaseVendorCopiesForUploads(db, [pic.storagePath]), 1);
      await sweep(pic, false);
      assert.equal((await runOf(runId)).state, "running");
      assert.ok((await copies(pic))[0]!.cleanedAt);
    });

    it("a delete fal refuses when the run ends leaves the run done and the copy for the sweep", async () => {
      const { pic, runId } = await started();
      failDelete = true;
      assert.equal((await invoke(runId)).result.ok, true);
      const [c] = await copies(pic);
      assert.equal(c!.cleanedAt, null);
      assert.match(c!.lastError ?? "", /500/);
      failDelete = false;
      await sweep(pic, false);
      assert.ok((await copies(pic))[0]!.cleanedAt);
    });
  });

  describe("the larger files follow the picture (M6) and serve only the full view and downloads (M7)", () => {
    async function maxed() {
      const id = await legendary();
      const pic = await overhype(id);
      const runId = (await press(id, pic.slug)).body.run.id as number;
      assert.equal((await runJob(runId)).result.ok, true);
      return { id, pic, run: await runOf(runId) };
    }

    it("are among the picture's files, owned by it, and named by a report taken after maxing", async () => {
      const { pic, run } = await maxed();
      const [row] = await db.select({ storagePath: userAiImagesTable.storagePath, markedPath: userAiImagesTable.markedPath, enlargedPaths: enlargedPathsSql })
        .from(userAiImagesTable).where(eq(userAiImagesTable.id, pic.id));
      const files = aiImageObjectPaths(row!);
      assert.ok(files.includes(run.enlargedPath!) && files.includes(run.enlargedMarkedPath!), "the purger, account deletion and reports gather them");
      const owner = await contentRowOfObject(run.enlargedMarkedPath!);
      assert.equal(owner?.kind, "other");
      assert.equal((owner as { isLive: boolean }).isLive, true, "a larger file is its picture's, live and restricted with it");
      const target = await resolveTarget("overhype", pic.slug);
      assert.ok(target.material.objectPaths!.includes(run.enlargedMarkedPath!));
      assert.deepEqual(target.snapshot.served, { screen: pic.markedPath, full: run.enlargedMarkedPath }, "which version each view served at intake");
    });

    it("a report's assessment, handoff and preview read the versions recorded at intake, never one for the other (Codex, PR #1990 round 1)", async () => {
      const { pic, run } = await maxed();
      const target = await resolveTarget("overhype", pic.slug);
      const report = { id: -1, targetKind: "overhype" as const, targetSnapshot: target.snapshot as never };
      const versions = recordedVersions(report);
      assert.deepEqual(versions?.map((v) => v.path), [run.enlargedMarkedPath, pic.markedPath], "the larger version first, then the page's");
      assert.ok(versions!.every((v) => v.label.length > 0), "each is named");
      const full = await readVersion(storage, report.id, versions![0]!);
      assert.ok(full !== "missing" && full !== null && full.bytes.equals(await bytesAt(run.enlargedMarkedPath!)), "the larger marked file itself");
      const gone = await readVersion(storage, report.id, { version: "page", label: "x", path: `/objects/ai-bg-v2/test/gone-${randomUUID()}.jpg` });
      assert.equal(gone, "missing", "a gone version reads as gone, never as another version");
      const before = { targetKind: "overhype" as const, targetSnapshot: { ...target.snapshot, served: { screen: pic.markedPath, full: null } } as never };
      assert.deepEqual(recordedVersions(before)?.map((v) => v.path), [pic.markedPath], "a report taken before maxing names the page version alone");
      assert.equal(recordedVersions({ targetKind: "overhype", targetSnapshot: { slug: pic.slug } as never }), null, "one from before served versions were recorded is read as before");
    });

    it("a report taken before its Max it run publishes never shows the run's larger file (#2032)", async () => {
      const LARGER = "#d33";
      /** A reported, unmaxed Overhype whose run has stored its larger files and not published them. */
      const reported = async (category: "minor" | "harassment") => {
        const id = await legendary();
        const pic = await overhype(id);
        const runId = (await press(id, pic.slug)).body.run.id as number;
        const enlargedMarkedPath = await stored(await pngOf(SRC, LARGER), "png");
        await db.update(pictureEnlargementsTable).set({ enlargedPath: await stored(await pngOf(SRC, LARGER), "png"), enlargedMarkedPath }).where(eq(pictureEnlargementsTable.id, runId));
        const target = await resolveTarget("overhype", pic.slug);
        assert.ok(target.material.objectPaths!.includes(enlargedMarkedPath), "the run's file is preserved with the picture");
        const [r] = await db.insert(contentReportsTable).values({
          targetKind: "overhype", targetKey: target.key, targetSnapshot: { ...target.snapshot, existed: true }, category, intake: "member", reporterUserId: id,
        } as never).returning({ id: contentReportsTable.id });
        // A report about a minor holds its material by a claim; an ordinary member report has none.
        if (category === "minor") await db.insert(preservationClaimsTable).values({ reportId: r!.id, targetKind: "overhype", targetKey: target.key, kind: "hold", material: target.material });
        return { pic, reportId: r!.id };
      };
      const admin = await member();
      await db.update(usersTable).set({ isAdmin: true }).where(eq(usersTable.id, admin));
      const preview = (reportId: number) => request(buildTestApp({ kind: "authenticated", userId: admin }, adminReportsRouter)).get(`/api/admin/reports/${reportId}/image`);

      const minor = await reported("minor");
      const other = await reported("harassment");
      const page = await preview(other.reportId);
      assert.equal(page.status, 200);
      assert.ok((page.body as Buffer).equals(await bytesAt(other.pic.markedPath)), "the preview is the page version");

      // The marked copy is lost: the same picture's unmarked original still stands for it.
      const originals = { minor: await bytesAt(minor.pic.storagePath), other: await bytesAt(other.pic.storagePath) };
      for (const { pic } of [minor, other]) await storage.deleteObject(pic.markedPath);
      assert.ok(((await preview(other.reportId)).body as Buffer).equals(originals.other), "the preview falls back to the original");
      const seen = await assessMinorReport(minor.reportId, admin);
      assert.ok(seen.kind === "image" && seen.dataUrl.endsWith(originals.minor.toString("base64")), "so does the view to assess, and the handoff that reads the same way");

      // Both of its own files lost: gone, and never the run's larger file.
      await db.update(contentReportsTable).set({ assessedAt: null }).where(eq(contentReportsTable.id, minor.reportId));
      for (const { pic } of [minor, other]) await storage.deleteObject(pic.storagePath);
      assert.equal((await assessMinorReport(minor.reportId, admin)).kind, "gone");
      await assert.rejects(confirmChildSafety(minor.reportId, admin, null), "nothing is handed over in its place");
      assert.equal((await preview(other.reportId)).status, 404);
    });

    it("the page keeps the screen-size picture; the full view and download get the larger one, to the same audience", async () => {
      const { id, pic } = await maxed();
      const page = await request(app(id)).get(`/api/overhypes/${pic.slug}`);
      assert.equal(page.body.maxed, true);
      assert.equal(page.body.imageUrl, `/api/overhypes/${pic.slug}/image`, "inline display unchanged");
      assert.equal(page.body.fullImageUrl, `/api/overhypes/${pic.slug}/full`);
      assert.equal(page.body.maxIt.run, "done");
      const full = await request(app(null)).get(`/api/overhypes/${pic.slug}/full`).buffer(true).parse((res, cb) => { const c: Buffer[] = []; res.on("data", (d: Buffer) => c.push(d)); res.on("end", () => cb(null, Buffer.concat(c))); });
      assert.equal(full.status, 200, "a public Overhype's larger version to anyone who can open it");
      const meta = await sharp(full.body as Buffer).metadata();
      assert.equal(meta.width, SRC.width * enlargementFactor());
      const small = await request(app(null)).get(`/api/overhypes/${pic.slug}/image`).buffer(true).parse((res, cb) => { const c: Buffer[] = []; res.on("data", (d: Buffer) => c.push(d)); res.on("end", () => cb(null, Buffer.concat(c))); });
      assert.equal((await sharp(small.body as Buffer).metadata()).width, SRC.width, "the screen-size picture is unchanged");
      await db.update(userAiImagesTable).set({ isPublic: false }).where(eq(userAiImagesTable.id, pic.id));
      assert.equal((await request(app(null)).get(`/api/overhypes/${pic.slug}/full`)).status, 404, "a private one's larger version is its audience's only");
    });

    it("a deleted one's full view is the larger file to its owner, until it can no longer be restored (#2022)", async () => {
      const { id, pic } = await maxed();
      await db.update(userAiImagesTable).set({ deletedAt: new Date(), purgeAfter: new Date(Date.now() + 86_400_000) }).where(eq(userAiImagesTable.id, pic.id));
      const read = (userId: string, extra = {}) => request(buildTestApp({ kind: "authenticated", userId }, memesRouter)).get("/api/memes/ai-user/image")
        .query({ storagePath: pic.storagePath, ...extra }).buffer(true)
        .parse((res, cb) => { const c: Buffer[] = []; res.on("data", (d: Buffer) => c.push(d)); res.on("end", () => cb(null, Buffer.concat(c))); });
      const full = await read(id, { full: "1" });
      assert.equal(full.status, 200);
      assert.equal((await sharp(full.body as Buffer).metadata()).width, SRC.width * enlargementFactor());
      assert.match(String(full.headers["cache-control"]), /no-store/, "a restored picture can be maxed later, so its full view is never kept");
      assert.equal((await sharp((await read(id)).body as Buffer).metadata()).width, SRC.width, "the tile's picture is unchanged");
      assert.equal((await read(await member(), { full: "1" })).status, 403, "nobody else's");
      await db.update(userAiImagesTable).set({ purgeAfter: new Date(Date.now() - 1000) }).where(eq(userAiImagesTable.id, pic.id));
      assert.equal((await read(id, { full: "1" })).status, 403, "past its restore window");
      const plain = await overhype(id);
      const unmaxed = await request(buildTestApp({ kind: "authenticated", userId: id }, memesRouter)).get("/api/memes/ai-user/image").query({ storagePath: plain.storagePath, full: "1" });
      assert.equal(unmaxed.status, 200, "one never maxed serves its own picture");
    });

    it("an unmaxed picture's full address serves the screen-size picture, never cached", async () => {
      const id = await legendary();
      const pic = await overhype(id);
      const res = await request(app(id)).get(`/api/overhypes/${pic.slug}/full`);
      assert.equal(res.status, 200);
      assert.match(String(res.headers["cache-control"]), /no-store/);
      const page = await request(app(id)).get(`/api/overhypes/${pic.slug}`);
      assert.equal(page.body.maxed, false);
      assert.equal(page.body.fullImageUrl, page.body.imageUrl);
      assert.equal(page.body.maxIt.available, true);
    });

    it("a member whose membership ended keeps the maxed picture and cannot start a new run", async () => {
      const { id, pic } = await maxed();
      await db.update(membershipEntitlementsTable).set({ lifecycleStatus: "revoked", revokedAt: new Date(), revokedByAdminLabel: "t", revokedReason: "t", sourceStateAsOf: await token() })
        .where(eq(membershipEntitlementsTable.userId, id));
      await db.transaction((tx) => recomputeMembership(tx, id, { asOf: new Date() }));
      const page = await request(app(id)).get(`/api/overhypes/${pic.slug}`);
      assert.equal(page.body.maxed, true, "pictures already maxed stay as they are");
      const other = await overhype(id);
      const res = await press(id, other.slug);
      assert.equal(res.body.reason, "not_entitled");
      assert.equal((await db.select().from(pictureEnlargementsTable).where(and(eq(pictureEnlargementsTable.userId, id), eq(pictureEnlargementsTable.imageId, other.id)))).length, 0);
    });
  });
});
