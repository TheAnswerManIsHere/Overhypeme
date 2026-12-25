/**
 * Global search, `GET /search` (plan docs/plans/PLAN_SEARCH_AND_FILTER.md §3–4,
 * increment 4):
 *   - the one matching rule: every word, any order, literal, a leading # ignored;
 *   - facts: a match where every word starts a word first, then Wilson, then id;
 *   - creators: shown pages only, a handle starting with the first word first;
 *   - tags: carried by a public fact only, a prefix first, then public fact count;
 *   - Overhypes: their fact's words, never the name in their saved caption;
 *   - one read for suggestions and results: a one-type page agrees with the
 *     grouped read, and `next` pages to the end;
 *   - the query, type and page are bounded; the answer is never cached.
 * Privacy across kinds, states and viewers is phase6.privacyRule.test.ts.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import express, { type Express } from "express";
import request from "supertest";

import { db } from "@workspace/db";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { buildPlaceholderFactEnrichment, buildPlaceholderGag } from "@workspace/api-zod";
import { factHashtagsTable, factsTable, hashtagsTable, overhypesTable, usersTable } from "@workspace/db/schema";
import { eq, inArray, like } from "drizzle-orm";

import searchRouter from "../routes/search.js";

const RUN = randomUUID().replace(/-/g, "").slice(0, 8);
const K = `tsgl${RUN}`;
const USER_PREFIX = "t-sgl-";
const factIds: number[] = [];

function makeApp(): Express {
  const app = express();
  app.use(express.json());
  app.use(searchRouter);
  return app;
}
const app = makeApp();

async function fact(text: string, wilsonScore = 0, isActive = true): Promise<number> {
  const row = await insertLiveFact({ text, enrichment: buildPlaceholderFactEnrichment() }, buildPlaceholderGag());
  factIds.push(row.id);
  await db.update(factsTable).set({ wilsonScore, isActive }).where(eq(factsTable.id, row.id));
  return row.id;
}

async function tag(name: string, ids: number[]): Promise<void> {
  const [h] = await db.insert(hashtagsTable).values({ name }).returning({ id: hashtagsTable.id });
  await db.insert(factHashtagsTable).values(ids.map((factId) => ({ factId, hashtagId: h!.id })));
}

async function member(handle: string, displayName: string, extra: Partial<typeof usersTable.$inferInsert> = {}): Promise<string> {
  const id = `${USER_PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({
    id, email: `${id}@test.local`, displayName, handle, pronouns: "they/them",
    membershipTier: "registered", emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(), ...extra,
  } as never);
  return id;
}

async function overhype(factId: number, ownerId: string, caption: string, isPublic = true): Promise<number> {
  const slug = `sg${randomUUID().replace(/-/g, "").slice(0, 10)}`;
  const [row] = await db.insert(overhypesTable).values({
    factId, createdById: ownerId, templateId: "legacy", renderedFactText: caption,
    imageUrl: `/api/overhypes/${slug}/image`, permalinkSlug: slug, isPublic,
  } as never).returning({ id: overhypesTable.id });
  return row!.id;
}

async function search(query: Record<string, string>) {
  return request(app).get("/search").query(query);
}

async function cleanup() {
  await db.delete(overhypesTable).where(like(overhypesTable.createdById, `${USER_PREFIX}%`));
  if (factIds.length) await db.delete(factsTable).where(inArray(factsTable.id, factIds));
  await db.delete(hashtagsTable).where(like(hashtagsTable.name, `%${RUN}`));
  await db.delete(usersTable).where(like(usersTable.id, `${USER_PREFIX}%`));
}

let midHigh: number, startLow: number, startHigh: number, pct: number, hidden: number, owner: string;
// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("searchGlobal", () => {
before(async () => {
  await cleanup();
  // "lift" mid-word in "uplifts" with the best Wilson; at a word start in the other two.
  midHigh = await fact(`{NAME} uplifts ${K} the sky`, 0.9);
  startLow = await fact(`{NAME} lifts ${K} a truck`, 0.1);
  startHigh = await fact(`{NAME} lifts ${K} a bus`, 0.5);
  pct = await fact(`{NAME} gives 110% ${K} effort`, 0.2);
  hidden = await fact(`{NAME} lifts ${K} in secret`, 0.95, false);
  await tag(`gl${RUN}`, [startLow, startHigh, pct]);
  await tag(`xgl${RUN}`, [midHigh]);
  await tag(`hidgl${RUN}`, [hidden]);
  owner = await member(`gl${RUN}a`, `Ann ${K}`);
  await member(`zz${RUN}`, `gl${RUN} Fan`);
  await member(`gl${RUN}s`, `Suspended ${K}`, { suspendedAt: new Date() });
  await member(`gl${RUN}i`, `Inactive ${K}`, { isActive: false });
});
after(async () => { await cleanup(); });

describe("global search", () => {
  it("bounds the query, the type and the page, and is never cached", async () => {
    assert.equal((await request(app).get("/search")).status, 400, "no query");
    assert.equal((await search({ q: "x".repeat(101) })).status, 400, "over 100 characters");
    assert.equal((await search({ q: "x".repeat(100) })).status, 200, "100 characters");
    assert.equal((await search({ q: K, type: "comments" })).status, 400, "comments are not a type");
    assert.equal((await search({ q: K, limit: "25" })).status, 400);
    assert.equal((await search({ q: K, limit: "0" })).status, 400);
    assert.equal((await search({ q: K, offset: "-1" })).status, 400);
    assert.equal((await search({ q: K, offset: "1000000000" })).status, 400, "ten digits");
    // A type pages to its end: no depth stops a page the server itself advertised (round 1, F1).
    for (const offset of ["2001", "2016", "999999999"]) {
      const deep = await search({ q: K, type: "facts", offset });
      assert.equal(deep.status, 200, `offset ${offset}`);
      assert.equal(deep.body.groups.facts.next, null);
    }
    const ok = await search({ q: K });
    assert.match(String(ok.headers["cache-control"]), /no-store/);
    assert.deepEqual(Object.keys(ok.body.groups).sort(), ["ai-images", "creators", "facts", "overhypes", "tags"]);
  });

  it("matches nothing for a query with no words", async () => {
    for (const q of ["", "   ", "#", "## #"]) {
      const res = await search({ q });
      assert.equal(res.status, 200);
      for (const g of Object.values(res.body.groups) as Array<{ total: number }>) assert.equal(g.total, 0, `"${q}"`);
    }
  });

  it("orders facts by a word-start match, then Wilson; hides a fact that is not public", async () => {
    const res = await search({ q: `lift ${K}`, type: "facts" });
    assert.deepEqual(res.body.groups.facts.items.map((f: { id: number }) => f.id), [startHigh, startLow, midHigh]);
    assert.equal(res.body.groups.facts.total, 3);
    assert.ok(!res.body.groups.facts.items.some((f: { id: number }) => f.id === hidden));
  });

  it("applies the one matching rule: any order, literal, # ignored, names never matched", async () => {
    const ids = async (q: string) => (await search({ q, type: "facts" })).body.groups.facts.items.map((f: { id: number }) => f.id);
    assert.deepEqual(await ids(`truck ${K} lifts`), [startLow]);
    assert.deepEqual(await ids(`${K} 110%`), [pct]);
    assert.deepEqual(await ids(`${K} %`), [pct], "% is a plain character");
    const num = (x: number[]) => [...x].sort((a, b) => a - b);
    assert.deepEqual(num(await ids(`${K} #hidgl${RUN}`)), [], "a tag on a hidden fact finds nothing");
    assert.deepEqual(num(await ids(`${K} #xgl${RUN}`)), [midHigh], "a tag name, its # dropped");
    assert.deepEqual(num(await ids(`${K} #gl${RUN}`)), num([startLow, startHigh, pct, midHigh]), "contained in a tag name, as everywhere");
    assert.deepEqual(await ids(`${K} NAME`), [], "a token's spelling is not a word");
  });

  it("finds creators by handle or name, shown pages only, a handle prefix first", async () => {
    const res = await search({ q: `gl${RUN}`, type: "creators" });
    const handles = res.body.groups.creators.items.map((c: { handle: string }) => c.handle);
    assert.deepEqual(handles, [`gl${RUN}a`, `zz${RUN}`], "prefix match first; a suspended or inactive account never");
    const byName = await search({ q: `ann ${K}`, type: "creators" });
    assert.deepEqual(byName.body.groups.creators.items.map((c: { handle: string }) => c.handle), [`gl${RUN}a`]);
  });

  it("finds tags only on public facts, a prefix first, then public fact count", async () => {
    const res = await search({ q: `gl${RUN}`, type: "tags" });
    assert.deepEqual(res.body.groups.tags.items, [
      { name: `gl${RUN}`, factCount: 3 },
      { name: `xgl${RUN}`, factCount: 1 },
    ], "the tag on the hidden fact is not found");
  });

  it("finds a public Overhype by its fact's words, never by the name in its caption", async () => {
    const pub = await overhype(startLow, owner, `Zelda lifts ${K} a truck`);
    await overhype(startLow, owner, `Zelda lifts ${K} a truck`, false);
    const byFact = await search({ q: `truck ${K}`, type: "overhypes" });
    assert.deepEqual(byFact.body.groups.overhypes.items.map((m: { id: number }) => m.id), [pub], "public only");
    const byName = await search({ q: `Zelda ${K}`, type: "overhypes" });
    assert.equal(byName.body.groups.overhypes.total, 0, "the caption's name is not matched");
  });

  it("pages one type to the end, and a one-type page agrees with the grouped read", async () => {
    const all = await search({ q: `${K}`, limit: "2" });
    const facts = all.body.groups.facts;
    assert.equal(facts.items.length, 2);
    assert.equal(facts.next, 2);
    const seen: number[] = [];
    let offset: number | null = 0;
    while (offset !== null) {
      const page = await search({ q: `${K}`, type: "facts", limit: "2", offset: String(offset) });
      assert.deepEqual(Object.keys(page.body.groups), ["facts"]);
      seen.push(...page.body.groups.facts.items.map((f: { id: number }) => f.id));
      offset = page.body.groups.facts.next;
    }
    assert.equal(seen.length, facts.total);
    const past = await search({ q: `${K}`, type: "facts", offset: String(facts.total + 5) });
    assert.deepEqual([past.body.groups.facts.items.length, past.body.groups.facts.total, past.body.groups.facts.next], [0, facts.total, null], "a page past the end still says the total");
    assert.equal(new Set(seen).size, seen.length, "no fact twice");
    assert.deepEqual(seen.slice(0, 2), facts.items.map((f: { id: number }) => f.id), "the suggestion rows are the results' first rows");
  });
});
});
