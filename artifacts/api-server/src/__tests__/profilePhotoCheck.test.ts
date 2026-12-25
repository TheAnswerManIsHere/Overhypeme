/**
 * Plan docs/plans/PLAN_PROFILE_PHOTO_CHECK.md (Issue #1826): choosing a
 * profile photo applies the AI Image photo check.
 *
 * The invariants held here:
 *   - a person or a pet is set; an unusable verdict is refused with the
 *     profile refusal's wording and leaves the current profile photo as it was;
 *   - a pending check is waited for, within the bound, and its verdict is
 *     honoured either way; one still pending at the bound is accepted;
 *   - failed, failed-lasting and never-checked photos are accepted (Q2: 1, Q3: 1);
 *   - choosing makes no vision call, in any state;
 *   - the photo already the profile photo is today's no-op, whatever its verdict (Q4: 1);
 *   - an avatar upload answers only after its check is admitted, so the
 *     stored check read straight after it is pending, never unchecked.
 */
import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import request from "supertest";
import express from "express";
import { eq, like, sql } from "drizzle-orm";

import { db } from "@workspace/db";
import { asyncJobsTable, imageProvenanceTable, uploadImageMetadataTable, usersTable } from "@workspace/db/schema";
import { SOURCE_IMAGE_ANALYZER_VERSION } from "@workspace/api-zod";

import storageRouter from "../routes/storage.js";
import usersRouter from "../routes/users.js";
import { PHOTO_CONFIRMATION, PHOTO_CONFIRMATION_HEADER } from "../lib/photoConfirmation.js";
import { readSubjectCheck, PHOTO_SUBJECT_CHECK_QUEUE } from "../lib/photoSubjectCheck.js";
import { profilePhotoRefusal } from "../lib/profilePhotoCheck.js";
import { __setTier3ForTest } from "../lib/sourceImageAnalysis/index.js";
import { logger } from "../lib/logger.js";
import { buildTestApp } from "./helpers/buildTestApp.js";
import { acceptCurrentLegal } from "./helpers/legalAcceptance.js";
import { photoBackgrounds, solidJpeg } from "./helpers/photoBackground.js";
import { ownUpload } from "./helpers/ownedUpload.js";

const memberId = `t-ppchk-${randomUUID().slice(0, 6)}`;
const t = uploadImageMetadataTable;

const PERSON = {
  classificationMethod: "ai_vision", hasUsableHumanFace: true, hasUsableSubject: true, subjectKind: "human",
  subjectCount: 1, warnings: [], suggestedRenderMode: "human_identity_i2i",
};
const PET = { ...PERSON, subjectKind: "animal", hasUsableHumanFace: false, suggestedRenderMode: "nonhuman_subject_i2i" };
const NOBODY = { ...PERSON, subjectKind: "none", hasUsableHumanFace: false, hasUsableSubject: false, subjectCount: 0, warnings: ["no clear subject"], suggestedRenderMode: "t2i_fallback" };
const CHILD = { ...PERSON, plainlyChild: true };

let n = 0;
const nextPath = () => `/objects/uploads/${memberId}-${++n}.jpg`;

async function photoWith(state: string | null, analysis: Record<string, unknown> | null, opts: { requestedAt?: Date } = {}): Promise<string> {
  const path = await ownUpload(memberId, nextPath());
  await db.update(t).set({
    subjectCheckState: state,
    subjectCheckRequestedAt: opts.requestedAt ?? (state ? new Date() : null),
    sourceImageAnalysis: analysis as never,
    sourceImageAnalysisVersion: analysis ? SOURCE_IMAGE_ANALYZER_VERSION : null,
  }).where(eq(t.objectPath, path));
  return path;
}

const profileImageUrl = async () => (await db.select({ u: usersTable.profileImageUrl }).from(usersTable).where(eq(usersTable.id, memberId)))[0]?.u ?? null;

describe("choosing a profile photo applies the AI Image photo check (PLAN_PROFILE_PHOTO_CHECK.md)", () => {
  const photos = photoBackgrounds();
  const saved: Record<string, string | undefined> = {};
  let visionCalls = 0;

  const app = () => {
    const a = express();
    a.use((req, _res, next) => { (req as unknown as { log: typeof logger }).log = logger; next(); });
    const both = express.Router();
    both.use(storageRouter);
    both.use(usersRouter);
    a.use(buildTestApp({ kind: "authenticated", userId: memberId }, both));
    return a;
  };
  const choose = (objectPath: string, justUploaded?: boolean) =>
    request(app()).post("/api/users/me/profile-image").send({ objectPath, ...(justUploaded ? { justUploaded } : {}) });

  before(async () => {
    for (const k of ["FAL_AI_API_KEY", "FAL_KEY"]) { saved[k] = process.env[k]; delete process.env[k]; }
    photos.setUp();
    __setTier3ForTest(async () => { visionCalls += 1; throw new Error("no vision call is expected"); });
    const now = new Date();
    await db.insert(usersTable).values({
      id: memberId, email: `${memberId}@test.local`, membershipTier: "legendary",
      emailVerifiedAt: now, onboardingCompletedAt: now, dateOfBirth: "1990-05-05",
    });
    await acceptCurrentLegal(memberId);
  });

  const runnerWait = process.env["PROFILE_PHOTO_CHECK_WAIT_MS"];
  const setWait = (ms: number) => { process.env["PROFILE_PHOTO_CHECK_WAIT_MS"] = String(ms); };
  afterEach(() => { if (runnerWait === undefined) delete process.env["PROFILE_PHOTO_CHECK_WAIT_MS"]; else process.env["PROFILE_PHOTO_CHECK_WAIT_MS"] = runnerWait; });

  after(async () => {
    __setTier3ForTest(null);
    await db.execute(sql`DELETE FROM rate_limit_counters WHERE key_raw LIKE ${"%uid:" + memberId.toLowerCase() + "|%"}`);
    await db.delete(asyncJobsTable).where(like(sql`${asyncJobsTable.payload}->>'userId'`, memberId));
    await db.delete(imageProvenanceTable).where(eq(imageProvenanceTable.actorUserId, memberId));
    await db.update(usersTable).set({ profileImageUrl: null }).where(eq(usersTable.id, memberId));
    await db.delete(t).where(eq(t.userId, memberId));
    await db.delete(usersTable).where(eq(usersTable.id, memberId));
    await photos.tearDown();
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  });

  it("a person and a pet are set, and the answer says the check passed", async () => {
    for (const analysis of [PERSON, PET]) {
      const path = await photoWith("checked", analysis);
      const res = await choose(path, true);
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(res.body.subjectCheck, "passed");
      assert.ok(String(await profileImageUrl()).endsWith(path.replace(/^\/objects/, "")));
    }
  });

  it("an unusable photo is refused with its reason, says it was saved, and the current profile photo stays", async () => {
    const before = await profileImageUrl();
    assert.ok(before, "a profile photo is set from the test above");
    const path = await photoWith("checked", NOBODY);
    const res = await choose(path, true);
    assert.equal(res.status, 422);
    assert.equal(res.body.code, "photo_unusable");
    assert.equal(res.body.error, "Sorry, we can't use this as your profile picture: no clear subject. We've saved it in your Library, so you can still use it in an Overhype. Try a photo with one clear face, or a pet.");
    assert.equal(await profileImageUrl(), before);
    const [row] = await db.select({ isProfile: t.isProfile }).from(t).where(eq(t.objectPath, path));
    assert.equal(row?.isProfile, false);
  });

  it("an older photo picked from the uploads is refused without the 'saved' sentence", async () => {
    const res = await choose(await photoWith("checked", NOBODY));
    assert.equal(res.status, 422);
    assert.equal(res.body.error, "Sorry, we can't use this as your profile picture: no clear subject. Try a photo with one clear face, or a pet.");
  });

  it("a photo that plainly shows a child gets its own refusal", async () => {
    const res = await choose(await photoWith("checked", CHILD), true);
    assert.equal(res.status, 422);
    assert.equal(res.body.error, "Sorry, we can't use this as your profile picture: it looks like it shows a child, and we only make pictures from photos of adults (or pets). We've saved it in your Library. Try a photo of yourself.");
  });

  it("the refusal with no reason given reads without one", () => {
    assert.equal(profilePhotoRefusal({ ...NOBODY, warnings: [] }, { justUploaded: true }),
      "Sorry, we can't use this as your profile picture. We've saved it in your Library, so you can still use it in an Overhype. Try a photo with one clear face, or a pet.");
  });

  it("failed, failed-lasting and never-checked photos are accepted without a verdict", async () => {
    const lasting = { classificationMethod: "not_analyzed", suggestedRenderMode: "t2i_fallback", warnings: ["could not open"], checkFailure: "lasting" };
    for (const path of [await photoWith("failed", null), await photoWith("failed", lasting), await photoWith(null, null)]) {
      const res = await choose(path, true);
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(res.body.subjectCheck, "not_checked");
    }
  });

  it("a pending check is waited for, and its verdict is honoured either way", async () => {
    setWait(10_000);
    for (const [analysis, status] of [[PET, 200], [NOBODY, 422]] as const) {
      const path = await photoWith("pending", null);
      setTimeout(() => {
        void db.update(t).set({ subjectCheckState: "checked", sourceImageAnalysis: analysis as never, sourceImageAnalysisVersion: SOURCE_IMAGE_ANALYZER_VERSION })
          .where(eq(t.objectPath, path)).execute(); // a Drizzle query runs only when awaited or executed
      }, 700);
      const res = await choose(path, true);
      assert.equal(res.status, status, JSON.stringify(res.body));
    }
  });

  it("a check still pending at the bound is accepted", async () => {
    setWait(600);
    const started = Date.now();
    const res = await choose(await photoWith("pending", null), true);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.subjectCheck, "not_checked");
    assert.ok(Date.now() - started >= 500, "it waited for the bound");
  });

  it("the photo already the profile photo is a no-op whatever its verdict", async () => {
    const path = await photoWith("checked", PERSON);
    assert.equal((await choose(path)).status, 200);
    await db.update(t).set({ sourceImageAnalysis: NOBODY as never }).where(eq(t.objectPath, path));
    assert.equal((await choose(path)).status, 200);
  });

  it("an avatar upload answers after its check is queued: read straight after, it is pending", async () => {
    const up = await request(app()).post("/api/storage/upload-avatar")
      .set("Content-Type", "image/jpeg").set(PHOTO_CONFIRMATION_HEADER, PHOTO_CONFIRMATION.version).send(solidJpeg(640, 640));
    assert.equal(up.status, 200, JSON.stringify(up.body));
    assert.deepEqual(await readSubjectCheck(up.body.objectPath, memberId), { state: "pending" });
    const jobs = await db.select({ id: asyncJobsTable.id }).from(asyncJobsTable)
      .where(sql`${asyncJobsTable.queue} = ${PHOTO_SUBJECT_CHECK_QUEUE} AND ${asyncJobsTable.payload}->>'objectPath' = ${up.body.objectPath}`);
    assert.equal(jobs.length, 1, "one check is queued");
  });

  it("no choice above made a vision call", () => {
    assert.equal(visionCalls, 0);
  });
});
