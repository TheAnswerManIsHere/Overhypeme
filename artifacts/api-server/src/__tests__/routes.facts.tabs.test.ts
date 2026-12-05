/**
 * The Facts page's four tabs on the server (Issue #1616, increment 2; plan
 * docs/plans/PLAN_FACTS_PAGE_FOUR_TABS.md, Testing Plan):
 *   - Hot Now lists exactly the public facts with heat above zero;
 *   - a Hot Now or G.O.A.T fact's rank is its place in the tab's unfiltered
 *     public catalogue, the same under any filter and on any page; ties
 *     share; a non-public fact shifts nobody; G.O.A.T's equals the fact page's;
 *   - Discover pages through every matching fact exactly once for a seed,
 *     another seed orders differently, a filter keeps the seed's order, and a
 *     missing or invalid seed is a 400;
 *   - the bare address opens Hot Now at ten hot facts, G.O.A.T at nine.
 *
 * The test database is shared with other files, so these facts are made far
 * hotter (and, where it matters, better rated) than anything else in it, and
 * rank claims are made relative to each other or to the fact page.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import express, { type Express } from "express";
import request from "supertest";

import { db } from "@workspace/db";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, buildPlaceholderGag } from "@workspace/api-zod";
import { factHashtagsTable, factsTable, hashtagsTable } from "@workspace/db/schema";
import { eq, inArray, like } from "drizzle-orm";

import factsRouter from "../routes/facts.js";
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

/** A live fact whose text carries `token`, with the given heat and Wilson. */
async function fact(token: string, set: { heat?: number; wilsonScore?: number } = {}): Promise<number> {
  const row = await insertLiveFact({ text: `{NAME} tabs ${token} ${randomUUID()}`, enrichment: buildPlaceholderFactEnrichment() }, buildPlaceholderGag());
  factIds.push(row.id);
  await db.update(factsTable).set({ heat: set.heat ?? 0, heatAt: HEAT_AT, wilsonScore: set.wilsonScore ?? 0 }).where(eq(factsTable.id, row.id));
  return row.id;
}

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
  if (factIds.length) await db.delete(factsTable).where(inArray(factsTable.id, factIds));
  await db.delete(hashtagsTable).where(like(hashtagsTable.name, `ttab${RUN}%`));
}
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
  it("Hot Now: the same number under a filter, on any page and unfiltered; ties share; a hotter fact outside the filter counts; a hidden one does not", async () => {
    const app = makeApp();
    const token = `trank${RUN}`;
    const a = await fact(token, { heat: 1e15 + 3 });
    const b = await fact(token, { heat: 1e15 + 2, wilsonScore: 0.5 });
    const c = await fact(token, { heat: 1e15 + 2, wilsonScore: 0.5 });
    const d = await fact(token, { heat: 1e15 + 1 });
    const filtered = await tag([b, d]);

    const unfiltered = rankMap(await all(app, { search: token, sort: "trending" }, 1));
    assert.equal(unfiltered.get(b), unfiltered.get(a)! + 1);
    assert.equal(unfiltered.get(c), unfiltered.get(b), "equal heat and Wilson share a rank");
    assert.equal(unfiltered.get(d), unfiltered.get(a)! + 3, "the next number after a tie skips past it");

    const byTag = rankMap(await all(app, { hashtag: filtered, sort: "trending" }, 1));
    assert.equal(byTag.get(b), unfiltered.get(b), "a hashtag filter keeps the number");
    assert.equal(byTag.get(d), unfiltered.get(d), "page two of a filter keeps the number");
    const byText = rankMap(await all(app, { search: token, sort: "trending" }, 3));
    assert.deepEqual(byText, unfiltered, "another page size keeps every number");

    // A hotter fact the filter leaves out still stands ahead of them.
    const ahead = await fact(`tother${RUN}`, { heat: 1e15 + 10 });
    const after = rankMap(await all(app, { hashtag: filtered, sort: "trending" }));
    assert.equal(after.get(b), unfiltered.get(b)! + 1, "counted over the unfiltered catalogue");
    // ...unless it is not public.
    await db.update(factsTable).set({ isActive: false }).where(eq(factsTable.id, ahead));
    const hiddenAhead = rankMap(await all(app, { hashtag: filtered, sort: "trending" }));
    assert.equal(hiddenAhead.get(b), unfiltered.get(b), "a non-public fact shifts nobody");
  });

  it("G.O.A.T: the number is the fact page's, under any filter; unrated facts share last place", async () => {
    const app = makeApp();
    const token = `tgoat${RUN}`;
    const top = await fact(token, { wilsonScore: 0.999999 });
    const unratedA = await fact(token);
    const unratedB = await fact(token);
    const filtered = await tag([unratedB, top]);
    for (const rows of [await all(app, { search: token, sort: "top" }), await all(app, { hashtag: filtered, sort: "top" }, 1)]) {
      for (const r of rows) {
        const page = await request(app).get(`/facts/${r.id}`);
        assert.equal(r.rank, page.body.rank, `fact ${r.id}: the list's rank is the fact page's`);
      }
    }
    const ranks = rankMap(await all(app, { search: token, sort: "top" }));
    assert.equal(ranks.get(unratedA), ranks.get(unratedB), "unrated facts share one number");
    assert.ok(ranks.get(unratedA)! > ranks.get(top)!);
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
