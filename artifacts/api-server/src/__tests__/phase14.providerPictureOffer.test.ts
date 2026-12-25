/**
 * @purpose Google's picture is offered once after sign-in, with the photo confirmation (launch Phase 14, increment 5, Q28 → 1): a Google sign-in keeps the picture's address in its session only; the page is told to offer it only when it could become the member's photo; nothing is fetched until the member accepts with the current confirmation, which is recorded against the stored photo; either answer ends the offer; an offer that can no longer apply is dropped. The picture fetch is a test double.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import express, { type Express } from "express";
import request from "supertest";
import sharp from "sharp";
import { db } from "@workspace/db";
import { accountDeletionRequestsTable, legalAcceptancesTable, sessionsTable, uploadImageMetadataTable, usersTable } from "@workspace/db/schema";
import { eq, like } from "drizzle-orm";

import { authMiddleware } from "../middlewares/authMiddleware.js";
import { requireEligibleActor } from "../middlewares/requireEligibleActor.js";
import usersRouter from "../routes/users.js";
import { createSession, getSession, type SessionData } from "../lib/auth.js";
import { __setOfferPictureFetcherForTests, type PictureFetcher } from "../lib/providerPicture.js";
import { isPhotoConfirmed, PHOTO_CONFIRMATION } from "../lib/photoConfirmation.js";
import { __setClassifierUploadForTest } from "../lib/moderation/nsfwClassifier.js";
import { AiPausedError } from "../lib/costLedger/pause.js";
import { acceptCurrentLegal } from "./helpers/legalAcceptance.js";
import { joinBySeedInvite } from "./helpers/seedInvite.js";
import { waitForLockWaiters } from "./helpers/lockWaiters.js";

const PREFIX = "t_p14offer_";
const GOOGLE = "https://lh3.googleusercontent.com/a/ACg8ocK=s96-c";

function makeApp(): Express {
  const app = express();
  app.use(express.json());
  app.use(authMiddleware);
  app.use(requireEligibleActor);
  app.use("/api", usersRouter);
  return app;
}

describe("the Google picture offer after sign-in (Q28 → 1)", () => {
  const storageRoot = fs.mkdtempSync(path.join(os.tmpdir(), "p14-offer-"));
  const env: Record<string, string> = {
    STORAGE_BACKEND: "local-double",
    STORAGE_DOUBLE_DIR: storageRoot,
    PRIVATE_OBJECT_DIR: "/p14offer-test-bucket/private",
    PUBLIC_OBJECT_SEARCH_PATHS: "/p14offer-test-bucket/public",
  };
  const unset = ["FAL_AI_API_KEY", "FAL_KEY", "AI_BACKEND"];
  const saved: Record<string, string | undefined> = {};
  let png: Buffer;
  const calls: URL[] = [];
  const fetcher: PictureFetcher = async (url) => { calls.push(url); return { bytes: png, contentType: "image/png" }; };

  let restoreFetcher: () => void = () => {};
  before(async () => {
    for (const [k, v] of Object.entries(env)) { saved[k] = process.env[k]; process.env[k] = v; }
    for (const k of unset) { saved[k] = process.env[k]; delete process.env[k]; }
    png = await sharp({ create: { width: 600, height: 600, channels: 3, background: "#3c3" } }).png().toBuffer();
    restoreFetcher = __setOfferPictureFetcherForTests(fetcher);
  });
  after(async () => {
    restoreFetcher();
    await db.delete(legalAcceptancesTable).where(like(legalAcceptancesTable.userId, `${PREFIX}%`));
    await db.delete(accountDeletionRequestsTable).where(like(accountDeletionRequestsTable.userId, `${PREFIX}%`));
    await db.delete(uploadImageMetadataTable).where(like(uploadImageMetadataTable.userId, `${PREFIX}%`));
    await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`));
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    fs.rmSync(storageRoot, { recursive: true, force: true });
  });

  async function member(opts: { profileImageUrl?: string | null; onboarded?: boolean } = {}): Promise<string> {
    const id = `${PREFIX}${randomUUID()}`;
    const now = new Date();
    await db.insert(usersTable).values({
      id, email: `${id}@test.local`, emailVerifiedAt: now,
      onboardingCompletedAt: opts.onboarded === false ? null : now,
      dateOfBirth: "1990-05-05", profileImageUrl: opts.profileImageUrl ?? null,
    });
    await acceptCurrentLegal(id);
    await joinBySeedInvite(id);
    return id;
  }
  async function signedIn(userId: string, picture: string | null = GOOGLE): Promise<string> {
    const data: SessionData = {
      user: { id: userId } as unknown as SessionData["user"],
      access_token: "t",
      ...(picture ? { providerPicture: picture } : {}),
    };
    return createSession(data, userId);
  }
  const offer = (sid: string) => request(makeApp()).get("/api/users/me/provider-picture-offer").set("authorization", `Bearer ${sid}`);
  const answer = (sid: string, body: Record<string, unknown>) =>
    request(makeApp()).post("/api/users/me/provider-picture-offer").set("authorization", `Bearer ${sid}`).send(body);
  const userRow = async (id: string) => (await db.select().from(usersTable).where(eq(usersTable.id, id)))[0]!;

  it("offers the picture, fetches nothing until the member accepts with the current confirmation, then makes it their photo with its confirmation recorded", async () => {
    const id = await member();
    const sid = await signedIn(id);
    calls.length = 0;
    const asked = await offer(sid);
    assert.equal(asked.status, 200);
    assert.deepEqual(asked.body, { offer: true });
    assert.equal(calls.length, 0, "asking fetches nothing");

    const old = await answer(sid, { accept: true, version: "2020-01-01" });
    assert.equal(old.status, 409);
    assert.equal(old.body.error, "photo_confirmation_outdated");
    const none = await answer(sid, { accept: true });
    assert.equal(none.status, 409);
    assert.equal(calls.length, 0, "no fetch without the current confirmation");
    assert.equal((await offer(sid)).body.offer, true, "a refused answer keeps the offer");

    const ok = await answer(sid, { accept: true, version: PHOTO_CONFIRMATION.version });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.outcome, "copied");
    assert.equal(calls.length, 1);
    const user = await userRow(id);
    const photo = user.profileImageUrl!;
    assert.ok(photo && !photo.includes("googleusercontent"), "a first-party photo, never Google's address");
    const [upload] = await db.select().from(uploadImageMetadataTable).where(eq(uploadImageMetadataTable.userId, id));
    assert.ok(upload, "stored as the member's upload");
    assert.equal(await isPhotoConfirmed(id, upload.objectPath), true, "the confirmation names the stored photo");

    assert.deepEqual((await offer(sid)).body, { offer: false }, "the offer is made once");
    assert.equal((await answer(sid, { accept: true, version: PHOTO_CONFIRMATION.version })).status, 404);
    assert.equal(calls.length, 1);
  });

  it("two answers to the same offer at once: only one takes it", async () => {
    const id = await member();
    const sid = await signedIn(id);
    calls.length = 0;
    // Hold the session's row until both answers are waiting to take the offer, so they truly overlap.
    const both = await db.transaction(async (tx) => {
      await tx.select({ sid: sessionsTable.sid }).from(sessionsTable).where(eq(sessionsTable.sid, sid)).for("update");
      const answers = Promise.all([
        answer(sid, { accept: true, version: PHOTO_CONFIRMATION.version }),
        answer(sid, { accept: true, version: PHOTO_CONFIRMATION.version }),
      ]);
      await waitForLockWaiters(2);
      return { answers };
    });
    const [a, b] = await both.answers;
    assert.deepEqual([a.status, b.status].sort(), [200, 404]);
    assert.equal(calls.length, 1, "the picture is fetched once");
  });

  it("'not now' ends the offer and fetches nothing; the account is unchanged", async () => {
    const id = await member();
    const sid = await signedIn(id);
    calls.length = 0;
    const no = await answer(sid, { accept: false });
    assert.equal(no.status, 200);
    assert.equal(no.body.outcome, "not_now");
    assert.equal(calls.length, 0);
    assert.deepEqual((await offer(sid)).body, { offer: false });
    const user = await userRow(id);
    assert.equal(user.profileImageUrl, null);
    assert.equal(user.noAutoPicture, false, "a later Google sign-in may offer again");
  });

  it("no offer without a Google picture, with a photo already set, or for another session", async () => {
    const plain = await member();
    assert.deepEqual((await offer(await signedIn(plain, null))).body, { offer: false });

    const hasPhoto = await member({ profileImageUrl: "/api/storage/objects/uploads/existing" });
    const sid = await signedIn(hasPhoto);
    assert.deepEqual((await offer(sid)).body, { offer: false });
    assert.equal((await getSession(sid))?.providerPicture, undefined, "an offer that can no longer apply is dropped");

    const other = await member();
    const otherSid = await signedIn(other, null);
    await signedIn(other);
    assert.deepEqual((await offer(otherSid)).body, { offer: false }, "the offer belongs to the session that signed in with Google");
  });

  it("an account still being set up is not offered yet, and keeps the offer for later in the visit", async () => {
    const id = await member({ onboarded: false });
    const sid = await signedIn(id);
    assert.deepEqual((await offer(sid)).body, { offer: false });
    assert.equal((await getSession(sid))?.providerPicture, GOOGLE, "kept until the account is set up");
    await db.update(usersTable).set({ onboardingCompletedAt: new Date() }).where(eq(usersTable.id, id));
    assert.deepEqual((await offer(sid)).body, { offer: true });
  });

  it("accepted while paid AI work is paused (#1928): answers 'paused', sets no photo, and keeps the offer for after the resume", async () => {
    const id = await member();
    const sid = await signedIn(id);
    // The upload's safety check meets the pause: the copy to the classifier's
    // storage is refused, which the pipeline answers with the pause's 503.
    const savedKey = process.env["FAL_KEY"];
    process.env["FAL_KEY"] = "test-dummy-key";
    __setClassifierUploadForTest(async () => { throw new AiPausedError("stop"); });
    try {
      const paused = await answer(sid, { accept: true, version: PHOTO_CONFIRMATION.version });
      assert.equal(paused.status, 200);
      assert.equal(paused.body.outcome, "paused");
    } finally {
      __setClassifierUploadForTest(null);
      if (savedKey === undefined) delete process.env["FAL_KEY"]; else process.env["FAL_KEY"] = savedKey;
    }
    assert.equal((await userRow(id)).profileImageUrl, null, "no photo is set");
    assert.equal((await getSession(sid))?.providerPicture, GOOGLE, "the offer waits for the resume");
    assert.deepEqual((await offer(sid)).body, { offer: true });
    const ok = await answer(sid, { accept: true, version: PHOTO_CONFIRMATION.version });
    assert.equal(ok.body.outcome, "copied", "after the resume the same offer completes");
  });

  it("signed out: refused", async () => {
    assert.equal((await request(makeApp()).get("/api/users/me/provider-picture-offer")).status, 401);
    assert.equal((await request(makeApp()).post("/api/users/me/provider-picture-offer").send({ accept: false })).status, 401);
  });
});
