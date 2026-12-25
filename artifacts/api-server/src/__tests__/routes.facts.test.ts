/**
 * Integration tests for routes/facts.ts.
 *
 * Covers the read surface (GET /facts, GET /facts/:factId, GET
 * /facts/:factId/comments). Reactions are routes.reactions.test.ts.
 *
 * The admin POST /facts and POST /comments endpoints touch AI
 * moderation, embeddings, and captcha — out of scope for this batch.
 */

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import express, { type Express } from "express";
import request from "supertest";

import { db } from "@workspace/db";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, buildPlaceholderGag } from "@workspace/api-zod";
import {
  usersTable,
  factsTable,
  hashtagsTable,
  factHashtagsTable,
  commentsTable,
  externalLinksTable,
} from "@workspace/db/schema";
import { eq, like, inArray } from "drizzle-orm";

import factsRouter from "../routes/facts.js";
import { FACT_HASHTAG_LIMIT } from "../lib/factHashtags.js";
import { authMiddleware } from "../middlewares/authMiddleware.js";
import { createSession, type SessionData } from "../lib/auth.js";


const USER_PREFIX = "t_routes_f_";
const HASHTAG_PREFIX = "t_routes_f_";

function makeApp(): Express {
  const app = express();
  app.use(express.json());
  app.use(authMiddleware);
  app.use(factsRouter);
  return app;
}

async function createTestUser(): Promise<string> {
  const id = `${USER_PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({
    id,
    email: `${id}@test.local`,
  });
  return id;
}

async function bearerForUser(userId: string): Promise<string> {
  const sessionData: SessionData = {
    user: { id: userId } as unknown as SessionData["user"],
    access_token: "test-token",
  };
  return createSession(sessionData, userId);
}

const insertedFactIds: number[] = [];

async function insertFact(text: string, opts: { submittedById?: string } = {}): Promise<number> {
  const row = await insertLiveFact({
    text,
    submittedById: opts.submittedById,
    canonicalText: text,
    // Active facts require a non-empty Visual Concept (Phase 2 CHECK constraint).
    enrichment: buildPlaceholderFactEnrichment(),
  }, buildPlaceholderGag());
  insertedFactIds.push(row.id);
  return row.id;
}

async function cleanup() {
  // Cascade unwinds: comments, factHashtags, externalLinks, etc.
  // are all FK to facts with cascade. Just delete facts whose submitter is
  // a test user (or nothing — facts can be submitter-less). We track our own
  // facts/hashtags by prefix or the submittedById match.
  const users = await db
    .select({ id: usersTable.id })
    .from(usersTable)
    .where(like(usersTable.id, `${USER_PREFIX}%`));
  for (const u of users) {
    await db.delete(factsTable).where(eq(factsTable.submittedById, u.id));
  }
  if (insertedFactIds.length > 0) {
    await db.delete(factsTable).where(inArray(factsTable.id, [...insertedFactIds]));
    insertedFactIds.length = 0;
  }
  await db.delete(usersTable).where(like(usersTable.id, `${USER_PREFIX}%`));
  // Hashtags created by tests also get cleaned up by prefix.
  await db.delete(hashtagsTable).where(like(hashtagsTable.name, `${HASHTAG_PREFIX}%`));
}

// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("routes.facts", () => {
before(cleanup);
after(cleanup);

describe("GET /facts", () => {

  it("returns empty arrays when nothing matches", async () => {
    const res = await request(makeApp()).get("/facts").query({ search: "no-such-text-anywhere-zzz" });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.facts, []);
    assert.equal(res.body.total, 0);
  });

  it("returns 400 for invalid query params (bad sort)", async () => {
    const res = await request(makeApp()).get("/facts").query({ sort: "garbage" });
    assert.equal(res.status, 400);
    assert.deepEqual(res.body, { error: "Invalid query params" });
  });

  it("includes our seeded fact and reports a non-zero total", async () => {
    const userId = await createTestUser();
    const id = await insertFact(`unique-fact-${randomUUID()}`, { submittedById: userId });
    const res = await request(makeApp())
      .get("/facts")
      .query({ search: "unique-fact" });
    assert.equal(res.status, 200);
    const ids = (res.body.facts as Array<{ id: number }>).map((f) => f.id);
    assert.ok(ids.includes(id), "seeded fact id should be in results");
    assert.ok(res.body.total >= 1);
  });

  it("returns empty when filtering by an unknown hashtag", async () => {
    const res = await request(makeApp())
      .get("/facts")
      .query({ hashtag: `${HASHTAG_PREFIX}does-not-exist-${randomUUID()}` });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.facts, []);
    assert.equal(res.body.total, 0);
  });

  it("filters by hashtag when there's a match", async () => {
    const userId = await createTestUser();
    const factId = await insertFact("hashtag-test-fact", { submittedById: userId });
    const tagName = `${HASHTAG_PREFIX}${randomUUID()}`.replace(/[^a-z0-9_]/g, "").slice(0, 80);
    const [tag] = await db.insert(hashtagsTable).values({ name: tagName, factCount: 1 }).returning();
    await db.insert(factHashtagsTable).values({ factId, hashtagId: tag.id });

    const res = await request(makeApp())
      .get("/facts")
      .query({ hashtag: tagName });
    assert.equal(res.status, 200);
    assert.equal(res.body.total, 1);
    assert.equal(res.body.facts[0].id, factId);
  });

  it("applies every tag it is given, however many (#1585)", async () => {
    const run = randomUUID().replace(/-/g, "").slice(0, 10);
    const names = Array.from({ length: FACT_HASHTAG_LIMIT + 1 }, (_, i) => `${HASHTAG_PREFIX.replace(/_/g, "")}${run}n${i}`);
    const tags = await db.insert(hashtagsTable).values(names.map((name) => ({ name, factCount: 1 }))).returning();
    const idOf = new Map(tags.map((t) => [t.name, t.id]));
    const insertTagged = async (text: string, count: number) => {
      const id = await insertFact(text);
      await db.insert(factHashtagsTable).values(names.slice(0, count).map((n) => ({ factId: id, hashtagId: idOf.get(n)! })));
      return id;
    };
    const ten = await insertTagged(`ten-tags-${run}`, 10);
    const full = await insertTagged(`full-tags-${run}`, FACT_HASHTAG_LIMIT);
    const listed = async (count: number) => {
      const res = await request(makeApp()).get("/facts").query({ hashtag: names.slice(0, count).join(",") });
      assert.equal(res.status, 200);
      return { ids: (res.body.facts as Array<{ id: number }>).map((f) => f.id).sort((a, b) => a - b), total: res.body.total as number };
    };
    try {
      assert.deepEqual(await listed(10), { ids: [ten, full], total: 2 });
      assert.deepEqual(await listed(11), { ids: [full], total: 1 }, "an eleventh tag drops a fact that lacks it");
      assert.deepEqual(await listed(FACT_HASHTAG_LIMIT), { ids: [full], total: 1 }, "as many as a fact can carry");
      assert.deepEqual(await listed(FACT_HASHTAG_LIMIT + 1), { ids: [], total: 0 }, "more than any fact can carry");
    } finally {
      await db.delete(factsTable).where(inArray(factsTable.id, [ten, full]));
      await db.delete(hashtagsTable).where(inArray(hashtagsTable.id, tags.map((t) => t.id)));
    }
  });
});

describe("GET /facts/:factId", () => {

  it("returns 400 for a non-numeric factId", async () => {
    const res = await request(makeApp()).get("/facts/not-a-number");
    assert.equal(res.status, 400);
  });

  it("returns 404 for a missing factId", async () => {
    const res = await request(makeApp()).get("/facts/999999999");
    assert.equal(res.status, 404);
    assert.deepEqual(res.body, { error: "Fact not found" });
  });

  it("returns the fact, its rank, and its links on success, with no variant fields", async () => {
    const userId = await createTestUser();
    const id = await insertFact("solo-fact", { submittedById: userId });
    const res = await request(makeApp()).get(`/facts/${id}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.id, id);
    assert.equal(res.body.text, "solo-fact");
    assert.ok("rank" in res.body);
    assert.ok(Array.isArray(res.body.links));
    for (const retired of ["variants", "parentId", "useCase"]) {
      assert.equal(retired in res.body, false, `${retired} is gone with variants`);
    }
  });

  it("includes inserted external links on the detail response", async () => {
    const userId = await createTestUser();
    const id = await insertFact("with-links", { submittedById: userId });
    await db.insert(externalLinksTable).values({
      factId: id,
      url: "https://example.com/article",
      title: "Cool article",
    });
    const res = await request(makeApp()).get(`/facts/${id}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.links.length, 1);
    assert.equal(res.body.links[0].url, "https://example.com/article");
  });

  it("a fact's detail no longer sends the fact's shared AI gallery (launch Phase 7, increment 2: a member's picture is their own)", async () => {
    const userId = await createTestUser();
    const rootId = await insertFact("root-no-ai-gallery", { submittedById: userId });
    await db.update(factsTable).set({ legacyAiImages: { neutral: ["n1.png"], male: [], female: [] } }).where(eq(factsTable.id, rootId));

    const res = await request(makeApp()).get(`/facts/${rootId}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.legacyAiImages, undefined);
  });
});

describe("POST /facts/:factId/share", () => {

  it("returns 400 for a non-numeric factId", async () => {
    const res = await request(makeApp()).post("/facts/not-a-number/share");
    assert.equal(res.status, 400);
  });

  it("returns 404 for a missing factId", async () => {
    const res = await request(makeApp()).post("/facts/999999998/share");
    assert.equal(res.status, 404);
  });

  it("increments shareCount and returns the new value", async () => {
    const userId = await createTestUser();
    const factId = await insertFact("share-target", { submittedById: userId });

    const r1 = await request(makeApp()).post(`/facts/${factId}/share`);
    assert.equal(r1.status, 200);
    assert.equal(r1.body.shareCount, 1);

    const r2 = await request(makeApp()).post(`/facts/${factId}/share`);
    assert.equal(r2.status, 200);
    assert.equal(r2.body.shareCount, 2);

    const get = await request(makeApp()).get(`/facts/${factId}`);
    assert.equal(get.body.shareCount, 2, "shareCount surfaces on the FactSummary");
  });
});

describe("GET /facts/:factId/related", () => {

  it("returns 400 for a non-numeric factId", async () => {
    const res = await request(makeApp()).get("/facts/not-a-number/related");
    assert.equal(res.status, 400);
  });

  it("returns 404 when the source fact does not exist", async () => {
    const res = await request(makeApp()).get("/facts/999999999/related");
    assert.equal(res.status, 404);
  });

  it("ranks candidates by tag overlap, then Wilson score as tiebreak", async () => {
    const userId = await createTestUser();
    const sourceId = await insertFact("source-fact", { submittedById: userId });

    // Two tags on the source.
    const tagA = `${HASHTAG_PREFIX}${randomUUID()}`.replace(/[^a-z0-9_]/g, "").slice(0, 70);
    const tagB = `${HASHTAG_PREFIX}${randomUUID()}`.replace(/[^a-z0-9_]/g, "").slice(0, 70);
    const [tA] = await db.insert(hashtagsTable).values({ name: tagA }).returning();
    const [tB] = await db.insert(hashtagsTable).values({ name: tagB }).returning();
    await db.insert(factHashtagsTable).values([
      { factId: sourceId, hashtagId: tA.id },
      { factId: sourceId, hashtagId: tB.id },
    ]);

    // Three other facts:
    //   doubleOverlap — shares both tagA + tagB (overlap=2), low Wilson
    //   singleOverlapHigh — shares tagA only (overlap=1), high Wilson
    //   singleOverlapLow — shares tagA only (overlap=1), low Wilson
    const doubleOverlap = await insertFact("double", { submittedById: userId });
    const singleOverlapHigh = await insertFact("single-high", { submittedById: userId });
    const singleOverlapLow = await insertFact("single-low", { submittedById: userId });
    await db.insert(factHashtagsTable).values([
      { factId: doubleOverlap, hashtagId: tA.id },
      { factId: doubleOverlap, hashtagId: tB.id },
      { factId: singleOverlapHigh, hashtagId: tA.id },
      { factId: singleOverlapLow, hashtagId: tA.id },
    ]);
    await db.update(factsTable).set({ wilsonScore: 0.1 }).where(eq(factsTable.id, doubleOverlap));
    await db.update(factsTable).set({ wilsonScore: 0.9 }).where(eq(factsTable.id, singleOverlapHigh));
    await db.update(factsTable).set({ wilsonScore: 0.05 }).where(eq(factsTable.id, singleOverlapLow));

    const res = await request(makeApp())
      .get(`/facts/${sourceId}/related`)
      .query({ limit: 3 });
    assert.equal(res.status, 200);
    const ids = (res.body.facts as Array<{ id: number }>).map((f) => f.id);
    assert.equal(ids[0], doubleOverlap, "highest overlap wins regardless of Wilson");
    assert.equal(ids[1], singleOverlapHigh, "Wilson breaks single-overlap tie");
    assert.equal(ids[2], singleOverlapLow);
  });

  it("excludes the source fact, and returns another fact that shares its tags", async () => {
    const userId = await createTestUser();
    const sourceId = await insertFact("source", { submittedById: userId });
    const sharer = await insertLiveFact({
      text: "tag-sharer", canonicalText: "tag-sharer", submittedById: userId, enrichment: buildPlaceholderFactEnrichment(),
    }, buildPlaceholderGag());
    insertedFactIds.push(sharer.id);

    const tag = `${HASHTAG_PREFIX}${randomUUID()}`.replace(/[^a-z0-9_]/g, "").slice(0, 70);
    const [t] = await db.insert(hashtagsTable).values({ name: tag }).returning();
    await db.insert(factHashtagsTable).values([
      { factId: sourceId, hashtagId: t.id },
      { factId: sharer.id, hashtagId: t.id },
    ]);

    const res = await request(makeApp()).get(`/facts/${sourceId}/related`);
    assert.equal(res.status, 200);
    const ids = (res.body.facts as Array<{ id: number }>).map((f) => f.id);
    assert.ok(!ids.includes(sourceId), "source must be excluded");
    assert.ok(ids.includes(sharer.id), "a fact sharing the source's tag is related");
  });

  it("falls back to top-Wilson facts when the source has no hashtags", async () => {
    const userId = await createTestUser();
    const sourceId = await insertFact("untagged-source", { submittedById: userId });
    const filler = await insertFact("filler-target", { submittedById: userId });
    await db.update(factsTable).set({ wilsonScore: 9999.0 }).where(eq(factsTable.id, filler));

    const res = await request(makeApp())
      .get(`/facts/${sourceId}/related`)
      .query({ limit: 1 });
    assert.equal(res.status, 200);
    assert.ok(Array.isArray(res.body.facts));
    // Top-Wilson winner must include our high-Wilson filler.
    assert.equal(res.body.facts[0]?.id, filler);
  });
});

describe("GET /facts/:factId/comments", () => {

  it("returns 400 for a non-numeric factId", async () => {
    const res = await request(makeApp()).get("/facts/not-a-number/comments");
    assert.equal(res.status, 400);
  });

  it("returns empty arrays when no approved comments exist", async () => {
    const userId = await createTestUser();
    const factId = await insertFact("no-comments", { submittedById: userId });
    const res = await request(makeApp()).get(`/facts/${factId}/comments`);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.comments, []);
    assert.equal(res.body.total, 0);
  });

  it("returns visible (approved) comments only, paginated", async () => {
    const userId = await createTestUser();
    const factId = await insertFact("comment-test", { submittedById: userId });

    await db.insert(commentsTable).values([
      { factId, authorId: userId, text: "approved-1", status: "approved", createdAt: new Date(Date.now() - 3000) },
      { factId, authorId: userId, text: "approved-2", status: "approved", createdAt: new Date(Date.now() - 2000) },
      { factId, authorId: userId, text: "pending",    status: "pending" },
      { factId, authorId: userId, text: "removed",    status: "rejected" },
    ]);

    const res = await request(makeApp()).get(`/facts/${factId}/comments`);
    assert.equal(res.status, 200);
    assert.equal(res.body.total, 2);
    const texts = (res.body.comments as Array<{ text: string }>).map((c) => c.text);
    // Default sort is "top" with reaction_total=0 for both, so tiebreak by
    // createdAt desc — newer comment surfaces first.
    assert.deepEqual(texts, ["approved-2", "approved-1"]);
  });

  it("orders by the people who reacted (reaction_people) desc with createdAt tiebreak when sort=top (default)", async () => {
    const userId = await createTestUser();
    const factId = await insertFact("comment-sort-top", { submittedById: userId });
    const oldDate = new Date("2025-01-01T00:00:00Z");
    const newDate = new Date("2025-06-01T00:00:00Z");
    const [popular] = await db.insert(commentsTable).values({
      factId, authorId: userId, text: "popular", status: "approved",
      createdAt: oldDate, reactionTotal: 5, reactionPeople: 3,
    }).returning();
    const [unloved] = await db.insert(commentsTable).values({
      factId, authorId: userId, text: "unloved", status: "approved",
      createdAt: newDate, reactionTotal: 0, reactionPeople: 0,
    }).returning();

    const res = await request(makeApp()).get(`/facts/${factId}/comments`);
    assert.equal(res.status, 200);
    const ids = (res.body.comments as Array<{ id: number }>).map((c) => c.id);
    assert.deepEqual(ids, [popular.id, unloved.id]);
  });

  it("orders by createdAt desc when sort=new is requested", async () => {
    const userId = await createTestUser();
    const factId = await insertFact("comment-sort-new", { submittedById: userId });
    const t0 = new Date("2025-01-01T00:00:00Z");
    const t1 = new Date("2025-02-01T00:00:00Z");
    const [popularOld] = await db.insert(commentsTable).values({
      factId, authorId: userId, text: "popular-but-old", status: "approved",
      createdAt: t0, reactionTotal: 99,
    }).returning();
    const [newest] = await db.insert(commentsTable).values({
      factId, authorId: userId, text: "newest", status: "approved",
      createdAt: t1, reactionTotal: 0,
    }).returning();

    const res = await request(makeApp())
      .get(`/facts/${factId}/comments`)
      .query({ sort: "new" });
    assert.equal(res.status, 200);
    const ids = (res.body.comments as Array<{ id: number }>).map((c) => c.id);
    assert.deepEqual(ids, [newest.id, popularOld.id]);
  });
});

describe("a member's picture on a fact and its comments (plan PLAN_PHOTO_IS_YOUR_PICTURE.md)", () => {
  it("is their uploaded photo for a free member, and null for a member with no photo or only a non-first-party picture", async () => {
    const withPhoto = await createTestUser();
    const noPhoto = await createTestUser();
    const providerOnly = await createTestUser();
    // This user's own path: a stored upload path shared by two users is a state
    // the product cannot produce, and migration 0055's backfill refuses it.
    const photo = `/api/storage/objects/uploads/${withPhoto}.jpg`;
    await db.update(usersTable).set({ profileImageUrl: photo, membershipTier: "registered" }).where(eq(usersTable.id, withPhoto));
    await db.update(usersTable).set({ profileImageUrl: "https://lh3.googleusercontent.com/a/xyz=s96-c" }).where(eq(usersTable.id, providerOnly));

    for (const [userId, expected] of [[withPhoto, photo], [noPhoto, null], [providerOnly, null]] as const) {
      const factId = await insertFact(`picture-fact-${userId}`, { submittedById: userId });
      await db.insert(commentsTable).values({ factId, authorId: userId, text: "picture-comment", status: "approved" });

      const detail = await request(makeApp()).get(`/facts/${factId}`);
      assert.equal(detail.status, 200);
      assert.equal(detail.body.submittedByImage, expected);

      const comments = await request(makeApp()).get(`/facts/${factId}/comments`);
      assert.equal(comments.status, 200);
      assert.equal(comments.body.comments[0].authorImage, expected);
    }
  });
});
});
