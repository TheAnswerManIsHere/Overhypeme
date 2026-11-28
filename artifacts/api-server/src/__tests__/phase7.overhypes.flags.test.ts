/**
 * Overhypes, Phase 1 (plan docs/plans/PLAN_PHASE7_OVERHYPES.md §4, §5, C5,
 * C6, Issue #1346): two flags the screens read.
 *
 *   - `namedInImage` on each of a fact's picture options is true exactly when
 *     one of the gag's speech or thought bubbles carries a personalisation
 *     token the grammar accepts (a name or pronoun token, or a conjugation
 *     pair); a token in the scene alone draws no text and does not count.
 *   - `canOverhype` on the public fact detail is true exactly when the fact
 *     offers a gag a member can draw, and is answered to a signed-out reader.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { inArray } from "drizzle-orm";
import request from "supertest";

import { db, factsTable, factGagsTable, usersTable } from "@workspace/db";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import {
  EMPTY_VISUAL_STRATEGY_OVERRIDE, PLACEHOLDER_CORE_SCENE_OVERRIDE, buildPlaceholderFactEnrichment,
  hasPersonalizationToken, type VisualPromptStrategyOverride,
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
before(async () => {
  member = `t-ohf-${RUN}`;
  userIds.push(member);
  await db.insert(usersTable).values({ id: member, email: `${member}@test.local`, membershipTier: "registered", emailVerifiedAt: new Date(), onboardingCompletedAt: new Date() });
});
after(async () => {
  await db.update(factsTable).set({ isActive: false }).where(inArray(factsTable.id, factIds));
  await db.delete(factGagsTable).where(inArray(factGagsTable.factId, factIds));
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
    assert.equal(a.body.canOverhype, true);
    const b = await request(anon).get(`/api/facts/${standIn}`);
    assert.equal(b.body.canOverhype, false);
    assert.equal(a.body.credits, undefined, "no account data on the public detail");
  });
});
