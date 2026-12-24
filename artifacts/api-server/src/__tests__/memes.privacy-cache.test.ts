/**
 * Security regression for C3 — private (owner-only) memes.
 *
 * `isPublic === false` means owner-only: only the creator or an admin may see
 * the meme, and private responses must never be publicly/edge-cached. Every
 * surface that resolves a meme by slug (detail JSON, rendered image, OG shell,
 * share copy/intents) shares one decision — `canViewMeme()`.
 *
 * These tests cover the decision exhaustively (unit) and prove it end-to-end at
 * the representative `GET /memes/:slug` route (owner allowed + no-store; a
 * different user / unauthenticated → 404 so existence isn't disclosed; admin
 * allowed; public meme visible to all).
 */

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";

import type { Request } from "express";
import request from "supertest";
import sharp from "sharp";

import { db } from "@workspace/db";
import { usersTable, factsTable, memesTable } from "@workspace/db/schema";
import { inArray, like, sql } from "drizzle-orm";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, buildPlaceholderGag, MEME_ASPECT_RATIOS } from "@workspace/api-zod";

import memesRouter from "../routes/memes.js";
import reactionsRouter from "../routes/reactions.js";
import ogRouter from "../routes/og.js";
import { canViewMeme } from "../lib/memeVisibility.js";
import { buildTestApp } from "./helpers/buildTestApp.js";
import { photoBackgrounds } from "./helpers/photoBackground.js";

const PREFIX = "tsec_meme_";
const SLUG_PREFIX = "tsecm"; // permalink_slug is varchar(16)

function reqAs(userId?: string, admin = false): Request {
  return { user: userId ? { id: userId, isRealAdmin: admin } : undefined } as unknown as Request;
}

// One suite, so the hooks below apply to this file alone: a shard runs many files in one process.
describe("a private meme and caches", () => {
  // One process runs a whole shard, so a hook at file level would reach every file in it.
  describe("memes.privacy-cache", () => {
  describe("canViewMeme (visibility decision)", () => {
    it("public meme: viewable by anyone, incl. unauthenticated", () => {
      assert.equal(canViewMeme({ isPublic: true, createdById: "owner" }, reqAs(undefined)), true);
      assert.equal(canViewMeme({ isPublic: true, createdById: "owner" }, reqAs("someone")), true);
    });
    it("private meme: viewable by its owner", () => {
      assert.equal(canViewMeme({ isPublic: false, createdById: "owner" }, reqAs("owner")), true);
    });
    it("private meme: NOT viewable by a different user", () => {
      assert.equal(canViewMeme({ isPublic: false, createdById: "owner" }, reqAs("other")), false);
    });
    it("private meme: NOT viewable by an unauthenticated caller", () => {
      assert.equal(canViewMeme({ isPublic: false, createdById: "owner" }, reqAs(undefined)), false);
    });
    it("private meme: viewable by an admin", () => {
      assert.equal(canViewMeme({ isPublic: false, createdById: "owner" }, reqAs("admin", true)), true);
    });
    it("private meme with no creator: admin-only (fail closed)", () => {
      assert.equal(canViewMeme({ isPublic: false, createdById: null }, reqAs("anyone")), false);
      assert.equal(canViewMeme({ isPublic: false, createdById: null }, reqAs("admin", true)), true);
    });
  });

  let ownerId: string;
  let otherId: string;
  let adminId: string;
  let factId: number;
  const PRIV_SLUG = `${SLUG_PREFIX}${randomUUID().slice(0, 8)}`;
  const PUB_SLUG = `${SLUG_PREFIX}${randomUUID().slice(0, 8)}`;
  const DEL_PRIV_SLUG = `${SLUG_PREFIX}${randomUUID().slice(0, 8)}`;
  // Recipe-rendered memes on an upload background. The photo itself is stored in
  // the local storage double by the image suite below, which points both rows at
  // it, so the image route produces real bytes without any external call.
  const PRIV_IMG_SLUG = `${SLUG_PREFIX}${randomUUID().slice(0, 8)}`;
  const PUB_IMG_SLUG = `${SLUG_PREFIX}${randomUUID().slice(0, 8)}`;
  // Public but deleted: its owner still gets the bytes, uncached (Recently deleted).
  const DEL_PUB_IMG_SLUG = `${SLUG_PREFIX}${randomUUID().slice(0, 8)}`;

  async function cleanup() {
    await db.delete(memesTable).where(like(memesTable.permalinkSlug, `${SLUG_PREFIX}%`));
    await db.delete(factsTable).where(like(factsTable.text, `${PREFIX}%`));
    // A reaction on the owner's public meme tells the owner in Activity (Phase 17, increment 6a); its entry goes first.
    await db.execute(sql`DELETE FROM activity_feed WHERE user_id LIKE ${`${PREFIX}%`}`);
    await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`));
  }

  before(async () => {
    await cleanup();
    ownerId = `${PREFIX}${randomUUID()}`;
    otherId = `${PREFIX}${randomUUID()}`;
    adminId = `${PREFIX}${randomUUID()}`;
    await db.insert(usersTable).values([
      { id: ownerId, email: `${ownerId}@nope.test`, isActive: true },
      { id: otherId, email: `${otherId}@nope.test`, isActive: true },
      { id: adminId, email: `${adminId}@nope.test`, isActive: true, isAdmin: true },
    ]);
    const fact = await insertLiveFact({ text: `${PREFIX}fact`, canonicalText: `${PREFIX}fact`, enrichment: buildPlaceholderFactEnrichment() }, buildPlaceholderGag());
    factId = fact.id;

    const base = {
      factId,
      templateId: "photo_upload",
      renderedFactText: "frozen text",
      createdById: ownerId,
    };
    await db.insert(memesTable).values([
      { ...base, permalinkSlug: PRIV_SLUG, imageUrl: `/api/memes/${PRIV_SLUG}/image`, isPublic: false },
      { ...base, permalinkSlug: PUB_SLUG, imageUrl: `/api/memes/${PUB_SLUG}/image`, isPublic: true },
      { ...base, permalinkSlug: DEL_PRIV_SLUG, imageUrl: `/api/memes/${DEL_PRIV_SLUG}/image`, isPublic: false, deletedAt: new Date() },
      {
        ...base, permalinkSlug: PRIV_IMG_SLUG, imageUrl: `/api/memes/${PRIV_IMG_SLUG}/image`, isPublic: false,
        imageSource: { type: "upload", uploadKey: "/objects/uploads/t_privacy_pending.jpg" }, aspectRatio: "landscape",
      },
      {
        ...base, permalinkSlug: PUB_IMG_SLUG, imageUrl: `/api/memes/${PUB_IMG_SLUG}/image`, isPublic: true,
        imageSource: { type: "upload", uploadKey: "/objects/uploads/t_privacy_pending.jpg" }, aspectRatio: "landscape",
      },
      {
        ...base, permalinkSlug: DEL_PUB_IMG_SLUG, imageUrl: `/api/memes/${DEL_PUB_IMG_SLUG}/image`, isPublic: true, deletedAt: new Date(),
        imageSource: { type: "upload", uploadKey: "/objects/uploads/t_privacy_pending.jpg" }, aspectRatio: "landscape",
      },
    ]);
  });
  after(cleanup);

  describe("GET /memes/:slug — private-meme owner-only enforcement", () => {
    const get = (slug: string, auth: Parameters<typeof buildTestApp>[0]) =>
      request(buildTestApp(auth, memesRouter)).get(`/api/memes/${slug}`);

    it("owner sees a private meme (200) and it is no-store", async () => {
      const res = await get(PRIV_SLUG, { kind: "authenticated", userId: ownerId });
      assert.equal(res.status, 200);
      assert.equal(res.body.isPublic, false);
      assert.match(String(res.headers["cache-control"] ?? ""), /no-store/);
    });

    // #591 (David, 2026-11-21): a live private meme tells a non-viewer it is
    // private, and nothing else about it, so its link reads as real.
    it("a different authenticated user gets 403 private, with no meme data", async () => {
      const res = await get(PRIV_SLUG, { kind: "authenticated", userId: otherId });
      assert.equal(res.status, 403);
      assert.deepEqual(res.body, { error: "This meme is private", private: true });
      assert.match(String(res.headers["cache-control"] ?? ""), /no-store/);
    });

    it("an unauthenticated caller gets 403 private, with no meme data", async () => {
      const res = await get(PRIV_SLUG, { kind: "unauthenticated" });
      assert.equal(res.status, 403);
      assert.deepEqual(res.body, { error: "This meme is private", private: true });
    });

    it("a slug that does not exist is still a plain 404", async () => {
      const res = await get(`${SLUG_PREFIX}missing-${randomUUID().slice(0, 8)}`, { kind: "unauthenticated" });
      assert.equal(res.status, 404);
    });

    it("an admin sees a private meme (200)", async () => {
      const res = await get(PRIV_SLUG, { kind: "authenticated", userId: adminId });
      assert.equal(res.status, 200);
    });

    it("a public meme is visible to anyone", async () => {
      const res = await get(PUB_SLUG, { kind: "unauthenticated" });
      assert.equal(res.status, 200);
      assert.equal(res.body.isPublic, true);
    });

    // A private meme that is ALSO soft-deleted must be indistinguishable from a
    // never-existing slug for non-owners: 404, not the 410 "removed" status.
    it("a deleted private meme gives a non-owner 404, not 410", async () => {
      assert.equal((await get(DEL_PRIV_SLUG, { kind: "authenticated", userId: otherId })).status, 404);
      assert.equal((await get(DEL_PRIV_SLUG, { kind: "unauthenticated" })).status, 404);
    });

    it("a deleted private meme with no status record answers its owner as not found (Phase 17, increment 2)", async () => {
      const res = await get(DEL_PRIV_SLUG, { kind: "authenticated", userId: ownerId });
      assert.equal(res.status, 404);
    });
  });

  // #375: a reaction resolves a meme by numeric id, so it must apply the
  // same owner-only rule as every slug surface. Otherwise a non-owner can react to a
  // private meme by guessing ids, and the 200-vs-404 answer discloses that it exists.
  describe("PUT /reactions/meme/:id — private-meme owner-only enforcement", () => {
    const idOf = async (slug: string) =>
      (await db.select({ id: memesTable.id }).from(memesTable).where(inArray(memesTable.permalinkSlug, [slug])))[0]!.id;
    const heart = (id: number, auth: Parameters<typeof buildTestApp>[0]) =>
      request(buildTestApp(auth, reactionsRouter)).put(`/api/reactions/meme/${id}`).send({ reaction: "love", on: true });

    it("a different user gets 404 for a private meme, as if it did not exist", async () => {
      const res = await heart(await idOf(PRIV_SLUG), { kind: "authenticated", userId: otherId });
      assert.equal(res.status, 404);
    });

    it("the owner sees their own private meme but may not react to it (Phase 17, increment 3: nobody reacts to their own)", async () => {
      const res = await heart(await idOf(PRIV_SLUG), { kind: "authenticated", userId: ownerId });
      assert.equal(res.status, 403);
      assert.equal(res.body.code, "OWN_CONTENT");
    });

    it("an admin can react to a private meme", async () => {
      const res = await heart(await idOf(PRIV_SLUG), { kind: "authenticated", userId: adminId });
      assert.equal(res.status, 200);
    });

    it("anyone signed in can react to a public meme", async () => {
      const res = await heart(await idOf(PUB_SLUG), { kind: "authenticated", userId: otherId });
      assert.equal(res.status, 200);
    });

    it("a deleted meme is still 404, for its owner too", async () => {
      const res = await heart(await idOf(DEL_PRIV_SLUG), { kind: "authenticated", userId: ownerId });
      assert.equal(res.status, 404);
    });
  });

  describe("GET /memes/:slug/image — rendered image delivery", () => {
    const photos = photoBackgrounds();
    before(async () => {
      photos.setUp();
      const uploadKey = await photos.seed(ownerId);
      await db
        .update(memesTable)
        .set({ imageSource: { type: "upload", uploadKey } })
        .where(inArray(memesTable.permalinkSlug, [PRIV_IMG_SLUG, PUB_IMG_SLUG, DEL_PUB_IMG_SLUG]));
    });
    after(photos.tearDown);

    const getImage = (slug: string, auth: Parameters<typeof buildTestApp>[0]) =>
      request(buildTestApp(auth, memesRouter)).get(`/api/memes/${slug}/image`);

    /** The bytes must decode as a JPEG at the meme's landscape aspect ratio. */
    async function assertDecodableLandscapeJpeg(body: unknown): Promise<void> {
      assert.ok(Buffer.isBuffer(body), "the response body is the raw image bytes");
      const meta = await sharp(body as Buffer).metadata();
      assert.equal(meta.format, "jpeg");
      assert.ok(meta.width && meta.height && meta.width > 0 && meta.height > 0, "decoded image has real dimensions");
      const expected = MEME_ASPECT_RATIOS.landscape.w / MEME_ASPECT_RATIOS.landscape.h;
      assert.ok(Math.abs(meta.width! / meta.height! - expected) / expected < 0.005, "decoded at the landscape aspect ratio");
    }

    it("serves a private meme to its non-admin owner as a decodable image", async () => {
      const res = await getImage(PRIV_IMG_SLUG, { kind: "authenticated", userId: ownerId });
      assert.equal(res.status, 200);
      assert.equal(res.headers["content-type"], "image/jpeg");
      assert.match(String(res.headers["cache-control"] ?? ""), /no-store/);
      await assertDecodableLandscapeJpeg(res.body);
    });

    it("serves a public meme to a logged-out caller as a decodable image", async () => {
      const res = await getImage(PUB_IMG_SLUG, { kind: "unauthenticated" });
      assert.equal(res.status, 200);
      assert.equal(res.headers["content-type"], "image/jpeg");
      await assertDecodableLandscapeJpeg(res.body);
    });
  });

  // Issue #596, Phase Two: the Cloudflare worker stores a response in the shared
  // edge cache only when the origin declares public intent (X-Origin-Cache-Control).
  // The invariant: no response that is not public declares it, whoever asks and
  // whatever the status, a 304 included; a public one does.
  describe("public intent is declared only for public responses (edge cache)", () => {
    const INTENT = "x-origin-cache-control";
    const photos = photoBackgrounds();
    before(async () => {
      photos.setUp();
      const uploadKey = await photos.seed(ownerId);
      await db
        .update(memesTable)
        .set({ imageSource: { type: "upload", uploadKey } })
        .where(inArray(memesTable.permalinkSlug, [PRIV_IMG_SLUG, PUB_IMG_SLUG, DEL_PUB_IMG_SLUG]));
    });
    after(photos.tearDown);
    const as = (who: "owner" | "admin" | "anon") =>
      who === "anon" ? { kind: "unauthenticated" as const } : { kind: "authenticated" as const, userId: who === "owner" ? ownerId : adminId };
    const getImage = (slug: string, who: "owner" | "admin" | "anon", headers: Record<string, string> = {}) => {
      let r = request(buildTestApp(as(who), memesRouter)).get(`/api/memes/${slug}/image`);
      for (const [k, v] of Object.entries(headers)) r = r.set(k, v);
      return r;
    };
    const getCard = (slug: string, who: "owner" | "admin" | "anon") =>
      request(buildTestApp(as(who), ogRouter)).get(`/api/og/m/${slug}?noredirect=1`);

    it("a private meme's image, to its owner and to an admin: 200, no-store, no public intent", async () => {
      for (const who of ["owner", "admin"] as const) {
        const res = await getImage(PRIV_IMG_SLUG, who);
        assert.equal(res.status, 200, who);
        assert.match(String(res.headers["cache-control"]), /no-store/, who);
        assert.equal(res.headers[INTENT], undefined, who);
      }
    });

    it("a private meme's image answering 304 still says no-store and declares nothing", async () => {
      // The route's own validator for a live render (not Express's weak ETag,
      // which would answer 304 before the route's check is reached).
      const first = await getImage(PRIV_IMG_SLUG, "owner");
      const hash = createHash("sha256").update(first.body as Buffer).digest("hex").slice(0, 16);
      const res = await getImage(PRIV_IMG_SLUG, "owner", { "If-None-Match": `"meme-live-${PRIV_IMG_SLUG}-${hash}"` });
      assert.equal(res.status, 304);
      assert.match(String(res.headers["cache-control"]), /no-store/);
      assert.equal(res.headers[INTENT], undefined);
    });

    it("a deleted meme still marked public, served to its owner: no-store, no public intent", async () => {
      const res = await getImage(DEL_PUB_IMG_SLUG, "owner");
      assert.equal(res.status, 200);
      assert.match(String(res.headers["cache-control"]), /no-store/);
      assert.equal(res.headers[INTENT], undefined);
    });

    it("a public meme's image, logged out: declares public intent", async () => {
      const res = await getImage(PUB_IMG_SLUG, "anon");
      assert.equal(res.status, 200);
      assert.match(String(res.headers[INTENT]), /^public\b/);
    });

    it("a private meme's share card, to its owner and to an admin: 200, no-store, no public intent", async () => {
      for (const who of ["owner", "admin"] as const) {
        const res = await getCard(PRIV_SLUG, who);
        assert.equal(res.status, 200, who);
        assert.match(String(res.headers["cache-control"]), /no-store/, who);
        assert.equal(res.headers[INTENT], undefined, who);
      }
    });

    it("a private meme's share card, logged out: the not-found card, declaring nothing", async () => {
      const res = await getCard(PRIV_SLUG, "anon");
      assert.equal(res.status, 404);
      assert.equal(res.headers[INTENT], undefined);
    });

    it("a public meme's share card, logged out: 200 with public intent", async () => {
      const res = await getCard(PUB_SLUG, "anon");
      assert.equal(res.status, 200);
      assert.match(String(res.headers[INTENT]), /^public\b/);
    });
  });
  });
});
