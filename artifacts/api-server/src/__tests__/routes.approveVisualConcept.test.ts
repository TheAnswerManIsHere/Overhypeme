/**
 * Integration tests for the Step-2 (Visual Concept) transition endpoints:
 *   POST /admin/reviews/:id/approve-visual-concept
 *   POST /admin/reviews/:id/back-to-visual-concept
 *
 * Covers the gag gate's distinct 409 codes, the stale-but-saved allowance, the
 * atomic compare-and-set (concurrent approvals → exactly one advances), and the
 * Step-3 → Step-2 bounce, which keeps existing renders for reuse. Arriving at
 * Test Renders draws nothing (Issue #1282, plan PLAN_RENDERS_MANUAL.md): no
 * render attempt is created and no job queued, so every render there is one an
 * admin asks for. Seeds under the `t_avc_` user prefix.
 */

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import express, { type Express } from "express";
import request from "supertest";

import { db } from "@workspace/db";
import { usersTable, factsTable, factGagsTable, pendingReviewsTable, asyncJobsTable, imagePromptAttemptsTable } from "@workspace/db/schema";
import { and, eq, gte, inArray, like } from "drizzle-orm";
import {
  type FactEnrichment,
  EMPTY_VISUAL_STRATEGY_OVERRIDE,
} from "@workspace/api-zod";

import reviewsRouter from "../routes/reviews.js";
import { runVisualConceptsJob, type VisualConceptsJobDeps } from "../lib/visualConceptJobs.js";
import { authMiddleware } from "../middlewares/authMiddleware.js";
import { waitForLockWaiters } from "./helpers/lockWaiters.js";
import { rejectWhileRequestWaitsOn } from "./helpers/rejectMidRequest.js";
import { createSession, type SessionData } from "../lib/auth.js";

const USER_PREFIX = "t_avc_";
const TEST_FILE_START = new Date();

/** A valid enrichment carrying a saved, enabled, non-empty Visual Concept. */
function enrichmentWithConcept(coreScene: string | null): FactEnrichment {
  return {
    primaryArchetype: "superhuman_physical_feat",
    subtype: "force_scaled_action",
    modifiers: [],
    visualLiteralness: "literal_dramatization",
    visualComplexity: "medium",
    overhypeFit: "strong",
    adultSuitability: "safe",
    adultSuitabilityNotes: "",
    suggestedHashtags: ["strength", "legendary", "earth"],
    taxonomyConfidence: 0.95,
    adminReviewNotes: "",
    culturalReferences: [],
    semanticEntities: [],
    characters: [],
  } as FactEnrichment;
}

/** A gag's content (fact_gags, migration 0139). */
function gag(coreScene: string, extra: Record<string, unknown> = {}) {
  return { ...EMPTY_VISUAL_STRATEGY_OVERRIDE, coreSceneOverride: coreScene, ...extra };
}

const insertedFactIds: number[] = [];

function makeApp(): Express {
  const app = express();
  app.use(express.json());
  app.use(authMiddleware);
  app.use(reviewsRouter);
  return app;
}

async function createUser(opts: { isAdmin?: boolean } = {}): Promise<string> {
  const id = `${USER_PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({
    id,
    email: `${id}@test.local`,
    isAdmin: opts.isAdmin ?? false,
    membershipTier: opts.isAdmin ? "legendary" : "registered",
    emailVerifiedAt: new Date(), onboardingCompletedAt: new Date(),
  });
  return id;
}

async function bearer(userId: string, isAdmin: boolean): Promise<string> {
  const sessionData: SessionData = {
    user: { id: userId, membershipTier: isAdmin ? "legendary" : "registered" } as unknown as SessionData["user"],
    access_token: "test-token",
    isAdmin,
  };
  return createSession(sessionData, userId);
}

async function seedReview(opts: {
  submittedById: string;
  stage: string;
  enrichment?: unknown;
  /** The staging fact's saved gag (pending content); null for none. */
  gag?: Record<string, unknown> | null;
  visualConceptStatus?: "pending" | "ok" | "failed" | null;
  withStaging?: boolean;
}): Promise<{ reviewId: number; stagingFactId: number | null }> {
  let stagingFactId: number | null = null;
  if (opts.withStaging !== false) {
    const [fact] = await db
      .insert(factsTable)
      .values({
        text: "{NAME} bench-presses the Earth.",
        submittedById: opts.submittedById,
        isActive: false,
        enrichment: (opts.enrichment ?? enrichmentWithConcept("A hero hoists the planet overhead.")) as FactEnrichment,
        visualConceptStatus: opts.visualConceptStatus ?? null,
      })
      .returning({ id: factsTable.id });
    stagingFactId = fact!.id;
    insertedFactIds.push(stagingFactId);
    const content = opts.gag === undefined ? gag("A hero hoists the planet overhead.") : opts.gag;
    if (content) await db.insert(factGagsTable).values({ factId: stagingFactId, slot: 1, pendingContent: content });
  }
  const [review] = await db
    .insert(pendingReviewsTable)
    .values({
      submittedText: "{NAME} bench-presses the Earth.",
      submittedById: opts.submittedById,
      matchingSimilarity: 0,
      status: "pending",
      workflowStage: opts.stage as never,
      stagingFactId,
    })
    .returning({ id: pendingReviewsTable.id });
  return { reviewId: review!.id, stagingFactId };
}

async function seedReviewRenderAttempt(reviewId: number, factId: number): Promise<number> {
  const [attempt] = await db
    .insert(imagePromptAttemptsTable)
    .values({
      factId,
      userId: null,
      renderJobId: randomUUID(),
      requestId: `test-avc-render:${reviewId}:${randomUUID()}`,
      generationMode: "t2i",
      subjectRenderMode: "t2i_fallback",
      targetEngine: "nano_banana_2",
      sourceImageAnalysis: {
        subjectKind: "none",
        confidence: "high",
        hasUsableHumanFace: false,
        hasUsableSubject: false,
        subjectCount: 0,
        subjectDescription: "test",
        suggestedRenderMode: "t2i_fallback",
        warnings: [],
        classificationMethod: "manual_user_choice",
        analyzerVersion: "test",
      },
      identityPolicy: { mode: "none" },
      renderControls: {
        aspectRatio: "portrait",
        contentMode: "sfw",
        fallbackSubjectGender: "neutral",
        mirrorToLegacyStorage: false,
        reviewAudit: { reviewId, adminUserId: adminId },
      },
      factEnrichmentSnapshot: { ...enrichmentWithConcept("A prior concept."), visualPromptStrategyOverride: gag("A prior concept.") },
      renderedFactText: "Alex Franklin bench-presses the Earth.",
      archetypeStrategyVersion: "v2",
      generatedImageObjectPath: "review-renders/test.png",
      reviewId,
      reviewRenderScenarioKey: "generic_t2i",
      reviewRenderInputHash: "old-input-hash",
      reviewRenderBatchId: `old-batch-${randomUUID()}`,
    })
    .returning({ id: imagePromptAttemptsTable.id });
  return attempt!.id;
}

/** Render attempts on a fact: a render that started by itself would show here. */
async function attemptsOn(factId: number): Promise<number> {
  return (await db.select({ id: imagePromptAttemptsTable.id }).from(imagePromptAttemptsTable).where(eq(imagePromptAttemptsTable.factId, factId))).length;
}

/** Jobs queued since this file started whose payload names the review (any queue). */
async function jobsNaming(reviewId: number): Promise<string[]> {
  const rows = await db.select({ queue: asyncJobsTable.queue, payload: asyncJobsTable.payload }).from(asyncJobsTable).where(gte(asyncJobsTable.createdAt, TEST_FILE_START));
  return rows.filter((r) => (r.payload as { reviewId?: number } | null)?.reviewId === reviewId).map((r) => r.queue);
}

let adminId: string;
let plainId: string;
let adminSid: string;
let plainSid: string;

async function cleanup() {
  const users = await db.select({ id: usersTable.id }).from(usersTable).where(like(usersTable.id, `${USER_PREFIX}%`));
  for (const u of users) {
    await db.delete(pendingReviewsTable).where(eq(pendingReviewsTable.submittedById, u.id));
    await db.delete(factsTable).where(eq(factsTable.submittedById, u.id));
  }
  await db.delete(usersTable).where(like(usersTable.id, `${USER_PREFIX}%`));
  insertedFactIds.length = 0;
}

// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("routes.approveVisualConcept", () => {
before(async () => {
  await cleanup();
  adminId = await createUser({ isAdmin: true });
  plainId = await createUser({ isAdmin: false });
  adminSid = await bearer(adminId, true);
  plainSid = await bearer(plainId, false);
});

after(async () => {
  await cleanup();
});

describe("POST /admin/reviews/:id/approve-visual-concept — preconditions", () => {
  it("403 for a non-admin", async () => {
    const { reviewId } = await seedReview({ submittedById: adminId, stage: "gags", visualConceptStatus: "ok" });
    const res = await request(makeApp()).post(`/admin/reviews/${reviewId}/approve-visual-concept`).set("authorization", `Bearer ${plainSid}`).send({});
    assert.equal(res.status, 403);
  });

  it("409 REVIEW_MOVED from the wrong stage (Test Renders)", async () => {
    const { reviewId } = await seedReview({ submittedById: adminId, stage: "test_renders", visualConceptStatus: "ok" });
    const res = await request(makeApp()).post(`/admin/reviews/${reviewId}/approve-visual-concept`).set("authorization", `Bearer ${adminSid}`).send({});
    assert.equal(res.status, 409);
    assert.equal(res.body.code, "REVIEW_MOVED");
  });

  it("succeeds with a saved gag", async () => {
    const { reviewId } = await seedReview({
      submittedById: adminId, stage: "gags", visualConceptStatus: "ok",
      gag: gag("A hero hoists the planet overhead."),
    });
    const res = await request(makeApp()).post(`/admin/reviews/${reviewId}/approve-visual-concept`).set("authorization", `Bearer ${adminSid}`).send({});
    assert.equal(res.status, 200);
  });

  it("409 CONCEPT_MISSING when no gag is saved", async () => {
    const { reviewId } = await seedReview({ submittedById: adminId, stage: "gags", visualConceptStatus: "ok", gag: null });
    const res = await request(makeApp()).post(`/admin/reviews/${reviewId}/approve-visual-concept`).set("authorization", `Bearer ${adminSid}`).send({});
    assert.equal(res.status, 409);
    assert.equal(res.body.code, "CONCEPT_MISSING");
  });

  it("409 IDEAS_PENDING while visual ideas are still generating", async () => {
    const { reviewId } = await seedReview({ submittedById: adminId, stage: "gags", visualConceptStatus: "pending" });
    const res = await request(makeApp()).post(`/admin/reviews/${reviewId}/approve-visual-concept`).set("authorization", `Bearer ${adminSid}`).send({});
    assert.equal(res.status, 409);
    assert.equal(res.body.code, "IDEAS_PENDING");
  });

  it("409 IDEAS_NOT_GENERATED when ideas failed / never ran", async () => {
    const failed = await seedReview({ submittedById: adminId, stage: "gags", visualConceptStatus: "failed" });
    const r1 = await request(makeApp()).post(`/admin/reviews/${failed.reviewId}/approve-visual-concept`).set("authorization", `Bearer ${adminSid}`).send({});
    assert.equal(r1.status, 409);
    assert.equal(r1.body.code, "IDEAS_NOT_GENERATED");

    const never = await seedReview({ submittedById: adminId, stage: "gags", visualConceptStatus: null });
    const r2 = await request(makeApp()).post(`/admin/reviews/${never.reviewId}/approve-visual-concept`).set("authorization", `Bearer ${adminSid}`).send({});
    assert.equal(r2.status, 409);
    assert.equal(r2.body.code, "IDEAS_NOT_GENERATED");
  });
});

describe("POST /admin/reviews/:id/approve-visual-concept — happy path + concurrency", () => {
  it("advances to Test Renders and draws nothing: no render, no job (Issue #1282)", async () => {
    const { reviewId, stagingFactId } = await seedReview({ submittedById: adminId, stage: "gags", visualConceptStatus: "ok" });
    assert.ok(stagingFactId);
    const res = await request(makeApp()).post(`/admin/reviews/${reviewId}/approve-visual-concept`).set("authorization", `Bearer ${adminSid}`).send({});
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.workflowStage, "test_renders");
    assert.equal("renderPrepareJobId" in res.body, false, "no render job to report");

    const [row] = await db.select({ stage: pendingReviewsTable.workflowStage }).from(pendingReviewsTable).where(eq(pendingReviewsTable.id, reviewId));
    assert.equal(row!.stage, "test_renders");

    assert.equal(await attemptsOn(stagingFactId), 0, "arriving at Test Renders starts no render");
    assert.deepEqual(await jobsNaming(reviewId), [], "and queues no job");
  });

  it("stale-but-saved concept still advances (visualConcepts.current false is allowed)", async () => {
    // A saved concept + ok ideas is enough; staleness of the AI cards never blocks.
    const { reviewId } = await seedReview({ submittedById: adminId, stage: "gags", visualConceptStatus: "ok" });
    const res = await request(makeApp()).post(`/admin/reviews/${reviewId}/approve-visual-concept`).set("authorization", `Bearer ${adminSid}`).send({});
    assert.equal(res.status, 200);
    assert.equal(res.body.workflowStage, "test_renders");
  });

  it("approves with 200 (Test Renders) after a Concept or bubble save leaves the stored ideas stale (GET reads current false)", async () => {
    const generate: VisualConceptsJobDeps["generate"] = async () => ({
      candidates: [1, 2, 3].map((n) => ({
        title: `Concept ${n}`, whyItWorks: "It lands.", sceneDescription: `{NAME} lifts the planet, variant ${n}.`,
        tokenValid: true, bubbles: [],
      })),
      provenance: {
        engineId: "openai-visual-planner", model: "gpt-5.5", reasoningEffort: "high",
        timeoutMs: 180_000, promptVersion: 1, fallbackReason: null,
      },
    });
    const saved = (partial: Record<string, unknown>) =>
      gag("A hero hoists the planet overhead.", { bubbles: [{ type: "speech", entity: "subject", text: "Heavy." }], ...partial });
    const edits: Array<[string, Record<string, unknown>]> = [
      ["Concept", { coreSceneOverride: "A hero hoists the planet over a crowded stadium." }],
      ["bubble", { bubbles: [{ type: "speech", entity: "subject", text: "Still got it." }] }],
    ];
    for (const [what, edit] of edits) {
      const { reviewId, stagingFactId } = await seedReview({
        submittedById: adminId, stage: "gags", gag: saved({}),
      });
      assert.ok(stagingFactId);
      // The review owns the fact's ideas, as every enqueue path claims it (migration 0140).
      await db.update(factsTable).set({ visualConceptOwner: `review:${reviewId}` }).where(eq(factsTable.id, stagingFactId));
      await runVisualConceptsJob({ reviewId, factId: stagingFactId }, { generate });

      const fresh = await request(makeApp()).get(`/admin/reviews/${reviewId}`).set("authorization", `Bearer ${adminSid}`);
      assert.equal(fresh.status, 200);
      assert.equal(fresh.body.visualConcepts.status, "ok");
      assert.equal(fresh.body.visualConcepts.current, true, `${what}: ideas current before the save`);

      // The save: the staging fact's gag changes (Concept / bubble only).
      await db.update(factGagsTable).set({ pendingContent: saved(edit) }).where(eq(factGagsTable.factId, stagingFactId));
      const stale = await request(makeApp()).get(`/admin/reviews/${reviewId}`).set("authorization", `Bearer ${adminSid}`);
      assert.equal(stale.body.visualConcepts.current, false, `${what}: ideas read stale after the save`);

      const res = await request(makeApp()).post(`/admin/reviews/${reviewId}/approve-visual-concept`).set("authorization", `Bearer ${adminSid}`).send({});
      assert.equal(res.status, 200, `${what}: ${JSON.stringify(res.body)}`);
      assert.equal(res.body.workflowStage, "test_renders");
      const [row] = await db.select({ stage: pendingReviewsTable.workflowStage }).from(pendingReviewsTable).where(eq(pendingReviewsTable.id, reviewId));
      assert.equal(row!.stage, "test_renders");
    }
  });

  it("two concurrent approvals → exactly one advances, one 409s, and neither draws", async () => {
    const { reviewId, stagingFactId } = await seedReview({ submittedById: adminId, stage: "gags", visualConceptStatus: "ok" });
    assert.ok(stagingFactId);
    // Held until both are waiting on the review, so they overlap every time.
    let approvals: Array<Promise<request.Response>> = [];
    await db.transaction(async (tx) => {
      await tx.select({ id: pendingReviewsTable.id }).from(pendingReviewsTable).where(eq(pendingReviewsTable.id, reviewId)).for("update");
      approvals = [1, 2].map(() =>
        request(makeApp()).post(`/admin/reviews/${reviewId}/approve-visual-concept`).set("authorization", `Bearer ${adminSid}`).send({}).then((r) => r));
      void Promise.allSettled(approvals);
      await waitForLockWaiters(2);
    });
    const [a, b] = await Promise.all(approvals) as [request.Response, request.Response];
    const statuses = [a.status, b.status].sort();
    assert.deepEqual(statuses, [200, 409], `expected one 200 + one 409, got ${statuses}`);
    const loser = a.status === 409 ? a : b;
    assert.equal(loser.body.code, "REVIEW_MOVED");

    assert.equal(await attemptsOn(stagingFactId), 0, "neither approval starts a render");
  });
});

// Issue #1106: approving the gags reads the saved gags and the staging fact
// before taking the review's lock. A Reject that commits in between purges
// both; the answer must be that the review moved, never that a gag or the
// gag ideas are missing. Each held table parks the request at a different read.
describe("approve-visual-concept racing a Reject (Issue #1106)", () => {
  for (const held of [{ name: "the gags", table: factGagsTable }, { name: "the staging fact", table: factsTable }]) {
    it(`a Reject that commits while it reads ${held.name} is answered REVIEW_MOVED`, async () => {
      const { reviewId, stagingFactId } = await seedReview({ submittedById: adminId, stage: "gags", visualConceptStatus: "ok" });
      const res = await rejectWhileRequestWaitsOn({
        table: held.table, reviewId, stagingFactId: stagingFactId!,
        fire: () => request(makeApp()).post(`/admin/reviews/${reviewId}/approve-visual-concept`).set("authorization", `Bearer ${adminSid}`).send({}),
      });
      assert.equal(res.status, 409, JSON.stringify(res.body));
      assert.equal(res.body.code, "REVIEW_MOVED", JSON.stringify(res.body));
      assert.equal(res.body.workflowStage, "rejected");
    });
  }
});

describe("POST /admin/reviews/:id/back-to-visual-concept", () => {
  it("403 for a non-admin", async () => {
    const { reviewId } = await seedReview({ submittedById: adminId, stage: "test_renders", visualConceptStatus: "ok" });
    const res = await request(makeApp()).post(`/admin/reviews/${reviewId}/back-to-visual-concept`).set("authorization", `Bearer ${plainSid}`).send({});
    assert.equal(res.status, 403);
  });

  it("409 from a stage other than Test Renders", async () => {
    const { reviewId } = await seedReview({ submittedById: adminId, stage: "gags", visualConceptStatus: "ok" });
    const res = await request(makeApp()).post(`/admin/reviews/${reviewId}/back-to-visual-concept`).set("authorization", `Bearer ${adminSid}`).send({});
    assert.equal(res.status, 409);
  });

  it("bounces Test Renders → Gags; re-approval keeps prior renders for reuse and draws nothing new", async () => {
    const { reviewId, stagingFactId } = await seedReview({ submittedById: adminId, stage: "test_renders", visualConceptStatus: "ok" });
    assert.ok(stagingFactId);
    const priorAttemptId = await seedReviewRenderAttempt(reviewId, stagingFactId);

    const back = await request(makeApp()).post(`/admin/reviews/${reviewId}/back-to-visual-concept`).set("authorization", `Bearer ${adminSid}`).send({});
    assert.equal(back.status, 200);
    assert.equal(back.body.workflowStage, "gags");

    const reApprove = await request(makeApp()).post(`/admin/reviews/${reviewId}/approve-visual-concept`).set("authorization", `Bearer ${adminSid}`).send({});
    assert.equal(reApprove.status, 200);

    const [priorAttempt] = await db
      .select({ reviewId: imagePromptAttemptsTable.reviewId })
      .from(imagePromptAttemptsTable)
      .where(eq(imagePromptAttemptsTable.id, priorAttemptId));
    assert.equal(priorAttempt!.reviewId, reviewId, "an existing render stays on the review, so an unchanged gag reuses it");

    assert.equal(await attemptsOn(stagingFactId), 1, "re-approval starts no render: only the prior one is there");
  });
});
});
