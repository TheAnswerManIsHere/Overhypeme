/**
 * The admin Facts list's view of heat (Issue #1616, increment 1;
 * docs/plans/PLAN_FACTS_PAGE_FOUR_TABS.md, "Increment 1").
 *
 *   - Each row's heat equals a rebuild from its credited events at the same
 *     instant, and its reaction, share and make counts are the credited events
 *     by kind — never the public reaction total or share counter.
 *   - `sort=heat` orders hottest first; the ids the fact sheet steps through
 *     come back in the same order as the list, under the same filter.
 *   - The default order is unchanged (newest first); an unknown sort is a 400.
 */

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import type { Express } from "express";
import request from "supertest";

import { db } from "@workspace/db";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, buildPlaceholderGag } from "@workspace/api-zod";
import { factsTable, heatEventsTable, usersTable } from "@workspace/db/schema";
import { inArray, like, sql } from "drizzle-orm";

import adminRouter from "../routes/admin.js";
import { creditHeat, recomputeHeat } from "../lib/heat.js";
import { buildTestApp } from "./helpers/buildTestApp.js";

const PREFIX = "t_adminheat_";
const RUN = `${PREFIX}${randomUUID().slice(0, 8)}`;
const factIds: number[] = [];
let app: Express;

async function member(): Promise<string> {
  const id = `${PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({ id, email: `${id}@test.local` });
  return id;
}

/** A live fact whose public counters say something heat must not repeat. */
async function fact(createdAt: Date): Promise<number> {
  const row = await insertLiveFact(
    { text: `${RUN} {NAME} heats ${randomUUID()}`, enrichment: buildPlaceholderFactEnrichment(), shareCount: 9, upvotes: 6, createdAt } as never,
    buildPlaceholderGag(),
  );
  factIds.push(row.id);
  return row.id;
}

const credit = (userId: string, factId: number, kind: "reaction" | "share" | "made", itemId = factId) =>
  db.transaction((tx) => creditHeat(tx, { userId, factId, kind, itemKind: kind === "made" ? "overhype" : "fact", itemId }));

const list = (query: string) => request(app).get(`/api/admin/facts?visibility=both&limit=100&search=${encodeURIComponent(RUN)}&${query}`);
const ids = (query: string) => request(app).get(`/api/admin/facts/ids?visibility=both&search=${encodeURIComponent(RUN)}&${query}`);

interface Row { id: number; heat: number; heatReactions: number; heatShares: number; heatMakes: number }

async function cleanup() {
  if (factIds.length) await db.delete(factsTable).where(inArray(factsTable.id, factIds));
  await db.delete(usersTable).where(like(usersTable.id, `${PREFIX}%`));
}

// Oldest to newest: cold, warm, hot. Hottest first is the reverse of neither
// newest first nor oldest first, so each order is told apart.
let cold: number, hot: number, warm: number;

// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("adminFactsHeat", () => {
before(async () => {
  await cleanup();
  const adminId = `${PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({ id: adminId, email: `${adminId}@test.local`, isAdmin: true });
  app = buildTestApp({ kind: "authenticated", userId: adminId }, adminRouter);

  const t = Date.now();
  hot = await fact(new Date(t - 3 * 60_000));
  cold = await fact(new Date(t - 2 * 60_000));
  warm = await fact(new Date(t - 60_000));

  const [a, b, c] = [await member(), await member(), await member()];
  // hot: two reactions, two shares, one make (2 + 6 + 5 = 13).
  await credit(a, hot, "reaction"); await credit(b, hot, "reaction");
  await credit(a, hot, "share"); await credit(c, hot, "share");
  await credit(a, hot, "made", 900_000_000 + hot);
  // A repeat credits nothing, so it must not count either.
  await credit(a, hot, "reaction");
  // warm: one reaction (1).
  await credit(b, warm, "reaction");
});

after(cleanup);

describe("admin Facts list: heat and the credited events behind it", () => {
  it("each row's counts are its credited events by kind, not its public counters", async () => {
    const res = await list("");
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const rows = new Map((res.body.facts as Row[]).map((r) => [r.id, r]));
    assert.deepEqual(
      { r: rows.get(hot)!.heatReactions, s: rows.get(hot)!.heatShares, m: rows.get(hot)!.heatMakes },
      { r: 2, s: 2, m: 1 },
    );
    assert.deepEqual(
      { r: rows.get(cold)!.heatReactions, s: rows.get(cold)!.heatShares, m: rows.get(cold)!.heatMakes },
      { r: 0, s: 0, m: 0 },
      "a fact with a share counter of 9 and six up-votes but no credited events shows none",
    );
    const counted = await db.select({ factId: heatEventsTable.factId, kind: heatEventsTable.kind, n: sql<number>`count(*)::int` })
      .from(heatEventsTable).where(inArray(heatEventsTable.factId, [hot, warm, cold])).groupBy(heatEventsTable.factId, heatEventsTable.kind);
    for (const id of [hot, warm, cold]) {
      const n = (kind: string) => counted.find((c) => c.factId === id && c.kind === kind)?.n ?? 0;
      const r = rows.get(id)!;
      assert.deepEqual([r.heatReactions, r.heatShares, r.heatMakes], [n("reaction"), n("share"), n("made")], `fact ${id} equals a recount`);
    }
  });

  it("each row's heat equals a rebuild from its events at the same instant", async () => {
    const res = await list("");
    const rows = new Map((res.body.facts as Row[]).map((r) => [r.id, r]));
    // Rebuild inside a rolled-back transaction, then read with the list's own now():
    // a few milliseconds of decay at a 90-day half-life is far below the tolerance.
    let rebuilt = new Map<number, number>();
    await db.transaction(async (tx) => {
      await recomputeHeat(tx, [hot, warm, cold]);
      const r = await tx.select({ id: factsTable.id, h: factsTable.heat }).from(factsTable).where(inArray(factsTable.id, [hot, warm, cold]));
      rebuilt = new Map(r.map((x) => [x.id, Number(x.h)]));
      tx.rollback();
    }).catch((err: unknown) => { if (!(err instanceof Error && /rollback/i.test(err.message))) throw err; });
    for (const id of [hot, warm, cold]) {
      assert.ok(Math.abs(rows.get(id)!.heat - rebuilt.get(id)!) < 1e-6, `fact ${id}: list ${rows.get(id)!.heat}, rebuild ${rebuilt.get(id)}`);
    }
    assert.ok(Math.abs(rows.get(hot)!.heat - 13) < 1e-3, "two reactions, two shares and a make weigh 13 at the seeded weights");
    assert.equal(rows.get(cold)!.heat, 0);
  });

  it("sort=heat lists hottest first, and the ids come back in the list's order", async () => {
    const res = await list("sort=heat");
    assert.equal(res.status, 200);
    const order = (res.body.facts as Row[]).map((r) => r.id).filter((id) => [hot, warm, cold].includes(id));
    assert.deepEqual(order, [hot, warm, cold]);
    const stepped = await ids("sort=heat");
    assert.equal(stepped.status, 200);
    assert.deepEqual(stepped.body.ids, (res.body.facts as Row[]).map((r) => r.id), "the sheet steps through the list as shown");
  });

  it("the default order is still newest first, for the list and its ids alike", async () => {
    const res = await list("");
    const order = (res.body.facts as Row[]).map((r) => r.id).filter((id) => [hot, warm, cold].includes(id));
    assert.deepEqual(order, [warm, cold, hot]);
    assert.deepEqual((await ids("")).body.ids, (res.body.facts as Row[]).map((r) => r.id));
    assert.deepEqual((await list("sort=newest")).body.facts.map((r: Row) => r.id), (res.body.facts as Row[]).map((r) => r.id));
  });

  it("an unknown sort is refused, by the list and its ids", async () => {
    assert.equal((await list("sort=wilson")).status, 400);
    assert.equal((await ids("sort=wilson")).status, 400);
  });
});
});
