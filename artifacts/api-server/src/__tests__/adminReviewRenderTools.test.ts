/**
 * Integration tests for the moderation render-review tools in routes/reviews.ts:
 *   POST /admin/reviews/:id/render
 *   GET  /admin/reviews/:id/renders/:renderJobId
 *
 * Uses the real authMiddleware + session bearer harness (same as
 * routes.reviews.test.ts). The render route only ENQUEUES the async job (no
 * worker runs in tests), so we assert the 202 + the inserted attempt row rather
 * than a finished image. Seeds rows under the `t_mrr_` user prefix.
 */

import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import express, { type Express } from "express";
import request from "supertest";

import { db } from "@workspace/db";
import {
  usersTable,
  factsTable,
  pendingReviewsTable,
  imagePromptAttemptsTable,
  asyncJobsTable,
} from "@workspace/db/schema";
import { and, eq, gte, inArray, like } from "drizzle-orm";
import type { FactEnrichment } from "@workspace/api-zod";

import reviewsRouter from "../routes/reviews.js";
import overhypesRouter from "../routes/overhypes.js";
import { buildRenderStatusPayload } from "../lib/imagePromptAttempts.js";
import { resolveRenderReviewInput } from "../lib/imagePrompt/resolveRenderReviewInput.js";
import { __setReferenceFalUploadForTest } from "../lib/defaultReferenceResolver.js";
import { syntheticAnalysisForReference } from "../lib/reviewRenderScenarios.js";
import { authMiddleware } from "../middlewares/authMiddleware.js";
import { rejectWhileRequestWaitsOn } from "./helpers/rejectMidRequest.js";
import { createSession, type SessionData } from "../lib/auth.js";

const USER_PREFIX = "t_mrr_";
const TEST_FILE_START = new Date();

const VALID_ENRICHMENT: FactEnrichment = {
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
};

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
  stage?: string;
  withStaging?: boolean;
  enrichment?: unknown;
}): Promise<{ reviewId: number; stagingFactId: number | null }> {
  let stagingFactId: number | null = null;
  if (opts.withStaging !== false) {
    const [fact] = await db
      .insert(factsTable)
      .values({
        text: "{NAME} bench-presses the Earth.",
        submittedById: opts.submittedById,
        isActive: false,
        enrichment: (opts.enrichment ?? VALID_ENRICHMENT) as FactEnrichment,
      })
      .returning({ id: factsTable.id });
    stagingFactId = fact!.id;
    insertedFactIds.push(stagingFactId);
  }
  const [review] = await db
    .insert(pendingReviewsTable)
    .values({
      submittedText: "{NAME} bench-presses the Earth.",
      submittedById: opts.submittedById,
      matchingSimilarity: 0,
      status: "pending",
      workflowStage: (opts.stage ?? "test_renders") as never,
      stagingFactId,
    })
    .returning({ id: pendingReviewsTable.id });
  return { reviewId: review!.id, stagingFactId };
}

let adminId: string;
let plainId: string;
let adminSid: string;
let plainSid: string;

async function cleanup() {
  if (insertedFactIds.length) {
    await db.delete(imagePromptAttemptsTable).where(inArray(imagePromptAttemptsTable.factId, insertedFactIds));
  }
  const users = await db.select({ id: usersTable.id }).from(usersTable).where(like(usersTable.id, `${USER_PREFIX}%`));
  for (const u of users) {
    await db.delete(pendingReviewsTable).where(eq(pendingReviewsTable.submittedById, u.id));
    await db.delete(factsTable).where(eq(factsTable.submittedById, u.id));
  }
  await db.delete(usersTable).where(like(usersTable.id, `${USER_PREFIX}%`));
  insertedFactIds.length = 0;
}

// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("adminReviewRenderTools", () => {
before(async () => {
  await cleanup();
  adminId = await createUser({ isAdmin: true });
  plainId = await createUser({ isAdmin: false });
  adminSid = await bearer(adminId, true);
  plainSid = await bearer(plainId, false);
  __setReferenceFalUploadForTest(async () => "https://fal.test/reference.jpg");
});

after(async () => {
  __setReferenceFalUploadForTest(null);
  await cleanup();
  // Drop any image_prompt_generation jobs this file enqueued so no worker runs them.
  await db
    .delete(asyncJobsTable)
    .where(and(eq(asyncJobsTable.queue, "image_prompt_generation"), gte(asyncJobsTable.createdAt, TEST_FILE_START)));
});

// ── buildRenderStatusPayload (pure mapping) ───────────────────────────────────

describe("buildRenderStatusPayload", () => {
  const base = {
    id: 5, subjectRenderMode: "t2i_fallback", generationMode: "t2i",
    visualPlan: null, compiledPrompt: null, subjectFactCompatibility: null,
    generatedImageObjectPath: null, error: null,
  } as never;
  it("pending when nothing produced yet", () => {
    assert.equal(buildRenderStatusPayload(base).status, "pending");
  });
  it("prompt_ready once a compiled prompt exists (the direct compile stores no plan)", () => {
    assert.equal(buildRenderStatusPayload({ ...(base as object), compiledPrompt: { a: 1 } } as never).status, "prompt_ready");
  });
  it("image_ready once an image path exists", () => {
    assert.equal(
      buildRenderStatusPayload({ ...(base as object), compiledPrompt: { a: 1 }, generatedImageObjectPath: "/objects/x.png" } as never).status,
      "image_ready",
    );
  });
  it("maps legacy subject_fact_compatibility_poor rows to blocked (back-compat display only; new attempts never write this error)", () => {
    const p = buildRenderStatusPayload({ ...(base as object), error: "subject_fact_compatibility_poor" } as never);
    assert.equal(p.status, "blocked");
    assert.equal(p.blocked, true);
    assert.equal(p.error, null);
  });
  it("failed for any other error", () => {
    const p = buildRenderStatusPayload({ ...(base as object), error: "fal submit failed" } as never);
    assert.equal(p.status, "failed");
    assert.equal(p.error, "fal submit failed");
  });
});

// ── Shared preview/render assembly (parity) ───────────────────────────────────
// Both POST /admin/image-prompt/preview (fact path) and POST /admin/reviews/:id/
// render delegate token resolution + mode/identity/style assembly to this one
// function, so they cannot drift. Determinism here = parity there.

describe("resolveRenderReviewInput", () => {
  const fromWife = {
    subjectRenderMode: "human_identity_i2i" as const,
    sourceImageAnalysis: syntheticAnalysisForReference("female"),
    referenceImageUrl: "https://example.com/wife.jpg",
    referenceIdentityType: "female" as const,
  };

  it("resolves tokens to the sample subject and assembles a photo-backed input", async () => {
    const r = await resolveRenderReviewInput("{NAME} bench-presses the Earth.", VALID_ENRICHMENT, {
      ...fromWife,
      previewName: "Alex Franklin",
      previewPronouns: "she/her",
      renderControls: { aspectRatio: "landscape" },
    });
    assert.match(r.renderedFactText, /Alex Franklin/);
    assert.doesNotMatch(r.renderedFactText, /\{NAME\}/);
    assert.equal(r.subjectRenderMode, "human_identity_i2i");
    assert.equal(r.generationMode, "i2i");
    assert.equal(r.renderControls.aspectRatio, "landscape");
    assert.equal(r.renderedSubject.name, "Alex Franklin");
  });

  it("is deterministic for identical inputs (no cross-route drift)", async () => {
    const controls = { ...fromWife, previewName: "David" };
    const a = await resolveRenderReviewInput("{NAME} flies.", VALID_ENRICHMENT, controls);
    const b = await resolveRenderReviewInput("{NAME} flies.", VALID_ENRICHMENT, controls);
    assert.equal(a.renderedFactText, b.renderedFactText);
    assert.deepEqual(a.renderControls, b.renderControls);
    assert.deepEqual(a.identityPolicy, b.identityPolicy);
  });
});

// ── POST /admin/reviews/:id/render ────────────────────────────────────────────

describe("POST /admin/reviews/:id/render", () => {
  it("403 for non-admin", async () => {
    const { reviewId } = await seedReview({ submittedById: plainId });
    const res = await request(makeApp()).post(`/admin/reviews/${reviewId}/render`).set("authorization", `Bearer ${plainSid}`).send({});
    assert.equal(res.status, 403);
  });

  it("409 when not at Test Renders", async () => {
    const { reviewId } = await seedReview({ submittedById: plainId, stage: "reading" });
    const res = await request(makeApp()).post(`/admin/reviews/${reviewId}/render`).set("authorization", `Bearer ${adminSid}`).send({});
    assert.equal(res.status, 409);
  });

  it("a Reject that commits while the render request reads the staging fact is answered REVIEW_MOVED, never 'staging fact missing' (Issue #1106)", async () => {
    const { reviewId, stagingFactId } = await seedReview({ submittedById: plainId });
    const res = await rejectWhileRequestWaitsOn({
      table: factsTable, reviewId, stagingFactId: stagingFactId!,
      fire: () => request(makeApp()).post(`/admin/reviews/${reviewId}/render`).set("authorization", `Bearer ${adminSid}`).send({}),
    });
    assert.equal(res.status, 409, JSON.stringify(res.body));
    assert.equal(res.body.code, "REVIEW_MOVED", JSON.stringify(res.body));
    assert.equal(res.body.workflowStage, "rejected");
  });

  it("400 for a reference photo that does not exist, without enqueueing", async () => {
    const { reviewId } = await seedReview({ submittedById: plainId });
    const res = await request(makeApp())
      .post(`/admin/reviews/${reviewId}/render`)
      .set("authorization", `Bearer ${adminSid}`)
      .send({ referenceIdentityType: "nobody" });
    assert.equal(res.status, 400);
  });

  it("renders a staging fact whose taxonomy is unusable: the picture is drawn from the gag alone (Issue #1018, increment 1.2c-ii)", async () => {
    const { reviewId } = await seedReview({ submittedById: plainId, enrichment: { primaryArchetype: "nope" } });
    const res = await request(makeApp()).post(`/admin/reviews/${reviewId}/render`).set("authorization", `Bearer ${adminSid}`).send({});
    assert.equal(res.status, 202, JSON.stringify(res.body));
  });

  it("the wife's photo renders as Raena Franklin, she/her, when no name is given", async () => {
    const { reviewId } = await seedReview({ submittedById: plainId });
    const res = await request(makeApp())
      .post(`/admin/reviews/${reviewId}/render`)
      .set("authorization", `Bearer ${adminSid}`)
      .send({ referenceIdentityType: "female" });
    assert.equal(res.status, 202, JSON.stringify(res.body));
    const [attempt] = await db.select().from(imagePromptAttemptsTable).where(eq(imagePromptAttemptsTable.id, res.body.attemptId)).limit(1);
    assert.equal(attempt!.subjectRenderMode, "human_identity_i2i");
    assert.deepEqual((attempt!.renderControls as Record<string, unknown>)["reviewRenderSubject"], { name: "Raena Franklin", pronouns: "she/her" });
  });

  it("202 + inserts an ephemeral, audited attempt drawn from David's photo by default", async () => {
    const { reviewId, stagingFactId } = await seedReview({ submittedById: plainId });
    const res = await request(makeApp())
      .post(`/admin/reviews/${reviewId}/render`)
      .set("authorization", `Bearer ${adminSid}`)
      .send({ previewName: "Alex Franklin", previewPronouns: "she/her", renderControls: { aspectRatio: "landscape" } });

    assert.equal(res.status, 202, JSON.stringify(res.body));
    assert.ok(res.body.renderJobId);
    assert.ok(res.body.attemptId);

    const [attempt] = await db.select().from(imagePromptAttemptsTable).where(eq(imagePromptAttemptsTable.id, res.body.attemptId)).limit(1);
    assert.ok(attempt);
    assert.equal(attempt!.factId, stagingFactId);
    assert.equal(attempt!.userId, null);
    assert.equal(attempt!.subjectRenderMode, "human_identity_i2i");
    assert.equal(attempt!.generationMode, "i2i");
    assert.match(String(attempt!.renderedFactText), /Alex Franklin/);
    assert.doesNotMatch(String(attempt!.renderedFactText), /\{NAME\}/);
    assert.match(String(attempt!.requestId), new RegExp(`^admin-review:${reviewId}:${adminId}:`));

    const rc = attempt!.renderControls as Record<string, unknown>;
    assert.equal(rc["mirrorToLegacyStorage"], false);
    assert.equal((rc["reviewRenderSubject"] as { name: string }).name, "Alex Franklin");
    assert.deepEqual(rc["reviewAudit"], { reviewId, adminUserId: adminId });
    assert.equal(rc["aspectRatio"], "landscape");
  });
});

// ── GET /admin/reviews/:id/renders/:renderJobId (admin-gated poll) ─────────────

describe("GET /admin/reviews/:id/renders/:renderJobId", () => {
  async function seedAttempt(reviewId: number, factId: number): Promise<string> {
    const renderJobId = randomUUID();
    await db.insert(imagePromptAttemptsTable).values({
      factId,
      userId: null,
      renderJobId,
      generationMode: "t2i",
      subjectRenderMode: "t2i_fallback",
      targetEngine: "nano_banana_2",
      sourceImageAnalysis: {} as never,
      identityPolicy: {} as never,
      renderControls: { aspectRatio: "portrait", reviewAudit: { reviewId, adminUserId: adminId } } as never,
      factEnrichmentSnapshot: VALID_ENRICHMENT as never,
      renderedFactText: "Alex bench-presses the Earth.",
      archetypeStrategyVersion: "v2",
      compiledPrompt: { a: 1 } as never,
    });
    return renderJobId;
  }

  it("403 non-admin, 200 admin with status payload", async () => {
    const { reviewId, stagingFactId } = await seedReview({ submittedById: plainId });
    const renderJobId = await seedAttempt(reviewId, stagingFactId!);

    const nonAdmin = await request(makeApp()).get(`/admin/reviews/${reviewId}/renders/${renderJobId}`).set("authorization", `Bearer ${plainSid}`);
    assert.equal(nonAdmin.status, 403);

    const ok = await request(makeApp()).get(`/admin/reviews/${reviewId}/renders/${renderJobId}`).set("authorization", `Bearer ${adminSid}`);
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.status, "prompt_ready");
  });

  it("404 when the attempt's reviewAudit does not match the path review id", async () => {
    const a = await seedReview({ submittedById: plainId });
    const b = await seedReview({ submittedById: plainId });
    const renderJobId = await seedAttempt(a.reviewId, a.stagingFactId!);
    const res = await request(makeApp()).get(`/admin/reviews/${b.reviewId}/renders/${renderJobId}`).set("authorization", `Bearer ${adminSid}`);
    assert.equal(res.status, 404);
  });

  it("404 for an unknown renderJobId", async () => {
    const { reviewId } = await seedReview({ submittedById: plainId });
    const res = await request(makeApp()).get(`/admin/reviews/${reviewId}/renders/${randomUUID()}`).set("authorization", `Bearer ${adminSid}`);
    assert.equal(res.status, 404);
  });

  // ── Admin-gated image stream (ephemeral renders have no ACL) ──
  it("image route: 403 non-admin; 404 cross-review; 404 when image not ready", async () => {
    const { reviewId, stagingFactId } = await seedReview({ submittedById: plainId });
    const other = await seedReview({ submittedById: plainId });
    const renderJobId = await seedAttempt(reviewId, stagingFactId!); // compiled prompt only, no image yet

    const nonAdmin = await request(makeApp()).get(`/admin/reviews/${reviewId}/renders/${renderJobId}/image`).set("authorization", `Bearer ${plainSid}`);
    assert.equal(nonAdmin.status, 403);

    const crossReview = await request(makeApp()).get(`/admin/reviews/${other.reviewId}/renders/${renderJobId}/image`).set("authorization", `Bearer ${adminSid}`);
    assert.equal(crossReview.status, 404);

    const notReady = await request(makeApp()).get(`/admin/reviews/${reviewId}/renders/${renderJobId}/image`).set("authorization", `Bearer ${adminSid}`);
    assert.equal(notReady.status, 404);
    assert.equal(notReady.body.error, "image_not_ready");
  });
});

// ── Security: no public poll route serves review renders ──────────────────────
// The public user poll went with the legacy Overhype studio (launch Phase 4,
// removal 1). Review renders are read only through the admin-gated route; this
// pins that the public path stays gone rather than reappearing ungated.

describe("public /overhypes/ai/renders/:renderJobId is gone (review attempts stay admin-only)", () => {
  function overhypesApp(): Express {
    const app = express();
    app.use(express.json());
    app.use(authMiddleware);
    app.use(overhypesRouter);
    return app;
  }

  async function seedReviewAttempt(reviewId: number, factId: number): Promise<string> {
    const renderJobId = randomUUID();
    await db.insert(imagePromptAttemptsTable).values({
      factId, userId: null, renderJobId, generationMode: "t2i", subjectRenderMode: "t2i_fallback",
      targetEngine: "nano_banana_2", sourceImageAnalysis: {} as never, identityPolicy: {} as never,
      renderControls: { aspectRatio: "portrait", reviewAudit: { reviewId, adminUserId: adminId } } as never,
      factEnrichmentSnapshot: VALID_ENRICHMENT as never, renderedFactText: "x.", archetypeStrategyVersion: "v2",
      compiledPrompt: { a: 1 } as never,
    });
    return renderJobId;
  }

  it("answers 404 for a review attempt's renderJobId, anonymously and as an admin", async () => {
    const { reviewId, stagingFactId } = await seedReview({ submittedById: plainId });
    const renderJobId = await seedReviewAttempt(reviewId, stagingFactId!);
    const anon = await request(overhypesApp()).get(`/overhypes/ai/renders/${renderJobId}`);
    assert.equal(anon.status, 404);
    assert.equal(anon.body.compiledPrompt, undefined, "no attempt data may leak through the public path");
    const asAdmin = await request(overhypesApp()).get(`/overhypes/ai/renders/${renderJobId}`).set("Authorization", `Bearer ${adminSid}`);
    assert.equal(asAdmin.status, 404);
  });
});
});
