/**
 * Launch Phase 14, increment 5 — a photo's confirmation (plan
 * PLAN_PHASE14_COMPLIANCE.md, Proposed Design 5; Testing Plan invariants):
 *
 *   - an upload without the current confirmation is refused before anything
 *     is sent anywhere, and stores nothing;
 *   - an upload's confirmation is recorded against it before the moderation
 *     scan sees the bytes, so it exists whatever the scan then decides;
 *   - every classified new use of a stored photo refuses one with no
 *     confirmation, naming it — addressed directly and as the profile photo
 *     (the `identity` alias): a preview, a download, a saved Overhype, choosing it
 *     as the profile photo, the subject check, the AI Image photo check, and
 *     the shared boundary every send to the image engine passes;
 *   - the member confirms a stored photo of their own, at the current wording
 *     only, once;
 *   - the wording's text cannot change without its version.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";

import express from "express";
import request from "supertest";
import { and, eq, like } from "drizzle-orm";

import { db } from "@workspace/db";
import { legalAcceptancesTable, uploadImageMetadataTable, usersTable } from "@workspace/db/schema";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, buildPlaceholderGag } from "@workspace/api-zod";

import storageRouter from "../routes/storage.js";
import usersRouter from "../routes/users.js";
import renderRouter from "../routes/render.js";
import overhypesRouter from "../routes/overhypes.js";
import memberPicturesRouter from "../routes/memberPictures.js";
import legalAcceptanceRouter from "../routes/legalAcceptance.js";
import { ARACHNID_BASE_URL } from "../lib/moderation/arachnid.js";
import { admitSubjectCheck } from "../lib/photoSubjectCheck.js";
import { analyzeMemberPhoto, MemberPictureError } from "../lib/memberPictures/command.js";
import { PHOTO_CONFIRMATION, PHOTO_CONFIRMATION_HEADER, isPhotoConfirmed } from "../lib/photoConfirmation.js";
import { logger } from "../lib/logger.js";
import { buildTestApp } from "./helpers/buildTestApp.js";
import { acceptCurrentLegal } from "./helpers/legalAcceptance.js";
import { photoBackgrounds, solidJpeg } from "./helpers/photoBackground.js";
import { someoneElseDefault, someoneElseOn } from "./helpers/someoneElseSwitch.js";

const PREFIX = `t-p14pc-${randomUUID().slice(0, 6)}-`;
const FACT_PREFIX = "t_p14pc_fact_";

async function member(): Promise<string> {
  const id = `${PREFIX}${randomUUID()}`;
  const now = new Date();
  await db.insert(usersTable).values({
    id, email: `${id}@test.local`, displayName: "Alex", pronouns: "they/them",
    emailVerifiedAt: now, onboardingCompletedAt: now, dateOfBirth: "1990-05-05",
  });
  await acceptCurrentLegal(id);
  return id;
}

function app(userId: string | null): express.Express {
  const auth = userId ? { kind: "authenticated" as const, userId } : { kind: "unauthenticated" as const };
  // The upload route logs through req.log, which the production app's request logger provides.
  const outer = express();
  outer.use((req, _res, next) => { (req as unknown as { log: typeof logger }).log = logger; next(); });
  outer.use(buildTestApp(auth, express.Router().use(storageRouter, usersRouter, renderRouter, overhypesRouter, memberPicturesRouter, legalAcceptanceRouter)));
  return outer;
}

const photoRows = (userId: string) => db.select().from(legalAcceptancesTable)
  .where(and(eq(legalAcceptancesTable.userId, userId), eq(legalAcceptancesTable.document, "photo")));

describe("a photo's confirmation (launch Phase 14, increment 5)", () => {
  const photos = photoBackgrounds();
  const unset = ["FAL_AI_API_KEY", "FAL_KEY", "AI_BACKEND", "ARACHNID_SHIELD_USERNAME", "ARACHNID_SHIELD_PASSWORD"];
  const saved: Record<string, string | undefined> = {};
  let factId: number;

  before(async () => {
    // A friend's photo upload is refused while Someone Else is off (PLAN_FRIEND_PHOTO_PROTECTIONS.md).
    await someoneElseOn();
    photos.setUp();
    for (const k of unset) { saved[k] = process.env[k]; delete process.env[k]; }
    const fact = await insertLiveFact({
      text: `${FACT_PREFIX}${randomUUID()} {NAME} once outran a sunrise.`,
      enrichment: buildPlaceholderFactEnrichment(),
      canonicalText: `${FACT_PREFIX} {NAME} once outran a sunrise.`,
    }, buildPlaceholderGag());
    factId = fact.id;
  });
  after(async () => {
    await db.delete(uploadImageMetadataTable).where(like(uploadImageMetadataTable.userId, `${PREFIX}%`));
    await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`));
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    await photos.tearDown();
    await someoneElseDefault();
  });

  describe("an upload", () => {
    it("without a confirmation, or with an old one, is refused before anything is sent, and stores nothing", async () => {
      const id = await member();
      const sent: string[] = [];
      const realFetch = globalThis.fetch;
      globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        sent.push(String(input instanceof Request ? input.url : input));
        return realFetch(input, init);
      }) as typeof fetch;
      try {
        for (const route of ["/api/storage/upload-overhype", "/api/storage/upload-overhype?purpose=friend", "/api/storage/upload-avatar"]) {
          const missing = await request(app(id)).post(route).set("Content-Type", "image/jpeg").send(solidJpeg());
          assert.equal(missing.status, 409, route);
          assert.equal(missing.body.error, "photo_confirmation_required", route);
          const old = await request(app(id)).post(route).set("Content-Type", "image/jpeg")
            .set(PHOTO_CONFIRMATION_HEADER, "2020-01-01").send(solidJpeg());
          assert.equal(old.status, 409, route);
          assert.equal(old.body.error, "photo_confirmation_outdated", route);
        }
      } finally {
        globalThis.fetch = realFetch;
      }
      assert.deepEqual(sent, [], "no outside service was called");
      assert.equal((await db.select().from(uploadImageMetadataTable).where(eq(uploadImageMetadataTable.userId, id))).length, 0, "no upload row");
      assert.equal((await photoRows(id)).length, 0, "and no confirmation");
    });

    it("records the confirmation against the photo before the moderation scan sees it", async () => {
      const id = await member();
      process.env.ARACHNID_SHIELD_USERNAME = "test";
      process.env.ARACHNID_SHIELD_PASSWORD = "test";
      const atScan: Array<{ confirmations: number; uploads: number }> = [];
      const realFetch = globalThis.fetch;
      globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input instanceof Request ? input.url : input);
        if (url.startsWith(ARACHNID_BASE_URL)) {
          atScan.push({
            confirmations: (await photoRows(id)).length,
            uploads: (await db.select().from(uploadImageMetadataTable).where(eq(uploadImageMetadataTable.userId, id))).length,
          });
          return new Response(JSON.stringify({ sha1_base32: "AA", sha256_hex: "ab", classification: "no-known-match", match_type: null, size_bytes: 4 }), {
            status: 200, headers: { "Content-Type": "application/json" },
          });
        }
        return realFetch(input, init);
      }) as typeof fetch;
      let res: request.Response;
      try {
        res = await request(app(id)).post("/api/storage/upload-overhype").set("Content-Type", "image/jpeg")
          .set(PHOTO_CONFIRMATION_HEADER, PHOTO_CONFIRMATION.version).send(solidJpeg());
      } finally {
        globalThis.fetch = realFetch;
        delete process.env.ARACHNID_SHIELD_USERNAME;
        delete process.env.ARACHNID_SHIELD_PASSWORD;
      }
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.deepEqual(atScan, [{ confirmations: 1, uploads: 0 }], "the scan ran once, after the confirmation and before the upload row");
      const [row] = await photoRows(id);
      assert.equal(row!.uploadObjectPath, res.body.objectPath, "the confirmation names the stored photo");
      assert.equal(row!.version, PHOTO_CONFIRMATION.version);
    });

    it("of a friend's photo is recorded as a friend's-photo confirmation", async () => {
      const id = await member();
      const res = await request(app(id)).post("/api/storage/upload-overhype?purpose=friend").set("Content-Type", "image/jpeg")
        .set(PHOTO_CONFIRMATION_HEADER, PHOTO_CONFIRMATION.version).send(solidJpeg());
      assert.equal(res.status, 200);
      const rows = await db.select().from(legalAcceptancesTable).where(eq(legalAcceptancesTable.userId, id));
      assert.deepEqual(rows.map((r) => [r.document, r.uploadObjectPath]).filter(([d]) => d !== "terms" && d !== "privacy"), [["friend_photo", res.body.objectPath]]);
    });
  });

  describe("a new use of a stored photo with no confirmation", () => {
    it("is refused, naming the photo, for a preview, a download and a saved Overhype, directly and as the profile photo", async () => {
      const id = await member();
      const legacy = await photos.seed(id, { confirmed: false });
      // Made the profile photo directly, as a photo stored before this increment was.
      await db.update(uploadImageMetadataTable).set({ isProfile: true }).where(eq(uploadImageMetadataTable.objectPath, legacy));
      await db.update(usersTable).set({ profileImageUrl: `/api/storage${legacy}` }).where(eq(usersTable.id, id));
      const refusal = { error: "photo_confirmation_required", message: "Confirm this photo before using it.", uploadKey: legacy };
      for (const imageSource of [{ type: "upload", uploadKey: legacy }, { type: "identity" }]) {
        const body = { factId, imageSource, name: "Alex", pronouns: "they/them" };
        for (const route of ["/api/render-preview", "/api/render-download", "/api/overhypes"]) {
          const res = await request(app(id)).post(route).send(body);
          assert.equal(res.status, 409, `${route} ${imageSource.type}`);
          assert.deepEqual(res.body, refusal, `${route} ${imageSource.type}`);
        }
      }
    });

    it("is refused as the profile photo, for the subject check and for the AI Image photo check", async () => {
      const id = await member();
      const legacy = await photos.seed(id, { confirmed: false });
      const profile = await request(app(id)).post("/api/users/me/profile-image").send({ objectPath: legacy });
      assert.equal(profile.status, 409);
      assert.equal(profile.body.uploadKey, legacy);
      const subject = await request(app(id)).post("/api/users/me/uploads/subject-check").send({ path: legacy });
      assert.equal(subject.status, 409);
      assert.equal(subject.body.uploadKey, legacy);
      const check = await request(app(id)).post("/api/member-pictures/photo-check").send({ uploadKey: legacy });
      assert.equal(check.status, 409);
      assert.deepEqual(check.body, { error: "photo_confirmation_required", message: "Confirm this photo before using it.", memberMessage: "Confirm this photo before using it.", uploadKey: legacy });
    });

    it("is never admitted for the background check, and the engine boundary refuses it", async () => {
      const id = await member();
      const legacy = await photos.seed(id, { confirmed: false });
      assert.equal(await admitSubjectCheck(legacy, id), null);
      await assert.rejects(analyzeMemberPhoto(id, legacy), (err: unknown) => err instanceof MemberPictureError && err.code === "photo_confirmation_required" && err.status === 409);
    });

    it("works once the member confirms it", async () => {
      const id = await member();
      const legacy = await photos.seed(id, { confirmed: false });
      const confirm = await request(app(id)).post("/api/users/me/uploads/confirm").send({ path: legacy, version: PHOTO_CONFIRMATION.version });
      assert.equal(confirm.status, 200);
      const preview = await request(app(id)).post("/api/render-preview").send({ factId, imageSource: { type: "upload", uploadKey: legacy }, name: "Alex", pronouns: "they/them" });
      assert.equal(preview.status, 200);
      const profile = await request(app(id)).post("/api/users/me/profile-image").send({ objectPath: legacy });
      assert.equal(profile.status, 200);
    });
  });

  describe("confirming a stored photo", () => {
    it("takes only the current wording, only the member's own photo, and records it once", async () => {
      const id = await member();
      const other = await member();
      const mine = await photos.seed(id, { confirmed: false });
      const theirs = await photos.seed(other, { confirmed: false });

      const old = await request(app(id)).post("/api/users/me/uploads/confirm").send({ path: mine, version: "2020-01-01" });
      assert.equal(old.status, 409);
      assert.equal(old.body.error, "photo_confirmation_outdated");
      const none = await request(app(id)).post("/api/users/me/uploads/confirm").send({ path: mine });
      assert.equal(none.status, 409);
      const notMine = await request(app(id)).post("/api/users/me/uploads/confirm").send({ path: theirs, version: PHOTO_CONFIRMATION.version });
      assert.equal(notMine.status, 404);
      assert.equal(await isPhotoConfirmed(other, theirs), false);
      assert.equal(await isPhotoConfirmed(id, theirs), false);

      for (let i = 0; i < 2; i++) {
        const ok = await request(app(id)).post("/api/users/me/uploads/confirm").send({ path: mine, version: PHOTO_CONFIRMATION.version });
        assert.equal(ok.status, 200);
      }
      assert.equal((await photoRows(id)).length, 1, "confirming twice adds nothing");
      assert.equal((await request(app(null)).post("/api/users/me/uploads/confirm").send({ path: mine, version: PHOTO_CONFIRMATION.version })).status, 401);
    });

    it("the photo lists say which photos are confirmed", async () => {
      const id = await member();
      const confirmed = await photos.seed(id);
      const legacy = await photos.seed(id, { confirmed: false });
      const res = await request(app(id)).get("/api/users/me/uploads");
      assert.equal(res.status, 200);
      const byPath = new Map((res.body.uploads as Array<{ objectPath: string; confirmed: boolean }>).map((u) => [u.objectPath, u.confirmed]));
      assert.equal(byPath.get(confirmed), true);
      assert.equal(byPath.get(legacy), false);
    });

    it("the wording is served to everyone, signed in or not", async () => {
      const res = await request(app(null)).get("/api/photo-confirmation");
      assert.equal(res.status, 200);
      assert.deepEqual(res.body, { version: PHOTO_CONFIRMATION.version, photo: PHOTO_CONFIRMATION.photo, friendPhoto: PHOTO_CONFIRMATION.friend_photo });
    });
  });

  it("a form opened before the words changed, posting to the address it was built with, is told to reload and stores nothing (MNC-6)", async () => {
    const id = await member();
    const post = (version?: string) => {
      const r = request(app(id)).post("/api/storage/upload-meme").set("Content-Type", "image/jpeg");
      return (version ? r.set(PHOTO_CONFIRMATION_HEADER, version) : r).send(solidJpeg());
    };
    const old = await post("2026-11-30");
    assert.deepEqual([old.status, old.body.error], [409, "photo_confirmation_outdated"]);
    assert.equal((await post(PHOTO_CONFIRMATION.version)).status, 404, "today's words at an address that is gone: not found, never an upload");
    assert.equal((await post()).status, 404);
    assert.equal((await db.select().from(uploadImageMetadataTable).where(eq(uploadImageMetadataTable.userId, id))).length, 0);
    assert.equal((await photoRows(id)).length, 0);
  });

  it("a Terms acceptance still records once, beside photo confirmations (the previous release's write)", async () => {
    const id = await member();
    await photos.seed(id);
    await acceptCurrentLegal(id);
    await acceptCurrentLegal(id);
    const terms = await db.select().from(legalAcceptancesTable).where(and(eq(legalAcceptancesTable.userId, id), eq(legalAcceptancesTable.document, "terms")));
    assert.equal(terms.length, 1);
  });
});

describe("the photo confirmation's wording names exactly one text per version", () => {
  /** The digest of each version's two texts. A text change keeps an old digest only by changing the version. */
  const LOCK: Record<string, string> = {
    "2026-11-30": "abf8f0d707b81c5d22da7ff04a679a6fc6546055352f0767aa7bdd2e9ddb7beb",
    "2026-12-25": "14e567a832be06f6b8beb0e9735a5586ede7e3f5768e89bed1e87131ac890e4e",
  };
  it("the current version's texts are the ones locked under it", () => {
    const digest = createHash("sha256").update(JSON.stringify([PHOTO_CONFIRMATION.photo, PHOTO_CONFIRMATION.friend_photo])).digest("hex");
    assert.equal(LOCK[PHOTO_CONFIRMATION.version], digest,
      "the photo confirmation's text changed: give it a new version in lib/photoConfirmation.ts and add that version's digest here");
  });
});
