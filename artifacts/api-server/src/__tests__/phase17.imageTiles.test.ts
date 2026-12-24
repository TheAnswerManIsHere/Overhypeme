/**
 * Phase 17, increment 4 (Issue #875): what every list sends a picture tile.
 * A meme built on an Overhype says it was made with AI on every list that
 * shows memes (the member's own, a fact's, a creator page's, search), and a
 * meme on a photo says it was not; the member's own Overhypes carry who can
 * see each one and their counts, as the owner's counts-only row.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import express, { type Express } from "express";
import request from "supertest";

import { db } from "@workspace/db";
import {
  factsTable, imagePromptAttemptsTable, memesTable, userAiImagesTable, usersTable,
} from "@workspace/db/schema";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, buildPlaceholderGag } from "@workspace/api-zod";
import { inArray, like } from "drizzle-orm";

import usersRouter from "../routes/users.js";
import handlesRouter from "../routes/handles.js";
import memesRouter from "../routes/memes.js";
import searchRouter from "../routes/search.js";
import { authMiddleware } from "../middlewares/authMiddleware.js";
import { createSession, type SessionData } from "../lib/auth.js";
import { deletionStamp } from "../lib/contentVisibility.js";
import { generatePermalinkSlug } from "../lib/permalinkSlug.js";
import { memeMadeWithAi } from "../lib/madeWithAi.js";

const USER_PREFIX = "t_p17tile_";
/**
 * Eight random letters, never a digit: every word this file gives an item
 * carries RUN, and the words are matched as substrings, so a digit in RUN
 * could spell an item's numeric id and make "never by its id" match the item
 * by its words (#1693). Each hex digit 0–9 maps to a letter g–p, keeping
 * sixteen symbols per character.
 */
const RUN = randomUUID().replace(/-/g, "").slice(0, 8).replace(/[0-9]/g, (d) => "ghijklmnop"[Number(d)]!);
/** A word no other test's data carries. */
const K = `ptile${RUN}`;
const factIds: number[] = [];

function makeApp(): Express {
  const app = express();
  app.use(express.json());
  app.use(authMiddleware);
  app.use(usersRouter, handlesRouter, memesRouter, searchRouter);
  return app;
}

async function createUser(displayName: string, handle?: string): Promise<{ id: string; bearer: string }> {
  const id = `${USER_PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({
    id, email: `${id}@test.local`, membershipTier: "registered", displayName, emailVerifiedAt: new Date(), ...(handle ? { handle } : {}),
  });
  const sessionData: SessionData = { user: { id } as unknown as SessionData["user"], access_token: "test-token" };
  return { id, bearer: `Bearer ${await createSession(sessionData, id)}` };
}

async function fact(text: string, submittedById?: string): Promise<number> {
  const row = await insertLiveFact({ text, enrichment: buildPlaceholderFactEnrichment(), ...(submittedById ? { submittedById } : {}) }, buildPlaceholderGag());
  factIds.push(row.id);
  return row.id;
}

async function memes(ownerId: string, rows: { factId: number; caption: string | null; isPublic?: boolean; deleted?: boolean; imageSource?: unknown }[]): Promise<{ id: number; slug: string }[]> {
  const stamp = await deletionStamp();
  const values = rows.map((r) => {
    const slug = generatePermalinkSlug();
    return {
      factId: r.factId, createdById: ownerId, templateId: "legacy", renderedFactText: r.caption,
      imageUrl: `/api/memes/${slug}/image`, permalinkSlug: slug, isPublic: r.isPublic ?? true, imageSource: r.imageSource ?? null,
      ...(r.deleted ? stamp : {}),
    };
  });
  return db.insert(memesTable).values(values as never).returning({ id: memesTable.id, slug: memesTable.permalinkSlug });
}

async function overhype(ownerId: string, factId: number, subject: string, opts: { isPublic?: boolean; deleted?: boolean } = {}): Promise<number> {
  const storagePath = `ai-images/${USER_PREFIX}${randomUUID()}.jpg`;
  const [attempt] = await db.insert(imagePromptAttemptsTable).values({
    factId, userId: ownerId, renderJobId: randomUUID(), generatedImageObjectPath: storagePath,
    generationMode: "i2i", subjectRenderMode: "nonhuman_subject_i2i", targetEngine: "nano_banana_2",
    sourceImageAnalysis: {} as never, identityPolicy: {} as never,
    factEnrichmentSnapshot: buildPlaceholderFactEnrichment() as never, archetypeStrategyVersion: "v2",
    renderControls: { aspectRatio: "portrait", promptIdentity: { version: 1, name: subject, pronouns: "he/him", source: "pet" } } as never,
  } as never).returning({ id: imagePromptAttemptsTable.id });
  const [row] = await db.insert(userAiImagesTable).values({
    userId: ownerId, factId, gender: "neutral", storagePath, imageType: "member_picture", attemptId: attempt!.id,
    permalinkSlug: generatePermalinkSlug(), isPublic: opts.isPublic ?? true, ...(opts.deleted ? await deletionStamp() : {}),
  }).returning({ id: userAiImagesTable.id });
  return row!.id;
}

async function get(app: Express, bearer: string | null, path: string, query: Record<string, string> = {}) {
  const req = request(app).get(path).query(query);
  const res = await (bearer ? req.set("authorization", bearer) : req);
  assert.equal(res.status, 200, `${path} ${JSON.stringify(query)}: ${JSON.stringify(res.body)}`);
  return res.body;
}


async function cleanup() {
  const users = await db.select({ id: usersTable.id }).from(usersTable).where(like(usersTable.id, `${USER_PREFIX}%`));
  const ids = users.map((u) => u.id);
  if (ids.length) {
    await db.delete(memesTable).where(inArray(memesTable.createdById, ids));
    await db.delete(userAiImagesTable).where(inArray(userAiImagesTable.userId, ids));
    await db.delete(imagePromptAttemptsTable).where(inArray(imagePromptAttemptsTable.userId, ids));
    await db.delete(factsTable).where(inArray(factsTable.submittedById, ids));
  }
  if (factIds.length) await db.delete(factsTable).where(inArray(factsTable.id, factIds));
  await db.delete(usersTable).where(like(usersTable.id, `${USER_PREFIX}%`));
}

// One suite, so the hooks below apply to this file alone: a shard runs many files in one process.
describe("image tiles", () => {
  // One process runs a whole shard, so a hook at file level would reach every file in it.
  describe("phase17.imageTiles", () => {
  before(cleanup);
  after(cleanup);

  describe("memeMadeWithAi", () => {
    it("is true only for a recipe built on an Overhype", () => {
      assert.equal(memeMadeWithAi({ type: "ai_picture", aiImageId: 1 }), true);
      for (const other of [{ type: "upload", uploadKey: "x" }, { type: "identity" }, null, undefined, "ai_picture", {}]) {
        assert.equal(memeMadeWithAi(other), false, JSON.stringify(other));
      }
    });
  });

  describe("Every meme list says whether its picture was made with AI (Phase 17, increment 4)", () => {
    it("the member's own, a fact's, a creator page's and search", async () => {
      const app = makeApp();
      const handle = `ptile${RUN}`.slice(0, 20);
      const me = await createUser("Tile Maker", handle);
      const f = await fact(`{NAME} juggles ${K} comets`, me.id);
      const ohId = await overhype(me.id, f, `Rex${RUN}`);
      const [onAi, onPhoto] = await memes(me.id, [
        { factId: f, caption: `ai ${K}`, imageSource: { type: "ai_picture", aiImageId: ohId } },
        { factId: f, caption: `photo ${K}`, imageSource: { type: "upload", uploadKey: "/objects/x" } },
      ]);
      const expect = (rows: { id: number; madeWithAi: boolean }[], where: string) => {
        const by = new Map(rows.map((r) => [r.id, r.madeWithAi]));
        assert.equal(by.get(onAi!.id), true, `${where}: the meme on an Overhype`);
        assert.equal(by.get(onPhoto!.id), false, `${where}: the meme on a photo`);
      };
      expect((await get(app, me.bearer, "/users/me/memes")).memes, "Library");
      expect((await get(app, me.bearer, `/facts/${f}/memes`, { visibility: "mine" })).memes, "fact page, Mine");
      expect((await get(app, null, `/facts/${f}/memes`, { visibility: "community" })).memes, "fact page, Community");
      expect((await get(app, null, `/creators/${handle}/memes`)).items, "creator page");
      expect((await get(app, null, "/search", { q: `comets ${K}`, type: "memes" })).groups.memes.items, "search");

      // Deleted, each still says so in Recently deleted.
      await db.update(memesTable).set(await deletionStamp()).where(inArray(memesTable.id, [onAi!.id, onPhoto!.id]));
      const deleted = (await get(app, me.bearer, "/users/me/recently-deleted")).items as { kind: string; slug?: string; madeWithAi?: boolean }[];
      const bySlug = new Map(deleted.filter((d) => d.kind === "meme").map((d) => [d.slug, d.madeWithAi]));
      assert.equal(bySlug.get(onAi!.slug), true, "Recently deleted: the meme on an Overhype");
      assert.equal(bySlug.get(onPhoto!.slug), false, "Recently deleted: the meme on a photo");
    });
  });

  describe("The member's own Overhypes carry their lock and their counts (Phase 17, increment 4)", () => {
    it("isPublic per Overhype, the counts, and viewerOwns true", async () => {
      const app = makeApp();
      const me = await createUser("Owner");
      const f = await fact(`{NAME} out-stares ${K} owls`);
      const pub = await overhype(me.id, f, `Max${RUN}`);
      const priv = await overhype(me.id, f, `Max${RUN}`, { isPublic: false });
      await db.update(userAiImagesTable).set({ reactionCounts: { fire: 2, laugh: 1 }, reactionTotal: 3 }).where(inArray(userAiImagesTable.id, [pub]));
      const images = (await get(app, me.bearer, "/users/me/ai-images", { imageType: "member_picture" })).images as {
        id: number; isPublic: boolean; reactionTotal: number; reactionCounts: Record<string, number>; viewerOwns: boolean; viewerReactions: string[];
      }[];
      const byId = new Map(images.map((i) => [i.id, i]));
      assert.equal(byId.get(pub)!.isPublic, true);
      assert.equal(byId.get(priv)!.isPublic, false);
      assert.equal(byId.get(pub)!.reactionTotal, 3);
      assert.equal(byId.get(pub)!.reactionCounts.fire, 2);
      assert.equal(byId.get(priv)!.reactionTotal, 0);
      for (const i of images) {
        assert.equal(i.viewerOwns, true, "the owner's tile shows counts only");
        assert.deepEqual(i.viewerReactions, []);
      }
    });
  });
  });
});
