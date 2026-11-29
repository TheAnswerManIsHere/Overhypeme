/**
 * The Facts page's bulk actions (plan docs/plans/PLAN_FACT_LIFECYCLE_REBUILD.md,
 * 3D; Issue #1018, increment 3.3), over the real database:
 *
 *   - the estimate names who is acted on and who is left out, and why, and
 *     states the paid calls and their worst-case cost;
 *   - a redraw targets exactly a live fact's published kinds whose example is
 *     missing or stale, not a kind whose draft already holds a current pick,
 *     and leaves out a deactivated fact (from 2.2's build report);
 *   - a start is refused when the cost has risen past what was accepted;
 *   - a fact already queued by an earlier run stays with that run;
 *   - a redraw draws pictures under the run's id and approves and publishes
 *     nothing: no example row, published gag or draft changes;
 *   - a run's status counts queued, done, failed and skipped facts, and a
 *     redraw's pictures;
 *   - a taxonomy re-run stores the new taxonomy, records who asked, and a
 *     failed one reads as failed;
 *   - GET /admin/facts/ids returns the list's ids, in its order, for its filter.
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import request from "supertest";
import { db, factsTable, usersTable, factGagsTable, factGagExamplesTable } from "@workspace/db";
import { insertLiveFact, insertLiveFacts } from "@workspace/db/live-fact-fixture";
import { adminActionsTable, asyncJobsTable, imagePromptAttemptsTable } from "@workspace/db/schema";
import { and, eq, gte, inArray, sql } from "drizzle-orm";
import {
  EMPTY_VISUAL_STRATEGY_OVERRIDE,
  GAG_EXAMPLE_KINDS,
  IMAGE_PROMPT_GENERATION_VERSION,
  PROMPT_GENERATION_VERSION_KEY,
  REQUIRED_GAG_EXAMPLE_KINDS,
  SCENARIO_FOR_KIND,
  buildPlaceholderFactEnrichment,
  type GagExampleKind,
  type VisualPromptStrategyOverride,
} from "@workspace/api-zod";

import adminRouter from "../routes/admin.js";
import { buildTestApp } from "./helpers/buildTestApp.js";
import { withCast } from "./helpers/gagCast.js";
import { __setReferenceFalUploadForTest } from "../lib/defaultReferenceResolver.js";
import { approveGagRender } from "../lib/gags/gagStore.js";
import { hasUnpublishedChanges } from "../lib/factLifecycle.js";
import { IMAGE_ENGINE_IDS } from "../lib/imageEngineRouting.js";
import { llmMaxRetriesInScope } from "../lib/utilityLLM.js";
import { REASONING_TOKEN_HEADROOM } from "../lib/openaiChatParams.js";

/** An accepted cost above any run here, for the tests that are not about the cost. */
const ACCEPT_ANY = 1000;
import {
  FACT_BULK_QUEUE,
  TAXONOMY_CALLS_PER_RUN,
  __setBulkClassifierForTest,
  bulkRunStatus,
  factBulkJobHandler,
  pictureWorstCaseUsd,
  redrawTargets,
} from "../lib/factBulk.js";

const RUN = randomUUID().slice(0, 8);
const START = new Date();
const SCENE: VisualPromptStrategyOverride = withCast({ ...EMPTY_VISUAL_STRATEGY_OVERRIDE, coreSceneOverride: "{NAME} lifts the moon (bulk)." });
const I2I = IMAGE_ENGINE_IDS.photoreal.i2i;

let adminId = "";
let app: ReturnType<typeof buildTestApp>;
const factIds: number[] = [];

/** A live fact whose one gag was carried over before example sets: all three kinds missing. */
async function liveFact(): Promise<{ factId: number; gagId: number }> {
  const f = await insertLiveFact({
    text: `{NAME} bulk ${RUN} ${randomUUID().slice(0, 6)}`,
    enrichment: buildPlaceholderFactEnrichment(),
    canonicalText: `bulk ${RUN}`,
    embedding: Array(384).fill(0.01),
  } as never, SCENE);
  factIds.push(f.id);
  return { factId: f.id, gagId: f.gags[0]!.id };
}

/** A finished render of the gag's scene for a kind, current unless drawn by `engine`. */
async function render(factId: number, gagId: number, kind: GagExampleKind, engine: string = I2I): Promise<number> {
  const [row] = await db.insert(imagePromptAttemptsTable).values({
    factId,
    gagId,
    reviewRenderScenarioKey: SCENARIO_FOR_KIND[kind],
    renderJobId: randomUUID(),
    generationMode: "i2i",
    subjectRenderMode: "human_identity_i2i",
    targetEngine: "nano_banana_2",
    actualImageEngineId: engine,
    sourceImageAnalysis: {} as never,
    identityPolicy: {} as never,
    renderControls: {} as never,
    factEnrichmentSnapshot: { ...buildPlaceholderFactEnrichment(), visualPromptStrategyOverride: SCENE } as never,
    archetypeStrategyVersion: "v2",
    compiledPrompt: { prompt: "p", [PROMPT_GENERATION_VERSION_KEY]: IMAGE_PROMPT_GENERATION_VERSION } as never,
    generatedImageObjectPath: `/objects/ai-bg-v2/${factId}/${randomUUID()}.png`,
  }).returning({ id: imagePromptAttemptsTable.id });
  return row!.id;
}

/** Publish a full set, one kind drawn by an engine not routed today (so stale) when named. */
async function publishSet(factId: number, gagId: number, staleKind?: GagExampleKind): Promise<void> {
  const ids: number[] = [];
  for (const k of GAG_EXAMPLE_KINDS) ids.push(await render(factId, gagId, k, k === staleKind ? "nano-banana-2-edit" : I2I));
  await db.transaction(async (tx) => {
    await tx.insert(factGagExamplesTable).values(GAG_EXAMPLE_KINDS.map((k, i) => ({ gagId, subjectKind: k, stage: "approved" as const, attemptId: ids[i]!, approvedBy: adminId })));
    await tx.update(factGagsTable).set({ approvedCarriedOver: false, approvedBeforeExampleSets: false }).where(eq(factGagsTable.id, gagId));
  });
}

async function examplesOf(gagId: number) {
  return db.select({ kind: factGagExamplesTable.subjectKind, stage: factGagExamplesTable.stage, attemptId: factGagExamplesTable.attemptId })
    .from(factGagExamplesTable).where(eq(factGagExamplesTable.gagId, gagId)).orderBy(factGagExamplesTable.id);
}

async function jobsOf(batchId: string) {
  return db.select().from(asyncJobsTable)
    .where(and(eq(asyncJobsTable.queue, FACT_BULK_QUEUE), sql`${asyncJobsTable.payload} ->> 'batchId' = ${batchId}`)).orderBy(asyncJobsTable.id);
}

/** Run every job of a batch through the handler, as the worker would, recording each outcome. */
async function runBatch(batchId: string): Promise<void> {
  for (const job of await jobsOf(batchId)) {
    const result = await factBulkJobHandler.run(job.payload, job as never);
    await db.update(asyncJobsTable).set(result.ok
      ? { status: "done", result: (result.result ?? null) as never }
      : { status: "failed", lastError: result.error }).where(eq(asyncJobsTable.id, job.id));
  }
}

async function start(action: string, ids: number[], acceptedUsd: number) {
  return request(app).post("/api/admin/facts/bulk").send({ action, factIds: ids, acceptedUsd });
}

describe("bulk actions on the Facts page (3D)", () => {
  before(async () => {
    adminId = `t-bulk-${RUN}`;
    await db.insert(usersTable).values({ id: adminId, email: `${adminId}@test.local`, isAdmin: true, membershipTier: "legendary" });
    app = buildTestApp({ kind: "authenticated", userId: adminId }, adminRouter);
    __setReferenceFalUploadForTest(async () => "https://fal.test/ref.jpg");
  });

  after(async () => {
    __setReferenceFalUploadForTest(null);
    __setBulkClassifierForTest(null);
    if (factIds.length) {
      await db.update(factsTable).set({ isActive: false }).where(inArray(factsTable.id, factIds));
      await db.delete(factGagsTable).where(inArray(factGagsTable.factId, factIds));
      await db.delete(imagePromptAttemptsTable).where(inArray(imagePromptAttemptsTable.factId, factIds));
      await db.delete(adminActionsTable).where(inArray(adminActionsTable.factId, factIds));
      await db.delete(factsTable).where(inArray(factsTable.id, factIds));
    }
    await db.delete(asyncJobsTable).where(gte(asyncJobsTable.createdAt, START));
    await db.delete(usersTable).where(eq(usersTable.id, adminId));
  });

  it("the estimate acts on live approved facts only, names why the rest are left out, and states the worst case", async () => {
    const live = await liveFact();
    const off = await liveFact();
    await db.update(factsTable).set({ isActive: false }).where(eq(factsTable.id, off.factId));
    const [unapproved] = await db.insert(factsTable).values({ text: `{NAME} bulk unapproved ${RUN}`, isActive: false }).returning({ id: factsTable.id });
    factIds.push(unapproved!.id);
    const res = await request(app).post("/api/admin/facts/bulk/estimate")
      .send({ action: "rerun_taxonomy", factIds: [live.factId, off.factId, unapproved!.id, 2_000_000_000] });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.selected, 4);
    assert.equal(res.body.eligible, 1);
    assert.equal(res.body.paidCalls, TAXONOMY_CALLS_PER_RUN, "the classification, its corrective re-ask and the character list");
    // Each call at the completion ceiling its request carries (600 answer
    // tokens plus the reasoning headroom) at $30 a million, plus its input:
    // the three ceilings alone are about $0.77 (PR #1364 round 3).
    const outputFloor = TAXONOMY_CALLS_PER_RUN * (600 + REASONING_TOKEN_HEADROOM) * 30 / 1_000_000;
    assert.ok(res.body.worstCaseUsd >= outputFloor, `${res.body.worstCaseUsd} covers the three completion ceilings (${outputFloor})`);
    assert.ok(res.body.worstCaseUsd < 1.5, `${res.body.worstCaseUsd} is a ceiling, not a multiple of one`);
    const reasons = Object.fromEntries((res.body.skipped as Array<{ factId: number; reason: string }>).map((s) => [s.factId, s.reason]));
    assert.deepEqual(reasons, { [off.factId]: "deactivated", [unapproved!.id]: "not_approved", [2_000_000_000]: "not_found" });
  });

  it("refuses an unknown action, an empty selection and more than the cap", async () => {
    assert.equal((await request(app).post("/api/admin/facts/bulk/estimate").send({ action: "publish", factIds: [1] })).status, 400);
    assert.equal((await request(app).post("/api/admin/facts/bulk/estimate").send({ action: "rerun_taxonomy", factIds: [] })).status, 400);
    const many = Array.from({ length: 501 }, (_, i) => i + 1);
    assert.equal((await request(app).post("/api/admin/facts/bulk/estimate").send({ action: "rerun_taxonomy", factIds: many })).status, 400);
  });

  describe("redraw targets", () => {
    it("a carried-over gag needs its required kinds; a full current set needs none", async () => {
      const carried = await liveFact();
      const healthy = await liveFact();
      await publishSet(healthy.factId, healthy.gagId);
      const targets = await redrawTargets([carried.factId, healthy.factId]);
      assert.deepEqual(targets.map((t) => `${t.factId}:${t.kind}:${t.why}`).sort(),
        REQUIRED_GAG_EXAMPLE_KINDS.map((k) => `${carried.factId}:${k}:missing`).sort());
    });

    it("a stale example is a target, unless the draft already holds a current pick for its kind", async () => {
      const f = await liveFact();
      await publishSet(f.factId, f.gagId, "female");
      assert.deepEqual((await redrawTargets([f.factId])).map((t) => `${t.kind}:${t.why}`), ["female:stale"]);
      await approveGagRender(f.factId, f.gagId, await render(f.factId, f.gagId, "female"), { adminId, reviewId: null });
      assert.deepEqual(await redrawTargets([f.factId]), [], "the current replacement is in the draft, waiting to be published");
    });

    it("leaves out a deactivated fact, and says so in the estimate", async () => {
      const f = await liveFact();
      await publishSet(f.factId, f.gagId, "pet");
      await db.update(factsTable).set({ isActive: false }).where(eq(factsTable.id, f.factId));
      assert.deepEqual(await redrawTargets([f.factId]), []);
      const est = await request(app).post("/api/admin/facts/bulk/estimate").send({ action: "redraw_examples", factIds: [f.factId] });
      assert.deepEqual(est.body.skipped, [{ factId: f.factId, reason: "deactivated" }]);
      assert.equal(est.body.paidCalls, 0);
      assert.equal(est.body.worstCaseUsd, 0);
    });
  });

  it("a redraw costs one picture per target kind at the engine's worst case, and is refused when the cost rose", async () => {
    const f = await liveFact();
    const est = await request(app).post("/api/admin/facts/bulk/estimate").send({ action: "redraw_examples", factIds: [f.factId] });
    assert.equal(est.body.paidCalls, REQUIRED_GAG_EXAMPLE_KINDS.length);
    const each = await pictureWorstCaseUsd();
    assert.ok(each > 0, "today's engine is priced");
    assert.equal(est.body.worstCaseUsd, Math.ceil(REQUIRED_GAG_EXAMPLE_KINDS.length * each * 100 - 1e-9) / 100, "rounded up, never a cent under");
    const refused = await start("redraw_examples", [f.factId], est.body.worstCaseUsd - 0.01);
    assert.equal(refused.status, 409, JSON.stringify(refused.body));
    assert.equal(refused.body.code, "COST_CHANGED");
    assert.equal(refused.body.estimate.worstCaseUsd, est.body.worstCaseUsd);
    assert.equal((await db.select().from(asyncJobsTable).where(and(eq(asyncJobsTable.queue, FACT_BULK_QUEUE), sql`(${asyncJobsTable.payload} ->> 'factId')::int = ${f.factId}`))).length, 0, "a refused start queues nothing");
  });

  it("a redraw draws the target kinds under the run's id, and approves and publishes nothing", async () => {
    const f = await liveFact();
    const stale = await liveFact();
    await publishSet(stale.factId, stale.gagId, "pet");
    const off = await liveFact();
    await db.update(factsTable).set({ isActive: false }).where(eq(factsTable.id, off.factId));
    const ids = [f.factId, stale.factId, off.factId];
    const est = await request(app).post("/api/admin/facts/bulk/estimate").send({ action: "redraw_examples", factIds: ids });
    const examplesBefore = await examplesOf(stale.gagId);
    const [gagBefore] = await db.select().from(factGagsTable).where(eq(factGagsTable.id, stale.gagId));

    const started = await start("redraw_examples", ids, est.body.worstCaseUsd);
    assert.equal(started.status, 202, JSON.stringify(started.body));
    assert.equal(started.body.queued, 3, "every named fact gets its job, the skipped one included");
    const { batchId } = started.body as { batchId: string };

    const queued = await bulkRunStatus(batchId);
    assert.deepEqual(queued!.facts, { queued: 3, running: 0, done: 0, failed: 0, skipped: 0 });

    await runBatch(batchId);
    const drawn = await db.select({ factId: imagePromptAttemptsTable.factId, key: imagePromptAttemptsTable.reviewRenderScenarioKey })
      .from(imagePromptAttemptsTable).where(eq(imagePromptAttemptsTable.reviewRenderBatchId, batchId));
    assert.deepEqual(drawn.map((d) => `${d.factId}:${d.key}`).sort(), [
      ...REQUIRED_GAG_EXAMPLE_KINDS.map((k) => `${f.factId}:${SCENARIO_FOR_KIND[k]}`),
      `${stale.factId}:${SCENARIO_FOR_KIND.pet}`,
    ].sort(), "the carried-over fact's required kinds and the stale pet (optional kinds count once published), nothing for the deactivated fact");

    assert.deepEqual(await examplesOf(stale.gagId), examplesBefore, "no example is approved or replaced");
    const [gagAfter] = await db.select().from(factGagsTable).where(eq(factGagsTable.id, stale.gagId));
    assert.deepEqual(gagAfter!.approvedContent, gagBefore!.approvedContent, "the published gag is unchanged");
    assert.equal(gagAfter!.pendingContent, null, "no draft is made");
    assert.equal(await hasUnpublishedChanges(stale.factId), false);

    const status = await bulkRunStatus(batchId);
    assert.deepEqual(status!.facts, { queued: 0, running: 2, done: 0, failed: 0, skipped: 1 }, "a fact whose pictures are drawing is still running, not done");
    assert.deepEqual(status!.items.find((i) => i.factId === off.factId), { factId: off.factId, state: "skipped", reason: "deactivated", error: null });
    assert.deepEqual(status!.pictures, { drawing: REQUIRED_GAG_EXAMPLE_KINDS.length + 1, done: 0, failed: 0 });

    // The pictures finish: one fact's drew, the other's failed after the hand-off (round 3).
    await db.update(imagePromptAttemptsTable).set({ generatedImageObjectPath: `/objects/ai-bg-v2/${f.factId}/done.png` })
      .where(and(eq(imagePromptAttemptsTable.reviewRenderBatchId, batchId), eq(imagePromptAttemptsTable.factId, f.factId)));
    await db.update(imagePromptAttemptsTable).set({ error: "the engine refused the prompt" })
      .where(and(eq(imagePromptAttemptsTable.reviewRenderBatchId, batchId), eq(imagePromptAttemptsTable.factId, stale.factId)));
    const finished = await bulkRunStatus(batchId);
    assert.deepEqual(finished!.facts, { queued: 0, running: 0, done: 1, failed: 1, skipped: 1 });
    assert.deepEqual(finished!.items.find((i) => i.factId === stale.factId),
      { factId: stale.factId, state: "failed", reason: null, error: "1 of its 1 picture failed: the engine refused the prompt" },
      "the failed picture is named on its fact, with its reason");
    assert.equal(finished!.items.find((i) => i.factId === f.factId)!.state, "done");
    assert.deepEqual(finished!.pictures, { drawing: 0, done: REQUIRED_GAG_EXAMPLE_KINDS.length, failed: 1 }, "the totals are the sum of the fact lines");

    const records = await db.select({ action: adminActionsTable.action }).from(adminActionsTable)
      .where(and(eq(adminActionsTable.factId, stale.factId), eq(adminActionsTable.action, "gag_renders_requested")));
    assert.equal(records.length, 1, "the redraw is on the fact's History");

    const res = await request(app).get(`/api/admin/facts/bulk/${batchId}`);
    assert.equal(res.status, 200);
    assert.equal(res.body.action, "redraw_examples");
  });

  it("a redraw reuses a current render of the content but never a stale one", async () => {
    const drawsAgain = await liveFact();
    await publishSet(drawsAgain.factId, drawsAgain.gagId, "male");
    const reuses = await liveFact();
    await publishSet(reuses.factId, reuses.gagId, "male");
    await render(reuses.factId, reuses.gagId, "male");
    const ids = [drawsAgain.factId, reuses.factId];
    const est = await request(app).post("/api/admin/facts/bulk/estimate").send({ action: "redraw_examples", factIds: ids });
    const started = await start("redraw_examples", ids, est.body.worstCaseUsd);
    await runBatch(started.body.batchId);
    const drawn = await db.select({ factId: imagePromptAttemptsTable.factId, key: imagePromptAttemptsTable.reviewRenderScenarioKey })
      .from(imagePromptAttemptsTable).where(eq(imagePromptAttemptsTable.reviewRenderBatchId, started.body.batchId));
    assert.deepEqual(drawn.map((d) => `${d.factId}:${d.key}`), [`${drawsAgain.factId}:${SCENARIO_FOR_KIND.male}`],
      "the stale published render is not reused; a current one of the same content is, and costs nothing");
  });

  it("a fact still queued by an earlier run of the action stays with that run; all of them, and no run is named", async () => {
    const f = await liveFact();
    const g = await liveFact();
    const first = await start("rerun_taxonomy", [f.factId], ACCEPT_ANY);
    assert.equal(first.status, 202);
    const again = await start("rerun_taxonomy", [f.factId], ACCEPT_ANY);
    assert.equal(again.status, 200, "nothing new was started");
    assert.equal(again.body.batchId, null, "no run is named, so the page follows none");
    assert.equal(again.body.queued, 0);
    assert.deepEqual(again.body.alreadyQueued, [f.factId]);
    const mixed = await start("rerun_taxonomy", [f.factId, g.factId], ACCEPT_ANY);
    assert.equal(mixed.status, 202);
    assert.deepEqual(mixed.body.alreadyQueued, [f.factId]);
    assert.deepEqual((await bulkRunStatus(mixed.body.batchId))!.items.map((i) => i.factId), [g.factId], "the new run holds only the newly queued fact");
    await runBatch(first.body.batchId);
    await runBatch(mixed.body.batchId);
  });

  describe("a job does at most what Start accepted", () => {
    it("a fact left out at Start stays left out when it is reactivated before its job runs", async () => {
      const f = await liveFact();
      await db.update(factsTable).set({ isActive: false }).where(eq(factsTable.id, f.factId));
      let calls = 0;
      __setBulkClassifierForTest(async () => { calls++; return buildPlaceholderFactEnrichment() as never; });
      const taxonomy = await start("rerun_taxonomy", [f.factId], 0);
      const redraw = await start("redraw_examples", [f.factId], 0);
      await db.update(factsTable).set({ isActive: true }).where(eq(factsTable.id, f.factId));
      await runBatch(taxonomy.body.batchId);
      await runBatch(redraw.body.batchId);
      assert.equal(calls, 0, "no taxonomy call");
      assert.deepEqual((await bulkRunStatus(taxonomy.body.batchId))!.items[0], { factId: f.factId, state: "skipped", reason: "deactivated", error: null });
      assert.deepEqual((await bulkRunStatus(redraw.body.batchId))!.items[0], { factId: f.factId, state: "skipped", reason: "deactivated", error: null });
      const drawn = await db.select({ id: imagePromptAttemptsTable.id }).from(imagePromptAttemptsTable).where(eq(imagePromptAttemptsTable.reviewRenderBatchId, redraw.body.batchId));
      assert.equal(drawn.length, 0, "no render");
    });

    it("a redraw that gains a stale kind after Start draws only the kinds Start counted", async () => {
      const f = await liveFact();
      await publishSet(f.factId, f.gagId, "female");
      const est = await request(app).post("/api/admin/facts/bulk/estimate").send({ action: "redraw_examples", factIds: [f.factId] });
      assert.equal(est.body.paidCalls, 1, "only the stale female is counted");
      const started = await start("redraw_examples", [f.factId], est.body.worstCaseUsd);
      // After Start, the male example goes stale too (an older engine's picture takes its place).
      const old = await render(f.factId, f.gagId, "male", "nano-banana-2-edit");
      await db.update(factGagExamplesTable).set({ attemptId: old })
        .where(and(eq(factGagExamplesTable.gagId, f.gagId), eq(factGagExamplesTable.subjectKind, "male"), eq(factGagExamplesTable.stage, "approved")));
      assert.equal((await redrawTargets([f.factId])).length, 2, "two kinds are stale now");
      await runBatch(started.body.batchId);
      const drawn = await db.select({ key: imagePromptAttemptsTable.reviewRenderScenarioKey })
        .from(imagePromptAttemptsTable).where(eq(imagePromptAttemptsTable.reviewRenderBatchId, started.body.batchId));
      assert.deepEqual(drawn.map((d) => d.key), [SCENARIO_FOR_KIND.female], "the male stays under needs attention for a run priced on its own");
    });

    it("a job without the scope its run accepted fails rather than working it out again", async () => {
      const result = await factBulkJobHandler.run({ batchId: randomUUID(), action: "redraw_examples", factId: 1, adminId }, {} as never);
      assert.equal(result.ok, false);
      assert.equal((result as { code?: string }).code, "BAD_PAYLOAD");
    });
  });

  it("a taxonomy re-run stores the new taxonomy and records who asked; a failed one reads as failed", async () => {
    const ok = await liveFact();
    const bad = await liveFact();
    const fresh = { ...buildPlaceholderFactEnrichment(), primaryArchetype: "object_logic_impossibility", subtype: "mechanical_contradiction" } as never;
    // The jobs run in the order they were queued: the first succeeds, the second fails.
    let calls = 0;
    const retries: Array<number | undefined> = [];
    __setBulkClassifierForTest(async () => {
      calls++;
      retries.push(llmMaxRetriesInScope());
      if (calls > 1) throw new Error("the classifier timed out");
      return fresh;
    });
    const started = await start("rerun_taxonomy", [ok.factId, bad.factId], ACCEPT_ANY);
    assert.equal(started.status, 202, JSON.stringify(started.body));
    await runBatch(started.body.batchId);
    const [stored] = await db.select({ enrichment: factsTable.enrichment, status: factsTable.enrichmentStatus }).from(factsTable).where(eq(factsTable.id, ok.factId));
    assert.equal((stored!.enrichment as { primaryArchetype?: string }).primaryArchetype, "object_logic_impossibility");
    assert.equal(stored!.status, "ok");
    const status = await bulkRunStatus(started.body.batchId);
    assert.equal(status!.facts.done, 1);
    assert.equal(status!.facts.failed, 1);
    assert.equal(status!.pictures, null);
    assert.deepEqual(retries, [0, 0], "each call is made once: no SDK retries, so the stated cost holds");
    const rec = await db.select({ actorId: adminActionsTable.actorId, detail: adminActionsTable.detail }).from(adminActionsTable)
      .where(and(eq(adminActionsTable.factId, ok.factId), eq(adminActionsTable.action, "classification_rerun")));
    assert.equal(rec.length, 1);
    assert.equal(rec[0]!.actorId, adminId);
    assert.equal((rec[0]!.detail as { bulkRunId?: string }).bulkRunId, started.body.batchId);
  });

  describe("a run reports what its work did (round 2)", () => {
    it("a redraw with a gag that could not be started fails, naming it, and keeps what did start", async () => {
      const [f] = await insertLiveFacts([{
        fact: { text: `{NAME} bulk two gags ${RUN} ${randomUUID().slice(0, 6)}`, enrichment: buildPlaceholderFactEnrichment(), canonicalText: `bulk ${RUN}`, embedding: Array(384).fill(0.01) } as never,
        gag: SCENE,
        // Valid for the database (a non-empty scene) but not for today's render input: it has no version.
        moreGags: [{ coreSceneOverride: "{NAME} lifts the sun (old content)." }],
      }]);
      factIds.push(f!.id);
      const broken = f!.gags[1]!.id;
      const est = await request(app).post("/api/admin/facts/bulk/estimate").send({ action: "redraw_examples", factIds: [f!.id] });
      assert.equal(est.body.paidCalls, 2, "both gags' male examples are counted");
      const started = await start("redraw_examples", [f!.id], est.body.worstCaseUsd);
      await runBatch(started.body.batchId);
      const status = await bulkRunStatus(started.body.batchId);
      assert.equal(status!.items[0]!.state, "failed", "not reported done");
      assert.match(status!.items[0]!.error ?? "", new RegExp(`1 picture was started; this gag could not be: gag ${broken}:`));
      const drawn = await db.select({ gagId: imagePromptAttemptsTable.gagId }).from(imagePromptAttemptsTable)
        .where(eq(imagePromptAttemptsTable.reviewRenderBatchId, started.body.batchId));
      assert.deepEqual(drawn.map((d) => d.gagId), [f!.gags[0]!.id], "the other gag's picture was started and is kept");
      assert.deepEqual(await examplesOf(f!.gags[0]!.id), [], "nothing is approved");
    });

    it("a taxonomy re-run whose fact left the live state while it ran is reported skipped, not done", async () => {
      const f = await liveFact();
      __setBulkClassifierForTest(async () => {
        await db.update(factsTable).set({ isActive: false }).where(eq(factsTable.id, f.factId));
        return { ...buildPlaceholderFactEnrichment(), primaryArchetype: "object_logic_impossibility" } as never;
      });
      const started = await start("rerun_taxonomy", [f.factId], ACCEPT_ANY);
      await runBatch(started.body.batchId);
      assert.deepEqual((await bulkRunStatus(started.body.batchId))!.items[0], { factId: f.factId, state: "skipped", reason: "deactivated", error: null });
      const [row] = await db.select({ status: factsTable.enrichmentStatus }).from(factsTable).where(eq(factsTable.id, f.factId));
      assert.equal(row!.status, "ok", "not left pending");
    });

    it("an earlier run still in flight stays listed after a later run of the same action starts, a redraw's drawing pictures included", async () => {
      const a = await liveFact();
      const b = await liveFact();
      const c = await liveFact();
      const d = await liveFact();
      const queued = await start("rerun_taxonomy", [a.factId], ACCEPT_ANY);
      const later = await start("rerun_taxonomy", [b.factId], ACCEPT_ANY);
      const each = await pictureWorstCaseUsd();
      const drawing = await start("redraw_examples", [c.factId], Math.ceil(each * 100) / 100);
      await runBatch(drawing.body.batchId); // its job is done; its picture is still drawing (no worker here)
      const laterRedraw = await start("redraw_examples", [d.factId], Math.ceil(each * 100) / 100);
      const res = await request(app).get("/api/admin/facts/bulk");
      const listed = (res.body.runs as Array<{ batchId: string }>).map((r) => r.batchId);
      for (const id of [queued.body.batchId, later.body.batchId, drawing.body.batchId, laterRedraw.body.batchId]) {
        assert.ok(listed.includes(id), `run ${id} is listed`);
      }
      for (const run of [queued, later, laterRedraw]) await runBatch(run.body.batchId);
    });
  });

  it("the latest run of each action is listed, so a reloaded page finds it", async () => {
    const res = await request(app).get("/api/admin/facts/bulk");
    assert.equal(res.status, 200);
    const actions = (res.body.runs as Array<{ action: string }>).map((r) => r.action).sort();
    assert.ok(actions.includes("redraw_examples") && actions.includes("rerun_taxonomy"), JSON.stringify(actions));
  });

  it("an unknown run is 404 and a malformed id 400", async () => {
    assert.equal((await request(app).get(`/api/admin/facts/bulk/${randomUUID()}`)).status, 404);
    assert.equal((await request(app).get("/api/admin/facts/bulk/not-a-run")).status, 400);
  });

  it("GET /admin/facts/ids returns the filter's ids in the list's order", async () => {
    const list = await request(app).get(`/api/admin/facts?visibility=both&limit=100&search=${encodeURIComponent(RUN)}`);
    const ids = await request(app).get(`/api/admin/facts/ids?visibility=both&search=${encodeURIComponent(RUN)}`);
    assert.equal(ids.status, 200);
    assert.deepEqual(ids.body.ids, (list.body.facts as Array<{ id: number }>).map((f) => f.id));
    assert.equal(ids.body.truncated, false);
    const missing = await request(app).get(`/api/admin/facts/ids?attention=example_missing&search=${encodeURIComponent(RUN)}`);
    const missingList = await request(app).get(`/api/admin/facts?attention=example_missing&limit=100&search=${encodeURIComponent(RUN)}`);
    assert.deepEqual(missing.body.ids, (missingList.body.facts as Array<{ id: number }>).map((f) => f.id));
    assert.equal((await request(app).get("/api/admin/facts/ids?attention=bogus")).status, 400);
  });
});
