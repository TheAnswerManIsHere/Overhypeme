/**
 * @purpose "Max it" for Overhypes, step 1 (PLAN_PHASE17_MEME_MAXIT.md D1, D3, D4, D7; Testing Plan "Migration and replay", "Size", "Price", "The picture sent", "Lifecycle and identification"): a run's source kind is fixed and names its source at insert; a done run is checked per kind and never above 36 MP; the size rule's edges, the planned output never above 36 MP for any ratio, Bria used only within its limits and priced by output size; a source is sized and sent as the Overhype renderer draws it; a photo run stores one private larger copy with its own provenance chained to the photo's, leaves the photo untouched, and keeps its place after the photo is purged; the larger copy follows its photo through purge, reports and storage ownership; and every file the upload inventory oracle prints is classified.
 * @subsystem visual-pipeline
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import sharp from "sharp";
import request from "supertest";
import { ValidationError } from "@fal-ai/client";
import { eq, inArray, like, sql } from "drizzle-orm";

import { db } from "@workspace/db";
import {
  asyncJobsTable, factsTable, falPricingCacheTable, imageGenerationRequestsTable, imageProvenanceTable, membershipEntitlementsTable,
  membershipHistoryTable, pictureEnlargementsTable, uploadImageMetadataTable, userAiImagesTable, userGenerationCostsTable, usersTable,
} from "@workspace/db/schema";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, EMPTY_VISUAL_STRATEGY_OVERRIDE } from "@workspace/api-zod";

import aiImagesRouter from "../routes/aiImages.js";
import storageRouter from "../routes/storage.js";
import { recomputeMembership } from "../lib/membershipSources.js";
import { ObjectStorageService } from "../lib/objectStorage.js";
import { contentRowOfObject } from "../lib/objectAccess.js";
import { hashesOfPaths, itemsWithHashes, originalPaths, resolveTarget } from "../lib/reports/targets.js";
import { enlargementHandler } from "../lib/enlargements/job.js";
import { enlargementAllowance } from "../lib/enlargements/allowance.js";
import { photoEnlargedPathsSql } from "../lib/enlargements/files.js";
import { MEASURED_UPSCALES, upscalerReturns } from "./helpers/upscalerDouble.js";
import { ENLARGEMENT_MAX_PIXELS } from "@workspace/db/schema";
import {
  BRIA_ENDPOINT, SEEDVR_ENDPOINT, briaAccepts, endpointsFor, expectedSubmissionUsd, plannedEnlargement, pictureUnits,
  resultSizeOk, sizeRefuses, sizeVerdict,
} from "../lib/enlargements/recipe.js";
import { drawnSource } from "../lib/enlargements/sourcePicture.js";
import { recordEngineRequestCost } from "../lib/memberPictures/spend.js";
import { finishAndStore } from "../lib/provenance/records.js";
import { runContentPurger } from "../jobs/contentPurger.js";
import { __setRenderFalForTest } from "../lib/renderFalTransport.js";
import { __setRecoveryClockForTest } from "../lib/renderRequestRecovery.js";
import { __setOutputClassifierForTest } from "../lib/memberPictures/outputCheck.js";
import { __setReferenceFalUploadForTest } from "../lib/defaultReferenceResolver.js";
import { buildTestApp } from "./helpers/buildTestApp.js";
import { withCast } from "./helpers/gagCast.js";
import { photoBackgrounds } from "./helpers/photoBackground.js";

const photos = photoBackgrounds();
const PREFIX = `t-mmaxsrc-${randomUUID().slice(0, 6)}-`;
const storage = new ObjectStorageService();
const factIds: number[] = [];
let factId = 0;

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
    userId: id, sourceType: "admin_grant", lifecycleStatus: "active", grantedByAdminLabel: "test admin", grantReason: "Overhype max it test",
    sourceStateAsOf: await token(),
  });
  await db.transaction((tx) => recomputeMembership(tx, id, { asOf: new Date() }));
  return id;
}

const pngOf = (size: { width: number; height: number }, color = "#468") =>
  sharp({ create: { ...size, channels: 3, background: color } }).png().toBuffer();

/** A member's uploaded photo of `size`, stored with its own provenance record as an upload is. */
async function photo(userId: string, bytes: Buffer, size: { width: number; height: number }): Promise<string> {
  const { objectPath } = await finishAndStore({
    store: storage, subPathFor: () => `uploads/test-${randomUUID()}`, aclPolicy: { owner: userId, visibility: "private" },
    bytes, kind: "upload", actor: { kind: "member", userId, email: null }, stamp: false, snapshot: { variant: "test" },
  });
  await db.insert(uploadImageMetadataTable).values({ objectPath, width: size.width, height: size.height, fileSizeBytes: bytes.length, userId } as never);
  return objectPath;
}

/** A photo run reserved directly: the start from an Overhype arrives in step 3, and the job is the same either way. */
async function photoRun(userId: string, photoPath: string, size: { width: number; height: number }) {
  const { factor, output } = plannedEnlargement(size);
  const [run] = await db.insert(pictureEnlargementsTable).values({
    sourceKind: "photo", photoPath, userId, requestId: randomUUID(), state: "queued", periodRef: (await enlargementAllowance(userId)).periodRef,
    factor, sourceWidth: size.width, sourceHeight: size.height, intendedWidth: output.width, intendedHeight: output.height,
    recipe: { factor, endpoints: endpointsFor(size), outputFormat: "png" },
  }).returning();
  return run!;
}

async function aiImage(userId: string, size: { width: number; height: number }) {
  const slug = randomUUID().replace(/-/g, "").slice(0, 12);
  const storagePath = await storage.uploadObjectBuffer({ subPath: `ai-bg-v2/test/${randomUUID()}.png`, buffer: await pngOf(size), contentType: "image/png" });
  const markedPath = await storage.uploadObjectBuffer({ subPath: `ai-bg-v2/test/${randomUUID()}.jpg`, buffer: await sharp(await pngOf(size)).jpeg().toBuffer(), contentType: "image/jpeg" });
  const [row] = await db.insert(userAiImagesTable).values({
    userId, factId, gender: "neutral", storagePath, markedPath, imageType: "member_picture", permalinkSlug: slug, isPublic: true,
  } as never).returning({ id: userAiImagesTable.id });
  return { id: row!.id, slug, storagePath };
}

/** The database's own message: drizzle wraps it in "Failed query", with the server's error as the cause. */
async function refusedWith(p: Promise<unknown>, re: RegExp): Promise<void> {
  await assert.rejects(p, (err: unknown) => {
    const e = err as { message?: string; cause?: { message?: string; constraint?: string } };
    const text = `${e.message ?? ""} ${e.cause?.message ?? ""} ${e.cause?.constraint ?? ""}`;
    assert.match(text, re);
    return true;
  });
}

async function runOf(id: number) {
  const [r] = await db.select().from(pictureEnlargementsTable).where(eq(pictureEnlargementsTable.id, id));
  return r!;
}

/** Run the job, each endpoint answering with a picture of the size it really returns (or `size`), or refusing. */
async function runJob(runId: number, answer: (endpoint: string) => "picture" | "refuse" = () => "picture", sent: Buffer[] = [], size?: { width: number; height: number }) {
  const submits: string[] = [];
  const r = await runOf(runId);
  const source = { width: r.sourceWidth!, height: r.sourceHeight! };
  const answers = new Map<string, string>();
  __setReferenceFalUploadForTest(async (bytes: Uint8Array) => { sent.push(Buffer.from(bytes)); return `https://example.test/src-${randomUUID()}.png`; });
  __setRenderFalForTest({
    async submit(endpoint) {
      submits.push(endpoint);
      const id = `req-${randomUUID()}`;
      answers.set(id, answer(endpoint));
      return id;
    },
    async status() { return "COMPLETED"; },
    async result(endpoint, id) {
      if (answers.get(id) === "refuse") {
        throw new ValidationError({ message: "Unprocessable Entity", status: 422, body: { detail: [{ loc: ["body", "image_url"], msg: "flagged", type: "content_policy_violation" }] } });
      }
      const out = size ?? upscalerReturns(endpoint, source, Number(r.factor));
      return { image: { url: `data:image/png;base64,${(await pngOf(out, "#a64")).toString("base64")}` } };
    },
    async history() { return []; },
  });
  try {
    return { result: await enlargementHandler.run({ enlargementId: runId }, {} as never), submits };
  } finally {
    __setRenderFalForTest(null);
  }
}

async function bytesAt(objectPath: string): Promise<Buffer | null> {
  try {
    const res = await storage.downloadObject(await storage.getObjectEntityFile(storage.normalizeObjectEntityPath(objectPath)));
    return res.ok ? Buffer.from(await res.arrayBuffer()) : null;
  } catch {
    return null;
  }
}

describe('"Max it" for Overhypes, step 1: sources, size and lifecycle', () => {
  before(async () => {
    photos.setUp();
    process.env["FAL_AI_API_KEY"] ??= "test-fal-key";
    const f = await insertLiveFact(
      { text: `{NAME} maxes an Overhype ${randomUUID().slice(0, 6)}`, enrichment: buildPlaceholderFactEnrichment() },
      withCast({ ...EMPTY_VISUAL_STRATEGY_OVERRIDE, coreSceneOverride: "{NAME} maxes an Overhype." }),
    );
    factIds.push(f.id);
    factId = f.id;
    __setOutputClassifierForTest(async () => ({ outcome: "accept", score: 0.01, model: "t", raw: {}, isNsfwTag: false }) as never);
    __setRecoveryClockForTest({ sleep: async () => {} });
  });
  after(async () => {
    await photos.tearDown();
    __setReferenceFalUploadForTest(null);
    __setOutputClassifierForTest(null);
    __setRecoveryClockForTest(null);
    const runs = await db.select({ id: pictureEnlargementsTable.id }).from(pictureEnlargementsTable).where(like(pictureEnlargementsTable.userId, `${PREFIX}%`));
    if (runs.length) {
      await db.delete(asyncJobsTable).where(inArray(asyncJobsTable.dedupeKey, runs.map((r) => `enlargement:${r.id}`)));
      await db.delete(imageGenerationRequestsTable).where(inArray(imageGenerationRequestsTable.enlargementId, runs.map((r) => r.id)));
    }
    await db.delete(uploadImageMetadataTable).where(like(uploadImageMetadataTable.userId, `${PREFIX}%`));
    await db.delete(membershipHistoryTable).where(like(membershipHistoryTable.userId, `${PREFIX}%`));
    await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`));
    if (factIds.length) await db.delete(factsTable).where(inArray(factsTable.id, factIds));
  });

  describe("the schema (migration 0240)", () => {
    it("a run's kind defaults to an AI Image, must name its source at insert, and never changes", async () => {
      const id = await member();
      const o = await aiImage(id, { width: 640, height: 512 });
      const base = { userId: id, requestId: randomUUID(), periodRef: "day:2026-12-18", factor: 3 };
      const [legacy] = await db.insert(pictureEnlargementsTable).values({ ...base, imageId: o.id }).returning();
      assert.equal(legacy!.sourceKind, "ai_image", "the previous release's insert is an AI Image run");
      await refusedWith(db.insert(pictureEnlargementsTable).values({ ...base, requestId: randomUUID() }), /names its ai_image source/);
      await refusedWith(db.insert(pictureEnlargementsTable).values({ ...base, requestId: randomUUID(), sourceKind: "photo" }), /names its photo source/);
      await refusedWith(db.insert(pictureEnlargementsTable).values({ ...base, requestId: randomUUID(), sourceKind: "photo", photoPath: "/objects/x", imageId: o.id }), /source_kind_check/);
      await refusedWith(db.update(pictureEnlargementsTable).set({ sourceKind: "photo" }).where(eq(pictureEnlargementsTable.id, legacy!.id)), /fixed at insert/);
      // A purge may clear the reference: the run stays, still counted.
      await db.delete(userAiImagesTable).where(eq(userAiImagesTable.id, o.id));
      const detached = await runOf(legacy!.id);
      assert.equal(detached.imageId, null);
      assert.equal(detached.sourceKind, "ai_image");
    });

    it("one active run per photo; a done photo run needs one file, an AI Image run two; never above 36 MP", async () => {
      const id = await member();
      const path = await photo(id, await pngOf({ width: 600, height: 600 }), { width: 600, height: 600 });
      const run = await photoRun(id, path, { width: 600, height: 600 });
      await refusedWith(photoRun(id, path, { width: 600, height: 600 }), /UQ_picture_enlargements_active_photo/);
      await refusedWith(db.update(pictureEnlargementsTable).set({ state: "done", finishedAt: new Date() }).where(eq(pictureEnlargementsTable.id, run.id)), /done_check/);
      await db.update(pictureEnlargementsTable).set({ state: "done", finishedAt: new Date(), enlargedPath: "/objects/x.png", outputWidth: 6000, outputHeight: 6000 })
        .where(eq(pictureEnlargementsTable.id, run.id));
      await refusedWith(db.update(pictureEnlargementsTable).set({ outputWidth: 6001 }).where(eq(pictureEnlargementsTable.id, run.id)), /output_ceiling_check/);
      const o = await aiImage(id, { width: 640, height: 512 });
      const [ov] = await db.insert(pictureEnlargementsTable).values({ userId: id, imageId: o.id, requestId: randomUUID(), periodRef: "day:2026-12-18", factor: 3 }).returning();
      await refusedWith(db.update(pictureEnlargementsTable).set({ state: "done", finishedAt: new Date(), enlargedPath: "/objects/y.png" }).where(eq(pictureEnlargementsTable.id, ov!.id)), /done_check/);
    });
  });

  describe("the size rule (D3)", () => {
    it("decides at the edges: 511/512 px, 2,999/3,000 px and 24 MP", () => {
      assert.equal(sizeVerdict({ width: 511, height: 900 }), "too_small");
      assert.equal(sizeVerdict({ width: 512, height: 900 }), null);
      assert.equal(sizeVerdict({ width: 2999, height: 4000 }), null);
      assert.equal(sizeVerdict({ width: 3000, height: 4000 }), "not_needed");
      assert.equal(sizeVerdict({ width: 4000, height: 6000 }), "not_needed_final");
      assert.equal(sizeVerdict({ width: 3999, height: 6000 }), "not_needed");
      assert.equal(sizeRefuses("not_needed", true), false, "the override");
      assert.equal(sizeRefuses("not_needed", false), true);
      assert.equal(sizeRefuses("not_needed_final", true), true, "no override from 24 MP");
      assert.equal(sizeRefuses("too_small", true), true);
    });

    it("plans every output at the source's ratio, at most 3× a side and never above 36 MP", () => {
      for (const w of [512, 513, 777, 1000, 1024, 1080, 1500, 1920, 2048, 2316, 2999, 3000, 3024, 3088, 3500, 4032, 4999]) {
        for (const ratio of [1, 4 / 3, 16 / 9, 9 / 16, 3 / 4, 2.5, 0.4]) {
          const source = { width: w, height: Math.max(1, Math.round(w / ratio)) };
          if (sizeRefuses(sizeVerdict(source), true)) continue;
          const { factor, output } = plannedEnlargement(source);
          assert.ok(factor >= 1 && factor <= 3, `${JSON.stringify(source)} factor ${factor}`);
          assert.ok(output.width * output.height <= ENLARGEMENT_MAX_PIXELS, `${JSON.stringify(source)} → ${JSON.stringify(output)}`);
          assert.equal(output.width, Math.round(source.width * factor));
          assert.equal(output.height, Math.round(source.height * factor));
          for (const endpoint of endpointsFor(source)) {
            const back = upscalerReturns(endpoint, source, factor);
            assert.ok(back.width * back.height <= ENLARGEMENT_MAX_PIXELS, `${endpoint} ${JSON.stringify(source)} × ${factor} comes back ${JSON.stringify(back)}`);
            assert.equal(resultSizeOk(endpoint, output, back), true, `${endpoint} ${JSON.stringify(source)} × ${factor}: ${JSON.stringify(back)} for ${JSON.stringify(output)}`);
          }
        }
      }
      assert.deepEqual(plannedEnlargement({ width: 1024, height: 1024 }), { factor: 3, output: { width: 3072, height: 3072 } });
      assert.deepEqual(plannedEnlargement({ width: 3000, height: 3000 }), { factor: 2, output: { width: 6000, height: 6000 } });
      assert.equal(resultSizeOk(SEEDVR_ENDPOINT, { width: 6000, height: 6000 }, { width: 6000, height: 6000 }), true, "an exact 6,000 × 6,000 result is valid");
      assert.equal(resultSizeOk(SEEDVR_ENDPOINT, { width: 6000, height: 6000 }, { width: 6001, height: 6000 }), false, "never above 36 MP, within the tolerance or not");
    });

    it("the doubles return what the live upscalers returned, and the rule accepts each one at most 36 MP (Issue #2073)", () => {
      for (const m of MEASURED_UPSCALES) {
        const name = `${m.endpoint} ${m.source.width}×${m.source.height} × ${m.factor}`;
        assert.deepEqual(upscalerReturns(m.endpoint, m.source, m.factor), m.returned, name);
        const planned = { width: Math.round(m.source.width * m.factor), height: Math.round(m.source.height * m.factor) };
        assert.equal(resultSizeOk(m.endpoint, planned, m.returned), m.returned.width * m.returned.height <= ENLARGEMENT_MAX_PIXELS, name);
      }
      // SeedVR2 took 3,088 × 2,316 at 2.24 to 36.03 MP: the plan leaves room for the rounding.
      assert.equal(plannedEnlargement({ width: 3088, height: 2316 }).factor, 2.23);
    });

    it("uses Bria only within its limits, and prices it by output size", () => {
      assert.equal(briaAccepts({ width: 4000, height: 4200 }), true);
      assert.equal(briaAccepts({ width: 4100, height: 4200 }), false, "over 16.8 MP");
      assert.deepEqual(endpointsFor({ width: 4100, height: 4200 }), [SEEDVR_ENDPOINT]);
      assert.deepEqual(endpointsFor({ width: 1024, height: 1024 }), [SEEDVR_ENDPOINT, BRIA_ENDPOINT]);
      assert.equal(pictureUnits(BRIA_ENDPOINT, { width: 4800, height: 5000 }), 1, "24 MP of output is the lower tier");
      assert.equal(pictureUnits(BRIA_ENDPOINT, { width: 4801, height: 5000 }), 2);
      assert.equal(expectedSubmissionUsd(BRIA_ENDPOINT, { width: 6000, height: 6000 }), 0.16);
      assert.equal(expectedSubmissionUsd(BRIA_ENDPOINT, { width: 3072, height: 3072 }), 0.08);
      assert.equal(pictureUnits(SEEDVR_ENDPOINT, { width: 6000, height: 6000 }), 1, "SeedVR2 is priced by its megapixels instead");
      assert.ok(Math.abs(expectedSubmissionUsd(SEEDVR_ENDPOINT, { width: 6000, height: 6000 }) - 0.036) < 1e-9);
    });

    it("a cached flat Bria rate never prices a large output as a small one", async () => {
      const id = await member();
      const [prior] = await db.select().from(falPricingCacheTable).where(eq(falPricingCacheTable.endpointId, BRIA_ENDPOINT));
      await db.insert(falPricingCacheTable).values({ endpointId: BRIA_ENDPOINT, unitPrice: "0.08", unit: "image", fetchedAt: new Date() } as never)
        .onConflictDoUpdate({ target: falPricingCacheTable.endpointId, set: { unitPrice: "0.08", unit: "image", fetchedAt: new Date() } as never });
      try {
        const engine = { endpointId: BRIA_ENDPOINT, estimatedCostUsdPerCall: 0.16 };
        const genId = Math.floor(Math.random() * 1e9) + 1e9;
        await recordEngineRequestCost({ userId: id, engine, input: { image_size: { width: 6000, height: 6000 } }, generationRequestId: genId, megapixels: 36 });
        const [cost] = await db.select().from(userGenerationCostsTable).where(eq(userGenerationCostsTable.jobReferenceId, `genreq:${genId}`));
        assert.equal(Number(cost!.computedCostUsd), 0.16);
        assert.equal(cost!.isEstimated, false, "the published rate, sized");
      } finally {
        if (prior) await db.update(falPricingCacheTable).set(prior as never).where(eq(falPricingCacheTable.endpointId, BRIA_ENDPOINT));
        else await db.delete(falPricingCacheTable).where(eq(falPricingCacheTable.endpointId, BRIA_ENDPOINT));
        await db.delete(userGenerationCostsTable).where(eq(userGenerationCostsTable.userId, id));
      }
    });
  });

  describe("the picture as the renderer draws it (D3)", () => {
    it("sizes and sends a rotated phone JPEG in its drawn orientation", async () => {
      const tagged = await sharp(await pngOf({ width: 900, height: 600 }, "#c33")).jpeg().withMetadata({ orientation: 6 }).toBuffer();
      const drawn = await drawnSource(tagged);
      assert.deepEqual(drawn!.size, { width: 600, height: 900 }, "the canvas applies the tag; sharp's metadata does not");
      const sent = await sharp(drawn!.bytes).metadata();
      assert.deepEqual([sent.width, sent.height, sent.orientation ?? 1], [600, 900, 1], "the upscaler gets the picture upright, with no tag to misread");
    });

    it("sizes and sends an animated picture as its first frame", async () => {
      const frameA = await sharp({ create: { width: 700, height: 600, channels: 4, background: "#36c" } }).png().toBuffer();
      const frameB = await sharp({ create: { width: 700, height: 600, channels: 4, background: "#c63" } }).png().toBuffer();
      const animated = await sharp([frameA, frameB], { join: { animated: true } }).gif().toBuffer();
      assert.equal((await sharp(animated).metadata()).pages, 2);
      const drawn = await drawnSource(animated);
      assert.deepEqual(drawn!.size, { width: 700, height: 600 });
      assert.equal((await sharp(drawn!.bytes).metadata()).pages ?? 1, 1);
    });

    it("sends a plain picture's stored bytes unchanged", async () => {
      const plain = await pngOf({ width: 800, height: 600 });
      assert.equal((await drawnSource(plain))!.bytes, plain);
    });

    it("an AI Image at 3,000 px is not needed unless overridden; a planned output is stored at start", async () => {
      const id = await legendary();
      const big = await aiImage(id, { width: 3000, height: 3000 });
      const app = buildTestApp({ kind: "authenticated", userId: id }, aiImagesRouter);
      const refused = await request(app).post(`/api/ai-images/${big.slug}/max`).send({ requestId: randomUUID() });
      assert.equal(refused.status, 403);
      assert.equal(refused.body.reason, "not_needed");
      const overridden = await request(app).post(`/api/ai-images/${big.slug}/max`).send({ requestId: randomUUID(), override: true });
      assert.equal(overridden.status, 202, JSON.stringify(overridden.body));
      const run = await runOf(overridden.body.run.id);
      assert.deepEqual([run.sourceWidth, run.sourceHeight, run.intendedWidth, run.intendedHeight, Number(run.factor)], [3000, 3000, 6000, 6000, 2]);
      assert.deepEqual(run.recipe.endpoints, [SEEDVR_ENDPOINT, BRIA_ENDPOINT]);
    });

    it("a run the previous release reserved without a size is planned when its original is first read", async () => {
      const id = await legendary();
      const o = await aiImage(id, { width: 640, height: 512 });
      const [legacy] = await db.insert(pictureEnlargementsTable).values({
        userId: id, imageId: o.id, requestId: randomUUID(), periodRef: (await enlargementAllowance(id)).periodRef, factor: 3,
      }).returning();
      // The fake answers at the planned size, which the job fills in before it submits.
      const before = await runOf(legacy!.id);
      assert.equal(before.intendedWidth, null);
      const r = await runJobAfterPlan(legacy!.id);
      assert.equal(r.result.ok, true, JSON.stringify(r.result));
      const after = await runOf(legacy!.id);
      assert.deepEqual([after.sourceWidth, after.sourceHeight, after.intendedWidth, after.intendedHeight, after.outputWidth], [640, 512, 1920, 1536, 1920]);
    });
  });

  describe("a photo run (D4, D7)", () => {
    it("stores one private larger copy with its own provenance, chained to the photo's; the photo is untouched", async () => {
      const id = await legendary();
      const bytes = await pngOf({ width: 600, height: 520 }, "#2a7");
      const path = await photo(id, bytes, { width: 600, height: 520 });
      const run = await photoRun(id, path, { width: 600, height: 520 });
      const sent: Buffer[] = [];
      const { result, submits } = await runJob(run.id, () => "picture", sent);
      assert.equal(result.ok, true, JSON.stringify(result));
      assert.deepEqual(submits, [SEEDVR_ENDPOINT]);
      assert.equal(sent.length, 1);
      assert.ok(sent[0]!.equals(bytes), "the stored photo at full size, never a reference copy");
      const done = await runOf(run.id);
      assert.equal(done.state, "done");
      assert.equal(done.enlargedMarkedPath, null, "a photo run publishes one file");
      assert.deepEqual([done.outputWidth, done.outputHeight], [1808, 1568], "1,800 × 1,560, as SeedVR2 rounds it");
      assert.ok(done.enlargedPath!.startsWith("/objects/photo-maxed/"));
      const big = await sharp((await bytesAt(done.enlargedPath!))!).metadata();
      assert.deepEqual([big.width, big.height], [1808, 1568]);
      assert.ok((await bytesAt(path))!.equals(bytes), "the original is kept, unchanged");
      const [rec] = await db.select().from(imageProvenanceTable).where(eq(imageProvenanceTable.objectPath, done.enlargedPath!));
      const [src] = await db.select().from(imageProvenanceTable).where(eq(imageProvenanceTable.objectPath, path));
      assert.equal(rec!.kind, "ai_enlarged");
      assert.equal(rec!.sourceProvenanceId, src!.id, "chained to the photo's own record");
      // Its own hash finds the photo; the photo's own path names it as its file.
      const copies = await itemsWithHashes(await hashesOfPaths([done.enlargedPath!]));
      assert.ok(copies.some((c) => c.kind === "photo" && c.key === path));
      assert.deepEqual(await originalPaths("photo", path), [path, done.enlargedPath]);
      const target = await resolveTarget("photo", path);
      assert.deepEqual(target.material.objectPaths, [path, done.enlargedPath]);
      const owner = await contentRowOfObject(done.enlargedPath!);
      assert.deepEqual(owner, { kind: "other", isLive: true, ownerId: id, restricted: false }, "the photo's own, live and restricted with it");
      for (const viewer of [{ kind: "unauthenticated" as const }, { kind: "authenticated" as const, userId: await member() }]) {
        const res = await request(buildTestApp(viewer, storageRouter)).get(`/api/storage${done.enlargedPath}`);
        assert.notEqual(res.status, 200, "never served to anyone but the server");
      }
    });

    it("a photo whose sides the upscaler rounds is maxed, at the size it came back (Issue #2073)", async () => {
      const id = await legendary();
      for (const [size, answer, back] of [
        [{ width: 1000, height: 750 }, () => "picture" as const, [3008, 2256]],
        // Bria, after SeedVR2 refuses, returns the planned size itself.
        [{ width: 1001, height: 777 }, (e: string) => (e === SEEDVR_ENDPOINT ? "refuse" as const : "picture" as const), [3003, 2331]],
      ] as const) {
        const path = await photo(id, await pngOf(size), size);
        const run = await photoRun(id, path, size);
        const { result } = await runJob(run.id, answer);
        assert.equal(result.ok, true, JSON.stringify(result));
        const done = await runOf(run.id);
        assert.deepEqual([done.state, done.outputWidth, done.outputHeight], ["done", ...back]);
        const big = await sharp((await bytesAt(done.enlargedPath!))!).metadata();
        assert.deepEqual([big.width, big.height], back, "kept exactly as the upscaler made it");
      }
    });

    it("a result of the wrong size publishes nothing and gives the place back", async () => {
      const id = await legendary();
      const size = { width: 1000, height: 750 };
      const path = await photo(id, await pngOf(size), size);
      const run = await photoRun(id, path, size);
      await runJob(run.id, () => "picture", [], { width: 2000, height: 1504 });
      const failed = await runOf(run.id);
      assert.deepEqual([failed.state, failed.failureCode, failed.enlargedPath], ["failed", "enlargement_wrong_size", null]);
      assert.equal((await enlargementAllowance(id)).used, 0);
    });

    it("a photo SeedVR2 refuses outside Bria's limits fails and gives its place back", async () => {
      const id = await legendary();
      const size = { width: 4100, height: 4200 };
      const path = await photo(id, await pngOf(size), size);
      const run = await photoRun(id, path, size);
      const { submits } = await runJob(run.id, () => "refuse");
      assert.deepEqual(submits, [SEEDVR_ENDPOINT], "Bria is never sent a picture over 16.8 MP");
      assert.equal((await runOf(run.id)).state, "failed");
      assert.equal((await enlargementAllowance(id)).used, 0);
    });

    it("a photo removed before publication publishes nothing", async () => {
      const id = await legendary();
      const path = await photo(id, await pngOf({ width: 600, height: 600 }), { width: 600, height: 600 });
      const run = await photoRun(id, path, { width: 600, height: 600 });
      await db.update(uploadImageMetadataTable).set({ deletedAt: new Date() }).where(eq(uploadImageMetadataTable.objectPath, path));
      await runJob(run.id);
      const r = await runOf(run.id);
      assert.equal(r.state, "failed");
      assert.equal(r.failureCode, "enlargement_picture_gone");
    });

    it("the photo's purge destroys its larger copy and keeps the run's place, unnamed", async () => {
      const id = await legendary();
      const path = await photo(id, await pngOf({ width: 600, height: 600 }), { width: 600, height: 600 });
      const run = await photoRun(id, path, { width: 600, height: 600 });
      await runJob(run.id);
      const done = await runOf(run.id);
      const [gathered] = await db.select({ p: photoEnlargedPathsSql }).from(uploadImageMetadataTable).where(eq(uploadImageMetadataTable.objectPath, path));
      assert.deepEqual(gathered!.p, [done.enlargedPath]);
      await db.update(uploadImageMetadataTable).set({ deletedAt: new Date(Date.now() - 60_000), purgeAfter: new Date(Date.now() - 1000) }).where(eq(uploadImageMetadataTable.objectPath, path));
      await runContentPurger({ photoPaths: [path] });
      assert.equal(await bytesAt(done.enlargedPath!), null, "the larger copy goes with its photo");
      assert.equal(await bytesAt(path), null);
      const after = await runOf(run.id);
      assert.equal(after.photoPath, null);
      assert.equal(after.state, "done");
      assert.equal((await enlargementAllowance(id)).used, 1, "the place stays spent");
    });
  });

  describe("the upload inventory oracle (Testing Plan, Lifecycle and identification)", () => {
    // Every file that finds or handles an uploaded photo's stored file either handles the larger copy (it names
    // one of the photo-enlargement helpers) or is recorded here as not touching a photo's files, with why.
    const HANDLES = /photoEnlargedPathsSql|uploadObjectPaths|enlargedPhotoOwnersSql|readPhotoSource/;
    const DOES_NOT_TOUCH_FILES: Record<string, string> = {
      "lib/adminMemberContent.ts": "lists a member's photos for admin support; reads rows",
      "lib/contentTakedown.ts": "marks the photo's row ended; its files, the larger copy included, follow the row through objectAccess and the purge",
      "lib/contentVisibility.ts": "the live rule over rows",
      "lib/imagePromptAttempts.ts": "names a photo as a drawing's reference; reads rows",
      "lib/enlargements/overhypes.ts": "reads whether a maxed photo is still live and unrestricted before redrawing its Overhypes; never its files",
      "lib/enlargements/overhypeMaxIt.ts": "reads an Overhype's photo's recorded size for the size rule's answer before a press (step 3, D3, D8); never its files",
      "lib/memberPictures/friendPhoto.ts": "a friend's photo is never maxed (D2), so it has no larger copy",
      "lib/memberPictures/photoCheckJob.ts": "the subject check of a photo; reads the photo, never its copies",
      "lib/memberPictures/someoneElse.ts": "Someone Else permission over rows",
      "lib/myContent.ts": "lists and deletes rows (soft delete); the purge destroys files",
      "lib/pictureCopies/maker.ts": "makes a photo's screen-size copies from its own stored file, never its larger copy; copies go with their photo through destroyStoredFiles (Issue #2017)",
      "lib/pictureCopies/work.ts": "decides when a photo's screen-size copies are made, over upload rows; touches no larger copy (Issue #2017)",
      "lib/photoSubjectCheck.ts": "the subject check of a photo; reads the photo",
      "lib/photoSize.ts": "measures a photo's original for the minimum photo size and records it on the row (PLAN_MIN_PHOTO_SIZE.md); never its copies",
      "lib/profilePhoto.ts": "which photo is the profile photo; the larger copy is never one (D4)",
      "lib/reports/common.ts": "a report target's owner, by row",
      "lib/reports/copyright.ts": "copyright report rows",
      "lib/reports/restrictionSql.ts": "the restriction rule over rows",
      "lib/reports/someoneElse.ts": "Someone Else reports, by row",
      "lib/seed.ts": "seed rows",
      "lib/sourceImageAnalysis/index.ts": "analyses a photo; reads the photo",
      "lib/uploadOwnership.ts": "who owns a photo, by row",
      "lib/userImageUpload.ts": "stores a new upload; nothing has been maxed yet",
      "lib/vendorCleanup.ts": "copies at fal, recorded per photo path; a photo run's copy is recorded the same way",
      "routes/adminReports.ts": "previews a report's recorded material, which `resolveTarget` and `originalPaths` now give",
      "routes/users.ts": "the profile photo's route; reads the photo",
      "testing/legacyFixture/allowlist.ts": "the fixture predates Max it",
      "testing/legacyFixture/export.ts": "the fixture predates Max it",
      "testing/legacyFixture/load.ts": "counts the fixture's rows after migration 0248 runs on it; the fixture predates Max it",
      "testing/legacyFixture/media.ts": "the fixture predates Max it",
    };
    it("classifies every file the oracle prints", () => {
      const root = join(import.meta.dirname, "..");
      const files: string[] = [];
      const walk = (dir: string) => {
        for (const name of readdirSync(dir)) {
          const p = join(dir, name);
          if (statSync(p).isDirectory()) { if (name !== "__tests__") walk(p); continue; }
          if (!/\.tsx?$/.test(name) || /\.test\./.test(name)) continue;
          if (/upload_image_metadata|uploadImageMetadataTable/.test(readFileSync(p, "utf8"))) files.push(relative(root, p));
        }
      };
      walk(root);
      const unclassified = files.filter((f) => !HANDLES.test(readFileSync(join(root, f), "utf8")) && !(f in DOES_NOT_TOUCH_FILES));
      assert.deepEqual(unclassified, [], "a new file handling uploaded photos: handle the larger copy, or record why it does not touch files");
      for (const f of ["jobs/contentPurger.ts", "lib/accountDeletion.ts", "lib/objectAccess.ts", "lib/reports/targets.ts", "lib/reports/childSafetyDisposal.ts", "lib/enlargements/job.ts"]) {
        assert.match(readFileSync(join(root, f), "utf8"), HANDLES, `${f} handles the larger copy`);
      }
    });
  });
});

/** `runJob` for a run whose planned size is only known once the job has read the original. */
async function runJobAfterPlan(runId: number) {
  const r = await runOf(runId);
  const original = await bytesAt((await db.select({ p: userAiImagesTable.storagePath }).from(userAiImagesTable).where(eq(userAiImagesTable.id, r.imageId!)))[0]!.p);
  const drawn = await drawnSource(original!);
  const output = upscalerReturns(SEEDVR_ENDPOINT, drawn!.size, plannedEnlargement(drawn!.size, Number(r.factor)).factor);
  __setReferenceFalUploadForTest(async () => `https://example.test/src-${randomUUID()}.png`);
  __setRenderFalForTest({
    async submit() { return `req-${randomUUID()}`; },
    async status() { return "COMPLETED"; },
    async result() { return { image: { url: `data:image/png;base64,${(await pngOf(output, "#a64")).toString("base64")}` } }; },
    async history() { return []; },
  });
  try {
    return { result: await enlargementHandler.run({ enlargementId: runId }, {} as never) };
  } finally {
    __setRenderFalForTest(null);
  }
}
