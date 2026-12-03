/**
 * The reaction row's write route and its counts (launch Phase 6, increment 4;
 * plan docs/plans/PLAN_PHASE6_THE_LOOP.md, Testing Plan, *Reactions*):
 *   - one row per person per item, under concurrent writes by that person;
 *   - different people reacting to one item at once leave stored counts equal
 *     to a recount from the rows;
 *   - switching moves a count rather than adding one; clearing removes it;
 *   - Wilson's up is any of the five and down is 👎 (Q8), and neither the 👎
 *     count nor Wilson reaches a public fact response;
 *   - an item the person may not view cannot be reacted to (the meme and
 *     Overhype cases are rows of phase6.privacyRule.test.ts);
 *   - an invalid reaction or target is refused, and a signed-out caller is 401.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import express, { type Express } from "express";
import request from "supertest";

import { db } from "@workspace/db";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, buildPlaceholderGag } from "@workspace/api-zod";
import { usersTable, factsTable, commentsTable, reactionsTable } from "@workspace/db/schema";
import { and, eq, inArray, like, sql } from "drizzle-orm";

import reactionsRouter from "../routes/reactions.js";
import factsRouter from "../routes/facts.js";
import { authMiddleware } from "../middlewares/authMiddleware.js";
import { createSession, type SessionData } from "../lib/auth.js";
import { computeWilsonScore } from "../lib/reactions.js";

const PREFIX = "t_reactions_";
const factIds: number[] = [];

function makeApp(): Express {
  const app = express();
  app.use(express.json());
  app.use(authMiddleware);
  app.use(reactionsRouter, factsRouter);
  return app;
}

async function member(): Promise<{ id: string; bearer: string }> {
  const id = `${PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({ id, email: `${id}@test.local` });
  const bearer = await createSession({ user: { id } as unknown as SessionData["user"], access_token: "t" }, id);
  return { id, bearer };
}

async function fact(): Promise<number> {
  const row = await insertLiveFact({ text: `${PREFIX}{NAME} reacts ${randomUUID()}`, enrichment: buildPlaceholderFactEnrichment() }, buildPlaceholderGag());
  factIds.push(row.id);
  return row.id;
}

const react = (app: Express, bearer: string, type: string, id: number, reaction: unknown) =>
  request(app).put(`/reactions/${type}/${id}`).set("authorization", `Bearer ${bearer}`).send({ reaction });

/** The counts a recount from the rows gives, the 👎 count beside them. */
async function recount(type: string, id: number) {
  const rows = await db.select({ t: reactionsTable.reactionType, n: sql<number>`count(*)::int` }).from(reactionsTable)
    .where(and(eq(reactionsTable.targetType, type), eq(reactionsTable.targetId, id))).groupBy(reactionsTable.reactionType);
  const counts = { like: 0, fire: 0, laugh: 0, love: 0, mindblown: 0 } as Record<string, number>;
  let dislike = 0;
  for (const r of rows) if (r.t === "dislike") dislike = r.n; else counts[r.t] = r.n;
  return { counts, up: Object.values(counts).reduce((a, b) => a + b, 0), dislike };
}

async function cleanup() {
  if (factIds.length) await db.delete(factsTable).where(inArray(factsTable.id, factIds));
  await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`));
}
before(cleanup);
after(cleanup);

describe("PUT /reactions/:targetType/:targetId", () => {
  it("refuses a signed-out caller, an unknown reaction and an unknown target type", async () => {
    const app = makeApp();
    const m = await member();
    const f = await fact();
    assert.equal((await request(app).put(`/reactions/fact/${f}`).send({ reaction: "like" })).status, 401);
    assert.equal((await react(app, m.bearer, "fact", f, "heart")).status, 400, "the retired heart is not a reaction");
    assert.equal((await react(app, m.bearer, "fact", f, "up")).status, 400, "nor is up");
    assert.equal((await react(app, m.bearer, "video", f, "like")).status, 400);
    assert.equal((await react(app, m.bearer, "fact", 0, "like")).status, 400);
  });

  it("switching moves a count rather than adding one, and clearing removes it", async () => {
    const app = makeApp();
    const m = await member();
    const f = await fact();
    let res = await react(app, m.bearer, "fact", f, "like");
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { reactionCounts: { like: 1, fire: 0, laugh: 0, love: 0, mindblown: 0 }, reactionTotal: 1, viewerReaction: "like" });
    res = await react(app, m.bearer, "fact", f, "fire");
    assert.deepEqual(res.body.reactionCounts, { like: 0, fire: 1, laugh: 0, love: 0, mindblown: 0 });
    assert.equal(res.body.reactionTotal, 1);
    res = await react(app, m.bearer, "fact", f, "dislike");
    assert.equal(res.body.reactionTotal, 0, "👎 is not counted");
    assert.equal(res.body.viewerReaction, "dislike");
    assert.ok(!("dislike" in res.body.reactionCounts), "and its count is never sent");
    res = await react(app, m.bearer, "fact", f, null);
    assert.equal(res.body.viewerReaction, null);
    const rows = await db.select().from(reactionsTable).where(and(eq(reactionsTable.userId, m.id), eq(reactionsTable.targetId, f), eq(reactionsTable.targetType, "fact")));
    assert.equal(rows.length, 0);
  });

  it("one row per person per item when that person's writes race", async () => {
    const app = makeApp();
    const m = await member();
    const f = await fact();
    const kinds = ["like", "fire", "laugh", "love", "mindblown", "dislike", "like", "fire"];
    const results = await Promise.all(kinds.map((k) => react(app, m.bearer, "fact", f, k)));
    for (const r of results) assert.equal(r.status, 200);
    const rows = await db.select().from(reactionsTable).where(and(eq(reactionsTable.userId, m.id), eq(reactionsTable.targetType, "fact"), eq(reactionsTable.targetId, f)));
    assert.equal(rows.length, 1);
    const [stored] = await db.select().from(factsTable).where(eq(factsTable.id, f));
    const truth = await recount("fact", f);
    assert.deepEqual({ ...{ like: 0, fire: 0, laugh: 0, love: 0, mindblown: 0 }, ...stored!.reactionCounts }, truth.counts);
  });

  it("different people reacting at once leave stored counts equal to a recount, and Wilson follows Q8", async () => {
    const app = makeApp();
    const f = await fact();
    const people = await Promise.all(Array.from({ length: 12 }, () => member()));
    const kinds = ["like", "fire", "laugh", "love", "mindblown", "dislike"];
    await Promise.all(people.map((p, i) => react(app, p.bearer, "fact", f, kinds[i % kinds.length])));
    // A second, interleaved wave of switches and clears.
    await Promise.all(people.map((p, i) => react(app, p.bearer, "fact", f, i % 3 === 0 ? null : kinds[(i + 1) % kinds.length])));
    const truth = await recount("fact", f);
    const [stored] = await db.select().from(factsTable).where(eq(factsTable.id, f));
    assert.deepEqual({ like: 0, fire: 0, laugh: 0, love: 0, mindblown: 0, ...stored!.reactionCounts }, truth.counts);
    assert.equal(stored!.upvotes, truth.up, "Wilson's up is any of the five");
    assert.equal(stored!.downvotes, truth.dislike, "Wilson's down is 👎");
    assert.ok(Math.abs(stored!.wilsonScore - computeWilsonScore(truth.up, truth.dislike)) < 1e-9);

    const page = await request(app).get(`/facts/${f}`);
    assert.equal(page.status, 200);
    for (const k of ["downvotes", "upvotes", "score", "wilsonScore", "userRating"]) assert.ok(!(k in page.body), `a public fact carries no ${k}`);
    assert.equal(page.body.reactionTotal, truth.up);
  });

  it("an item the person may not view cannot be reacted to, and answers like a missing one", async () => {
    const app = makeApp();
    const m = await member();
    const f = await fact();
    await db.update(factsTable).set({ isActive: false }).where(eq(factsTable.id, f));
    assert.equal((await react(app, m.bearer, "fact", f, "like")).status, 404, "a fact that is not live");
    assert.equal((await react(app, m.bearer, "fact", 2_000_000_000, "like")).status, 404, "a missing fact");

    const live = await fact();
    const [held] = await db.insert(commentsTable).values({ factId: live, authorId: m.id, text: `${PREFIX}held`, status: "pending" }).returning({ id: commentsTable.id });
    assert.equal((await react(app, m.bearer, "comment", held!.id, "laugh")).status, 404, "a comment waiting for review");
    const [shown] = await db.insert(commentsTable).values({ factId: live, authorId: m.id, text: `${PREFIX}shown`, status: "approved" }).returning({ id: commentsTable.id });
    const ok = await react(app, m.bearer, "comment", shown!.id, "laugh");
    assert.equal(ok.status, 200);
    const [c] = await db.select().from(commentsTable).where(eq(commentsTable.id, shown!.id));
    assert.equal(c!.reactionTotal, 1);
  });
});
