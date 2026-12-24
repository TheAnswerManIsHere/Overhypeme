/**
 * Gag ideas on an approved fact's sheet (plan
 * docs/plans/PLAN_FACT_SHEET_GAG_IDEAS.md, Testing Plan):
 *
 *   - admission: an approved fact with no open review is claimed and queued
 *     once; a fact never approved, one with an open review and one already
 *     writing are refused, and nothing is claimed or queued;
 *   - ownership: a review's generation still running when its fact is
 *     approved, superseded by a fact-sheet request, changes nothing when it
 *     finishes or is abandoned; a later fact-sheet generation supersedes an
 *     earlier one;
 *   - status by owner: a review's leftover "pending" reads as not started and
 *     a request then succeeds;
 *   - freshness: ideas written on the sheet are current; a draft gag change
 *     and a note change stale them (a fact's text is locked once approved); a review's leftovers read as
 *     source_mismatch;
 *   - gag context: a published gag that is still exactly its pre-filled idea
 *     reaches the writer, a draft-removed gag does not, and a review's context
 *     still leaves the untouched pre-fill out;
 *   - no side effects: a completed fact-sheet generation enqueues no prefill
 *     and changes no gag.
 *
 * No worker runs: the handler is invoked directly with a stub generator.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import request from "supertest";
import { and, asc, eq, gte, inArray } from "drizzle-orm";
import { db, factsTable, usersTable, factGagsTable } from "@workspace/db";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { adminActionsTable, asyncJobsTable, imagePromptAttemptsTable, pendingReviewsTable } from "@workspace/db/schema";
import {
  EMPTY_VISUAL_STRATEGY_OVERRIDE,
  buildPlaceholderFactEnrichment,
  type VisualConceptProvenance,
  type VisualPromptStrategyOverride,
} from "@workspace/api-zod";

import gagsRouter from "../routes/gags.js";
import { buildTestApp } from "./helpers/buildTestApp.js";
import {
  FACT_VISUAL_CONCEPTS_QUEUE,
  contextGagsFor,
  enqueueVisualConceptsForReview,
  factVisualConceptsJobHandler,
  runVisualConceptsJob,
  type FactVisualConceptsJobPayload,
  type VisualConceptsJobDeps,
} from "../lib/visualConceptJobs.js";
import { GAG_PREFILL_QUEUE } from "../lib/gags/prefill.js";
import { withCast } from "./helpers/gagCast.js";

const RUN = randomUUID().slice(0, 8);
const START = new Date();
const scene = (text: string): VisualPromptStrategyOverride => withCast({ ...EMPTY_VISUAL_STRATEGY_OVERRIDE, coreSceneOverride: text });

const PROVENANCE: VisualConceptProvenance = {
  engineId: "openai-gag-writer", model: "gpt-6-astra", reasoningEffort: "high", timeoutMs: 180_000, promptVersion: 6, fallbackReason: null,
};

type GenerateInput = Parameters<VisualConceptsJobDeps["generate"]>[0];

function stub(label: string, seen?: (input: GenerateInput) => void): VisualConceptsJobDeps["generate"] {
  return async (input) => {
    seen?.(input);
    return {
      candidates: [1, 2, 3].map((n) => ({ title: `${label} ${n}`, whyItWorks: "It lands.", sceneDescription: `{NAME} ${label} ${n}.`, tokenValid: true, bubbles: [] })),
      provenance: PROVENANCE,
    };
  };
}

/** A generator that waits until released: the delayed double. */
function delayed(label: string): { generate: VisualConceptsJobDeps["generate"]; started: Promise<void>; release: () => void } {
  let release!: () => void;
  let markStarted!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const started = new Promise<void>((r) => { markStarted = r; });
  return {
    started,
    release: () => release(),
    generate: async (input) => {
      markStarted();
      await gate;
      return stub(label)(input);
    },
  };
}

let adminId = "";
let app: ReturnType<typeof buildTestApp>;
const factIds: number[] = [];

/** An approved, live fact with its gags published. */
async function approvedFact(...gags: VisualPromptStrategyOverride[]): Promise<{ factId: number; gagIds: number[] }> {
  const f = await insertLiveFact({ text: `{NAME} fact sheet ideas ${RUN} ${randomUUID().slice(0, 6)}`, enrichment: buildPlaceholderFactEnrichment() }, gags[0] ?? scene("{NAME} gag one."));
  factIds.push(f.id);
  const ids = [f.gags[0]!.id];
  for (const [i, g] of gags.slice(1).entries()) {
    const [row] = await db.insert(factGagsTable).values({ factId: f.id, slot: i + 2, approvedContent: g as never, approvedCarriedOver: true }).returning({ id: factGagsTable.id });
    ids.push(row!.id);
  }
  return { factId: f.id, gagIds: ids };
}

const factRow = async (factId: number) => (await db.select().from(factsTable).where(eq(factsTable.id, factId)))[0]!;
const jobsFor = async (factId: number, queue = FACT_VISUAL_CONCEPTS_QUEUE) =>
  (await db.select().from(asyncJobsTable).where(and(eq(asyncJobsTable.queue, queue), gte(asyncJobsTable.createdAt, START))).orderBy(asc(asyncJobsTable.id)))
    .map((j) => j.payload as FactVisualConceptsJobPayload)
    .filter((p) => p.factId === factId);
const sheetJob = async (factId: number) => (await jobsFor(factId)).filter((p) => p.reviewId == null).at(-1)!;

async function insertReview(factId: number, stage: "gags" | "approved", status: "pending" | "approved"): Promise<number> {
  const [review] = await db.insert(pendingReviewsTable).values({
    submittedText: `{NAME} review ${RUN}`, submittedById: adminId, status, workflowStage: stage, stagingFactId: factId,
  }).returning({ id: pendingReviewsTable.id });
  return review!.id;
}

const titles = (blob: unknown) => ((blob as { candidates?: Array<{ title: string }> } | null)?.candidates ?? []).map((c) => c.title);
const generate = (factId: number) => request(app).post(`/api/admin/facts/${factId}/gag-ideas`).send({});
const read = (factId: number) => request(app).get(`/api/admin/facts/${factId}/gag-ideas`);

// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("factSheetGagIdeas", () => {
before(async () => {
  adminId = `t-sheetideas-${RUN}`;
  await db.insert(usersTable).values({ id: adminId, email: `${adminId}@test.local`, isAdmin: true, membershipTier: "legendary" });
  app = buildTestApp({ kind: "authenticated", userId: adminId }, gagsRouter);
});

after(async () => {
  if (factIds.length) {
    await db.delete(adminActionsTable).where(inArray(adminActionsTable.factId, factIds));
    await db.update(factsTable).set({ isActive: false }).where(inArray(factsTable.id, factIds));
    await db.delete(factGagsTable).where(inArray(factGagsTable.factId, factIds));
    await db.delete(imagePromptAttemptsTable).where(inArray(imagePromptAttemptsTable.factId, factIds));
    await db.delete(pendingReviewsTable).where(inArray(pendingReviewsTable.stagingFactId, factIds));
    await db.delete(factsTable).where(inArray(factsTable.id, factIds));
  }
  await db.delete(asyncJobsTable).where(gte(asyncJobsTable.createdAt, START));
  await db.delete(usersTable).where(eq(usersTable.id, adminId));
});

describe("admission", () => {
  it("claims an approved fact once, queues one job, and records the request", async () => {
    const { factId } = await approvedFact();
    const r = await generate(factId);
    assert.equal(r.status, 202, JSON.stringify(r.body));
    assert.equal(r.body.status, "pending");
    const fact = await factRow(factId);
    assert.equal(fact.visualConceptStatus, "pending");
    assert.match(fact.visualConceptOwner ?? "", new RegExp(`^fact:${factId}:`));
    const jobs = await jobsFor(factId);
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0]!.reviewId, null);
    assert.equal(jobs[0]!.owner, fact.visualConceptOwner);
    const actions = await db.select().from(adminActionsTable).where(and(eq(adminActionsTable.factId, factId), eq(adminActionsTable.action, "gag_ideas_requested")));
    assert.equal(actions.length, 1);
  });

  it("refuses while a fact-sheet generation is writing, and two requests at once make one generation", async () => {
    const { factId } = await approvedFact();
    const [a, b] = await Promise.all([generate(factId), generate(factId)]);
    assert.deepEqual([a.status, b.status].sort(), [202, 409]);
    const refused = a.status === 409 ? a : b;
    assert.equal(refused.body.code, "IDEAS_PENDING");
    assert.equal((await jobsFor(factId)).length, 1);
    const again = await generate(factId);
    assert.equal(again.status, 409);
    assert.equal(again.body.code, "IDEAS_PENDING");
    // Reopening the sheet still reads it as working.
    const view = await read(factId);
    assert.equal(view.status, 200);
    assert.equal(view.body.status, "pending");
  });

  it("refuses a fact never approved and a fact in moderation, claiming and queuing nothing", async () => {
    const [never] = await db.insert(factsTable).values({ text: `{NAME} never approved ${RUN}`, isActive: false, enrichment: buildPlaceholderFactEnrichment() as never }).returning({ id: factsTable.id });
    factIds.push(never!.id);
    const r1 = await generate(never!.id);
    assert.equal(r1.status, 409);
    assert.equal(r1.body.code, "FACT_NOT_APPROVED");
    assert.equal((await read(never!.id)).body.code, "FACT_NOT_APPROVED");

    const { factId } = await approvedFact();
    const reviewId = await insertReview(factId, "gags", "pending");
    const r2 = await generate(factId);
    assert.equal(r2.status, 409);
    assert.equal(r2.body.code, "REVIEW_OPEN");
    assert.equal(r2.body.reviewId, reviewId);
    const g = await read(factId);
    assert.equal(g.status, 409);
    assert.equal(g.body.code, "REVIEW_OPEN");

    for (const id of [never!.id, factId]) {
      const f = await factRow(id);
      assert.equal(f.visualConceptOwner, null);
      assert.equal(f.visualConceptStatus, null);
      assert.equal((await jobsFor(id)).length, 0);
    }
    assert.equal((await generate(999_999_999)).status, 404);
  });
});

describe("ownership", () => {
  it("a review's generation running at approval, superseded on the sheet, changes nothing when it finishes or is abandoned", async () => {
    const { factId } = await approvedFact();
    const reviewId = await insertReview(factId, "gags", "pending");
    await enqueueVisualConceptsForReview({ reviewId, factId });
    const reviewJob = (await jobsFor(factId)).find((p) => p.reviewId === reviewId)!;
    const old = delayed("Review");
    const running = runVisualConceptsJob(reviewJob, { generate: old.generate });
    await old.started;
    // The review is approved while its ideas are still being written.
    await db.update(pendingReviewsTable).set({ status: "approved", workflowStage: "approved" }).where(eq(pendingReviewsTable.id, reviewId));

    // The review's "pending" blocks nothing and reads as not started.
    assert.equal((await read(factId)).body.status, null);
    assert.equal((await generate(factId)).status, 202);
    await runVisualConceptsJob(await sheetJob(factId), { generate: stub("Sheet") });

    old.release();
    await running;
    await factVisualConceptsJobHandler.onAbandon!({ id: 0, payload: reviewJob } as never);
    const fact = await factRow(factId);
    assert.equal(fact.visualConceptStatus, "ok");
    assert.deepEqual(titles(fact.visualConceptCandidates), ["Sheet 1", "Sheet 2", "Sheet 3"]);
    const view = await read(factId);
    assert.equal(view.body.current, true, JSON.stringify(view.body));
  });

  it("a later fact-sheet generation supersedes an earlier one, whose abandonment changes nothing", async () => {
    const { factId } = await approvedFact();
    assert.equal((await generate(factId)).status, 202);
    const first = await sheetJob(factId);
    await runVisualConceptsJob(first, { generate: stub("First") });
    assert.equal((await generate(factId)).status, 202);
    const second = await sheetJob(factId);
    assert.notEqual(second.owner, first.owner);
    await factVisualConceptsJobHandler.onAbandon!({ id: 0, payload: first } as never);
    assert.equal((await factRow(factId)).visualConceptStatus, "pending");
    await runVisualConceptsJob(second, { generate: stub("Second") });
    assert.deepEqual(titles((await factRow(factId)).visualConceptCandidates), ["Second 1", "Second 2", "Second 3"]);
    await factVisualConceptsJobHandler.onAbandon!({ id: 0, payload: first } as never);
    assert.equal((await factRow(factId)).visualConceptStatus, "ok");
  });

  it("an abandoned fact-sheet generation reads as failed, and Generate is open again", async () => {
    const { factId } = await approvedFact();
    assert.equal((await generate(factId)).status, 202);
    await factVisualConceptsJobHandler.onAbandon!({ id: 0, payload: await sheetJob(factId) } as never);
    assert.equal((await read(factId)).body.status, "failed");
    assert.equal((await generate(factId)).status, 202);
  });
});

describe("freshness", () => {
  it("sheet ideas are current until a draft gag or the note changes; a review's leftovers read as source_mismatch", async () => {
    const { factId, gagIds } = await approvedFact(scene("{NAME} gag one."));
    // A resolved review's leftover ideas.
    const reviewId = await insertReview(factId, "approved", "approved");
    await db.update(factsTable).set({
      visualConceptOwner: `review:${reviewId}:x`, visualConceptStatus: "ok",
      visualConceptCandidates: { candidates: [1, 2, 3].map((n) => ({ title: `Old ${n}`, whyItWorks: "It lands.", sceneDescription: `{NAME} old ${n}.`, tokenValid: true, bubbles: [] })), generatedAt: new Date().toISOString(), provenance: PROVENANCE, reviewId, source: "staging_fact", inputHash: "x", humorNoteUsed: null } as never,
    }).where(eq(factsTable.id, factId));
    const leftover = await read(factId);
    assert.equal(leftover.body.current, false);
    assert.equal(leftover.body.staleReason, "source_mismatch");

    assert.equal((await generate(factId)).status, 202);
    await runVisualConceptsJob(await sheetJob(factId), { generate: stub("Fresh") });
    assert.equal((await read(factId)).body.current, true);

    // A draft gag change stales them.
    const saved = await request(app).put(`/api/admin/facts/${factId}/gags/${gagIds[0]}`).send({ content: scene("{NAME} gag one, changed.") });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    const afterGag = await read(factId);
    assert.equal(afterGag.body.current, false);
    assert.equal(afterGag.body.staleReason, "input_hash_mismatch");

    // So does a note other than the one they were written under.
    assert.equal((await generate(factId)).status, 202);
    await runVisualConceptsJob(await sheetJob(factId), { generate: stub("Again") });
    assert.equal((await read(factId)).body.current, true);
    await db.update(factsTable).set({ humorNote: "A different read of the joke.", humorNoteApprovedBy: adminId, humorNoteApprovedAt: new Date() }).where(eq(factsTable.id, factId));
    assert.equal((await read(factId)).body.staleReason, "humor_note_changed");

  });
});

describe("gag context and side effects", () => {
  it("a published untouched pre-fill reaches the sheet's writer, a draft-removed gag does not, and a review still leaves the pre-fill out", async () => {
    const { factId, gagIds } = await approvedFact(scene("{NAME} prefilled gag."), scene("{NAME} second gag."), scene("{NAME} third gag."));
    await db.update(factGagsTable).set({ prefilledFrom: { scene: "{NAME} prefilled gag.", bubbles: [], humorNote: null } }).where(eq(factGagsTable.id, gagIds[0]!));
    await db.update(factGagsTable).set({ draftRemoved: true }).where(eq(factGagsTable.id, gagIds[2]!));

    assert.equal((await generate(factId)).status, 202);
    let seen: GenerateInput | null = null;
    const gagsBefore = await db.select().from(factGagsTable).where(eq(factGagsTable.factId, factId)).orderBy(asc(factGagsTable.id));
    await runVisualConceptsJob(await sheetJob(factId), { generate: stub("Ctx", (i) => { seen = i; }) });
    assert.deepEqual((seen as GenerateInput | null)?.existingGags.map((g) => g.scene), ["{NAME} prefilled gag.", "{NAME} second gag."]);
    assert.deepEqual((await contextGagsFor(factId)).map((g) => g.scene), ["{NAME} second gag."]);

    // No prefill was queued and no gag changed.
    assert.equal((await jobsFor(factId, GAG_PREFILL_QUEUE)).length, 0);
    const gagsAfter = await db.select().from(factGagsTable).where(eq(factGagsTable.factId, factId)).orderBy(asc(factGagsTable.id));
    assert.deepEqual(gagsAfter, gagsBefore);

    // Changing the published pre-filled gag stales the ideas.
    assert.equal((await read(factId)).body.current, true);
    const saved = await request(app).put(`/api/admin/facts/${factId}/gags/${gagIds[0]}`).send({ content: scene("{NAME} prefilled gag, rewritten.") });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal((await read(factId)).body.current, false);
  });
});
});
