/**
 * The Facts page's four tabs on the server (Issue #1616, increment 2; plan
 * docs/plans/PLAN_FACTS_PAGE_FOUR_TABS.md, Testing Plan):
 *   - Hot Now lists exactly the public facts with heat above zero;
 *   - a Hot Now or G.O.A.T fact's rank is its place in the tab's unfiltered
 *     public catalogue, the same under any filter and on any page; no number
 *     repeats or skips, unfiltered (Issue #1646, plan
 *     docs/plans/PLAN_FACTS_RANK_SEQUENTIAL.md); equal keys go older first,
 *     then lower id; unrated facts number on; a non-public fact shifts nobody;
 *     G.O.A.T's equals the fact page's;
 *   - Discover pages through every matching fact exactly once for a seed,
 *     another seed orders differently, a filter keeps the seed's order, and a
 *     missing or invalid seed is a 400;
 *   - the bare address opens Hot Now at ten hot facts, G.O.A.T at nine.
 *
 * The test database is shared with other files, so these facts are made far
 * hotter (and, where it matters, better rated) than anything else in it, and
 * claims about particular facts are made relative to each other or to the fact
 * page. The whole-tab check asserts consecutive numbering over whatever public
 * catalogue the database holds, so facts other files leave behind do not
 * break it.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import express, { type Express } from "express";
import request from "supertest";

import { db } from "@workspace/db";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, buildPlaceholderGag } from "@workspace/api-zod";
import { contentRestrictionsTable, factHashtagsTable, factsTable, hashtagsTable } from "@workspace/db/schema";
import { and, eq, inArray, like } from "drizzle-orm";

import factsRouter from "../routes/facts.js";
import { placeRestriction } from "../lib/reports/restrictions.js";
import { HOT_NOW_OPENING_THRESHOLD, openingTabFor } from "../lib/factTabs.js";

const RUN = randomUUID().replace(/-/g, "").slice(0, 10);
const factIds: number[] = [];
let tagSeq = 0;
/** One heat time for every fact here, so heat compares as set (decay scales all alike). */
const HEAT_AT = new Date();

function makeApp(): Express {
  const app = express();
  app.use(express.json());
  app.use(factsRouter);
  return app;
}

/** A live fact whose text carries `token`, with the given heat, Wilson and, when given, creation time. */
async function fact(token: string, set: { heat?: number; wilsonScore?: number; createdAt?: Date } = {}): Promise<number> {
  const row = await insertLiveFact({ text: `{NAME} tabs ${token} ${randomUUID()}`, enrichment: buildPlaceholderFactEnrichment() }, buildPlaceholderGag());
  factIds.push(row.id);
  await db.update(factsTable).set({
    heat: set.heat ?? 0, heatAt: HEAT_AT, wilsonScore: set.wilsonScore ?? 0,
    ...(set.createdAt ? { createdAt: set.createdAt } : {}),
  }).where(eq(factsTable.id, row.id));
  return row.id;
}

/** Restrict a fact as a report would: active until lifted. */
const restrict = (id: number) => placeRestriction(db, { kind: "fact", key: id, cause: "report" });

const T0 = Date.UTC(2020, 0, 1);
const at = (minutes: number) => new Date(T0 + minutes * 60_000);

async function tag(ids: number[]): Promise<string> {
  const name = `ttab${RUN}${tagSeq++}`;
  const [h] = await db.insert(hashtagsTable).values({ name }).returning({ id: hashtagsTable.id });
  await db.insert(factHashtagsTable).values(ids.map((factId) => ({ factId, hashtagId: h!.id })));
  return name;
}

type Row = { id: number; rank?: number };

/** Every page of one list. */
async function all(app: Express, query: Record<string, string | number>, limit = 2): Promise<Row[]> {
  const out: Row[] = [];
  for (let offset = 0; offset < 200; offset += limit) {
    const res = await request(app).get("/facts").query({ ...query, limit, offset });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    out.push(...res.body.facts);
    if (res.body.facts.length < limit) break;
  }
  return out;
}

const rankMap = (rows: Row[]) => new Map(rows.map((r) => [r.id, r.rank]));

async function cleanup() {
  if (factIds.length) {
    await db.delete(contentRestrictionsTable).where(and(eq(contentRestrictionsTable.targetKind, "fact"), inArray(contentRestrictionsTable.targetKey, factIds.map(String))));
    await db.delete(factsTable).where(inArray(factsTable.id, factIds));
  }
  await db.delete(hashtagsTable).where(like(hashtagsTable.name, `ttab${RUN}%`));
}
// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("routes.facts.tabs", () => {
before(cleanup);
after(cleanup);

describe("Hot Now", () => {
  it("lists exactly the public facts with heat above zero, hottest first", async () => {
    const app = makeApp();
    const token = `thot${RUN}`;
    const warm = await fact(token, { heat: 2 });
    const hot = await fact(token, { heat: 5 });
    await fact(token, { heat: 0 });
    const hidden = await fact(token, { heat: 9 });
    await db.update(factsTable).set({ isActive: false }).where(eq(factsTable.id, hidden));
    assert.deepEqual((await all(app, { search: token, sort: "trending" })).map((r) => r.id), [hot, warm]);
  });
});

describe("rank is the fact's, not the response's", () => {
  for (const sort of ["top", "trending"] as const) {
    it(`${sort}: unfiltered, every page numbers offset + 1 onward, and the whole tab runs 1..total with each fact once`, async () => {
      const app = makeApp();
      // A tie of the run's own, so the check crosses equal keys whatever else is there.
      for (let i = 0; i < 9; i++) await fact(`twhole${RUN}`, { heat: 1e15 + 50, wilsonScore: 0.3 });
      const limit = 7;
      const seen = new Set<number>();
      let total = -1;
      for (let offset = 0; total < 0 || offset < total; offset += limit) {
        const res = await request(app).get("/facts").query({ sort, limit, offset });
        assert.equal(res.status, 200, JSON.stringify(res.body));
        total = res.body.total;
        const rows: Row[] = res.body.facts;
        assert.deepEqual(rows.map((r) => r.rank), rows.map((_, i) => offset + i + 1), `page at ${offset}: card N shows N`);
        for (const r of rows) { assert.ok(!seen.has(r.id), `fact ${r.id} once`); seen.add(r.id); }
        if (rows.length < limit) break;
      }
      assert.ok(total > limit, "the walk crossed a page boundary");
      assert.equal(seen.size, total, "every fact in the tab, each once");
    });
  }

  it("Hot Now: equal keys go older first, then lower id, on consecutive numbers; the same number under a filter and on any page; a hotter fact outside the filter counts; a hidden one does not", async () => {
    const app = makeApp();
    const token = `trank${RUN}`;
    const a = await fact(token, { heat: 1e15 + 3 });
    // Created out of id order: `newer` has the lower id but the later time.
    const newer = await fact(token, { heat: 1e15 + 2, wilsonScore: 0.5, createdAt: at(10) });
    const older = await fact(token, { heat: 1e15 + 2, wilsonScore: 0.5, createdAt: at(5) });
    const sameTime = await fact(token, { heat: 1e15 + 2, wilsonScore: 0.5, createdAt: at(10) });
    const d = await fact(token, { heat: 1e15 + 1 });
    const filtered = await tag([newer, d]);

    const byPageOfOne = rankMap(await all(app, { search: token, sort: "trending" }, 1));
    const base = byPageOfOne.get(a)!;
    assert.equal(byPageOfOne.get(older), base + 1, "the older of equal facts comes first");
    assert.equal(byPageOfOne.get(newer), base + 2, "at an equal time, the lower id");
    assert.equal(byPageOfOne.get(sameTime), base + 3);
    assert.equal(byPageOfOne.get(d), base + 4, "no number skipped after a tie");

    const byTag = rankMap(await all(app, { hashtag: filtered, sort: "trending" }, 1));
    assert.equal(byTag.get(newer), byPageOfOne.get(newer), "a hashtag filter keeps the number");
    assert.equal(byTag.get(d), byPageOfOne.get(d), "page two of a filter keeps the number");
    assert.deepEqual(rankMap(await all(app, { search: token, sort: "trending" }, 3)), byPageOfOne, "another page size keeps every number");

    // A hotter fact the filter leaves out still stands ahead of them...
    const ahead = await fact(`tother${RUN}`, { heat: 1e15 + 10 });
    const after = rankMap(await all(app, { hashtag: filtered, sort: "trending" }));
    assert.equal(after.get(newer), byPageOfOne.get(newer)! + 1, "counted over the unfiltered catalogue");
    // ...unless it is not public: inactive, or restricted by a report.
    await db.update(factsTable).set({ isActive: false }).where(eq(factsTable.id, ahead));
    assert.equal(rankMap(await all(app, { hashtag: filtered, sort: "trending" })).get(newer), byPageOfOne.get(newer), "an inactive fact shifts nobody");
    const restricted = await fact(`tother${RUN}`, { heat: 1e15 + 10 });
    await restrict(restricted);
    assert.equal(rankMap(await all(app, { hashtag: filtered, sort: "trending" })).get(newer), byPageOfOne.get(newer), "a restricted fact shifts nobody");
    // Its page says only that it is under review (Phase 17, increment 2); it has no content and no rank.
    const restrictedPage = await request(app).get(`/facts/${restricted}`);
    assert.equal(restrictedPage.status, 410, "nor has a page");
    assert.equal(restrictedPage.body.code, "ITEM_UNDER_REVIEW");
  });

  it("G.O.A.T: equal Wilson goes older first; unrated and 👎-only facts number on after every rated one, none sharing; the number is the fact page's, under any filter", async () => {
    const app = makeApp();
    const token = `tgoat${RUN}`;
    const top = await fact(token, { wilsonScore: 0.999999 });
    const tieLate = await fact(token, { wilsonScore: 0.999998, createdAt: at(20) });
    const tieEarly = await fact(token, { wilsonScore: 0.999998, createdAt: at(1) });
    const unratedA = await fact(token, { createdAt: at(30) });
    const unratedB = await fact(token, { createdAt: at(31) });
    // Wilson 0 with only 👎 is the same key as unrated.
    const downOnly = await fact(token, { createdAt: at(32) });
    await db.update(factsTable).set({ downvotes: 3 }).where(eq(factsTable.id, downOnly));
    const filtered = await tag([unratedB, top, tieLate]);

    const ranks = rankMap(await all(app, { search: token, sort: "top" }));
    assert.equal(ranks.get(tieEarly), ranks.get(top)! + 1, "the older of equal facts comes first");
    assert.equal(ranks.get(tieLate), ranks.get(top)! + 2);
    const zero = [unratedA, unratedB, downOnly].map((id) => ranks.get(id)!);
    assert.equal(new Set(zero).size, 3, "no two Wilson-0 facts share a number");
    assert.deepEqual(zero, [...zero].sort((x, y) => x - y), "Wilson-0 facts go older first");
    assert.ok(zero.every((n) => n > ranks.get(tieLate)!), "after every rated fact");

    for (const rows of [await all(app, { search: token, sort: "top" }), await all(app, { hashtag: filtered, sort: "top" }, 1)]) {
      for (const r of rows) {
        const page = await request(app).get(`/facts/${r.id}`);
        assert.equal(r.rank, page.body.rank, `fact ${r.id}: the list's rank is the fact page's`);
      }
    }
  });

  it("Freshly Minted and Discover carry no rank", async () => {
    const app = makeApp();
    const token = `tnorank${RUN}`;
    await fact(token, { heat: 1, wilsonScore: 0.4 });
    for (const sort of ["newest", "discover"]) {
      const [row] = await all(app, { search: token, sort, seed: 7 });
      assert.equal(row!.rank, undefined, sort);
    }
  });
});

describe("Discover", () => {
  it("one seed pages through every matching fact once, in a fixed order; another seed reorders; a filter keeps the order", async () => {
    const app = makeApp();
    const token = `tdisc${RUN}`;
    const ids: number[] = [];
    for (let i = 0; i < 8; i++) ids.push(await fact(token));
    const some = await tag(ids.slice(0, 5));

    const first = (await all(app, { search: token, sort: "discover", seed: 42 }, 3)).map((r) => r.id);
    assert.deepEqual([...first].sort((x, y) => x - y), [...ids].sort((x, y) => x - y), "every fact, each once");
    assert.deepEqual((await all(app, { search: token, sort: "discover", seed: 42 }, 5)).map((r) => r.id), first, "a retry or another page size: the same order");

    const orders = new Set<string>();
    for (const seed of [1, 2, 3, 4]) orders.add((await all(app, { search: token, sort: "discover", seed }, 8)).map((r) => r.id).join(","));
    assert.ok(orders.size > 1, "different seeds give different orders");

    const filtered = (await all(app, { hashtag: some, sort: "discover", seed: 42 }, 2)).map((r) => r.id);
    assert.deepEqual(filtered, first.filter((id) => ids.slice(0, 5).includes(id)), "a filter shows the seed's order, restricted");
  });

  it("refuses a missing or invalid seed", async () => {
    const app = makeApp();
    for (const seed of [undefined, "0", "-1", "abc", "1.5", "2147483648"]) {
      const res = await request(app).get("/facts").query(seed === undefined ? { sort: "discover" } : { sort: "discover", seed });
      assert.equal(res.status, 400, `seed ${seed}`);
    }
  });
});

describe("the opening rule", () => {
  it("nine hot facts open G.O.A.T, ten open Hot Now", () => {
    assert.equal(HOT_NOW_OPENING_THRESHOLD, 10);
    assert.equal(openingTabFor(0), "goat");
    assert.equal(openingTabFor(9), "goat");
    assert.equal(openingTabFor(10), "hot");
    assert.equal(openingTabFor(11), "hot");
  });

  it("the endpoint answers by its own count of hot public facts", async () => {
    const app = makeApp();
    const res = await request(app).get("/facts/opening-tab");
    assert.equal(res.status, 200);
    assert.equal(res.body.tab, openingTabFor(res.body.hotCount));
  });
});
});
