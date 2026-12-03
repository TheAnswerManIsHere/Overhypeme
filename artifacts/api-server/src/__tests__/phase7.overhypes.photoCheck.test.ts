/**
 * Overhypes, Phase 1 (plan docs/plans/PLAN_PHASE7_OVERHYPES.md §1, Issue
 * #1346): a photo's subject check is asked once, when the photo is ingested,
 * and its answer is stored and only read afterwards.
 *
 * The invariants held here:
 *   - every way a photo the picker offers arrives (a meme upload, an avatar
 *     upload, Google's picture copied in) queues one check, and none of them
 *     waits for it;
 *   - the check stores person, pet or unusable, or records that it could not
 *     run; a check that dies reads as failed, and nothing retries it on its own:
 *     a job the queue takes back from a stopped holder records failed without
 *     a call, and Check again then gets a check of its own;
 *   - asking never throws, even when the photo cannot be read back;
 *   - reading a photo's check never calls the vision check, and asking again
 *     for a photo with a verdict calls nothing;
 *   - the backfill checks each unchecked photo once, prices itself first,
 *     refuses at its allowance, and a second run is a no-op.
 */
import { describe, it, before, after, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { and, eq, like, sql } from "drizzle-orm";
import request from "supertest";
import sharp from "sharp";
import type { Request, Response } from "express";

import { db, usersTable } from "@workspace/db";
import { adminConfigTable, asyncJobsTable, uploadImageMetadataTable } from "@workspace/db/schema";
import { SOURCE_IMAGE_ANALYZER_VERSION } from "@workspace/api-zod";

import { __setTier3ForTest } from "../lib/sourceImageAnalysis/index.js";
import { __setReferenceFalUploadForTest } from "../lib/defaultReferenceResolver.js";
import { processAndStoreUserUpload } from "../lib/userImageUpload.js";
import { PHOTO_CONFIRMATION } from "../lib/photoConfirmation.js";
import { copyProviderPictureIn, type PictureFetcher } from "../lib/providerPicture.js";
import { PHOTO_SUBJECT_CHECK_QUEUE, readSubjectCheck, requestSubjectCheck, storedSubjectOf, type AdmittedSubjectCheck } from "../lib/photoSubjectCheck.js";
import {
  PHOTO_CHECK_RECOVERY_PROTOCOL, backfillSubjectChecks, photoSubjectCheckHandler, registerPhotoSubjectCheckHandler, runPhotoSubjectCheck,
} from "../lib/memberPictures/photoCheckJob.js";
import { asyncJobsTick, recoverStuckProcessing } from "../lib/asyncJobs.js";
import { __setClassifierUploadForTest } from "../lib/moderation/nsfwClassifier.js";
import { bustConfigCache } from "../lib/adminConfig.js";
import { __resetPauseCacheForTest, __setPauseReaderForTest, type AiPauseState } from "../lib/costLedger/pause.js";
import { listUploadsPage } from "../lib/myContent.js";
import { buildTestApp } from "./helpers/buildTestApp.js";
import { acceptCurrentLegal } from "./helpers/legalAcceptance.js";
import { solidJpeg } from "./helpers/photoBackground.js";
import usersRouter from "../routes/users.js";

const PREFIX = `t-ohpc-${randomUUID().slice(0, 6)}-`;
const PERSON = {
  hasUsableHumanFace: true, hasUsableSubject: true, subjectKind: "human",
  subjectCount: 1, warnings: [], suggestedRenderMode: "human_identity_i2i",
} as const;
const PET = { ...PERSON, subjectKind: "animal", hasUsableHumanFace: false, suggestedRenderMode: "nonhuman_subject_i2i" } as const;

const t = uploadImageMetadataTable;
let visionCalls = 0;
const vision = (answer: unknown | (() => unknown)) => __setTier3ForTest(async () => {
  visionCalls += 1;
  return (typeof answer === "function" ? (answer as () => unknown)() : answer) as never;
});

describe("a photo's subject check is asked at ingestion and stored (plan PLAN_PHASE7_OVERHYPES.md §1)", () => {
  const storageRoot = fs.mkdtempSync(path.join(os.tmpdir(), "photo-subject-check-"));
  const env: Record<string, string> = {
    STORAGE_BACKEND: "local-double",
    STORAGE_DOUBLE_DIR: storageRoot,
    PRIVATE_OBJECT_DIR: "/ohpc-test-bucket/private",
    PUBLIC_OBJECT_SEARCH_PATHS: "/ohpc-test-bucket/public",
  };
  // No moderation vendor, as providerPicture.test.ts: the pipeline runs its
  // non-production bypass.
  const unset = ["FAL_AI_API_KEY", "FAL_KEY", "AI_BACKEND"];
  const saved: Record<string, string | undefined> = {};

  before(() => {
    for (const [k, v] of Object.entries(env)) { saved[k] = process.env[k]; process.env[k] = v; }
    for (const k of unset) { saved[k] = process.env[k]; delete process.env[k]; }
  });
  after(async () => {
    await db.delete(asyncJobsTable).where(and(eq(asyncJobsTable.queue, PHOTO_SUBJECT_CHECK_QUEUE), like(sql`${asyncJobsTable.payload}->>'userId'`, `${PREFIX}%`)));
    await db.delete(t).where(like(t.userId, `${PREFIX}%`));
    await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`));
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    fs.rmSync(storageRoot, { recursive: true, force: true });
  });
  beforeEach(() => {
    visionCalls = 0;
    vision(PERSON);
    __setReferenceFalUploadForTest(async () => "https://example.test/member-reference.jpg");
  });
  afterEach(() => {
    __setTier3ForTest(null);
    __setReferenceFalUploadForTest(null);
  });

  async function member(): Promise<string> {
    const id = `${PREFIX}${randomUUID()}`;
    const now = new Date();
    await db.insert(usersTable).values({
      id, email: `${id}@test.local`, emailVerifiedAt: now, onboardingCompletedAt: now, dateOfBirth: "1990-05-05",
    });
    await acceptCurrentLegal(id);
    return id;
  }

  /** The pipeline's request and response, as the Google copy builds them. */
  function context(userId: string): { req: Request; res: Response; status: () => number | null } {
    let status: number | null = null;
    const noop = () => {};
    const req = {
      isAuthenticated: () => true, user: { id: userId, membershipTier: "registered", isRealAdmin: false },
      ip: null, headers: {}, originalUrl: "/storage/upload-meme",
      log: { error: noop, warn: noop, info: noop, debug: noop, trace: noop, fatal: noop, child: () => req.log },
    } as unknown as Request;
    const res = { status(code: number) { status = code; return res; }, json() { return res; }, setHeader() { return res; } } as unknown as Response;
    return { req, res, status: () => status };
  }

  const row = async (objectPath: string) => (await db.select().from(t).where(eq(t.objectPath, objectPath)))[0]!;
  /** A photo's check jobs, oldest first: one per admitted request. */
  const jobsFor = (objectPath: string) => db.select({ id: asyncJobsTable.id, payload: asyncJobsTable.payload, status: asyncJobsTable.status })
    .from(asyncJobsTable)
    .where(and(eq(asyncJobsTable.queue, PHOTO_SUBJECT_CHECK_QUEUE), like(asyncJobsTable.dedupeKey, `${objectPath}@%`)))
    .orderBy(asyncJobsTable.id);
  /** The check is queued in the background: wait for it to land, never for the check itself. */
  async function queued(objectPath: string, jobs = 1): Promise<void> {
    for (let i = 0; i < 50; i++) {
      if ((await row(objectPath)).subjectCheckState === "pending" && (await jobsFor(objectPath)).length === jobs) return;
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.fail(`no check was queued for ${objectPath}`);
  }
  /** The latest admitted check for a photo, as its job carries it. */
  const latest = async (objectPath: string) => (await jobsFor(objectPath)).at(-1)!.payload as AdmittedSubjectCheck;
  /** Run the latest admitted check, as the job's handler would on a fresh claim. */
  const runLatest = async (objectPath: string) => runPhotoSubjectCheck(await latest(objectPath));

  async function seedPhoto(userId: string): Promise<string> {
    const { req, res } = context(userId);
    const stored = await processAndStoreUserUpload(req, res, solidJpeg(), "image/jpeg", { variant: "meme", confirmation: PHOTO_CONFIRMATION.version });
    assert.ok(stored, "the meme upload is stored");
    return stored.objectPath;
  }

  it("a meme upload, an avatar upload and Google's picture each queue one check, and none waits for it", async () => {
    // A check that would never answer: an upload that waited on it would hang.
    __setTier3ForTest(() => new Promise(() => {}));
    const userId = await member();

    const meme = context(userId);
    const memeUpload = await processAndStoreUserUpload(meme.req, meme.res, solidJpeg(), "image/jpeg", { variant: "meme", confirmation: PHOTO_CONFIRMATION.version });
    assert.ok(memeUpload, `the meme upload is stored (status ${meme.status()})`);
    await queued(memeUpload.objectPath);

    const png = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#3c3" } }).png().toBuffer();
    const avatar = context(userId);
    const avatarUpload = await processAndStoreUserUpload(avatar.req, avatar.res, png, "image/png", { variant: "avatar", confirmation: PHOTO_CONFIRMATION.version });
    assert.ok(avatarUpload, `the avatar upload is stored (status ${avatar.status()})`);
    await queued(avatarUpload.objectPath);

    const googleUser = await member();
    const fetcher = (async () => ({ bytes: png, contentType: "image/png" })) as PictureFetcher;
    assert.equal(await copyProviderPictureIn(googleUser, "https://lh3.googleusercontent.com/a/ACg8ocK=s96-c", fetcher, { confirmation: PHOTO_CONFIRMATION.version }), "copied");
    const [google] = await db.select({ objectPath: t.objectPath }).from(t).where(eq(t.userId, googleUser));
    await queued(google!.objectPath);

    assert.equal(visionCalls, 0, "nothing ran the check while the upload was answered");
    assert.deepEqual(await readSubjectCheck(memeUpload.objectPath, userId), { state: "pending" });
  });

  it("stores person, pet and unusable; a check that cannot run is recorded as failed", async () => {
    const userId = await member();
    const cases: Array<[unknown, unknown]> = [
      [PERSON, { state: "checked", subject: "person" }],
      [PET, { state: "checked", subject: "pet" }],
      [{ ...PERSON, hasUsableHumanFace: false, hasUsableSubject: false, subjectCount: 0, suggestedRenderMode: "t2i_fallback", warnings: ["no face"] },
        { state: "checked", subject: "unusable", reason: "This photo cannot be used: no face. Use a photo with one clear face or pet." }],
      [() => { throw new Error("vision down"); }, { state: "failed" }],
    ];
    for (const [answer, expected] of cases) {
      vision(answer);
      const objectPath = await seedPhoto(userId);
      await queued(objectPath);
      await runLatest(objectPath);
      assert.deepEqual(await readSubjectCheck(objectPath, userId), expected);
      if ((expected as { state: string }).state === "checked") {
        const r = await row(objectPath);
        assert.equal(r.subjectCheckState, "checked");
        assert.equal(r.sourceImageAnalysisVersion, SOURCE_IMAGE_ANALYZER_VERSION, "the verdict is stored with its check");
      }
    }
  });

  it("reading a photo's check, listing it in the picker, and asking again once it has a verdict call nothing", async () => {
    const userId = await member();
    const objectPath = await seedPhoto(userId);
    await queued(objectPath);
    await runLatest(objectPath);
    const calls = visionCalls;
    assert.equal(calls, 1);

    assert.deepEqual(await readSubjectCheck(objectPath, userId), { state: "checked", subject: "person" });
    const page = await listUploadsPage(userId, { transform: "raw", factId: null, limit: 20 });
    assert.deepEqual(page.items.find((p) => p.objectPath === objectPath)?.subjectCheck, { state: "checked", subject: "person" });
    const again = await request(buildTestApp({ kind: "authenticated", userId }, usersRouter)).post("/api/users/me/uploads/subject-check").send({ path: objectPath });
    assert.equal(again.status, 200, JSON.stringify(again.body));
    assert.deepEqual(again.body.subjectCheck, { state: "checked", subject: "person" });
    assert.equal(visionCalls, calls, "no vision call was made");
    assert.equal((await row(objectPath)).subjectCheckState, "checked", "nothing was queued again");
  });

  it("a check that could not open the photo reads as a lasting failure, and Check again still runs the check (#1204)", async () => {
    const userId = await member();
    vision(() => { throw Object.assign(new Error("Error while downloading the image."), { status: 400, code: "invalid_image_url" }); });
    const objectPath = await seedPhoto(userId);
    await queued(objectPath);
    await runLatest(objectPath);
    assert.deepEqual(await readSubjectCheck(objectPath, userId), { state: "failed", lasting: true });

    vision(() => { throw new Error("vision down"); });
    const app = buildTestApp({ kind: "authenticated", userId }, usersRouter);
    await request(app).post("/api/users/me/uploads/subject-check").send({ path: objectPath });
    await runLatest(objectPath);
    assert.deepEqual(await readSubjectCheck(objectPath, userId), { state: "failed" }, "a passing failure replaces it");

    vision(PERSON);
    await request(app).post("/api/users/me/uploads/subject-check").send({ path: objectPath });
    await runLatest(objectPath);
    assert.deepEqual(await readSubjectCheck(objectPath, userId), { state: "checked", subject: "person" }, "a stored failure is never reused as an answer");
  });

  it("a failed check is asked again only by Check again, which queues it once; another member's photo is not found", async () => {
    const userId = await member();
    vision(() => { throw new Error("vision down"); });
    const objectPath = await seedPhoto(userId);
    await queued(objectPath);
    await runLatest(objectPath);
    assert.deepEqual(await readSubjectCheck(objectPath, userId), { state: "failed" });

    const app = buildTestApp({ kind: "authenticated", userId }, usersRouter);
    const first = await request(app).post("/api/users/me/uploads/subject-check").send({ path: objectPath });
    assert.deepEqual(first.body.subjectCheck, { state: "pending" });
    const second = await request(app).post("/api/users/me/uploads/subject-check").send({ path: objectPath });
    assert.deepEqual(second.body.subjectCheck, { state: "pending" });
    assert.equal((await jobsFor(objectPath)).length, 2, "the upload's check and one more: two presses queue one check");

    const stranger = await member();
    const theirs = await request(buildTestApp({ kind: "authenticated", userId: stranger }, usersRouter)).post("/api/users/me/uploads/subject-check").send({ path: objectPath });
    assert.equal(theirs.status, 404);

    // The read-only twin answers the stored state and never queues anything.
    const read = await request(app).get("/api/users/me/uploads/subject-check").query({ path: objectPath });
    assert.equal(read.status, 200);
    assert.deepEqual(read.body.subjectCheck, { state: "pending" });
    assert.equal((await jobsFor(objectPath)).length, 2, "reading queued nothing");
    const theirRead = await request(buildTestApp({ kind: "authenticated", userId: stranger }, usersRouter)).get("/api/users/me/uploads/subject-check").query({ path: objectPath });
    assert.equal(theirRead.status, 404);
  });

  it("a pending check too old to finish reads as failed, and the job's abandonment records it", async () => {
    const now = Date.now();
    const base = { analysisVersion: null, analysis: null };
    assert.deepEqual(storedSubjectOf({ ...base, subjectCheckState: "pending", subjectCheckRequestedAt: new Date(now - 60_000) }, now), { state: "pending" });
    assert.deepEqual(storedSubjectOf({ ...base, subjectCheckState: "pending", subjectCheckRequestedAt: new Date(now - 60 * 60_000) }, now), { state: "failed" });
    assert.deepEqual(storedSubjectOf({ ...base, subjectCheckState: null, subjectCheckRequestedAt: null }, now), { state: "unchecked" });
    // A current verdict wins over the state column (the live check stores one without it).
    assert.deepEqual(storedSubjectOf({ subjectCheckState: null, subjectCheckRequestedAt: null, analysisVersion: SOURCE_IMAGE_ANALYZER_VERSION, analysis: { suggestedRenderMode: "nonhuman_subject_i2i" } }, now),
      { state: "checked", subject: "pet" });

    const userId = await member();
    const objectPath = await seedPhoto(userId);
    await queued(objectPath);
    await db.update(t).set({ subjectCheckRequestedAt: new Date(now - 60 * 60_000) }).where(eq(t.objectPath, objectPath));
    assert.deepEqual(await readSubjectCheck(objectPath, userId), { state: "failed" });
    // Asking again now admits a new check with its own job, beside the old one's.
    assert.deepEqual(await requestSubjectCheck(objectPath, userId), { state: "pending" });
    assert.equal((await jobsFor(objectPath)).length, 2);
  });

  it("a check the queue takes back from a stopped holder records failed without a call, and Check again then gets one check", async () => {
    registerPhotoSubjectCheckHandler();
    const userId = await member();
    const objectPath = await seedPhoto(userId);
    await queued(objectPath);
    const [job] = await jobsFor(objectPath);
    // A holder claimed it and stopped mid-check: processing, its lease lapsed.
    await db.execute(sql`
      UPDATE async_jobs SET status = 'processing', lease_token = ${randomUUID()}, claim_owner = 'gone',
             claim_recovery_protocol = ${PHOTO_CHECK_RECOVERY_PROTOCOL}, lease_expires_at = now() - interval '1 second',
             claimed_at = now() - interval '1 minute', attempts = 0
       WHERE id = ${job!.id}`);
    await recoverStuckProcessing(db);
    const [taken] = await db.select().from(asyncJobsTable).where(eq(asyncJobsTable.id, job!.id));
    assert.equal(taken!.status, "recovering", "the queue declares recovery, so the reclaim does not put it back to run blind");
    assert.equal(taken!.recoveryProtocol, PHOTO_CHECK_RECOVERY_PROTOCOL);

    assert.deepEqual(await photoSubjectCheckHandler.run(taken!.payload, { ...taken!, previousClaimRecoveryProtocol: PHOTO_CHECK_RECOVERY_PROTOCOL }), { ok: true });
    assert.equal(visionCalls, 0, "the interrupted check is not run again");
    assert.deepEqual(await readSubjectCheck(objectPath, userId), { state: "failed" });

    // Check again, while the old job's row still exists: a new generation, its own job, one call.
    const app = buildTestApp({ kind: "authenticated", userId }, usersRouter);
    const press = await request(app).post("/api/users/me/uploads/subject-check").send({ path: objectPath });
    assert.deepEqual(press.body.subjectCheck, { state: "pending" });
    const jobs = await jobsFor(objectPath);
    assert.equal(jobs.length, 2, "the press is not swallowed by the interrupted job");
    const fresh = jobs[1]!;
    assert.notEqual((fresh.payload as AdmittedSubjectCheck).requestedAt, (taken!.payload as AdmittedSubjectCheck).requestedAt);
    // The old generation, run late, records nothing over the new one.
    await photoSubjectCheckHandler.run(taken!.payload, { ...taken!, previousClaimRecoveryProtocol: PHOTO_CHECK_RECOVERY_PROTOCOL });
    assert.deepEqual(await readSubjectCheck(objectPath, userId), { state: "pending" });
    const [freshRow] = await db.select().from(asyncJobsTable).where(eq(asyncJobsTable.id, fresh.id));
    await photoSubjectCheckHandler.run(fresh.payload, { ...freshRow!, previousClaimRecoveryProtocol: null });
    assert.equal(visionCalls, 1, "exactly one check for the press");
    assert.deepEqual(await readSubjectCheck(objectPath, userId), { state: "checked", subject: "person" });
  });

  it("asking for a check never throws, even when the photo cannot be read back", async () => {
    const userId = await member();
    const objectPath = await seedPhoto(userId);
    await queued(objectPath);
    const down = () => { throw new Error("database unavailable"); };
    mock.method(db, "update", down);
    mock.method(db, "select", down);
    try {
      assert.deepEqual(await requestSubjectCheck(objectPath, userId), { state: "failed" });
    } finally {
      mock.restoreAll();
    }
  });

  it("the backfill shares the one admission: a photo whose check is still pending is left to it, and nothing is called", async () => {
    const userId = await member();
    const objectPath = await seedPhoto(userId);
    await queued(objectPath);
    const run = await backfillSubjectChecks({ apply: true, allowanceUsd: 10, userIds: [userId] });
    assert.equal(run.population, 1);
    assert.equal(run.skipped, 1, "the upload's pending check holds the photo");
    assert.equal(visionCalls, 0);
    assert.equal((await jobsFor(objectPath)).length, 1);
  });

  it("the backfill prices first, refuses at its allowance, checks each unchecked photo once, and a second run is a no-op", async () => {
    const userId = await member();
    const a = await seedPhoto(userId);
    const b = await seedPhoto(userId);
    for (const p of [a, b]) {
      await queued(p);
      await db.update(t).set({ subjectCheckState: null, subjectCheckRequestedAt: null }).where(eq(t.objectPath, p));
    }
    const dry = await backfillSubjectChecks({ apply: false, allowanceUsd: 10, userIds: [userId] });
    assert.equal(dry.population, 2, "both photos, and only they, are in the population");
    assert.equal(visionCalls, 0, "a dry run calls nothing");
    await assert.rejects(backfillSubjectChecks({ apply: true, allowanceUsd: dry.estimatedUsd, userIds: [userId] }), /reaches its allowance/);
    assert.equal(visionCalls, 0, "a refused run calls nothing");

    const run = await backfillSubjectChecks({ apply: true, allowanceUsd: 10, userIds: [userId] });
    assert.equal(run.person + run.pet + run.unusable + run.failed + run.skipped, run.population, "every photo is counted once");
    for (const p of [a, b]) assert.deepEqual(await readSubjectCheck(p, userId), { state: "checked", subject: "person" });
    const calls = visionCalls;
    const again = await backfillSubjectChecks({ apply: true, allowanceUsd: 10, userIds: [userId] });
    assert.ok(!(await Promise.all([a, b].map((p) => readSubjectCheck(p, userId)))).some((c) => c.state !== "checked"));
    assert.equal(again.population, 0, "the second run finds nothing left");
    assert.equal(visionCalls, calls, "and calls nothing");
  });

  describe("the AI pause (launch Phase 11, increment 4)", () => {
    const RUNNING: AiPauseState = { paused: false, reason: null, since: null, rearmDay: null, rearmUsd: null };
    const STOPPED: AiPauseState = { ...RUNNING, paused: true, reason: "stop", since: "2099-01-01T00:00:00Z" };
    let uploads = 0;
    const pause = (state: AiPauseState) => { __resetPauseCacheForTest(); __setPauseReaderForTest(async () => ({ state })); };
    beforeEach(() => {
      uploads = 0;
      __setReferenceFalUploadForTest(async () => { uploads += 1; return "https://example.test/member-reference.jpg"; });
    });
    afterEach(() => { __setPauseReaderForTest(null); __resetPauseCacheForTest(); });

    /** Make only this job due, as a minute passing would: other tests' pending jobs stay out of the tick. */
    async function onlyDue(jobId: number): Promise<void> {
      await db.execute(sql`UPDATE async_jobs SET next_attempt_at = CASE WHEN id = ${jobId} THEN now() - interval '1 second' ELSE now() + interval '1 day' END
        WHERE queue = ${PHOTO_SUBJECT_CHECK_QUEUE} AND status IN ('pending', 'recovering')`);
    }
    const tick = () => asyncJobsTick(db, new Date(), { queues: [PHOTO_SUBJECT_CHECK_QUEUE] });

    it("a check queued while paused waits, uploads nothing, is held while the pause lasts, and checks the photo after the resume", async () => {
      registerPhotoSubjectCheckHandler();
      const userId = await member();
      const objectPath = await seedPhoto(userId);
      await queued(objectPath);
      const [job] = await jobsFor(objectPath);
      pause(STOPPED);

      await onlyDue(job!.id);
      await tick();
      const [waiting] = await db.select().from(asyncJobsTable).where(eq(asyncJobsTable.id, job!.id));
      assert.equal(waiting!.status, "pending", "put back to wait, not done");
      assert.equal(waiting!.lastError, "waiting: paid AI work is paused");
      assert.deepEqual(await readSubjectCheck(objectPath, userId), { state: "pending" }, "the photo still waits for this check");

      // Still paused a minute later: the queue holds the job without running it.
      await onlyDue(job!.id);
      await tick();
      assert.equal(uploads, 0, "the member's photo is not copied to the engine while paused");
      assert.equal(visionCalls, 0);
      const [held] = await db.select().from(asyncJobsTable).where(eq(asyncJobsTable.id, job!.id));
      assert.equal(held!.attempts, 0, "the pause uses no attempt");
      assert.ok(held!.nextAttemptAt!.getTime() > Date.now(), "its wait is pushed on");

      pause(RUNNING);
      await onlyDue(job!.id);
      await tick();
      assert.equal(visionCalls, 1, "one check, after the resume");
      assert.deepEqual(await readSubjectCheck(objectPath, userId), { state: "checked", subject: "person" });
    });

    // PR #1486 round 2: a step the pause does not itself refuse — the copy to
    // the classifier's storage — failing while paused must not reach fail-open.
    it("an upload whose copy to the classifier fails while paused is refused, even with fail-open on; running, fail-open still applies", async () => {
      const savedKey = process.env["FAL_KEY"];
      process.env["FAL_KEY"] = "test-dummy-key";
      __setClassifierUploadForTest(async () => { throw new Error("fal storage unreachable"); });
      const failOpen = (value: string) => db.insert(adminConfigTable)
        .values({ key: "nsfw_classifier_fail_open", value, dataType: "string", label: "NSFW classifier fail-open" })
        .onConflictDoUpdate({ target: adminConfigTable.key, set: { value } });
      await failOpen("true");
      bustConfigCache();
      try {
        const userId = await member();
        pause(STOPPED);
        const paused = context(userId);
        const refused = await processAndStoreUserUpload(paused.req, paused.res, solidJpeg(), "image/jpeg", { variant: "meme", confirmation: PHOTO_CONFIRMATION.version });
        assert.ok(!refused, "nothing is stored");
        assert.equal(paused.status(), 503, "refused as paused, not let through by fail-open");

        pause(RUNNING);
        const running = context(userId);
        const passed = await processAndStoreUserUpload(running.req, running.res, solidJpeg(), "image/jpeg", { variant: "meme", confirmation: PHOTO_CONFIRMATION.version });
        assert.ok(passed, `not paused: the configured fail-open behaviour is unchanged (status ${running.status()})`);
      } finally {
        __setClassifierUploadForTest(null);
        await failOpen("false");
        bustConfigCache();
        if (savedKey === undefined) delete process.env["FAL_KEY"]; else process.env["FAL_KEY"] = savedKey;
      }
    });

    it("the backfill stops at the pause: the photo it reached reads as failed for the next run, and nothing is called", async () => {
      const userId = await member();
      const objectPath = await seedPhoto(userId);
      await queued(objectPath);
      await db.update(t).set({ subjectCheckState: "failed" }).where(eq(t.objectPath, objectPath));
      pause(STOPPED);
      await assert.rejects(backfillSubjectChecks({ apply: true, allowanceUsd: 10, userIds: [userId] }), /paused/);
      assert.equal(visionCalls, 0);
      assert.equal(uploads, 0);
      assert.deepEqual(await readSubjectCheck(objectPath, userId), { state: "failed" });
      pause(RUNNING);
      const after = await backfillSubjectChecks({ apply: true, allowanceUsd: 10, userIds: [userId] });
      assert.equal(after.person, 1, "the run after the resume checks it");
    });
  });
});
