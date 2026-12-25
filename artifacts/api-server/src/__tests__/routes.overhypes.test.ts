/**
 * Integration tests for routes/overhypes.ts.
 *
 * Covers the public read surface (GET /overhypes/:slug, GET /facts/:factId/overhypes)
 * and the soft-delete endpoint (DELETE /overhypes/:slug).
 *
 * The image-rendering and AI-generation paths require
 * sharp/canvas + external APIs and are out of scope for this batch.
 */

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import express, { type Express } from "express";
import request from "supertest";

import { db } from "@workspace/db";
import {
  usersTable,
  factsTable,
  overhypesTable,
} from "@workspace/db/schema";
import { eq, like, inArray } from "drizzle-orm";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, buildPlaceholderGag } from "@workspace/api-zod";

import overhypesRouter from "../routes/overhypes.js";
import { authMiddleware } from "../middlewares/authMiddleware.js";
import { createSession, type SessionData } from "../lib/auth.js";


const USER_PREFIX = "t_routes_m_";

function makeApp(): Express {
  const app = express();
  app.use(express.json());
  app.use(authMiddleware);
  app.use(overhypesRouter);
  return app;
}

async function createTestUser(): Promise<string> {
  const id = `${USER_PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({ id, email: `${id}@test.local` });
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
  const row = await insertLiveFact({ text, submittedById: opts.submittedById, enrichment: buildPlaceholderFactEnrichment(), canonicalText: text }, buildPlaceholderGag());
  insertedFactIds.push(row.id);
  return row.id;
}

function slug() {
  return randomUUID().replace(/-/g, "").slice(0, 12);
}

async function insertOverhype(opts: {
  factId: number;
  createdById?: string;
  imageUrl?: string;
  isPublic?: boolean;
  deletedAt?: Date | null;
  reactionTotal?: number;
  reactionPeople?: number;
  createdAt?: Date;
}): Promise<{ id: number; permalinkSlug: string }> {
  const [row] = await db
    .insert(overhypesTable)
    .values({
      factId: opts.factId,
      templateId: "tpl",
      imageUrl: opts.imageUrl ?? "https://e/x.jpg",
      permalinkSlug: slug(),
      createdById: opts.createdById,
      isPublic: opts.isPublic ?? true,
      deletedAt: opts.deletedAt ?? null,
      ...(opts.reactionTotal !== undefined ? { reactionTotal: opts.reactionTotal } : {}),
      ...(opts.reactionPeople !== undefined ? { reactionPeople: opts.reactionPeople } : {}),
      ...(opts.createdAt !== undefined ? { createdAt: opts.createdAt } : {}),
    })
    .returning();
  return { id: row.id, permalinkSlug: row.permalinkSlug };
}

async function cleanup() {
  const users = await db
    .select({ id: usersTable.id })
    .from(usersTable)
    .where(like(usersTable.id, `${USER_PREFIX}%`));
  for (const u of users) {
    // user_fact_preferences cascades on user delete; Overhypes don't (created_by_id has no cascade).
    await db.delete(overhypesTable).where(eq(overhypesTable.createdById, u.id));
    await db.delete(factsTable).where(eq(factsTable.submittedById, u.id));
  }
  if (insertedFactIds.length > 0) {
    await db.delete(overhypesTable).where(inArray(overhypesTable.factId, [...insertedFactIds]));
    await db.delete(factsTable).where(inArray(factsTable.id, [...insertedFactIds]));
    insertedFactIds.length = 0;
  }
  await db.delete(usersTable).where(like(usersTable.id, `${USER_PREFIX}%`));
}

// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("routes.overhypes", () => {
before(cleanup);
after(cleanup);

describe("GET /overhypes/:slug", () => {

  it("returns 404 when the slug doesn't exist", async () => {
    const res = await request(makeApp()).get("/overhypes/nosuchslug");
    assert.equal(res.status, 404);
    assert.deepEqual(res.body, { error: "Overhype not found" });
  });

  it("answers an address no slug can have as missing, with BAD_ADDRESS (Phase 17, increment 2)", async () => {
    const res = await request(makeApp()).get("/overhypes/no-such-slug");
    assert.equal(res.status, 404);
    assert.equal(res.body.code, "BAD_ADDRESS");
  });

  it("answers a deleted Overhype with no status record as one that never existed (Phase 17, increment 2: nothing is back-filled)", async () => {
    const userId = await createTestUser();
    const factId = await insertFact("a fact", { submittedById: userId });
    const overhype = await insertOverhype({ factId, createdById: userId, deletedAt: new Date() });

    const res = await request(makeApp()).get(`/overhypes/${overhype.permalinkSlug}`);
    assert.equal(res.status, 404);
  });

  it("returns the Overhype on success", async () => {
    const userId = await createTestUser();
    const factId = await insertFact("a fact", { submittedById: userId });
    const overhype = await insertOverhype({ factId, createdById: userId });

    const res = await request(makeApp()).get(`/overhypes/${overhype.permalinkSlug}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.id, overhype.id);
    assert.equal(res.body.permalinkSlug, overhype.permalinkSlug);
    assert.equal(res.body.factId, factId);
  });
});

describe("GET /overhypes/:slug — creator personalization", () => {
  it("renders the fact's {NAME} template with the creator's name and pronouns as factText", async () => {
    const userId = await createTestUser();
    await db.update(usersTable)
      .set({ displayName: "David Franklin", pronouns: "he/him" })
      .where(eq(usersTable.id, userId));
    const factId = await insertFact("{NAME} makes onions cry.", { submittedById: userId });
    // No frozen renderedFactText, so the route renders the template for the creator.
    const overhype = await insertOverhype({ factId, createdById: userId });

    const res = await request(makeApp()).get(`/overhypes/${overhype.permalinkSlug}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.factText, "David Franklin makes onions cry.");
    assert.doesNotMatch(res.body.factText, /\{NAME\}/);
  });
});

describe("GET /facts/:factId/overhypes", () => {

  it("returns 400 for a non-numeric factId", async () => {
    const res = await request(makeApp()).get("/facts/not-a-number/overhypes");
    assert.equal(res.status, 400);
    assert.deepEqual(res.body, { error: "Invalid factId" });
  });

  it("returns 401 when the auth-gated visibility is requested without a session", async () => {
    const res = await request(makeApp())
      .get("/facts/1/overhypes")
      .query({ visibility: "mine" });
    assert.equal(res.status, 401);
  });

  it("falls back to community visibility for unknown values", async () => {
    const res = await request(makeApp())
      .get("/facts/1/overhypes")
      .query({ visibility: "garbage" });
    // 200 — falls back to "community" silently.
    assert.equal(res.status, 200);
  });

  it("returns the user's own Overhypes under visibility=mine", async () => {
    const userId = await createTestUser();
    const sid = await bearerForUser(userId);
    const factId = await insertFact("seed", { submittedById: userId });
    await insertOverhype({ factId, createdById: userId, isPublic: false });

    const res = await request(makeApp())
      .get(`/facts/${factId}/overhypes`)
      .set("authorization", `Bearer ${sid}`)
      .query({ visibility: "mine" });
    assert.equal(res.status, 200);
    assert.ok(Array.isArray(res.body.overhypes));
    assert.ok(res.body.overhypes.length >= 1);
  });

  it("logged out, the community view returns the fact's public Overhype and omits its private one", async () => {
    const userId = await createTestUser();
    const factId = await insertFact("seed", { submittedById: userId });
    const publicOverhype = await insertOverhype({ factId, createdById: userId, isPublic: true });
    const privateOverhype = await insertOverhype({ factId, createdById: userId, isPublic: false });

    const res = await request(makeApp())
      .get(`/facts/${factId}/overhypes`)
      .query({ visibility: "community" });
    assert.equal(res.status, 200);
    const ids = res.body.overhypes.map((m: { id: number }) => m.id);
    assert.ok(ids.includes(publicOverhype.id), "the public Overhype is listed");
    assert.ok(!ids.includes(privateOverhype.id), "the private Overhype is omitted");
  });

  it("defaults to top sort: orders Overhypes by the people who reacted (reactionPeople) desc, createdAt desc tiebreak", async () => {
    const userId = await createTestUser();
    const factId = await insertFact("seed", { submittedById: userId });
    const oldDate = new Date("2025-01-01T00:00:00Z");
    const newDate = new Date("2025-06-01T00:00:00Z");
    // a has the most emotions but the fewest people: people rank (Issue #1625).
    const a = await insertOverhype({ factId, reactionTotal: 9, reactionPeople: 1, createdAt: oldDate });
    const b = await insertOverhype({ factId, reactionTotal: 5, reactionPeople: 5, createdAt: oldDate });
    const c = await insertOverhype({ factId, reactionTotal: 5, reactionPeople: 5, createdAt: newDate });

    const res = await request(makeApp()).get(`/facts/${factId}/overhypes`);
    assert.equal(res.status, 200);
    const ids = res.body.overhypes.map((m: { id: number }) => m.id);
    // c (5 people, newer) → b (5 people, older) → a (1 person)
    assert.deepEqual(ids, [c.id, b.id, a.id]);
  });

  it("orders by createdAt desc when sort=new is requested", async () => {
    const userId = await createTestUser();
    const factId = await insertFact("seed", { submittedById: userId });
    const t0 = new Date("2025-01-01T00:00:00Z");
    const t1 = new Date("2025-02-01T00:00:00Z");
    const t2 = new Date("2025-03-01T00:00:00Z");
    // Insert popular-but-old first to prove sort=new ignores heart count.
    const popularOld = await insertOverhype({ factId, reactionTotal: 99, createdAt: t0 });
    const middle = await insertOverhype({ factId, reactionTotal: 0, createdAt: t1 });
    const newest = await insertOverhype({ factId, reactionTotal: 0, createdAt: t2 });

    const res = await request(makeApp())
      .get(`/facts/${factId}/overhypes`)
      .query({ sort: "new" });
    assert.equal(res.status, 200);
    const ids = res.body.overhypes.map((m: { id: number }) => m.id);
    assert.deepEqual(ids, [newest.id, middle.id, popularOld.id]);
  });
});

describe("DELETE /overhypes/:slug", () => {

  it("returns 401 when unauthenticated", async () => {
    const res = await request(makeApp()).delete("/overhypes/some-slug");
    assert.equal(res.status, 401);
  });

  it("returns 404 when the slug doesn't exist", async () => {
    const userId = await createTestUser();
    const sid = await bearerForUser(userId);
    const res = await request(makeApp())
      .delete("/overhypes/no-such-slug")
      .set("authorization", `Bearer ${sid}`);
    assert.equal(res.status, 404);
  });

  it("returns 403 when trying to delete someone else's Overhype", async () => {
    const ownerId = await createTestUser();
    const otherId = await createTestUser();
    const sid = await bearerForUser(otherId);
    const factId = await insertFact("yours", { submittedById: ownerId });
    const overhype = await insertOverhype({ factId, createdById: ownerId });

    const res = await request(makeApp())
      .delete(`/overhypes/${overhype.permalinkSlug}`)
      .set("authorization", `Bearer ${sid}`);
    assert.equal(res.status, 403);
  });

  it("returns 410 when the Overhype is already soft-deleted", async () => {
    const userId = await createTestUser();
    const sid = await bearerForUser(userId);
    const factId = await insertFact("already-gone", { submittedById: userId });
    const overhype = await insertOverhype({ factId, createdById: userId, deletedAt: new Date() });

    const res = await request(makeApp())
      .delete(`/overhypes/${overhype.permalinkSlug}`)
      .set("authorization", `Bearer ${sid}`);
    assert.equal(res.status, 410);
  });

  it("happy path: soft-deletes the Overhype by setting deletedAt", async () => {
    const userId = await createTestUser();
    const sid = await bearerForUser(userId);
    const factId = await insertFact("to-soft-delete", { submittedById: userId });
    const overhype = await insertOverhype({ factId, createdById: userId });

    const res = await request(makeApp())
      .delete(`/overhypes/${overhype.permalinkSlug}`)
      .set("authorization", `Bearer ${sid}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);

    const [row] = await db.select().from(overhypesTable).where(eq(overhypesTable.id, overhype.id));
    assert.ok(row.deletedAt);
  });
});
});
