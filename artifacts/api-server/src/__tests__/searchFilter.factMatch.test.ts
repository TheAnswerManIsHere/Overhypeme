/**
 * The one matching rule for search and every list filter, on `GET /facts`
 * (plan docs/plans/PLAN_SEARCH_AND_FILTER.md §3):
 *   - every word of the query must appear, in any order, in the fact's words
 *     or its tag names; an item missing any word is excluded, a ninth word
 *     included;
 *   - a fact's words are what any reader sees: both forms of a conjugation
 *     pair match, while a token's spelling and any inserted name do not;
 *   - the query is literal: % and _ are plain characters;
 *   - a leading # on a word is ignored;
 *   - the filter combines with tags and keeps the list's order and total.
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
const K = `tsfm${RUN}`;
const factIds: number[] = [];

function makeApp(): Express {
  const app = express();
  app.use(express.json());
  app.use(factsRouter);
  return app;
}

async function fact(text: string): Promise<number> {
  const row = await insertLiveFact({ text, enrichment: buildPlaceholderFactEnrichment() }, buildPlaceholderGag());
  factIds.push(row.id);
  return row.id;
}

async function tag(name: string, ids: number[]): Promise<void> {
  const [h] = await db.insert(hashtagsTable).values({ name }).returning({ id: hashtagsTable.id });
  await db.insert(factHashtagsTable).values(ids.map((factId) => ({ factId, hashtagId: h!.id })));
}

async function ids(app: Express, query: Record<string, string>): Promise<number[]> {
  const res = await request(app).get("/facts").query({ sort: "newest", limit: 50, ...query });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.total, res.body.facts.length, "the total describes the filtered list");
  return res.body.facts.map((f: { id: number }) => f.id).sort((a: number, b: number) => a - b);
}

async function cleanup() {
  if (factIds.length) await db.delete(factsTable).where(inArray(factsTable.id, factIds));
  await db.delete(hashtagsTable).where(like(hashtagsTable.name, `tsfm%${RUN}`));
}

let moon: number, pair: number, pct: number, under: number, tagged: number;
// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("searchFilter.factMatch", () => {
before(async () => {
  await cleanup();
  moon = await fact(`{NAME} lifts the moon ${K} with {POSS} pinky`);
  pair = await fact(`{Subj} {flies|fly} past ${K} jets`);
  pct = await fact(`{NAME} gives 110% ${K} effort`);
  under = await fact(`{NAME} reads snake_case ${K}`);
  tagged = await fact(`{NAME} wins ${K} again`);
  await tag(`tsfmninja${RUN}`, [tagged]);
});
after(async () => { await cleanup(); });

describe("the matching rule on the fact list", () => {
  it("needs every word, in any order", async () => {
    const app = makeApp();
    assert.deepEqual(await ids(app, { search: `moon ${K} lifts` }), [moon]);
    assert.deepEqual(await ids(app, { search: `${K} lifts nothere` }), [], "an item missing any word is excluded");
  });

  it("counts a ninth word", async () => {
    const app = makeApp();
    const eight = `${K} lifts the moon with pinky ${K} lifts`;
    assert.deepEqual(await ids(app, { search: eight }), [moon]);
    assert.deepEqual(await ids(app, { search: `${eight} absentword` }), [], "the ninth word excludes the fact");
  });

  it("matches both forms of a conjugation pair", async () => {
    const app = makeApp();
    assert.deepEqual(await ids(app, { search: `${K} flies` }), [pair]);
    assert.deepEqual(await ids(app, { search: `${K} fly jets` }), [pair]);
  });

  it("never matches a token's spelling or a name", async () => {
    const app = makeApp();
    for (const w of ["NAME", "POSS", "Subj", "{", "|", "Alex"]) {
      assert.deepEqual(await ids(app, { search: `${K} ${w}` }), [], `"${w}" is not a word of any fact`);
    }
  });

  it("is literal: % and _ are plain characters", async () => {
    const app = makeApp();
    assert.deepEqual(await ids(app, { search: `${K} 110%` }), [pct]);
    assert.deepEqual(await ids(app, { search: `${K} %` }), [pct], "% matches only a fact containing %");
    assert.deepEqual(await ids(app, { search: `${K} snake_case` }), [under]);
    assert.deepEqual(await ids(app, { search: `${K} _` }), [under], "_ matches only a fact containing _");
  });

  it("matches a tag name, with or without its #", async () => {
    const app = makeApp();
    assert.deepEqual(await ids(app, { search: `${K} tsfmninja${RUN}` }), [tagged]);
    assert.deepEqual(await ids(app, { search: `${K} #tsfmninja${RUN}` }), [tagged]);
  });

  it("combines with the tag filter", async () => {
    const app = makeApp();
    assert.deepEqual(await ids(app, { search: K, hashtag: `tsfmninja${RUN}` }), [tagged]);
    assert.deepEqual(await ids(app, { search: `${K} moon`, hashtag: `tsfmninja${RUN}` }), []);
  });

  it("refuses a search longer than the bound", async () => {
    const res = await request(makeApp()).get("/facts").query({ search: "x".repeat(101) });
    assert.equal(res.status, 400);
  });
});
});
