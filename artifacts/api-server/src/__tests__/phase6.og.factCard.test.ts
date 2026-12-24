/**
 * The fact preview card (launch Phase 6, increment 2; plan
 * docs/plans/PLAN_PHASE6_THE_LOOP.md, Proposed Design 2): GET /og/facts/:id,
 * which the worker serves crawlers for /facts/:id. A link naming its
 * recipient gets the fact rendered for them, no-store; a nameless card is
 * public; the picture is the default gag's approved example; an inactive or
 * missing fact gets the generic not-found card. Its picture is served at
 * GET /og/facts/:id/image (launch Phase 17, increment 7), under the path the
 * worker strips Google's cookie from and this server sets no CSRF cookie on,
 * and it is the example with its face cut-out drawn on, never the bare
 * example (#1910).
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { inArray, eq } from "drizzle-orm";
import { db } from "@workspace/db";
import { factsTable, factGagsTable, imagePromptAttemptsTable, factGagExamplesTable, exampleFaceMasksTable, usersTable } from "@workspace/db/schema";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { EMPTY_VISUAL_STRATEGY_OVERRIDE, buildPlaceholderFactEnrichment } from "@workspace/api-zod";
import ogRouter from "../routes/og.js";
import { withCast } from "./helpers/gagCast.js";
import { TEST_PLACEMENT, giveExampleSet } from "./helpers/gagExampleSets.js";
import { cutoutCopyPath, cutoutPictureFor, resolveEmailPicture } from "../lib/factOfTheDayPicture.js";
import { ObjectNotFoundError, ObjectStorageService } from "../lib/objectStorage.js";
import exampleFaceMasksRouter from "../routes/exampleFaceMasks.js";
import { buildTestApp } from "./helpers/buildTestApp.js";
import { photoBackgrounds } from "./helpers/photoBackground.js";
import { createApp } from "../app.js";

const RUN = randomUUID().slice(0, 8);
const factIds: number[] = [];
const app = express().use(ogRouter);
const photos = photoBackgrounds();
const fullApp = createApp();
const scene = (text: string) => withCast({ ...EMPTY_VISUAL_STRATEGY_OVERRIDE, coreSceneOverride: text });

async function fact(text: string, opts: { examples?: boolean } = {}): Promise<{ id: number; maleAttempt: number | null }> {
  const content = scene("{NAME} lifts a mountain.");
  const f = await insertLiveFact({ text: `${text} ${RUN}`, canonicalText: `Someone ${RUN}`, enrichment: buildPlaceholderFactEnrichment() }, content);
  factIds.push(f.id);
  if (!opts.examples) return { id: f.id, maleAttempt: null };
  const set = await giveExampleSet(f.id, f.gags[0]!.id, content, "approved");
  return { id: f.id, maleAttempt: set.male };
}

const meta = (html: string, prop: string) => html.match(new RegExp(`<meta property="${prop}" content="([^"]*)"`))?.[1] ?? null;

let savedBase: string | undefined;
// One suite, so the hooks below apply to this file alone: a shard runs many files in one process.
describe("the fact card", () => {
  before(() => { savedBase = process.env.SITE_BASE_URL; process.env.SITE_BASE_URL = "https://overhype.me"; photos.setUp(); });
  after(async () => {
    await photos.tearDown();
    if (savedBase === undefined) delete process.env.SITE_BASE_URL; else process.env.SITE_BASE_URL = savedBase;
    if (!factIds.length) return;
    const gagIds = (await db.select({ id: factGagsTable.id }).from(factGagsTable).where(inArray(factGagsTable.factId, factIds))).map((g) => g.id);
    if (gagIds.length) await db.delete(factGagExamplesTable).where(inArray(factGagExamplesTable.gagId, gagIds));
    await db.update(factsTable).set({ isActive: false }).where(inArray(factsTable.id, factIds));
    await db.delete(imagePromptAttemptsTable).where(inArray(imagePromptAttemptsTable.factId, factIds));
  });

  describe("GET /og/facts/:id", () => {
    it("renders the fact for the recipient the link names, and says so in the card", async () => {
      const { id } = await fact("{NAME} once outran {POSS} own shadow.");
      const res = await request(app).get(`/og/facts/${id}?displayName=Raena&pronouns=she%2Fher`);
      assert.equal(res.status, 200);
      assert.match(meta(res.text, "og:title")!, /^Raena once outran her own shadow\./);
      assert.equal(meta(res.text, "og:url"), `https://overhype.me/facts/${id}?displayName=Raena&amp;pronouns=she%2Fher`);
      assert.equal(res.headers["cache-control"], "no-store");
      assert.equal(res.headers["x-origin-cache-control"], undefined);
    });

    it("two names make two different cards, neither cacheable", async () => {
      const { id } = await fact("{NAME} once outran {POSS} own shadow.");
      const [a, b] = await Promise.all([
        request(app).get(`/og/facts/${id}?displayName=Sam&pronouns=he%2Fhim`),
        request(app).get(`/og/facts/${id}?displayName=Ana&pronouns=she%2Fher`),
      ]);
      assert.match(meta(a.text, "og:title")!, /^Sam once outran his own shadow/);
      assert.match(meta(b.text, "og:title")!, /^Ana once outran her own shadow/);
      for (const r of [a, b]) assert.equal(r.headers["x-origin-cache-control"], undefined);
    });

    it("escapes what the link carries, and ignores a name the name rule refuses", async () => {
      const { id } = await fact("{NAME} once outran {POSS} own shadow.");
      const hostile = await request(app).get(`/og/facts/${id}?displayName=${encodeURIComponent('<ScRiPt>alert(1)</ScRiPt>')}&pronouns=${encodeURIComponent('"><b>')}`);
      assert.equal(hostile.status, 200);
      assert.doesNotMatch(hostile.text, /<script\b|"><b>/i);
      // The refused name leaves a nameless, public card.
      assert.match(hostile.headers["x-origin-cache-control"] ?? "", /^public/);
      const quoted = await request(app).get(`/og/facts/${id}?displayName=O%27Brien&pronouns=${encodeURIComponent('x"/><b')}`);
      assert.doesNotMatch(quoted.text, /"\/><b/);
      assert.match(meta(quoted.text, "og:title")!, /^O&#39;Brien once outran|^O&#x27;Brien once outran/);
    });

    it("a nameless card is public, and shows the default gag's example at its shape", async () => {
      const { id, maleAttempt } = await fact("{NAME} once outran {POSS} own shadow.", { examples: true });
      await db.update(imagePromptAttemptsTable).set({ requestSettings: { aspectRatio: "landscape" } as never }).where(eq(imagePromptAttemptsTable.id, maleAttempt!));
      const res = await request(app).get(`/og/facts/${id}`);
      assert.equal(res.status, 200);
      assert.match(res.headers["x-origin-cache-control"] ?? "", /^public/);
      assert.equal(meta(res.text, "og:image"), `https://overhype.me/api/og/facts/${id}/image`);
      // The drawn picture: the example's shape, no wider than 1200 (#1910).
      assert.equal(meta(res.text, "og:image:width"), "1200");
      assert.equal(meta(res.text, "og:image:height"), "675");
    });

    it("a fact with no example falls back to the site card", async () => {
      const { id } = await fact("{NAME} once outran {POSS} own shadow.");
      const res = await request(app).get(`/og/facts/${id}`);
      assert.equal(meta(res.text, "og:image"), "https://overhype.me/og-default.png");
    });

    it("an inactive, missing or malformed fact gets the generic not-found card, no-store", async () => {
      const { id } = await fact("{NAME} once outran {POSS} own shadow.");
      await db.update(factsTable).set({ isActive: false }).where(eq(factsTable.id, id));
      for (const path of [`/og/facts/${id}?displayName=Sam`, "/og/facts/999999999", "/og/facts/abc"]) {
        const res = await request(app).get(path);
        assert.equal(res.status, 404, path);
        assert.equal(res.headers["cache-control"], "no-store", path);
        assert.equal(meta(res.text, "og:title"), "Not found · overhype.me", path);
      }
    });
  });

  describe("GET /og/facts/:id/image", () => {
    /** A fact whose default gag's approved male example has a stored picture. */
    async function pictured(): Promise<{ id: number; maleAttempt: number }> {
      const f = await fact("{NAME} once outran {POSS} own shadow.", { examples: true });
      await db.update(imagePromptAttemptsTable).set({ generatedImageObjectPath: await photos.seed(null) }).where(eq(imagePromptAttemptsTable.id, f.maleAttempt!));
      return { id: f.id, maleAttempt: f.maleAttempt! };
    }

    it("serves the example with its face cut-out drawn on, never the bare example, public for five minutes (#1910)", async () => {
      const { id, maleAttempt } = await pictured();
      const card = await request(app).get(`/og/facts/${id}/image`);
      assert.equal(card.status, 200);
      assert.equal(card.headers["content-type"], "image/jpeg");
      assert.equal(card.headers["x-origin-cache-control"], "public, max-age=300, s-maxage=300");
      const bare = await request(fullApp).get(`/api/member-pictures/examples/${maleAttempt}/image`);
      assert.equal(bare.status, 200);
      assert.notDeepEqual(card.body, bare.body, "the card is not the bare example");
      // It is the copy the Fact of the Day email uses, by the same code.
      const drawn = await cutoutPictureFor((await resolveEmailPicture(id, null)) as Extract<Awaited<ReturnType<typeof resolveEmailPicture>>, { kind: "cutout" }>);
      assert.deepEqual(card.body, drawn);
    });

    /** The saved copy of this example with this placement, or null when there is none. */
    async function savedCopy(attemptId: number, mask: unknown): Promise<Buffer | null> {
      const storage = new ObjectStorageService();
      try {
        const file = await storage.getObjectEntityFile(`/objects/${cutoutCopyPath(attemptId, mask as never)}`);
        return Buffer.from(await (await storage.downloadObject(file, 60)).arrayBuffer());
      } catch (err) {
        if (err instanceof ObjectNotFoundError) return null;
        throw err;
      }
    }

    it("the moderator's Save saves the copy with the oval baked in; moving the oval saves a new one, which the card serves (#1910)", async () => {
      const { id, maleAttempt } = await pictured();
      const adminId = `t-ogcard-${randomUUID()}`;
      await db.insert(usersTable).values({ id: adminId, email: `${adminId}@test.local`, isAdmin: true, emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(), dateOfBirth: "1990-01-01" });
      try {
        const admin = buildTestApp({ kind: "authenticated", userId: adminId }, exampleFaceMasksRouter);
        const save = (mask: object) => request(admin).put(`/api/admin/example-face-masks/${maleAttempt}`).send(mask);

        assert.equal((await save(TEST_PLACEMENT)).status, 200);
        const first = await savedCopy(maleAttempt, TEST_PLACEMENT);
        assert.ok(first, "Save saved the copy");
        assert.deepEqual((await request(app).get(`/og/facts/${id}/image`)).body, first, "the card is the saved copy");

        const moved = { ...TEST_PLACEMENT, oval: { x: 0.1, y: 0.1, w: 0.25, h: 0.35 } };
        assert.equal((await save(moved)).status, 200);
        const second = await savedCopy(maleAttempt, moved);
        assert.ok(second, "moving the oval saved a new copy");
        assert.notDeepEqual(second, first, "the moved oval is in the new copy");
        assert.deepEqual((await request(app).get(`/og/facts/${id}/image`)).body, second, "the card serves the new copy");
      } finally {
        await db.delete(usersTable).where(eq(usersTable.id, adminId));
      }
    });

    it("a placement saved before copies existed gets its copy the first time it is asked for (#1910)", async () => {
      const { id, maleAttempt } = await pictured();
      assert.equal(await savedCopy(maleAttempt, TEST_PLACEMENT), null, "no copy yet");
      const card = await request(app).get(`/og/facts/${id}/image`);
      assert.equal(card.status, 200);
      assert.deepEqual(await savedCopy(maleAttempt, TEST_PLACEMENT), card.body, "saved, and the card is it");
    });

    it("an example with no placement yet: the card shows the site card and its picture address answers 404 (#1910)", async () => {
      const { id, maleAttempt } = await pictured();
      await db.delete(exampleFaceMasksTable).where(eq(exampleFaceMasksTable.attemptId, maleAttempt));
      const shell = await request(app).get(`/og/facts/${id}`);
      assert.equal(meta(shell.text, "og:image"), "https://overhype.me/og-default.png");
      const res = await request(app).get(`/og/facts/${id}/image`);
      assert.equal(res.status, 404);
      assert.equal(res.headers["cache-control"], "no-store");
    });

    it("carries no cookie through the whole app: a link preview may refuse a picture that sets one", async () => {
      const { id } = await pictured();
      const card = await request(fullApp).get(`/api/og/facts/${id}/image`).set("User-Agent", "facebookexternalhit/1.1 Facebot Twitterbot/1.0");
      assert.equal(card.status, 200);
      assert.equal(card.headers["set-cookie"], undefined);
    });

    it("answers 404, no-store, for a fact with no example, an inactive fact, a missing or malformed id", async () => {
      const bare = await fact("{NAME} once outran {POSS} own shadow.");
      const { id: off } = await pictured();
      await db.update(factsTable).set({ isActive: false }).where(eq(factsTable.id, off));
      for (const path of [`/og/facts/${bare.id}/image`, `/og/facts/${off}/image`, "/og/facts/999999999/image", "/og/facts/abc/image"]) {
        const res = await request(app).get(path);
        assert.equal(res.status, 404, path);
        assert.equal(res.headers["cache-control"], "no-store", path);
        assert.equal(res.headers["x-origin-cache-control"], undefined, path);
      }
    });
  });
});
