/**
 * Home and Search's "Load more" (launch Phase 6, increment 6; plan
 * docs/plans/PLAN_PHASE6_THE_LOOP.md §6): `GET /facts` pages by offset in
 * every mode those screens have, so
 *   - paging through newest, top, trending and discover (the Facts page's
 *     four tabs, Issue #1616) reaches every fact exactly once, even when
 *     facts tie on the sort key, and every page reports the same total;
 *   - several tags, comma-separated, list the facts carrying all of them, and
 *     the total describes that filter rather than its first tag alone;
 *   - an unknown tag among them lists nothing.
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
import { inArray, like } from "drizzle-orm";

import factsRouter from "../routes/facts.js";

const RUN = randomUUID().replace(/-/g, "").slice(0, 10);
const TOKEN = `tpage${RUN}`;
const factIds: number[] = [];
const tagNames = [`tpga${RUN}`, `tpgb${RUN}`];

function makeApp(): Express {
  const app = express();
  app.use(express.json());
  app.use(factsRouter);
  return app;
}

async function fact(): Promise<number> {
  const row = await insertLiveFact({ text: `{NAME} pages ${TOKEN} ${randomUUID()}`, enrichment: buildPlaceholderFactEnrichment() }, buildPlaceholderGag());
  factIds.push(row.id);
  return row.id;
}

async function tag(name: string, ids: number[]): Promise<void> {
  const [h] = await db.insert(hashtagsTable).values({ name }).returning({ id: hashtagsTable.id });
  await db.insert(factHashtagsTable).values(ids.map((factId) => ({ factId, hashtagId: h!.id })));
}

/** Every page of one list, read the way the screens read it. */
async function allPages(app: Express, query: Record<string, string>, limit: number): Promise<{ ids: number[]; totals: number[] }> {
  const ids: number[] = [];
  const totals: number[] = [];
  for (let offset = 0; offset < 50; offset += limit) {
    const res = await request(app).get("/facts").query({ ...query, limit, offset });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    totals.push(res.body.total);
    ids.push(...res.body.facts.map((f: { id: number }) => f.id));
    if (res.body.facts.length < limit) break;
  }
  return { ids, totals };
}

async function cleanup() {
  if (factIds.length) await db.delete(factsTable).where(inArray(factsTable.id, factIds));
  await db.delete(hashtagsTable).where(like(hashtagsTable.name, `tpg%${RUN}`));
}
// One suite, so the hooks below apply to this file alone: a shard runs many files in one process.
describe("feed paging", () => {
  // One process runs a whole shard, so a hook at file level would reach every file in it.
  describe("phase6.feedPaging", () => {
  before(cleanup);
  after(async () => { await cleanup(); });

  describe("Load more: paging by offset", () => {
    it("reaches every fact exactly once in newest, top, trending and discover, with ties on the sort key", async () => {
      const app = makeApp();
      for (let i = 0; i < 5; i++) await fact();
      // Every fact ties on creation time, on Wilson and on heat (so all are on
      // Hot Now), so only the id orders them.
      const at = new Date("2026-01-01T00:00:00Z");
      await db.update(factsTable).set({ createdAt: at, wilsonScore: 0.5, heat: 1, heatAt: at }).where(inArray(factsTable.id, factIds));
      for (const sort of ["newest", "top", "trending", "discover"]) {
        const { ids, totals } = await allPages(app, { search: TOKEN, sort, seed: "12345" }, 2);
        assert.deepEqual([...ids].sort((a, b) => a - b), [...factIds].sort((a, b) => a - b), `${sort}: every fact, each once`);
        assert.ok(totals.every((t) => t === 5), `${sort}: every page reports the whole list's total (${totals.join(",")})`);
      }
    });
  });

  describe("Home's tag filter, on the server", () => {
    it("several tags list the facts carrying all of them; one tag lists all of its own; an unknown tag lists nothing", async () => {
      const app = makeApp();
      const both = await fact();
      const onlyA = await fact();
      const onlyB = await fact();
      await tag(tagNames[0]!, [both, onlyA]);
      await tag(tagNames[1]!, [both, onlyB]);

      const all = await allPages(app, { hashtag: tagNames.join(","), sort: "newest" }, 1);
      assert.deepEqual(all.ids, [both]);
      assert.ok(all.totals.every((t) => t === 1), `the total is the filter's, not the first tag's (${all.totals.join(",")})`);

      const one = await allPages(app, { hashtag: tagNames[0]!, sort: "newest" }, 1);
      assert.deepEqual([...one.ids].sort((a, b) => a - b), [both, onlyA].sort((a, b) => a - b));
      assert.ok(one.totals.every((t) => t === 2));

      const unknown = await request(app).get("/facts").query({ hashtag: `${tagNames[0]},tpgnone${RUN}` });
      assert.equal(unknown.status, 200);
      assert.deepEqual([unknown.body.facts.length, unknown.body.total], [0, 0]);
    });
  });
  });
});
