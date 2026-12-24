/**
 * A member's seen list and the returning-visitor strip's pick on the server
 * (Issue #1616, increment 3; plan docs/plans/PLAN_FACTS_PAGE_FOUR_TABS.md,
 * Testing Plan, "Seen list" and "Strip eligibility"):
 *   - a display records the fact for an eligible member; a signed-out caller
 *     is a 401 and an ineligible one a 403, and neither writes;
 *   - a non-public or invalid id is dropped; a batch over 100 is refused;
 *   - the last visit is the latest recorded display, never the random fact's
 *     history, and is null for anyone not recording;
 *   - the pick is the hottest public fact with heat that is not seen on the
 *     account (on any device: the list is the account's), not excluded by the
 *     browser and not unheated; null when none qualifies, never a fallback;
 *   - deleting the account removes the rows.
 *
 * The test database is shared, so the facts here are made far hotter than
 * anything else in it, and the pick is asked while excluding what other files
 * may hold only where that matters.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import express, { type Express, type NextFunction, type Request, type Response } from "express";
import request from "supertest";

import { db } from "@workspace/db";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, buildPlaceholderGag } from "@workspace/api-zod";
import { factsTable, userFactPreferencesTable, usersTable } from "@workspace/db/schema";
import { and, eq, gt, inArray } from "drizzle-orm";

import factViewsRouter from "../routes/factViews.js";

const HEAT_AT = new Date();
const factIds: number[] = [];
const userIds: string[] = [];

/** An app whose caller is `user` (an id and an eligibility), or signed out. */
function appAs(user: { id: string; eligibility: string } | null): Express {
  const app = express();
  app.use(express.json());
  app.use((req: Request, _res: Response, next: NextFunction) => {
    if (user) req.user = { id: user.id, eligibility: user.eligibility } as unknown as Express.User;
    req.isAuthenticated = function (this: Request) { return this.user != null; } as Request["isAuthenticated"];
    next();
  });
  app.use(factViewsRouter);
  return app;
}

async function member(): Promise<string> {
  const id = `fv-${randomUUID()}`;
  await db.insert(usersTable).values({ id });
  userIds.push(id);
  return id;
}

/** A live fact with the given heat; `active: false` makes it non-public. */
async function fact(heat: number, active = true): Promise<number> {
  const row = await insertLiveFact({ text: `{NAME} seen ${randomUUID()}`, enrichment: buildPlaceholderFactEnrichment() }, buildPlaceholderGag());
  factIds.push(row.id);
  await db.update(factsTable).set({ heat, heatAt: HEAT_AT, ...(active ? {} : { isActive: false }) }).where(eq(factsTable.id, row.id));
  return row.id;
}

async function seenRows(userId: string) {
  return db.select().from(userFactPreferencesTable).where(eq(userFactPreferencesTable.userId, userId));
}

/** Every hot fact this file did not make: excluded so the pick is decided by this file's facts alone. */
async function othersHot(): Promise<number[]> {
  const rows = await db.select({ id: factsTable.id }).from(factsTable).where(gt(factsTable.heat, 0));
  return rows.map((r) => r.id).filter((id) => !factIds.includes(id));
}

async function cleanup() {
  if (userIds.length) await db.delete(usersTable).where(inArray(usersTable.id, userIds));
  if (factIds.length) await db.delete(factsTable).where(inArray(factsTable.id, factIds));
}
// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("routes.factViews", () => {
before(cleanup);
after(cleanup);

describe("POST /fact-views", () => {
  it("records displays for an eligible member, dropping non-public and invalid ids", async () => {
    const userId = await member();
    const shown = await fact(1);
    const hidden = await fact(1, false);
    const res = await request(appAs({ id: userId, eligibility: "eligible" })).post("/fact-views").send({ factIds: [shown, hidden, -3, 0, shown] });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.recorded, 1);
    const rows = await seenRows(userId);
    assert.deepEqual(rows.map((r) => r.factId), [shown]);
    assert.ok(rows[0]!.lastDisplayedAt instanceof Date);
  });

  it("moves the display time on an existing row, keeping one row per fact", async () => {
    const userId = await member();
    const f = await fact(1);
    const old = new Date(Date.now() - 10 * 86_400_000);
    await db.insert(userFactPreferencesTable).values({ userId, factId: f, lastSeenAsHeroAt: old, lastDisplayedAt: old });
    await request(appAs({ id: userId, eligibility: "eligible" })).post("/fact-views").send({ factIds: [f] }).expect(200);
    const rows = await seenRows(userId);
    assert.equal(rows.length, 1);
    assert.ok(rows[0]!.lastDisplayedAt!.getTime() > old.getTime());
    assert.equal(rows[0]!.lastSeenAsHeroAt!.getTime(), old.getTime(), "the random fact's history is untouched");
  });

  it("refuses a signed-out caller (401) and an ineligible member (403), writing nothing", async () => {
    const f = await fact(1);
    await request(appAs(null)).post("/fact-views").send({ factIds: [f] }).expect(401);
    const userId = await member();
    for (const eligibility of ["unverified", "suspended", "unonboarded", "terms_unaccepted", "underage", "deletion_pending"]) {
      await request(appAs({ id: userId, eligibility })).post("/fact-views").send({ factIds: [f] }).expect(403);
    }
    assert.equal((await seenRows(userId)).length, 0);
  });

  it("refuses a batch over 100 ids and a body that is not a list of integers", async () => {
    const userId = await member();
    const app = appAs({ id: userId, eligibility: "eligible" });
    await request(app).post("/fact-views").send({ factIds: Array.from({ length: 101 }, (_, i) => i + 1) }).expect(400);
    await request(app).post("/fact-views").send({ factIds: ["1"] }).expect(400);
    await request(app).post("/fact-views").send({}).expect(400);
  });
});

describe("GET /fact-views/last-visit", () => {
  it("is the latest recorded display for a member, and never the random fact's history", async () => {
    const userId = await member();
    const app = appAs({ id: userId, eligibility: "eligible" });
    const a = await fact(1);
    const b = await fact(1);
    // The random fact's history alone is seen, but no visit.
    await db.insert(userFactPreferencesTable).values({ userId, factId: a, lastSeenAsHeroAt: new Date() });
    let res = await request(app).get("/fact-views/last-visit").expect(200);
    assert.deepEqual(res.body, { recording: true, lastVisitAt: null });
    const eightDaysAgo = new Date(Date.now() - 8 * 86_400_000);
    const nineDaysAgo = new Date(Date.now() - 9 * 86_400_000);
    await db.insert(userFactPreferencesTable).values({ userId, factId: b, lastDisplayedAt: nineDaysAgo });
    await db.update(userFactPreferencesTable).set({ lastDisplayedAt: eightDaysAgo }).where(and(eq(userFactPreferencesTable.userId, userId), eq(userFactPreferencesTable.factId, a)));
    res = await request(app).get("/fact-views/last-visit").expect(200);
    assert.equal(res.body.recording, true);
    assert.equal(new Date(res.body.lastVisitAt).getTime(), eightDaysAgo.getTime());
  });

  it("reports not recording for a signed-out caller and an ineligible member", async () => {
    const userId = await member();
    const f = await fact(1);
    await db.insert(userFactPreferencesTable).values({ userId, factId: f, lastDisplayedAt: new Date() });
    for (const app of [appAs(null), appAs({ id: userId, eligibility: "unverified" })]) {
      const res = await request(app).get("/fact-views/last-visit").expect(200);
      assert.deepEqual(res.body, { recording: false, lastVisitAt: null });
    }
  });
});

describe("POST /fact-views/returning-pick", () => {
  it("is the hottest hot fact not seen on the account and not excluded, and never an unheated one", async () => {
    const userId = await member();
    const app = appAs({ id: userId, eligibility: "eligible" });
    const hottest = await fact(1e9);
    const second = await fact(1e8);
    const third = await fact(1e7);
    const heroSeen = await fact(1e10);
    await fact(0);
    await db.insert(userFactPreferencesTable).values({ userId, factId: heroSeen, lastSeenAsHeroAt: new Date() });
    // Everything else hot — other files' facts and this file's earlier ones — is excluded.
    const others = [...await othersHot(), ...factIds.filter((id) => ![hottest, second, third, heroSeen].includes(id))];

    let res = await request(app).post("/fact-views/returning-pick").send({ exclude: others }).expect(200);
    assert.equal(res.body.fact?.id, hottest, "the random fact's history counts as seen");

    // Seen on another device: the list is the account's, so it is skipped here too.
    await request(app).post("/fact-views").send({ factIds: [hottest] }).expect(200);
    res = await request(app).post("/fact-views/returning-pick").send({ exclude: others }).expect(200);
    assert.equal(res.body.fact?.id, second);

    // The browser's exclusions (its history, the first screen) are skipped.
    res = await request(app).post("/fact-views/returning-pick").send({ exclude: [...others, second] }).expect(200);
    assert.equal(res.body.fact?.id, third);

    // Nothing left that qualifies: null, never a fallback to a seen or unheated fact.
    res = await request(app).post("/fact-views/returning-pick").send({ exclude: [...others, second, third] }).expect(200);
    assert.equal(res.body.fact, null);
  });

  // Only a Terms-deferred member reaches this route signed in but not
  // recording: the verified-actor gate refuses every other held state first
  // (phase5.verifiedActorGate.test.ts sweeps both sides; PR #1652, round 2).
  it("for anyone not recording, skips only what the browser excludes", async () => {
    const userId = await member();
    const top = await fact(2e9);
    await db.insert(userFactPreferencesTable).values({ userId, factId: top, lastDisplayedAt: new Date() });
    const others = await othersHot();
    for (const app of [appAs(null), appAs({ id: userId, eligibility: "terms_unaccepted" })]) {
      const res = await request(app).post("/fact-views/returning-pick").send({ exclude: [...others, ...factIds.filter((id) => id !== top)] }).expect(200);
      assert.equal(res.body.fact?.id, top);
    }
  });

  it("refuses an exclusion list over 1000 ids", async () => {
    await request(appAs(null)).post("/fact-views/returning-pick").send({ exclude: Array.from({ length: 1001 }, (_, i) => i + 1) }).expect(400);
  });
});

describe("account deletion", () => {
  it("removes the member's seen list with the account row", async () => {
    const userId = await member();
    const f = await fact(1);
    await request(appAs({ id: userId, eligibility: "eligible" })).post("/fact-views").send({ factIds: [f] }).expect(200);
    assert.equal((await seenRows(userId)).length, 1);
    await db.delete(usersTable).where(eq(usersTable.id, userId));
    assert.equal((await seenRows(userId)).length, 0);
  });
});
});
