/**
 * The fact preview card (launch Phase 6, increment 2; plan
 * docs/plans/PLAN_PHASE6_THE_LOOP.md, Proposed Design 2): GET /og/facts/:id,
 * which the worker serves crawlers for /facts/:id. A link naming its
 * recipient gets the fact rendered for them, no-store; a nameless card is
 * public; the picture is the default gag's approved example; an inactive or
 * missing fact gets the generic not-found card.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import request from "supertest";
import { inArray, eq } from "drizzle-orm";
import { db } from "@workspace/db";
import { factsTable, factGagsTable, imagePromptAttemptsTable, factGagExamplesTable } from "@workspace/db/schema";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { EMPTY_VISUAL_STRATEGY_OVERRIDE, buildPlaceholderFactEnrichment } from "@workspace/api-zod";
import ogRouter from "../routes/og.js";
import { withCast } from "./helpers/gagCast.js";
import { giveExampleSet } from "./helpers/gagExampleSets.js";

const RUN = randomUUID().slice(0, 8);
const factIds: number[] = [];
const app = express().use(ogRouter);
const scene = (text: string) => withCast({ ...EMPTY_VISUAL_STRATEGY_OVERRIDE, coreSceneOverride: text });

async function fact(text: string, opts: { examples?: boolean } = {}): Promise<{ id: number; maleAttempt: number | null }> {
  const content = scene("{NAME} lifts a mountain.");
  const f = await insertLiveFact({ text: `${text} ${RUN}`, canonicalText: `Someone ${RUN}`, enrichment: buildPlaceholderFactEnrichment() }, content);
  factIds.push(f.id);
  if (!opts.examples) return { id: f.id, maleAttempt: null };
  const set = await giveExampleSet(f.id, f.gags[0]!.id, content, "approved");
  return { id: f.id, maleAttempt: set.male };
}

const meta = (html: string, prop: string) => html.match(new RegExp(`<meta property="${prop}" content="([^"]*)"`))?.[1] ?? null;

let savedBase: string | undefined;
before(() => { savedBase = process.env.SITE_BASE_URL; process.env.SITE_BASE_URL = "https://overhype.me"; });
after(async () => {
  if (savedBase === undefined) delete process.env.SITE_BASE_URL; else process.env.SITE_BASE_URL = savedBase;
  if (!factIds.length) return;
  const gagIds = (await db.select({ id: factGagsTable.id }).from(factGagsTable).where(inArray(factGagsTable.factId, factIds))).map((g) => g.id);
  if (gagIds.length) await db.delete(factGagExamplesTable).where(inArray(factGagExamplesTable.gagId, gagIds));
  await db.update(factsTable).set({ isActive: false }).where(inArray(factsTable.id, factIds));
  await db.delete(imagePromptAttemptsTable).where(inArray(imagePromptAttemptsTable.factId, factIds));
});

describe("GET /og/facts/:id", () => {
  it("renders the fact for the recipient the link names, and says so in the card", async () => {
    const { id } = await fact("{NAME} once outran {POSS} own shadow.");
    const res = await request(app).get(`/og/facts/${id}?displayName=Raena&pronouns=she%2Fher`);
    assert.equal(res.status, 200);
    assert.match(meta(res.text, "og:title")!, /^Raena once outran her own shadow\./);
    assert.equal(meta(res.text, "og:url"), `https://overhype.me/facts/${id}?displayName=Raena&amp;pronouns=she%2Fher`);
    assert.equal(res.headers["cache-control"], "no-store");
    assert.equal(res.headers["x-origin-cache-control"], undefined);
  });

  it("two names make two different cards, neither cacheable", async () => {
    const { id } = await fact("{NAME} once outran {POSS} own shadow.");
    const [a, b] = await Promise.all([
      request(app).get(`/og/facts/${id}?displayName=Sam&pronouns=he%2Fhim`),
      request(app).get(`/og/facts/${id}?displayName=Ana&pronouns=she%2Fher`),
    ]);
    assert.match(meta(a.text, "og:title")!, /^Sam once outran his own shadow/);
    assert.match(meta(b.text, "og:title")!, /^Ana once outran her own shadow/);
    for (const r of [a, b]) assert.equal(r.headers["x-origin-cache-control"], undefined);
  });

  it("escapes what the link carries, and ignores a name the name rule refuses", async () => {
    const { id } = await fact("{NAME} once outran {POSS} own shadow.");
    const hostile = await request(app).get(`/og/facts/${id}?displayName=${encodeURIComponent('<ScRiPt>alert(1)</ScRiPt>')}&pronouns=${encodeURIComponent('"><b>')}`);
    assert.equal(hostile.status, 200);
    assert.doesNotMatch(hostile.text, /<script\b|"><b>/i);
    // The refused name leaves a nameless, public card.
    assert.match(hostile.headers["x-origin-cache-control"] ?? "", /^public/);
    const quoted = await request(app).get(`/og/facts/${id}?displayName=O%27Brien&pronouns=${encodeURIComponent('x"/><b')}`);
    assert.doesNotMatch(quoted.text, /"\/><b/);
    assert.match(meta(quoted.text, "og:title")!, /^O&#39;Brien once outran|^O&#x27;Brien once outran/);
  });

  it("a nameless card is public, and shows the default gag's example at its shape", async () => {
    const { id, maleAttempt } = await fact("{NAME} once outran {POSS} own shadow.", { examples: true });
    await db.update(imagePromptAttemptsTable).set({ requestSettings: { aspectRatio: "landscape" } as never }).where(eq(imagePromptAttemptsTable.id, maleAttempt!));
    const res = await request(app).get(`/og/facts/${id}`);
    assert.equal(res.status, 200);
    assert.match(res.headers["x-origin-cache-control"] ?? "", /^public/);
    assert.equal(meta(res.text, "og:image"), `https://overhype.me/api/member-pictures/examples/${maleAttempt}/image`);
    assert.equal(meta(res.text, "og:image:width"), "1920");
    assert.equal(meta(res.text, "og:image:height"), "1080");
  });

  it("a fact with no example falls back to the site card", async () => {
    const { id } = await fact("{NAME} once outran {POSS} own shadow.");
    const res = await request(app).get(`/og/facts/${id}`);
    assert.equal(meta(res.text, "og:image"), "https://overhype.me/og-default.png");
  });

  it("an inactive, missing or malformed fact gets the generic not-found card, no-store", async () => {
    const { id } = await fact("{NAME} once outran {POSS} own shadow.");
    await db.update(factsTable).set({ isActive: false }).where(eq(factsTable.id, id));
    for (const path of [`/og/facts/${id}?displayName=Sam`, "/og/facts/999999999", "/og/facts/abc"]) {
      const res = await request(app).get(path);
      assert.equal(res.status, 404, path);
      assert.equal(res.headers["cache-control"], "no-store", path);
      assert.equal(meta(res.text, "og:title"), "Not found · overhype.me", path);
    }
  });
});
