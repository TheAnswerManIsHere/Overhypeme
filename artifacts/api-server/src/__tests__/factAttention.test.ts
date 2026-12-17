/**
 * The needs-attention checks (plan docs/plans/PLAN_FACT_LIFECYCLE_REBUILD.md,
 * 2C; Testing Plan: "each needs-attention predicate, with counts equal to
 * filter results"; Phase 2 Definition of Done: "each needs-attention count
 * equals its filter's result"). Over the real database, through
 * `GET /admin/facts`:
 *
 *   - each predicate trips on the states it names and not on the ones beside
 *     them (taxonomy null; engine, fallback and prompt generation, recorded or
 *     read from the planner's plan; a gag without a full set; either
 *     fingerprint column null; 2 versus 3 failures in the last 10 finished
 *     renders, an 11th older one ignored, a fallback success, an eval run,
 *     queued renders);
 *   - each reason's count equals the filtered list's total, in one response;
 *   - an unknown reason is refused;
 *   - failures older than the window's age are forgotten (Issue #1018, 3.3);
 *   - the fingerprint fill covers a deactivated fact and stops at its cap, and
 *     a run in which every fact failed counts as failed (3.3);
 *   (that a stored prompt records its generation, through the real compile
 *   and the real fallback redraw, is in imagePromptJobs.test.ts).
 */
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import request from "supertest";
import { db, factsTable, usersTable, factGagsTable, factGagExamplesTable } from "@workspace/db";
import { insertLiveFact } from "@workspace/db/live-fact-fixture";
import { imagePromptAttemptsTable } from "@workspace/db/schema";
import { eq, inArray, sql } from "drizzle-orm";
import {
  buildPlaceholderFactEnrichment,
  buildPlaceholderGag,
  GAG_EXAMPLE_KINDS,
  IMAGE_PROMPT_GENERATION_VERSION,
  PROMPT_GENERATION_VERSION_KEY,
  type GagExampleOutOfDate,
} from "@workspace/api-zod";

import adminRouter from "../routes/admin.js";
import { buildTestApp } from "./helpers/buildTestApp.js";
import { ATTENTION_REASONS, ATTENTION_FAIL_MAX_AGE_DAYS, ATTENTION_FAIL_MIN, ATTENTION_FAIL_WINDOW, UNRECORDED_PLANLESS_GENERATION, type AttentionReason } from "../lib/factAttention.js";
import { assertFingerprintFillWorked, backfillEmbeddings } from "../lib/embeddings.js";
import { redrawTargets } from "../lib/factBulk.js";
import { buildFactGagsView } from "../lib/gags/gagView.js";
import { IMAGE_ENGINE_IDS, fallbackEngineIdFor } from "../lib/imageEngineRouting.js";

const RUN = randomUUID().slice(0, 8);
const T2I = IMAGE_ENGINE_IDS.photoreal.t2i;
const T2I_FALLBACK = fallbackEngineIdFor(T2I)!;

let adminId = "";
let app: ReturnType<typeof buildTestApp>;
const factIds: number[] = [];

/** A live fact (approved, its one gag carried over before example sets). */
async function liveFact(values: Partial<typeof factsTable.$inferInsert> = {}): Promise<{ factId: number; gagId: number }> {
  const f = await insertLiveFact({
    text: `{NAME} attention ${RUN} ${randomUUID().slice(0, 6)}`,
    enrichment: buildPlaceholderFactEnrichment(),
    canonicalText: `attention ${RUN}`,
    embedding: Array(384).fill(0.01),
    ...values,
  } as never, buildPlaceholderGag());
  factIds.push(f.id);
  return { factId: f.id, gagId: f.gags[0]!.id };
}

interface RenderOpts {
  failed?: boolean;
  refused?: boolean;
  queued?: boolean;
  engine?: string | null;
  fallback?: { routedEngineId: string } | null;
  generation?: string | null;
  plan?: boolean;
  at?: Date;
  /** The gag content the render drew; the fixture gag's published content when omitted. */
  gag?: unknown;
}

/** One render of a fact: finished (picture or error) or queued, with its recorded provenance. */
async function render(factId: number, gagId: number | null, o: RenderOpts = {}): Promise<number> {
  const finishedOk = !o.failed && !o.refused && !o.queued;
  const [row] = await db.insert(imagePromptAttemptsTable).values({
    factId,
    gagId,
    renderJobId: randomUUID(),
    generationMode: "t2i",
    subjectRenderMode: "human_identity_i2i",
    targetEngine: "nano_banana_2",
    actualImageEngineId: o.engine === undefined ? T2I : o.engine,
    engineFallback: o.fallback
      ? { state: "switched", routedEngineId: o.fallback.routedEngineId, routedRecipeVersionId: null, refusedGenerationRequestId: null, refusedVendorRequestId: null, reason: "refused", fallbackEngineId: T2I_FALLBACK, fallbackRecipeVersionId: null, resolvedAtHandover: false, at: new Date().toISOString() } as never
      : null,
    sourceImageAnalysis: {} as never,
    identityPolicy: {} as never,
    renderControls: {} as never,
    // What a gag render records: the content it drew (reviewRenderScenarios.ts).
    factEnrichmentSnapshot: { visualPromptStrategyOverride: o.gag ?? buildPlaceholderGag() } as never,
    archetypeStrategyVersion: "v2",
    visualPlan: o.plan ? ({ legacy: true } as never) : null,
    compiledPrompt: o.queued ? null : (o.generation === null
      ? { prompt: "p" }
      : { prompt: "p", [PROMPT_GENERATION_VERSION_KEY]: o.generation ?? IMAGE_PROMPT_GENERATION_VERSION }) as never,
    generatedImageObjectPath: finishedOk ? `/objects/ai-bg-v2/${factId}/${randomUUID()}.png` : null,
    error: o.failed || o.refused ? "vendor failed" : null,
    errorCode: o.refused ? "vendor_content_refused" : null,
    ...(o.at ? { createdAt: o.at } : {}),
  }).returning({ id: imagePromptAttemptsTable.id });
  return row!.id;
}

/** Publish a full example set for a gag (all three kinds), its marker cleared, in one transaction. */
async function publishSet(factId: number, gagId: number, opts: RenderOpts[] = []): Promise<void> {
  const ids: number[] = [];
  for (let i = 0; i < GAG_EXAMPLE_KINDS.length; i++) ids.push(await render(factId, gagId, opts[i] ?? {}));
  await db.transaction(async (tx) => {
    await tx.insert(factGagExamplesTable).values(GAG_EXAMPLE_KINDS.map((k, i) => ({ gagId, subjectKind: k, stage: "approved" as const, attemptId: ids[i]!, approvedBy: adminId })));
    await tx.update(factGagsTable).set({ approvedCarriedOver: false, approvedBeforeExampleSets: false }).where(eq(factGagsTable.id, gagId));
  });
}

/** A live fact with a complete, current published set: needs nothing. */
async function healthyFact(values: Partial<typeof factsTable.$inferInsert> = {}): Promise<{ factId: number; gagId: number }> {
  const f = await liveFact(values);
  await publishSet(f.factId, f.gagId);
  return f;
}

/** Every reason the list gives a fact (searched by id through the whole list). */
async function reasonsOf(factId: number): Promise<AttentionReason[]> {
  const res = await request(app).get(`/api/admin/facts?visibility=both&limit=100&search=${encodeURIComponent(RUN)}`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const row = (res.body.facts as Array<{ id: number; attention: AttentionReason[] }>).find((f) => f.id === factId);
  assert.ok(row, `fact ${factId} is in the list`);
  return row.attention;
}

async function inFilter(reason: AttentionReason, factId: number): Promise<boolean> {
  const res = await request(app).get(`/api/admin/facts?attention=${reason}&limit=100&search=${encodeURIComponent(RUN)}`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return (res.body.facts as Array<{ id: number }>).some((f) => f.id === factId);
}

/** The fact trips exactly `reasons`, by its row and by each filter. */
async function expectReasons(factId: number, reasons: AttentionReason[]): Promise<void> {
  assert.deepEqual([...(await reasonsOf(factId))].sort(), [...reasons].sort());
  for (const r of ATTENTION_REASONS) assert.equal(await inFilter(r, factId), reasons.includes(r), `filter ${r} for fact ${factId}`);
}

describe("the needs-attention checks (2C)", () => {
  before(async () => {
    adminId = `t-attn-${RUN}`;
    await db.insert(usersTable).values({ id: adminId, email: `${adminId}@test.local`, isAdmin: true, membershipTier: "legendary" });
    app = buildTestApp({ kind: "authenticated", userId: adminId }, adminRouter);
  });

  after(async () => {
    if (factIds.length) {
      // As gagExampleSets.test.ts does: deleting the gags takes their examples (a set may not be emptied while its gag stands).
      await db.update(factsTable).set({ isActive: false }).where(inArray(factsTable.id, factIds));
      await db.delete(factGagsTable).where(inArray(factGagsTable.factId, factIds));
      await db.delete(imagePromptAttemptsTable).where(inArray(imagePromptAttemptsTable.factId, factIds));
      await db.delete(factsTable).where(inArray(factsTable.id, factIds));
    }
    await db.delete(usersTable).where(eq(usersTable.id, adminId));
  });

  it("a live fact with a complete, current set and both fingerprints needs nothing", async () => {
    const { factId } = await healthyFact();
    await expectReasons(factId, []);
  });

  describe("taxonomy missing", () => {
    it("trips on an approved fact with no stored taxonomy, live or deactivated", async () => {
      const live = await healthyFact({ enrichment: null });
      await expectReasons(live.factId, ["taxonomy_missing"]);
      const off = await healthyFact({ enrichment: null });
      await db.update(factsTable).set({ isActive: false }).where(eq(factsTable.id, off.factId));
      await expectReasons(off.factId, ["taxonomy_missing"]);
    });

    // The list holds approved facts only (Issue #1018, increment 3.1), so a
    // fact never approved is in no filter and no count.
    it("does not trip on a fact never approved: it is in no filter", async () => {
      const [f] = await db.insert(factsTable).values({ text: `{NAME} unapproved ${RUN}`, isActive: false }).returning({ id: factsTable.id });
      factIds.push(f!.id);
      for (const r of ATTENTION_REASONS) assert.equal(await inFilter(r, f!.id), false, `filter ${r}`);
    });
  });

  describe("duplicate fingerprint missing", () => {
    it("trips when either the embedding or the canonical text is missing", async () => {
      const noEmbedding = await healthyFact({ embedding: null });
      await expectReasons(noEmbedding.factId, ["fingerprint_missing"]);
      const noCanonical = await healthyFact({ canonicalText: null });
      await expectReasons(noCanonical.factId, ["fingerprint_missing"]);
    });
  });

  describe("example missing", () => {
    it("trips on a live fact's carried-over gag without a full set", async () => {
      const { factId } = await liveFact();
      await expectReasons(factId, ["example_missing"]);
    });

    it("does not trip on a deactivated fact (a live fact's check, as the plan words it)", async () => {
      const { factId } = await liveFact();
      await db.update(factsTable).set({ isActive: false }).where(eq(factsTable.id, factId));
      await expectReasons(factId, []);
    });
  });

  describe("example stale", () => {
    it("trips on an example drawn by an engine not routed today", async () => {
      const { factId, gagId } = await liveFact();
      await publishSet(factId, gagId, [{ engine: "nano-banana-2" }]);
      await expectReasons(factId, ["example_stale"]);
    });

    it("a pre-0123 render (no engine recorded) reads as the old by-mode engine: stale", async () => {
      const { factId, gagId } = await liveFact();
      await publishSet(factId, gagId, [{}, { engine: null }]);
      await expectReasons(factId, ["example_stale"]);
    });

    it("an example today's engine refused and its recorded fallback drew is current", async () => {
      const { factId, gagId } = await liveFact();
      await publishSet(factId, gagId, [{ engine: T2I_FALLBACK, fallback: { routedEngineId: T2I } }]);
      await expectReasons(factId, []);
    });

    it("the fallback engine without a recorded switch from today's engine is stale", async () => {
      const bare = await liveFact();
      await publishSet(bare.factId, bare.gagId, [{ engine: T2I_FALLBACK }]);
      await expectReasons(bare.factId, ["example_stale"]);
      const oldRouted = await liveFact();
      await publishSet(oldRouted.factId, oldRouted.gagId, [{ engine: T2I_FALLBACK, fallback: { routedEngineId: "gpt-image-1" } }]);
      await expectReasons(oldRouted.factId, ["example_stale"]);
    });

    it("an example recording an older prompt generation is stale", async () => {
      const { factId, gagId } = await liveFact();
      await publishSet(factId, gagId, [{}, {}, { generation: "v10" }]);
      await expectReasons(factId, ["example_stale"]);
    });

    it("an unrecorded example is v11 without a planner plan and older with one", async () => {
      const planless = await liveFact();
      await publishSet(planless.factId, planless.gagId, [{ generation: null }, { generation: null }, { generation: null }]);
      await expectReasons(planless.factId, UNRECORDED_PLANLESS_GENERATION === IMAGE_PROMPT_GENERATION_VERSION ? [] : ["example_stale"]);
      const planned = await liveFact();
      await publishSet(planned.factId, planned.gagId, [{ generation: null, plan: true }]);
      await expectReasons(planned.factId, ["example_stale"]);
    });

    /** Approve `kinds`' replacement picks into the gag's draft (Issue #1366): pending content, then a pending row per kind. */
    async function pickReplacements(factId: number, gagId: number, kinds: readonly string[], o: RenderOpts = {}): Promise<void> {
      const ids: number[] = [];
      for (let i = 0; i < kinds.length; i++) ids.push(await render(factId, gagId, o));
      await db.transaction(async (tx) => {
        await tx.update(factGagsTable).set({ pendingContent: sql`${factGagsTable.approvedContent}`, pendingBy: adminId, pendingAt: new Date() }).where(eq(factGagsTable.id, gagId));
        await tx.insert(factGagExamplesTable).values(kinds.map((k, i) => ({ gagId, subjectKind: k as never, stage: "pending" as const, attemptId: ids[i]!, approvedBy: adminId })));
      });
    }

    it("clears once a current replacement for the stale kind is approved into the draft, before Publish (Issue #1366)", async () => {
      const { factId, gagId } = await liveFact();
      await publishSet(factId, gagId, [{ engine: "nano-banana-2" }]);
      await expectReasons(factId, ["example_stale"]);
      await pickReplacements(factId, gagId, [GAG_EXAMPLE_KINDS[0]!]);
      await expectReasons(factId, []);
      // The bulk redraw agrees: nothing is left to redraw on this fact.
      assert.deepEqual(await redrawTargets([factId]), []);
      // Members still see the published, stale example until Publish changes.
      const published = await db.select({ attemptId: factGagExamplesTable.attemptId }).from(factGagExamplesTable)
        .where(sql`${factGagExamplesTable.gagId} = ${gagId} AND ${factGagExamplesTable.stage} = 'approved' AND ${factGagExamplesTable.subjectKind} = ${GAG_EXAMPLE_KINDS[0]!}`);
      assert.equal(published.length, 1);
    });

    it("stays stale when the draft's replacement is itself stale, or is for another kind", async () => {
      const staleReplacement = await liveFact();
      await publishSet(staleReplacement.factId, staleReplacement.gagId, [{ engine: "nano-banana-2" }]);
      await pickReplacements(staleReplacement.factId, staleReplacement.gagId, [GAG_EXAMPLE_KINDS[0]!], { engine: "nano-banana-2" });
      await expectReasons(staleReplacement.factId, ["example_stale"]);
      const otherKind = await liveFact();
      await publishSet(otherKind.factId, otherKind.gagId, [{ engine: "nano-banana-2" }]);
      await pickReplacements(otherKind.factId, otherKind.gagId, [GAG_EXAMPLE_KINDS[1]!]);
      await expectReasons(otherKind.factId, ["example_stale"]);
    });

    /**
     * Issue #1281: a job can rewrite a published gag's content without a save
     * (the cast fill, PLAN_GAG_DIRECT_RENDER.md E). Its pictures are then drawn
     * from an earlier version of the gag, whatever engine and prompt drew them.
     */
    describe("an example drawn from an earlier version of its gag (Issue #1281)", () => {
      /** Rewrite the gag's published content in place, as the cast fill does: no save, no draft. */
      async function rewriteInPlace(gagId: number, content: unknown): Promise<void> {
        await db.update(factGagsTable).set({ approvedContent: content as never }).where(eq(factGagsTable.id, gagId));
      }
      const rewritten = { ...buildPlaceholderGag("A different scene, after a rewrite"), cast: [{ label: "Hero", description: "the one in the fact" }] };

      it("trips Example stale, in the row and the filter, and the bulk redraw takes every kind", async () => {
        const { factId, gagId } = await healthyFact();
        await expectReasons(factId, []);
        await rewriteInPlace(gagId, rewritten);
        await expectReasons(factId, ["example_stale"]);
        assert.deepEqual((await redrawTargets([factId])).map((t) => [t.kind, t.why]).sort(), GAG_EXAMPLE_KINDS.map((k) => [k, "stale"]).sort());
      });

      it("a cast added alone counts as a new version; whitespace at the edges and an admin-only field do not", async () => {
        const cast = await healthyFact();
        await rewriteInPlace(cast.gagId, { ...buildPlaceholderGag(), cast: [{ label: "Hero", description: "the one in the fact" }] });
        await expectReasons(cast.factId, ["example_stale"]);
        const same = await healthyFact();
        await rewriteInPlace(same.gagId, { ...buildPlaceholderGag(`  ${buildPlaceholderGag().coreSceneOverride}\n`), adminNote: "not part of the picture" });
        await expectReasons(same.factId, []);
      });

      it("a render of the rewritten version, published, clears it; a draft pick of it clears it before Publish", async () => {
        const republished = await liveFact();
        await rewriteInPlace(republished.gagId, rewritten);
        await publishSet(republished.factId, republished.gagId, [{ gag: rewritten }, { gag: rewritten }, { gag: rewritten }]);
        await expectReasons(republished.factId, []);
        const picked = await healthyFact();
        await rewriteInPlace(picked.gagId, rewritten);
        await pickReplacements(picked.factId, picked.gagId, GAG_EXAMPLE_KINDS, { gag: rewritten });
        await expectReasons(picked.factId, []);
        assert.deepEqual(await redrawTargets([picked.factId]), []);
      });

      it("a draft pick drawn from the earlier version is no replacement", async () => {
        const { factId, gagId } = await healthyFact();
        await rewriteInPlace(gagId, rewritten);
        await pickReplacements(factId, gagId, GAG_EXAMPLE_KINDS);
        await expectReasons(factId, ["example_stale"]);
        assert.equal((await redrawTargets([factId])).length, GAG_EXAMPLE_KINDS.length);
      });

      it("the Gags view's line names the earlier version, alone or with an older engine, and agrees with the badge", async () => {
        const { factId, gagId } = await liveFact();
        await publishSet(factId, gagId, [{ engine: "nano-banana-2" }, {}, {}]);
        await rewriteInPlace(gagId, rewritten);
        const view = await buildFactGagsView(factId);
        const l = GAG_EXAMPLE_KINDS.map((k) => view!.gags[0]!.roles[k].live?.outOfDate ?? null);
        assert.deepEqual(l[0], { olderEngine: "Nano Banana 2", olderPrompt: false, olderGag: true, replacementApproved: false });
        assert.deepEqual(l[1], { olderEngine: null, olderPrompt: false, olderGag: true, replacementApproved: false });
        assert.ok((await reasonsOf(factId)).includes("example_stale"));
      });
    });

    it("covers a deactivated fact, and ignores a removed gag's examples", async () => {
      const off = await liveFact();
      await publishSet(off.factId, off.gagId, [{ engine: "nano-banana-2" }]);
      await db.update(factsTable).set({ isActive: false }).where(eq(factsTable.id, off.factId));
      await expectReasons(off.factId, ["example_stale"]);
      await db.update(factGagsTable).set({ removedAt: new Date() }).where(eq(factGagsTable.id, off.gagId));
      await expectReasons(off.factId, []);
    });

    /**
     * The Gags view's per-picture line (Issue #1368) reads the badge's own
     * check: on every provenance case above, a fact has "Example stale"
     * exactly when one of its live examples carries the "Draw it again" form
     * of the line, and each reason names the half of the check that failed.
     */
    describe("the Gags view's out-of-date line agrees with the badge (Issue #1368)", () => {
      type Line = GagExampleOutOfDate | null;
      /** Each live example's line, in the view's gag and kind order. */
      async function lines(factId: number): Promise<Line[]> {
        const view = await buildFactGagsView(factId);
        assert.ok(view);
        return view.gags.flatMap((g) => GAG_EXAMPLE_KINDS.map((k) => g.roles[k].live?.outOfDate ?? null));
      }
      async function expectAgreement(factId: number): Promise<Line[]> {
        const l = await lines(factId);
        const drawAgain = l.some((x) => x != null && !x.replacementApproved);
        assert.equal(drawAgain, (await reasonsOf(factId)).includes("example_stale"), `badge and line agree for fact ${factId}`);
        return l;
      }

      it("names an older engine, an older prompt format, or both, and nothing on a current picture", async () => {
        const f = await liveFact();
        await publishSet(f.factId, f.gagId, [{ engine: "nano-banana-2" }, { generation: "v10" }, {}]);
        const [engineOld, promptOld, current] = await expectAgreement(f.factId);
        assert.deepEqual(engineOld, { olderEngine: "Nano Banana 2", olderPrompt: false, olderGag: false, replacementApproved: false });
        assert.deepEqual(promptOld, { olderEngine: null, olderPrompt: true, olderGag: false, replacementApproved: false });
        assert.equal(current, null);
        const both = await liveFact();
        await publishSet(both.factId, both.gagId, [{ engine: "nano-banana-2", generation: null, plan: true }]);
        assert.deepEqual((await expectAgreement(both.factId))[0], { olderEngine: "Nano Banana 2", olderPrompt: true, olderGag: false, replacementApproved: false });
      });

      it("matches the badge on every provenance case: pre-routing, fallback, unrecorded generation", async () => {
        const cases: RenderOpts[][] = [
          [{ engine: null }],
          [{ engine: T2I_FALLBACK, fallback: { routedEngineId: T2I } }],
          [{ engine: T2I_FALLBACK }],
          [{ engine: T2I_FALLBACK, fallback: { routedEngineId: "gpt-image-1" } }],
          [{ generation: null }, { generation: null }, { generation: null }],
          [{ generation: null, plan: true }],
          [],
        ];
        for (const c of cases) {
          const f = await liveFact();
          await publishSet(f.factId, f.gagId, c);
          const l = await expectAgreement(f.factId);
          // The recorded fallback is current: no line.
          if (c[0]?.fallback?.routedEngineId === T2I) assert.equal(l[0], null);
        }
      });

      it("says the replacement takes over at Publish once a current one is approved, and not for a stale or other-kind one", async () => {
        const replaced = await liveFact();
        await publishSet(replaced.factId, replaced.gagId, [{ engine: "nano-banana-2" }]);
        await pickReplacements(replaced.factId, replaced.gagId, [GAG_EXAMPLE_KINDS[0]!]);
        assert.deepEqual((await expectAgreement(replaced.factId))[0], { olderEngine: "Nano Banana 2", olderPrompt: false, olderGag: false, replacementApproved: true });
        const staleReplacement = await liveFact();
        await publishSet(staleReplacement.factId, staleReplacement.gagId, [{ engine: "nano-banana-2" }]);
        await pickReplacements(staleReplacement.factId, staleReplacement.gagId, [GAG_EXAMPLE_KINDS[0]!], { engine: "nano-banana-2" });
        assert.equal((await expectAgreement(staleReplacement.factId))[0]?.replacementApproved, false);
        const otherKind = await liveFact();
        await publishSet(otherKind.factId, otherKind.gagId, [{ engine: "nano-banana-2" }]);
        await pickReplacements(otherKind.factId, otherKind.gagId, [GAG_EXAMPLE_KINDS[1]!]);
        assert.equal((await expectAgreement(otherKind.factId))[0]?.replacementApproved, false);
        // The draft's own copy of a picture never carries the live example's line.
        const view = await buildFactGagsView(replaced.factId);
        for (const k of GAG_EXAMPLE_KINDS) assert.equal(view!.gags[0]!.pendingExamples[k]?.outOfDate ?? null, null);
      });

      // A fact never approved cannot hold a live example: the database refuses
      // published gag content on it ("holds published content on fact N, which
      // was never approved for production"), so the line's approved-fact scope
      // is the database itself.
    });
  });

  describe("pictures often failing", () => {
    const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000);

    it(`trips at ${ATTENTION_FAIL_MIN} failures or refusals in the last ${ATTENTION_FAIL_WINDOW} finished renders, not one fewer`, async () => {
      const two = await healthyFact();
      await render(two.factId, null, { failed: true, at: minutesAgo(3) });
      await render(two.factId, null, { refused: true, at: minutesAgo(2) });
      await expectReasons(two.factId, []);
      await render(two.factId, null, { refused: true, at: minutesAgo(1) });
      await expectReasons(two.factId, ["pictures_failing"]);
    });

    it(`ignores a failure older than the last ${ATTENTION_FAIL_WINDOW} finished renders`, async () => {
      const f = await healthyFact();
      // The healthy set is 3 successes; add old failures, then enough newer
      // successes that only two failures stay inside the window.
      for (let i = 0; i < 3; i++) await render(f.factId, null, { failed: true, at: minutesAgo(100 - i) });
      for (let i = 0; i < ATTENTION_FAIL_WINDOW - 2; i++) await render(f.factId, null, { at: minutesAgo(50 - i) });
      await render(f.factId, null, { failed: true, at: minutesAgo(10) });
      await render(f.factId, null, { failed: true, at: minutesAgo(9) });
      await expectReasons(f.factId, []);
    });

    it("counts a picture the fallback drew as a success, and leaves out queued renders", async () => {
      const f = await healthyFact();
      for (let i = 0; i < 3; i++) await render(f.factId, null, { queued: true, at: minutesAgo(4 - i) });
      await render(f.factId, null, { failed: true, at: minutesAgo(1) });
      await render(f.factId, null, { failed: true, at: minutesAgo(1) });
      await render(f.factId, null, { engine: T2I_FALLBACK, fallback: { routedEngineId: T2I }, at: minutesAgo(0) });
      await expectReasons(f.factId, []);
    });

    it(`forgets failures older than ${ATTENTION_FAIL_MAX_AGE_DAYS} days, so a rarely drawn fact clears by itself`, async () => {
      const f = await healthyFact();
      const daysAgo = (d: number) => new Date(Date.now() - d * 86_400_000);
      for (let i = 0; i < ATTENTION_FAIL_MIN; i++) await render(f.factId, null, { failed: true, at: daysAgo(ATTENTION_FAIL_MAX_AGE_DAYS + 1) });
      await expectReasons(f.factId, []);
      for (let i = 0; i < ATTENTION_FAIL_MIN; i++) await render(f.factId, null, { failed: true, at: daysAgo(ATTENTION_FAIL_MAX_AGE_DAYS - 1) });
      await expectReasons(f.factId, ["pictures_failing"]);
    });

    it("does not trip on a deactivated fact", async () => {
      const f = await healthyFact();
      for (let i = 0; i < 4; i++) await render(f.factId, null, { failed: true });
      await db.update(factsTable).set({ isActive: false }).where(eq(factsTable.id, f.factId));
      await expectReasons(f.factId, []);
    });
  });

  it("each reason's count equals its filter's total, in one response", async () => {
    // At least one fact per reason exists by now.
    for (const reason of ATTENTION_REASONS) {
      const res = await request(app).get(`/api/admin/facts?attention=${reason}&limit=1`);
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.ok(res.body.attentionCounts[reason] > 0, `${reason} has a fact`);
      assert.equal(res.body.total, res.body.attentionCounts[reason], reason);
    }
  });

  it("refuses an unknown reason", async () => {
    const res = await request(app).get("/api/admin/facts?attention=bogus");
    assert.equal(res.status, 400);
  });

  describe("the fingerprint fill", () => {
    it("a run in which every fact failed is a failed run; one with any success, or no work, is not", () => {
      assert.throws(() => assertFingerprintFillWorked({ processed: 0, failed: 3 }), /every one of the 3 facts/);
      assert.doesNotThrow(() => assertFingerprintFillWorked({ processed: 1, failed: 3 }));
      assert.doesNotThrow(() => assertFingerprintFillWorked({ processed: 0, failed: 0 }));
    });

    it("fills a deactivated approved fact, and stops at its cap", async () => {
      const a = await healthyFact({ embedding: null, canonicalText: null });
      const b = await healthyFact({ embedding: null, canonicalText: null });
      await db.update(factsTable).set({ isActive: false }).where(eq(factsTable.id, b.factId));
      const missing = async () => (await db.select({ id: factsTable.id }).from(factsTable)
        .where(sql`${factsTable.id} IN ${[a.factId, b.factId]} AND (${factsTable.embedding} IS NULL OR ${factsTable.canonicalText} IS NULL)`)).map((r) => r.id);

      const stubEmbed = async () => Array(384).fill(0.02);
      // Scoped to this test's two facts: an unscoped run rewrites every fact in
      // the shard's shared database that lacks a fingerprint (PR #1213).
      const onlyFactIds = [a.factId, b.factId];
      const one = await backfillEmbeddings({ limit: 1, embed: stubEmbed, onlyFactIds });
      assert.equal(one.processed + one.failed, 1, "a capped run handles one fact");
      await backfillEmbeddings({ limit: 1000, embed: stubEmbed, onlyFactIds });
      assert.deepEqual(await missing(), [], "both facts, live and deactivated, are filled");
      await expectReasons(b.factId, []);
    });
  });

});
