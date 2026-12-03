/**
 * Heat (launch Phase 6, increment 4 part 2; plan docs/plans/PLAN_PHASE6_THE_LOOP.md,
 * Testing Plan, *Heat*):
 *   - credit is once per person, item and kind: switching, clearing and
 *     re-reacting, or sharing ten times, adds nothing; a 👎 and a comment
 *     reaction add nothing; an event on a meme credits its fact;
 *   - events on different items of one fact at once lose nothing;
 *   - the incrementally kept value equals a rebuild from events, including
 *     after a weight change, a half-life change and an admin deletion;
 *   - an all-zero list and pool order exactly as Wilson does today;
 *   - two accounts with different viewing histories are offered the same
 *     hero pool.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import express, { type Express } from "express";
import request from "supertest";

import { db, pool } from "@workspace/db";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, buildPlaceholderGag } from "@workspace/api-zod";
import { adminConfigTable, commentsTable, factsTable, heatEventsTable, memesTable, userFactPreferencesTable, usersTable, type Fact } from "@workspace/db/schema";
import { and, eq, inArray, like, sql } from "drizzle-orm";

import reactionsRouter from "../routes/reactions.js";
import factsRouter from "../routes/facts.js";
import shareIntentsRouter from "../routes/shareIntents.js";
import adminRouter from "../routes/admin.js";
import { authMiddleware } from "../middlewares/authMiddleware.js";
import { createSession, type SessionData } from "../lib/auth.js";
import { acceptAccountDeletion, advanceAccountDeletion } from "../lib/accountDeletion.js";
import { creditHeat, decayedHeat, HEAT_CONFIG, heroPool, lockFact, pickHero, recomputeHeat } from "../lib/heat.js";

const PREFIX = "t_heat_";
const factIds: number[] = [];

function makeApp(): Express {
  const app = express();
  app.use(express.json());
  app.use(authMiddleware);
  app.use(reactionsRouter, factsRouter, shareIntentsRouter, adminRouter);
  return app;
}

async function member(opts: { admin?: boolean } = {}): Promise<{ id: string; bearer: string }> {
  const id = `${PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({ id, email: `${id}@test.local`, isAdmin: opts.admin ?? false });
  const bearer = await createSession({ user: { id } as unknown as SessionData["user"], access_token: "t", isAdmin: opts.admin }, id);
  return { id, bearer };
}

async function fact(tag = randomUUID()): Promise<number> {
  const row = await insertLiveFact({ text: `${PREFIX}{NAME} heats ${tag}`, enrichment: buildPlaceholderFactEnrichment() }, buildPlaceholderGag());
  factIds.push(row.id);
  return row.id;
}

async function meme(factId: number, ownerId: string): Promise<{ id: number; slug: string }> {
  const slug = randomUUID().replace(/-/g, "").slice(0, 10);
  const [m] = await db.insert(memesTable).values({
    factId, templateId: "photo_upload", renderedFactText: "t", createdById: ownerId,
    permalinkSlug: slug, imageUrl: `/api/memes/${slug}/image`, isPublic: true,
  }).returning({ id: memesTable.id });
  return { id: m!.id, slug };
}

const react = (app: Express, bearer: string, type: string, id: number, reaction: unknown) =>
  request(app).put(`/reactions/${type}/${id}`).set("authorization", `Bearer ${bearer}`).send({ reaction });
const share = (app: Express, bearer: string, kind: string, id: string | number, platform = "copy_link") =>
  request(app).post("/share-intents").set("authorization", `Bearer ${bearer}`).send({ kind, id: String(id), platform });

const eventsOf = (factId: number) => db.select().from(heatEventsTable).where(eq(heatEventsTable.factId, factId));

/**
 * The fact's heat as stored (decayed to now) and as a rebuild from its events
 * gives at the same instant: one transaction, so both read the same now(),
 * rolled back so the rebuild changes nothing.
 */
async function cachedAndRebuilt(ids: number[]): Promise<Map<number, { cached: number; rebuilt: number }>> {
  const out = new Map<number, { cached: number; rebuilt: number }>();
  const read = async (tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) =>
    tx.select({ id: factsTable.id, h: sql<number>`${decayedHeat()}::float8` }).from(factsTable).where(inArray(factsTable.id, ids));
  await db.transaction(async (tx) => {
    const cached = await read(tx);
    await recomputeHeat(tx, ids);
    const rebuilt = await read(tx);
    for (const c of cached) out.set(c.id, { cached: Number(c.h), rebuilt: Number(rebuilt.find((r) => r.id === c.id)!.h) });
    tx.rollback();
  }).catch((err: unknown) => { if (!(err instanceof Error && /rollback/i.test(err.message))) throw err; });
  return out;
}

function assertAgrees(map: Map<number, { cached: number; rebuilt: number }>, label: string) {
  for (const [id, v] of map) {
    assert.ok(Math.abs(v.cached - v.rebuilt) < 1e-9 * Math.max(1, v.rebuilt), `${label}: fact ${id} cached ${v.cached} equals the rebuild ${v.rebuilt}`);
  }
}

async function setConfig(app: Express, adminBearer: string, key: string, value: number) {
  const res = await request(app).patch(`/admin/config/${key}`).set("authorization", `Bearer ${adminBearer}`).send({ value });
  assert.equal(res.status, 200, JSON.stringify(res.body));
}

async function cleanup() {
  if (factIds.length) await db.delete(factsTable).where(inArray(factsTable.id, factIds));
  await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`));
}
before(cleanup);
after(cleanup);

describe("heat: credit once per person, item and kind", () => {
  it("a first counted reaction credits the fact once; switching, clearing, re-reacting and 👎 add nothing", async () => {
    const app = makeApp();
    const m = await member();
    const f = await fact();
    for (const r of ["dislike", "like", "fire", null, "love", "dislike", "laugh"]) {
      assert.equal((await react(app, m.bearer, "fact", f, r)).status, 200);
    }
    const events = await eventsOf(f);
    assert.equal(events.length, 1, "one reaction event");
    assert.deepEqual([events[0]!.kind, events[0]!.itemKind, events[0]!.itemId, events[0]!.userId], ["reaction", "fact", f, m.id]);

    const onlyDislike = await member();
    const g = await fact();
    await react(app, onlyDislike.bearer, "fact", g, "dislike");
    assert.equal((await eventsOf(g)).length, 0, "a 👎 credits nothing (Q11)");
    const [row] = await db.select({ heat: factsTable.heat }).from(factsTable).where(eq(factsTable.id, g));
    assert.equal(row!.heat, 0);
  });

  it("a comment reaction credits nothing (Q12); a meme reaction and a share credit the meme's fact", async () => {
    const app = makeApp();
    const m = await member();
    const owner = await member();
    const f = await fact();
    const [c] = await db.insert(commentsTable).values({ factId: f, authorId: owner.id, text: `${PREFIX}c`, status: "approved" } as never).returning({ id: commentsTable.id });
    assert.equal((await react(app, m.bearer, "comment", c!.id, "fire")).status, 200);
    assert.equal((await eventsOf(f)).length, 0, "a comment reaction heats nothing");

    const mm = await meme(f, owner.id);
    assert.equal((await react(app, m.bearer, "meme", mm.id, "laugh")).status, 200);
    for (let i = 0; i < 10; i++) assert.equal((await share(app, m.bearer, "meme", mm.slug)).status, 204);
    const events = await eventsOf(f);
    assert.deepEqual(events.map((e) => [e.kind, e.itemKind, e.itemId]).sort(), [["reaction", "meme", mm.id], ["share", "meme", mm.id]].sort(),
      "one reaction and one share, on the meme, credited to its fact, however often it is shared");
    // reaction 1 + share 3, at the seeded weights.
    const [row] = await db.select({ h: sql<number>`${decayedHeat()}::float8` }).from(factsTable).where(eq(factsTable.id, f));
    assert.ok(Math.abs(Number(row!.h) - 4) < 1e-3, `heat ${row!.h} is 1 + 3`);
  });

  it("making is once per person per fact, across memes and Overhypes (Q10)", async () => {
    const m = await member();
    const f = await fact();
    const credited = [];
    for (let i = 0; i < 3; i++) {
      credited.push(await db.transaction((tx) => creditHeat(tx, { userId: m.id, factId: f, kind: "made", itemKind: "fact", itemId: f })));
    }
    assert.deepEqual(credited, [true, false, false]);
    assert.equal((await eventsOf(f)).length, 1);
  });
});

describe("heat: concurrency and the cache", () => {
  it("events on different items of one fact at once lose nothing, and the cache equals a rebuild", async () => {
    const app = makeApp();
    const f = await fact();
    const owner = await member();
    const memes = await Promise.all([meme(f, owner.id), meme(f, owner.id), meme(f, owner.id)]);
    const people = await Promise.all(Array.from({ length: 8 }, () => member()));
    await Promise.all(people.flatMap((p) => [
      react(app, p.bearer, "fact", f, "fire"),
      ...memes.map((mm) => react(app, p.bearer, "meme", mm.id, "like")),
      share(app, p.bearer, "fact", f),
      share(app, p.bearer, "meme", memes[0]!.slug),
    ]));
    const events = await eventsOf(f);
    assert.equal(events.length, 8 * (1 + 3 + 1 + 1), "every distinct event is recorded once");
    const [row] = await db.select({ h: sql<number>`${decayedHeat()}::float8` }).from(factsTable).where(eq(factsTable.id, f));
    assert.ok(Math.abs(Number(row!.h) - 8 * (4 * 1 + 2 * 3)) < 1e-2, `no update lost: heat ${row!.h}`);
    assertAgrees(await cachedAndRebuilt([f]), "after concurrent events");
  });

  it("the cache equals a rebuild after a weight change, a half-life change and an admin deletion", async () => {
    const app = makeApp();
    const admin = await member({ admin: true });
    const f1 = await fact();
    const f2 = await fact();
    const leaving = await member();
    const staying = await member();
    // Events spread over time, so decay matters: backdate some after they land.
    for (const p of [leaving, staying]) {
      await react(app, p.bearer, "fact", f1, "like");
      await share(app, p.bearer, "fact", f1);
      await react(app, p.bearer, "fact", f2, "love");
    }
    await db.update(heatEventsTable).set({ createdAt: sql`now() - interval '40 days'` }).where(and(eq(heatEventsTable.userId, staying.id), eq(heatEventsTable.kind, "share")));
    await db.transaction((tx) => recomputeHeat(tx, [f1, f2]));
    assertAgrees(await cachedAndRebuilt([f1, f2]), "baseline");

    // The rows migration 0200 seeds, where this schema has none of its own.
    const keys = [HEAT_CONFIG.share, HEAT_CONFIG.halfLifeDays];
    const saved = await db.select().from(adminConfigTable).where(inArray(adminConfigTable.key, keys.map((k) => k.key)));
    const planted = await db.insert(adminConfigTable)
      .values(keys.map((k) => ({ key: k.key, value: String(k.fallback), dataType: "integer", label: k.key, minValue: 0, maxValue: 3650 })))
      .onConflictDoNothing().returning({ key: adminConfigTable.key });
    try {
      await setConfig(app, admin.bearer, HEAT_CONFIG.share.key, 7);
      assertAgrees(await cachedAndRebuilt([f1, f2]), "after a weight change");
      // A credit after the change applies the new weight, and still agrees.
      const late = await member();
      await share(app, late.bearer, "fact", f2);
      assertAgrees(await cachedAndRebuilt([f1, f2]), "after a credit at the new weight");

      await setConfig(app, admin.bearer, HEAT_CONFIG.halfLifeDays.key, 10);
      assertAgrees(await cachedAndRebuilt([f1, f2]), "after a half-life change");
    } finally {
      for (const r of saved) await setConfig(app, admin.bearer, r.key, Number(r.value));
      if (planted.length) {
        await db.delete(adminConfigTable).where(inArray(adminConfigTable.key, planted.map((r) => r.key)));
        await db.transaction((tx) => recomputeHeat(tx, [f1, f2]));
      }
    }

    // An admin's removal deletes the person's events and recomputes their facts.
    await acceptAccountDeletion(leaving.id, { requestedBy: "admin", purgeAfter: new Date(), kick: false, takeOver: true });
    assert.equal(await advanceAccountDeletion(leaving.id), "done");
    assert.equal((await db.select().from(heatEventsTable).where(eq(heatEventsTable.userId, leaving.id))).length, 0);
    assertAgrees(await cachedAndRebuilt([f1, f2]), "after an admin deletion");

    // A member who leaves on their own keeps their credit, credited to no one.
    const before = (await eventsOf(f2)).length;
    await acceptAccountDeletion(staying.id, { requestedBy: "self", purgeAfter: new Date(), kick: false });
    assert.equal(await advanceAccountDeletion(staying.id), "done");
    const after = await eventsOf(f2);
    assert.equal(after.length, before, "the events stay");
    assert.ok(after.every((e) => e.userId !== staying.id));
    assertAgrees(await cachedAndRebuilt([f1, f2]), "after a member leaves");
  });
});

describe("heat: settings and locks (PR #1523 round 1)", () => {
  it("a heat setting must be a whole number in range: 1e3, 1e-7, 2.5 and -0.5 are refused and change nothing; 7 is saved", async () => {
    const app = makeApp();
    const admin = await member({ admin: true });
    const f = await fact();
    const m = await member();
    await share(app, m.bearer, "fact", f);
    const k = HEAT_CONFIG.share;
    const planted = await db.insert(adminConfigTable)
      .values({ key: k.key, value: String(k.fallback), dataType: "integer", label: k.key, minValue: 0, maxValue: 100 })
      .onConflictDoNothing().returning({ key: adminConfigTable.key });
    const [before] = await db.select().from(adminConfigTable).where(eq(adminConfigTable.key, k.key));
    const heatOf = async () => (await db.select({ heat: factsTable.heat }).from(factsTable).where(eq(factsTable.id, f)))[0]!.heat;
    const heatBefore = await heatOf();
    try {
      for (const value of ["1e3", "1e-7", "2.5", "-0.5"]) {
        const res = await request(app).patch(`/admin/config/${k.key}`).set("authorization", `Bearer ${admin.bearer}`).send({ value });
        assert.equal(res.status, 400, `${value} is refused`);
      }
      const [after] = await db.select().from(adminConfigTable).where(eq(adminConfigTable.key, k.key));
      assert.equal(after!.value, before!.value, "the stored value is unchanged");
      assert.equal(await heatOf(), heatBefore, "and no fact was recomputed");
      await setConfig(app, admin.bearer, k.key, 7);
      assert.equal((await db.select().from(adminConfigTable).where(eq(adminConfigTable.key, k.key)))[0]!.value, "7");
    } finally {
      await setConfig(app, admin.bearer, k.key, Number(before!.value));
      if (planted.length) await db.delete(adminConfigTable).where(eq(adminConfigTable.key, k.key));
      await db.transaction((tx) => recomputeHeat(tx, [f]));
    }
  });

  it("a held fact lock does not stop a transaction that holds an account from inserting a row referring to the fact", async () => {
    // The shape Codex traced: picture admission locks the account FOR UPDATE,
    // then inserts a row whose foreign key takes KEY SHARE on the fact, while a
    // heat credit holds the fact (lockFact) and will insert a row referring to
    // the account.
    const owner = await member();
    const f = await fact();
    let held!: () => void;
    let release!: () => void;
    const isHeld = new Promise<void>((r) => { held = r; });
    const released = new Promise<void>((r) => { release = r; });
    const credit = db.transaction(async (tx) => {
      assert.equal(await lockFact(tx, f), true);
      held();
      await released;
    });
    const admission = await pool.connect();
    try {
      await isHeld;
      await admission.query("BEGIN");
      await admission.query("SET LOCAL lock_timeout = '2s'");
      await admission.query("SELECT 1 FROM users WHERE id = $1 FOR UPDATE", [owner.id]);
      const slug = randomUUID().replace(/-/g, "").slice(0, 10);
      await admission.query(
        `INSERT INTO memes (fact_id, template_id, image_url, permalink_slug, created_by_id, rendered_fact_text) VALUES ($1, 'photo_upload', $2, $3, $4, 't')`,
        [f, `/api/memes/${slug}/image`, slug, owner.id],
      );
      await admission.query("COMMIT");
    } finally {
      await admission.query("ROLLBACK").catch(() => {});
      admission.release();
      release();
      await credit;
    }
    const rows = await db.select({ id: memesTable.id }).from(memesTable).where(eq(memesTable.factId, f));
    assert.equal(rows.length, 1, "the insert went through while the fact was held, without waiting for the credit");
  });
});

describe("heat: readers", () => {
  it("an all-zero list is Wilson's order; a heated fact leads Trending, not Top", async () => {
    const app = makeApp();
    const tag = randomUUID();
    const ids = [await fact(tag), await fact(tag), await fact(tag)];
    // Distinct Wilson scores, none heated.
    await db.update(factsTable).set({ wilsonScore: sql`(${factsTable.id} % 7) / 10.0 + 0.01 * ${factsTable.id}` }).where(inArray(factsTable.id, ids));
    const list = async (sort: string) => (await request(app).get(`/facts?search=${tag}&sort=${sort}&limit=10`)).body.facts.map((x: { id: number }) => x.id);
    assert.deepEqual(await list("trending"), await list("top"), "all zero: trending is Wilson's order");

    const coldest = (await list("top")).at(-1);
    const m = await member();
    await share(app, m.bearer, "fact", coldest);
    assert.equal((await list("trending"))[0], coldest, "the heated fact leads Trending");
    assert.equal((await list("top")).at(-1), coldest, "Top stays all-time Wilson");
  });

  it("the draw: Wilson weights when every candidate is cold, heat once any is warm, unseen first", () => {
    const f = (id: number, wilsonScore: number) => ({ id, wilsonScore } as Fact);
    const cold = [{ fact: f(1, 0.9), heat: 0 }, { fact: f(2, 0.1), heat: 0 }];
    assert.equal(pickHero(cold, new Set(), () => 0.5).id, 1, "all cold: drawn by Wilson");
    const warm = [{ fact: f(1, 0.9), heat: 0 }, { fact: f(2, 0.1), heat: 5 }];
    assert.equal(pickHero(warm, new Set(), () => 0.5).id, 2, "warm: drawn by heat");
    assert.equal(pickHero(warm, new Set([2]), () => 0.99).id, 1, "an unseen fact is preferred");
    assert.ok([1, 2].includes(pickHero(warm, new Set([1, 2]), () => 0.5).id), "every one seen: any of the pool");
  });

  it("two accounts with different viewing histories are offered the same pool", async () => {
    const app = makeApp();
    await fact();
    const pool = await heroPool();
    assert.ok(pool.length > 0);
    for (let i = 1; i < pool.length; i++) {
      const [a, b] = [pool[i - 1]!, pool[i]!];
      assert.ok(a.heat > b.heat || (a.heat === b.heat && a.fact.wilsonScore >= b.fact.wilsonScore), "ordered by heat, Wilson breaking ties");
    }
    const seenAll = await member();
    const seenNone = await member();
    await db.insert(userFactPreferencesTable).values(pool.map((c) => ({ userId: seenAll.id, factId: c.fact.id, lastSeenAsHeroAt: new Date() })));
    for (const who of [seenAll, seenNone]) {
      const res = await request(app).get("/facts/hero").set("authorization", `Bearer ${who.bearer}`);
      assert.equal(res.status, 200);
      const poolIds = new Set((await heroPool()).map((c) => c.fact.id));
      assert.ok(poolIds.has(res.body.fact.id), "the pick comes from the common pool, whatever was seen");
      assert.equal(res.body.poolSize, poolIds.size);
    }
  });
});
