/**
 * GET /admin/facts/:id — the detail payload the admin Facts editor opens a root
 * fact from. The editor's e2e check reads a stub, so this is the test that
 * the server still sends every field and the enrichment the editor renders.
 *
 * 401/403 auth coverage lives in routes.admin.auth.test.ts; the enrichment
 * edit/PATCH routes are in routes.adminFactsEnrichment.test.ts.
 */

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import type { Express } from "express";
import request from "supertest";

import { db } from "@workspace/db";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { factsTable, usersTable } from "@workspace/db/schema";
import { eq, like } from "drizzle-orm";
import type { FactEnrichment } from "@workspace/api-zod";

import adminRouter from "../routes/admin.js";
import { buildTestApp } from "./helpers/buildTestApp.js";

const USER_PREFIX = "tadminfacts-";
const TEXT_PREFIX = "t_adminfacts ";

const ENRICHMENT: FactEnrichment = {
  primaryArchetype: "superhuman_physical_feat",
  subtype: "force_scaled_action",
  modifiers: ["clear_causal_relationship"],
  visualLiteralness: "literal_dramatization",
  visualComplexity: "medium",
  overhypeFit: "strong",
  adultSuitability: "safe",
  adultSuitabilityNotes: "",
  suggestedHashtags: ["strength", "pushups", "earth"],
  taxonomyConfidence: 0.95,
  adminReviewNotes: "",
  culturalReferences: [],
  semanticEntities: [],
  characters: [],
};

const GAG = {
  version: 1,
  coreSceneOverride: "{NAME} bench-presses the Earth overhead in a stadium.",
  requiredVisualDetails: ["a glowing aura"],
  forbiddenVisualDetails: [], roleBindings: [], bubbles: [],
  compositionGuidance: [], styleAgnosticPromptAdditions: [], negativePromptAdditions: [],
};

let adminId: string;
let adminApp: Express;
let factId: number;
const text = `${TEXT_PREFIX}{NAME} bench-presses the Earth ${randomUUID()}`;

// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("routes.adminFacts", () => {
before(async () => {
  adminId = `${USER_PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({
    id: adminId, email: `${adminId}@test.local`, membershipTier: "registered", isAdmin: true,
  });
  adminApp = buildTestApp({ kind: "authenticated", userId: adminId }, adminRouter);
  const row = await insertLiveFact({
      text,
      canonicalText: "Alex bench-presses the Earth",
      splitTokenIndex: 2,
      upvotes: 11, downvotes: 3, score: 8, wilsonScore: 0.61,
      // Zero, as a fact with no comments truly has: since migration 0197
      // (launch Phase 9), facts.comment_count equals the visible comments, and
      // comments.phase9.test.ts re-runs 0197's recount over every fact, so a
      // stored count with no comments behind it is reset under it when the two
      // files share a shard.
      commentCount: 0, shareCount: 7,
      submittedById: adminId,
      enrichment: ENRICHMENT,
      enrichmentStatus: "ok",
    } as Omit<typeof factsTable.$inferInsert, "isActive">, GAG);
  factId = row.id;
});

after(async () => {
  if (factId) await db.delete(factsTable).where(eq(factsTable.id, factId));
  await db.delete(usersTable).where(like(usersTable.id, `${USER_PREFIX}%`));
});

describe("GET /admin/facts/:id — fact detail for the Facts editor", () => {
  it("returns every field the editor shows and the stored enrichment (no gag in it), and no variant fields", async () => {
    const res = await request(adminApp).get(`/api/admin/facts/${factId}`);
    assert.equal(res.status, 200);
    const body = res.body;

    assert.equal(body.id, factId);
    assert.equal(body.text, text);
    assert.equal(body.canonicalText, "Alex bench-presses the Earth");
    assert.equal(body.splitTokenIndex, 2);
    assert.equal(body.isActive, true);
    assert.equal(body.upvotes, 11);
    assert.equal(body.downvotes, 3);
    assert.equal(body.score, 8);
    assert.equal(body.wilsonScore, 0.61);
    assert.equal(body.commentCount, 0);
    assert.equal(body.shareCount, 7);
    assert.equal(body.submittedById, adminId);
    for (const retired of ["parentId", "useCase"]) assert.equal(retired in body, false, `${retired} is gone with variants`);
    assert.ok(body.createdAt && body.updatedAt, "created and updated dates are sent");

    assert.equal(body.enrichmentStatus, "ok");
    const enrichment = body.enrichment as FactEnrichment;
    assert.equal(enrichment.primaryArchetype, "superhuman_physical_feat");
    assert.deepEqual(enrichment.suggestedHashtags, ["strength", "pushups", "earth"]);
    // The gag is not part of the enrichment (fact_gags, migration 0139); the
    // Facts editor reads it from /admin/facts/:id/gags.
    assert.equal(enrichment.visualPromptStrategyOverride, undefined);
  });
});
});
