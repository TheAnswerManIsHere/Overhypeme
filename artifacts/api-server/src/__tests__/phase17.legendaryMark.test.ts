/**
 * Phase 17, increment 5: the Legendary mark. Wherever a member's name or
 * picture is public — a comment, the creator page, search, a meme's,
 * an Overhype's and a fact's byline — the answer says whether that member is
 * Legendary, from their membership and never from the admin role, and says
 * nothing else about their billing.
 */
import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import express, { type Express } from "express";
import request from "supertest";

import { db } from "@workspace/db";
import { commentsTable, factsTable, membershipHistoryTable, memesTable, userAiImagesTable, usersTable } from "@workspace/db/schema";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, buildPlaceholderGag } from "@workspace/api-zod";
import { inArray, like } from "drizzle-orm";

import handlesRouter from "../routes/handles.js";
import memesRouter from "../routes/memes.js";
import searchRouter from "../routes/search.js";
import factsRouter from "../routes/facts.js";
import { authMiddleware } from "../middlewares/authMiddleware.js";
import { generatePermalinkSlug } from "../lib/permalinkSlug.js";
import { loadOverhype } from "../lib/overhypes.js";

const USER_PREFIX = "t_p17mark_";
/** Eight letters, never a digit, so handles stay valid and words never spell an id (#1693). */
const RUN = randomUUID().replace(/-/g, "").slice(0, 8).replace(/[0-9]/g, (d) => "ghijklmnop"[Number(d)]!);
const factIds: number[] = [];

function makeApp(): Express {
  const app = express();
  app.use(express.json());
  app.use(authMiddleware);
  app.use(handlesRouter, memesRouter, searchRouter, factsRouter);
  return app;
}

type Who = { id: string; handle: string };

async function member(tag: string, tier: "registered" | "legendary", isAdmin = false, membershipValidUntil: Date | null = null): Promise<Who> {
  const id = `${USER_PREFIX}${randomUUID()}`;
  const handle = `pmk${RUN}${tag}`;
  await db.insert(usersTable).values({
    id, email: `${id}@test.local`, membershipTier: tier, isAdmin, displayName: `Mark ${tag}`, emailVerifiedAt: new Date(), handle, membershipValidUntil,
  });
  return { id, handle };
}

async function get(app: Express, path: string, query: Record<string, string> = {}) {
  const res = await request(app).get(path).query(query);
  assert.equal(res.status, 200, `${path}: ${JSON.stringify(res.body)}`);
  return res.body;
}

async function cleanup() {
  const ids = (await db.select({ id: usersTable.id }).from(usersTable).where(like(usersTable.id, `${USER_PREFIX}%`))).map((u) => u.id);
  if (ids.length) {
    await db.delete(commentsTable).where(inArray(commentsTable.authorId, ids));
    await db.delete(memesTable).where(inArray(memesTable.createdById, ids));
    await db.delete(userAiImagesTable).where(inArray(userAiImagesTable.userId, ids));
    await db.delete(factsTable).where(inArray(factsTable.submittedById, ids));
  }
  if (factIds.length) await db.delete(factsTable).where(inArray(factsTable.id, factIds));
  // A membership refresh another suite runs over every account can write history for these accounts, whose
  // tier is set directly with no membership behind it: their history goes before they do.
  await db.delete(membershipHistoryTable).where(like(membershipHistoryTable.userId, `${USER_PREFIX}%`));
  await db.delete(usersTable).where(like(usersTable.id, `${USER_PREFIX}%`));
}

// One suite, so the hooks below apply to this file alone: a shard runs many files in one process.
describe("the Legendary mark", () => {
  // One process runs a whole shard, so a hook at file level would reach every file in it.
  describe("phase17.legendaryMark", () => {
  after(cleanup);

  describe("The Legendary mark follows membership, never the admin role (Phase 17, increment 5)", () => {
    it("on the creator page, search, a comment, and a meme's, an Overhype's and a fact's byline", async () => {
      const app = makeApp();
      const legend = await member("l", "legendary");
      const admin = await member("a", "registered", true);
      const plain = await member("p", "registered");
      const expected = new Map([[legend.handle, true], [admin.handle, false], [plain.handle, false]]);

      for (const who of [legend, admin, plain]) {
        const factId = (await insertLiveFact({ text: `mark fact ${RUN} ${who.handle}`, enrichment: buildPlaceholderFactEnrichment(), submittedById: who.id }, buildPlaceholderGag())).id;
        factIds.push(factId);
        const want = expected.get(who.handle)!;

        // The creator page's header.
        const { creator } = await get(app, `/creators/${who.handle}`);
        assert.equal(creator.legendary, want, `creator page: ${who.handle}`);
        // Its facts list, as every fact list sends them: the submitter's byline.
        const facts = await get(app, `/creators/${who.handle}/facts`);
        assert.equal(facts.items[0].submittedByLegendary, want, `fact byline: ${who.handle}`);

        // A comment's author.
        await db.insert(commentsTable).values({ factId, authorId: who.id, text: `a comment ${RUN}`, status: "approved" });
        const { comments } = await get(app, `/facts/${factId}/comments`);
        assert.equal(comments[0].authorLegendary, want, `comment: ${who.handle}`);

        // A meme's maker.
        const slug = generatePermalinkSlug();
        await db.insert(memesTable).values({
          factId, createdById: who.id, templateId: "legacy", renderedFactText: "caption", imageUrl: `/api/memes/${slug}/image`, permalinkSlug: slug, isPublic: true,
        } as never);
        const meme = await get(app, `/memes/${slug}`);
        assert.equal(meme.createdByLegendary, want, `meme byline: ${who.handle}`);

        // An Overhype's owner.
        const oSlug = generatePermalinkSlug();
        await db.insert(userAiImagesTable).values({
          userId: who.id, factId, gender: "neutral", storagePath: `ai-images/${USER_PREFIX}${randomUUID()}.jpg`, imageType: "member_picture", permalinkSlug: oSlug, isPublic: true,
        });
        assert.equal((await loadOverhype(oSlug))?.ownerLegendary, want, `Overhype byline: ${who.handle}`);
      }

      // Search's creators.
      const search = await get(app, "/search", { q: `pmk${RUN}`, type: "creators" });
      const found = (search.groups.creators.items as { handle: string; legendary: boolean }[]).filter((c) => expected.has(c.handle));
      assert.equal(found.length, 3);
      for (const c of found) assert.equal(c.legendary, expected.get(c.handle), `search: ${c.handle}`);
    });

    it("a membership past its end shows no mark, as it grants nothing else (effectiveTierExpr)", async () => {
      const app = makeApp();
      const lapsed = await member("z", "legendary", false, new Date(Date.now() - 60_000));
      const { creator } = await get(app, `/creators/${lapsed.handle}`);
      assert.equal(creator.legendary, false);
    });

    it("says nothing else about a member's billing on the creator page", async () => {
      const app = makeApp();
      const legend = await member("x", "legendary");
      const { creator } = await get(app, `/creators/${legend.handle}`);
      for (const key of Object.keys(creator)) assert.doesNotMatch(key, /tier|membership|subscription|credit|stripe|plan/i, key);
    });
  });
  });
});
