/**
 * AI Images, Phase 1 (plan docs/plans/PLAN_PHASE7_OVERHYPES.md §5, C6, Issue
 * #1346): the flag the screens read. (Its sibling, `namedInImage`, was retired
 * by PLAN_OVERHYPE_WHO.md: the name picker follows Who are we Overhyping?.)
 *
 *   - `canDrawAiImage` on the public fact detail is true exactly when the fact
 *     offers a gag a member can draw, and is answered to a signed-out reader.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import request from "supertest";

import { db, factsTable, factGagsTable, factGagExamplesTable, usersTable } from "@workspace/db";
import { imagePromptAttemptsTable } from "@workspace/db/schema";
import { giveExampleSet, giveReviewedDescription } from "./helpers/gagExampleSets.js";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import {
  EMPTY_VISUAL_STRATEGY_OVERRIDE, PLACEHOLDER_CORE_SCENE_OVERRIDE, buildPlaceholderFactEnrichment,
  type VisualPromptStrategyOverride,
} from "@workspace/api-zod";

import { buildTestApp } from "./helpers/buildTestApp.js";
import { withCast } from "./helpers/gagCast.js";
import memberPicturesRouter from "../routes/memberPictures.js";
import factsRouter from "../routes/facts.js";

const RUN = randomUUID().slice(0, 6);
const factIds: number[] = [];
const userIds: string[] = [];

const gag = (scene: string, bubbles: Array<{ type: "speech" | "thought"; text: string }> = []): VisualPromptStrategyOverride =>
  withCast({ ...EMPTY_VISUAL_STRATEGY_OVERRIDE, coreSceneOverride: scene, bubbles: bubbles.map((b) => ({ ...b, entity: "the subject" })) as never });

async function fact(content: VisualPromptStrategyOverride): Promise<number> {
  const f = await insertLiveFact({ text: `{NAME} signs ${RUN} ${randomUUID().slice(0, 6)}.`, enrichment: buildPlaceholderFactEnrichment() }, content);
  factIds.push(f.id);
  return f.id;
}

let member: string;
// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("phase7.aiImages.flags", () => {
before(async () => {
  member = `t-ohf-${RUN}`;
  userIds.push(member);
  await db.insert(usersTable).values({ id: member, email: `${member}@test.local`, membershipTier: "registered", emailVerifiedAt: new Date(), onboardingCompletedAt: new Date() });
});
after(async () => {
  await db.update(factsTable).set({ isActive: false }).where(inArray(factsTable.id, factIds));
  const gagIds = (await db.select({ id: factGagsTable.id }).from(factGagsTable).where(inArray(factGagsTable.factId, factIds))).map((r) => r.id);
  if (gagIds.length) await db.delete(factGagExamplesTable).where(inArray(factGagExamplesTable.gagId, gagIds));
  await db.delete(factGagsTable).where(inArray(factGagsTable.factId, factIds));
  await db.delete(imagePromptAttemptsTable).where(inArray(imagePromptAttemptsTable.factId, factIds));
  await db.delete(factsTable).where(inArray(factsTable.id, factIds));
  await db.delete(usersTable).where(inArray(usersTable.id, userIds));
});

describe("the public fact detail says whether the fact can be Overhyped", () => {
  it("true for a fact with a gag to draw, false for one with only the stand-in, to a signed-out reader", async () => {
    const drawable = await fact(gag("{NAME} signs to the crowd."));
    const standIn = await fact(gag(PLACEHOLDER_CORE_SCENE_OVERRIDE));
    const anon = buildTestApp({ kind: "unauthenticated" }, factsRouter);
    const a = await request(anon).get(`/api/facts/${drawable}`);
    assert.equal(a.status, 200, JSON.stringify(a.body));
    assert.equal(a.body.canDrawAiImage, true);
    const b = await request(anon).get(`/api/facts/${standIn}`);
    assert.equal(b.body.canDrawAiImage, false);
    assert.equal(a.body.credits, undefined, "no account data on the public detail");
  });
});

describe("the public fact detail carries each offered gag's example (Launch Phase 7, increment 3)", () => {
  it("one entry per offered gag with its male example, default first, to a signed-out reader; none for a draft or removed gag", async () => {
    const f = await insertLiveFact({ text: `{NAME} juggles ${RUN} ${randomUUID().slice(0, 6)}.`, enrichment: buildPlaceholderFactEnrichment() }, gag("{NAME} juggles comets."));
    factIds.push(f.id);
    const first = f.gags[0]!.id;
    const [second] = await db.insert(factGagsTable).values({ factId: f.id, slot: 2, approvedContent: gag("{NAME} juggles suns.") as never, approvedCarriedOver: true }).returning({ id: factGagsTable.id });
    // A draft-only gag: new content waiting for its first approval, with draft examples.
    const [third] = await db.insert(factGagsTable).values({ factId: f.id, slot: 3, pendingContent: gag("{NAME} juggles moons.") as never }).returning({ id: factGagsTable.id });
    const a = await giveExampleSet(f.id, first, {}, "approved");
    const b = await giveExampleSet(f.id, second!.id, {}, "approved");
    await giveExampleSet(f.id, third!.id, {}, "pending");
    const [published] = await db.select({ content: factGagsTable.approvedContent }).from(factGagsTable).where(eq(factGagsTable.id, first));
    await giveReviewedDescription(first, published!.content, db, "{NAME} juggles comets.");
    const anon = buildTestApp({ kind: "unauthenticated" }, factsRouter);
    const res = await request(anon).get(`/api/facts/${f.id}`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(
      res.body.aiImageExamples.map((e: { gagId: number; imageUrl: string }) => [e.gagId, e.imageUrl]),
      [[first, `/api/member-pictures/examples/${a.male}/image`], [second!.id, `/api/member-pictures/examples/${b.male}/image`]],
      "the default gag first, only the male example, and nothing for a gag with only draft examples",
    );
    assert.equal(res.body.aiImageExamples[0].description, "{NAME} juggles comets.", "the reviewed description, tokens unrendered");
    assert.equal(res.body.aiImageExamples[1].description, null, "null while the published content has no reviewed description");
    await db.update(factGagsTable).set({ removedAt: new Date() }).where(eq(factGagsTable.id, second!.id));
    const after = await request(anon).get(`/api/facts/${f.id}`);
    assert.deepEqual(after.body.aiImageExamples.map((e: { gagId: number }) => e.gagId), [first]);
  });

  it("an empty list for a fact whose gags have no examples", async () => {
    const id = await fact(gag("{NAME} signs a thing."));
    const res = await request(buildTestApp({ kind: "unauthenticated" }, factsRouter)).get(`/api/facts/${id}`);
    assert.deepEqual(res.body.aiImageExamples, []);
  });
});
});
