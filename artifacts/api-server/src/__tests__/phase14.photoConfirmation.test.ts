/**
 * @purpose Proves launch Phase 14, increment 5's invariants (plan PLAN_PHASE14_COMPLIANCE.md, *Testing Plan*): each confirmation wording is pinned to its version; no upload is sent to a third party without a recorded confirmation, and the confirmation stays when the upload is then refused; every classified new use of a photo (a preview or download render, an identity render, a saved meme, choosing the profile photo, a subject check, the Overhype photo check and the Overhype command) refuses an unconfirmed photo, addressed directly or by an alias; an older photo is confirmed once through its own route; and a saved meme is served without any confirmation.
 * @subsystem accounts-auth
 */
import { describe, it, before, after, mock } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import express, { type Express, type Request, type Response } from "express";
import request from "supertest";
import { and, eq, like } from "drizzle-orm";

import { db } from "@workspace/db";
import { legalAcceptancesTable, memesTable, uploadImageMetadataTable, usersTable } from "@workspace/db/schema";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, buildPlaceholderGag } from "@workspace/api-zod";

import { PHOTO_CONFIRMATION_WORDING, wordingHash } from "../lib/photoConfirmation.js";
import { processAndStoreUserUpload } from "../lib/userImageUpload.js";
import { createMemeRecord, CreateMemeError } from "../lib/createMemeRecord.js";
import { requestMemberPicture, MemberPictureError } from "../lib/memberPictures/command.js";
import renderRouter from "../routes/render.js";
import usersRouter from "../routes/users.js";
import memesRouter from "../routes/memes.js";
import memberPicturesRouter from "../routes/memberPictures.js";
import { authMiddleware } from "../middlewares/authMiddleware.js";
import { createSession, type SessionData } from "../lib/auth.js";
import { acceptCurrentLegal } from "./helpers/legalAcceptance.js";
import { photoBackgrounds, solidJpeg } from "./helpers/photoBackground.js";

const PREFIX = `t-p14pc-${randomUUID().slice(0, 6)}-`;
const SELF = PHOTO_CONFIRMATION_WORDING.photo_self.version;
const FRIEND = PHOTO_CONFIRMATION_WORDING.photo_friend.version;
const ALLOW_ALL = { personalization: true, textEdits: true, imageChoice: true } as never;

async function member(): Promise<string> {
  const id = `${PREFIX}${randomUUID()}`;
  const now = new Date();
  await db.insert(usersTable).values({
    id, email: `${id}@test.local`, emailVerifiedAt: now, onboardingCompletedAt: now, dateOfBirth: "1990-05-05",
  });
  await acceptCurrentLegal(id);
  return id;
}

const confirmations = (userId: string) => db.select().from(legalAcceptancesTable)
  .where(and(eq(legalAcceptancesTable.userId, userId), like(legalAcceptancesTable.document, "photo_%")));

async function cleanup(): Promise<void> {
  await db.delete(memesTable).where(like(memesTable.createdById, `${PREFIX}%`));
  await db.delete(uploadImageMetadataTable).where(like(uploadImageMetadataTable.userId, `${PREFIX}%`));
  await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`));
}

describe("the confirmation wordings (launch Phase 14, increment 5)", () => {
  // A confirmation stores only the version, so a version names exactly one
  // text. Changing a text means changing its version and this pin together.
  const PINNED: Record<string, [string, string]> = {
    photo_self: ["2026-11-30", "d34087482ddaf3a5b504d89158e55ddfa69cfefc2abd70a7cf94733009e6acc1"],
    photo_friend: ["2026-11-30", "601f780b7d8431d8bedb671da4a4a8925293c467f3c189cf2023690532d6174d"],
  };
  it("each text is the one its version names", () => {
    for (const [kind, wording] of Object.entries(PHOTO_CONFIRMATION_WORDING)) {
      const [version, hash] = PINNED[kind]!;
      assert.equal(wordingHash(wording.text), hash, `${kind}: its text changed; give it a new version and pin both`);
      assert.equal(wording.version, version, `${kind}: a new version needs its text's hash pinned with it`);
    }
  });

  it("the public route serves both wordings", async () => {
    const app = express().use(express.json()).use(authMiddleware).use(usersRouter);
    const res = await request(app).get("/photo-confirmation");
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { self: PHOTO_CONFIRMATION_WORDING.photo_self, friend: PHOTO_CONFIRMATION_WORDING.photo_friend });
  });
});

describe("no upload reaches a third party without a recorded confirmation", () => {
  const storageRoot = fs.mkdtempSync(path.join(os.tmpdir(), "photo-confirmation-"));
  const env: Record<string, string> = {
    STORAGE_BACKEND: "local-double",
    STORAGE_DOUBLE_DIR: storageRoot,
    PRIVATE_OBJECT_DIR: "/p14pc-test-bucket/private",
    PUBLIC_OBJECT_SEARCH_PATHS: "/p14pc-test-bucket/public",
    // Credentials, so the hash scan really calls out; its call is observed below.
    ARACHNID_SHIELD_USERNAME: "test-user",
    ARACHNID_SHIELD_PASSWORD: "test-pass",
  };
  const unset = ["FAL_AI_API_KEY", "FAL_KEY", "AI_BACKEND"];
  const saved: Record<string, string | undefined> = {};
  /** Each call to the hash scan, with the confirmations the uploader held at that moment. */
  let scans: Array<{ heldConfirmations: number }> = [];
  let scanningUser = "";

  before(async () => {
    for (const [k, v] of Object.entries(env)) { saved[k] = process.env[k]; process.env[k] = v; }
    for (const k of unset) { saved[k] = process.env[k]; delete process.env[k]; }
    await cleanup();
    const realFetch = globalThis.fetch;
    mock.method(globalThis, "fetch", async (input: unknown, init?: unknown) => {
      if (String(input).includes("arachnid")) {
        scans.push({ heldConfirmations: (await confirmations(scanningUser)).length });
        return new Response(JSON.stringify({ classification: "no-known-match", sha256_hex: "00", sha1_base32: "AA" }), { status: 200 });
      }
      return realFetch(input as never, init as never);
    });
  });
  after(async () => {
    mock.restoreAll();
    await cleanup();
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    fs.rmSync(storageRoot, { recursive: true, force: true });
  });

  function context(userId: string): { req: Request; res: Response; status: () => number | null; body: () => Record<string, unknown> | null } {
    let status: number | null = null;
    let body: Record<string, unknown> | null = null;
    const noop = () => {};
    const req = {
      isAuthenticated: () => true, user: { id: userId, membershipTier: "registered", isRealAdmin: false },
      ip: "203.0.113.9", headers: {}, originalUrl: "/storage/upload-meme",
      log: { error: noop, warn: noop, info: noop, debug: noop, trace: noop, fatal: noop, child: () => req.log },
    } as unknown as Request;
    const res = {
      status(code: number) { status = code; return res; },
      json(b: Record<string, unknown>) { body = b; return res; },
      setHeader() { return res; },
    } as unknown as Response;
    return { req, res, status: () => status, body: () => body };
  }

  it("an upload with no confirmation, or a stale one, is refused before anything is sent, and nothing is stored", async () => {
    const userId = await member();
    scanningUser = userId;
    scans = [];
    for (const [given, status, code] of [[undefined, 428, "PHOTO_CONFIRMATION_REQUIRED"], ["2020-01-01", 409, "PHOTO_CONFIRMATION_OUTDATED"]] as const) {
      for (const purpose of [undefined, "friend"] as const) {
        const c = context(userId);
        const stored = await processAndStoreUserUpload(c.req, c.res, solidJpeg(), "image/jpeg", { variant: "meme", purpose, confirmationVersion: given });
        assert.equal(stored, null);
        assert.equal(c.status(), status);
        assert.equal(c.body()!["code"], code);
      }
    }
    assert.equal(scans.length, 0, "the hash scan was never called");
    assert.equal((await confirmations(userId)).length, 0, "nothing was recorded");
    const uploads = await db.select().from(uploadImageMetadataTable).where(eq(uploadImageMetadataTable.userId, userId));
    assert.equal(uploads.length, 0, "and nothing was stored");
  });

  it("a confirmed upload's confirmation is recorded against it before the hash scan sees it", async () => {
    const userId = await member();
    scanningUser = userId;
    scans = [];
    const own = context(userId);
    const mine = await processAndStoreUserUpload(own.req, own.res, solidJpeg(), "image/jpeg", { variant: "meme", confirmationVersion: SELF });
    assert.ok(mine, `stored (status ${own.status()})`);
    const friend = context(userId);
    const theirs = await processAndStoreUserUpload(friend.req, friend.res, solidJpeg(), "image/jpeg", { variant: "meme", purpose: "friend", confirmationVersion: FRIEND });
    assert.ok(theirs, `stored (status ${friend.status()})`);

    assert.deepEqual(scans, [{ heldConfirmations: 1 }, { heldConfirmations: 2 }], "each upload's confirmation existed when it was scanned");
    const rows = await confirmations(userId);
    const byPath = new Map(rows.map((r) => [r.uploadPath, r]));
    assert.equal(byPath.get(mine.objectPath)?.document, "photo_self");
    assert.equal(byPath.get(mine.objectPath)?.version, SELF);
    assert.equal(byPath.get(theirs.objectPath)?.document, "photo_friend");
  });

  it("an upload refused after its confirmation keeps the confirmation, and nothing is sent", async () => {
    const userId = await member();
    scanningUser = userId;
    // Spend the day's allowance, then one more: the rate limit refuses after
    // the confirmation is recorded and before the hash scan.
    let refused: ReturnType<typeof context> | null = null;
    for (let i = 0; i < 25 && !refused; i += 1) {
      const c = context(userId);
      const stored = await processAndStoreUserUpload(c.req, c.res, solidJpeg(32, 32), "image/jpeg", { variant: "meme", confirmationVersion: SELF });
      if (!stored) refused = c;
    }
    assert.ok(refused, "the daily limit refused an upload");
    assert.equal(refused.status(), 429);
    const scansBefore = scans.length;
    const rows = await confirmations(userId);
    const uploads = await db.select().from(uploadImageMetadataTable).where(eq(uploadImageMetadataTable.userId, userId));
    assert.equal(rows.length, uploads.length + 1, "the refused upload's confirmation is recorded, with no upload beside it");
    assert.equal(scans.length, scansBefore, "and the refused one was not scanned");
  });
});

describe("every new use of a photo refuses one without a confirmation", () => {
  const photos = photoBackgrounds();
  let factId: number;

  function app(): Express {
    const a = express();
    a.set("trust proxy", 1);
    a.use(express.json());
    a.use(authMiddleware);
    a.use(renderRouter);
    a.use(usersRouter);
    a.use(memesRouter);
    a.use("/api", memberPicturesRouter);
    return a;
  }
  async function bearer(userId: string): Promise<string> {
    return createSession({ user: { id: userId } as unknown as SessionData["user"], access_token: "t" }, userId);
  }

  before(async () => {
    photos.setUp();
    await cleanup();
    const fact = await insertLiveFact({
      text: `${PREFIX}fact`, canonicalText: `${PREFIX}fact`, enrichment: buildPlaceholderFactEnrichment(),
    }, buildPlaceholderGag());
    factId = fact.id;
  });
  after(async () => {
    await cleanup();
    await photos.tearDown();
  });

  it("a preview and a download render ask for an unconfirmed upload, directly or by an alias, and go ahead once it is confirmed", async () => {
    const userId = await member();
    const sid = await bearer(userId);
    const uploadKey = await photos.seed(userId, { confirmed: false });
    const send = (endpoint: string, key: string) => request(app()).post(endpoint).set("authorization", `Bearer ${sid}`)
      .send({ factId, imageSource: { type: "upload", uploadKey: key }, name: "Alex", pronouns: "they/them" });

    for (const endpoint of ["/render-preview", "/render-download"]) {
      const res = await send(endpoint, uploadKey);
      assert.equal(res.status, 428, endpoint);
      assert.equal(res.body.code, "PHOTO_CONFIRMATION_REQUIRED");
      assert.equal(res.body.path, uploadKey);
      for (const alias of [`/api/storage${uploadKey}`, uploadKey.replace("/objects/", "/objects//"), `${uploadKey}?v=1`]) {
        const viaAlias = await send(endpoint, alias);
        assert.ok(viaAlias.status >= 400 && viaAlias.status < 500, `${endpoint} ${alias}: ${viaAlias.status}`);
      }
    }

    const confirm = await request(app()).post("/users/me/uploads/confirm").set("authorization", `Bearer ${sid}`).send({ path: uploadKey, version: SELF });
    assert.equal(confirm.status, 200);
    const after = await send("/render-preview", uploadKey);
    assert.equal(after.status, 200, JSON.stringify(after.body));
  });

  it("an identity render asks for an unconfirmed profile photo", async () => {
    const userId = await member();
    const uploadKey = await photos.seed(userId, { confirmed: false });
    await db.update(usersTable).set({ profileImageUrl: `/api/storage${uploadKey}` }).where(eq(usersTable.id, userId));
    const sid = await bearer(userId);
    const res = await request(app()).post("/render-preview").set("authorization", `Bearer ${sid}`)
      .send({ factId, imageSource: { type: "identity" }, name: "Alex", pronouns: "they/them" });
    assert.equal(res.status, 428);
    assert.equal(res.body.path, uploadKey);
  });

  it("saving a meme asks, from an upload and from the profile photo an identity meme resolves to", async () => {
    const userId = await member();
    const uploadKey = await photos.seed(userId, { confirmed: false });
    await assert.rejects(
      createMemeRecord({ userId, factId, imageSource: { type: "upload", uploadKey }, decisions: ALLOW_ALL }),
      (err: unknown) => err instanceof CreateMemeError && err.status === 428,
    );
    await db.update(usersTable).set({ profileImageUrl: `/api/storage${uploadKey}` }).where(eq(usersTable.id, userId));
    await assert.rejects(
      createMemeRecord({ userId, factId, imageSource: { type: "identity" }, decisions: ALLOW_ALL }),
      (err: unknown) => err instanceof CreateMemeError && err.status === 428,
    );
  });

  it("choosing a profile photo, asking for its subject check and the Overhype photo check each ask", async () => {
    const userId = await member();
    const sid = await bearer(userId);
    const uploadKey = await photos.seed(userId, { confirmed: false });
    const auth = (r: request.Test) => r.set("authorization", `Bearer ${sid}`);

    const profile = await auth(request(app()).post("/users/me/profile-image")).send({ objectPath: uploadKey });
    assert.equal(profile.status, 428);
    const check = await auth(request(app()).post("/users/me/uploads/subject-check")).send({ path: uploadKey });
    assert.equal(check.status, 428);
    const photoCheck = await auth(request(app()).post("/api/member-pictures/photo-check")).send({ uploadKey });
    assert.equal(photoCheck.status, 428);
    assert.equal(photoCheck.body.error, "photo_unconfirmed");

    // Viewing it is not a use: its stored check is still readable.
    const read = await auth(request(app()).get("/users/me/uploads/subject-check")).query({ path: uploadKey });
    assert.equal(read.status, 200);
  });

  it("an Overhype from an unconfirmed photo is refused before anything else", async () => {
    const userId = await member();
    const uploadKey = await photos.seed(userId, { confirmed: false });
    await assert.rejects(
      requestMemberPicture({
        userId, requestId: randomUUID(), factId, gagId: null, uploadKey, lookStyleId: null,
        subject: { kind: "me" }, aspectRatio: "square",
      } as never),
      (err: unknown) => err instanceof MemberPictureError && err.code === "photo_unconfirmed" && err.status === 428,
    );
  });

  it("an older photo is confirmed once, only by its owner, at the current version", async () => {
    const owner = await member();
    const other = await member();
    const uploadKey = await photos.seed(owner, { confirmed: false });
    const post = async (who: string, body: Record<string, unknown>) =>
      request(app()).post("/users/me/uploads/confirm").set("authorization", `Bearer ${await bearer(who)}`).send(body);

    assert.equal((await post(owner, { path: uploadKey })).status, 428, "no version: not ticked");
    assert.equal((await post(owner, { path: uploadKey, version: "2020-01-01" })).status, 409, "a stale version");
    assert.equal((await post(other, { path: uploadKey, version: SELF })).status, 404, "another member's photo");
    assert.equal((await confirmations(other)).length, 0);
    assert.equal((await post(owner, { path: uploadKey, version: SELF })).status, 200);
    assert.equal((await post(owner, { path: uploadKey, version: SELF })).status, 200, "again: idempotent");
    const rows = await confirmations(owner);
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.uploadPath, uploadKey);
  });

  it("a saved meme is served without any confirmation, even after its photo's is gone", async () => {
    const userId = await member();
    const uploadKey = await photos.seed(userId);
    const saved = await createMemeRecord({ userId, factId, imageSource: { type: "upload", uploadKey }, decisions: ALLOW_ALL });
    await db.delete(legalAcceptancesTable).where(eq(legalAcceptancesTable.uploadPath, uploadKey));
    const res = await request(app()).get(`/memes/${saved.permalinkSlug}/image`).buffer(true);
    assert.equal(res.status, 200);
  });
});
