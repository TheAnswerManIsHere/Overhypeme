/**
 * Image engine routing (launch Phase 8, plan PLAN_PHASE8_ENGINE_EVALUATION.md,
 * A and B, as amended by PLAN_AI_SETTINGS_IN_CODE.md): the engine per render
 * mode is set in code, an attempt records the engine that draws it at
 * construction, the moderation hash folds in the engine a render would use
 * NOW, and a retired config key can change none of it. There is no engines
 * table (decisions.md 2026-11-14), so a test that switches an engine off flips
 * the catalogue definition itself and restores it after each test.
 */
import { describe, it, before, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import request from "supertest";
import { db } from "@workspace/db";
import {
  adminConfigTable,
  factsTable,
  imagePromptAttemptsTable,
  usersTable,
} from "@workspace/db/schema";
import { eq, inArray, like } from "drizzle-orm";
import type { FactEnrichment } from "@workspace/api-zod";

import {
  attemptImageEngineId,
  currentImageEngineIds, currentRenderRouting,
  IMAGE_ENGINE_IDS,
  ImageEngineRoutingError,
  resolveImageEngine,
} from "../lib/imageEngineRouting.js";
import { bustConfigCache } from "../lib/adminConfig.js";
import { ALL_ENGINES } from "../lib/engines/index.js";
import { NANO_BANANA_2_SIZES } from "../lib/engines/nano-banana-2.js";
import { MUSE_IMAGE } from "../lib/engines/muse-image.js";
import { NANO_BANANA_PRO } from "../lib/engines/nano-banana-pro.js";
import { testEngineRow } from "./helpers/testEngines.js";
import { computeScenarioInputHash } from "../lib/reviewRenderScenarios.js";
import { isAttemptStale } from "../lib/factRenderScenarios.js";
import { imageGenerationHandler } from "../lib/imagePromptJobs.js";
import { __setRenderFalForTest } from "../lib/renderFalTransport.js";
import adminRouter from "../routes/admin.js";
import { buildTestApp } from "./helpers/buildTestApp.js";

const PREFIX = "t-ier-";
const USER_PREFIX = "t-ier-u-";
const RETIRED_KEYS = ["image_engine_t2i", "image_engine_i2i"] as const;

const ENRICHMENT: FactEnrichment = {
  primaryArchetype: "superhuman_physical_feat",
  subtype: "force_scaled_action",
  modifiers: [],
  visualLiteralness: "literal_dramatization",
  visualComplexity: "medium",
  overhypeFit: "strong",
  adultSuitability: "safe",
  adultSuitabilityNotes: "",
  suggestedHashtags: [],
  taxonomyConfidence: 0.9,
  adminReviewNotes: "",
  culturalReferences: [],
  semanticEntities: [],
  characters: [],
};

let adminUserId: string;
const factIds: number[] = [];
/** Catalogue definitions a test switched off, with their original value; restored after each test. */
const switchedOff = new Map<string, boolean>();
let savedKeys: Array<typeof adminConfigTable.$inferSelect> = [];

async function restore(): Promise<void> {
  for (const [id, isActive] of switchedOff) ALL_ENGINES.find((e) => e.id === id)!.isActive = isActive;
  switchedOff.clear();
  await db.delete(adminConfigTable).where(inArray(adminConfigTable.key, [...RETIRED_KEYS]));
  if (savedKeys.length) await db.insert(adminConfigTable).values(savedKeys);
  bustConfigCache();
}

function switchOff(id: string): void {
  const def = ALL_ENGINES.find((e) => e.id === id)!;
  if (!switchedOff.has(id)) switchedOff.set(id, def.isActive);
  def.isActive = false;
}

async function setRetiredKey(key: string, value: string): Promise<void> {
  await db.insert(adminConfigTable)
    .values({ key, value, dataType: "text", label: "test", description: "test", isPublic: false })
    .onConflictDoUpdate({ target: adminConfigTable.key, set: { value } });
  bustConfigCache();
}

// One process runs a whole shard, so a hook at file level would reach every file in it.
describe("imageEngineRouting", () => {
before(async () => {
  savedKeys = await db.select().from(adminConfigTable).where(inArray(adminConfigTable.key, [...RETIRED_KEYS]));
  adminUserId = `${USER_PREFIX}${randomUUID()}`;
  await db.insert(usersTable).values({ id: adminUserId, email: `${adminUserId}@test.local`, isAdmin: true, membershipTier: "legendary" });
  process.env["FAL_KEY"] ||= "test-key";
});

afterEach(async () => {
  await restore();
});

after(async () => {
  if (factIds.length) await db.delete(factsTable).where(inArray(factsTable.id, factIds));
  await db.delete(usersTable).where(like(usersTable.id, `${USER_PREFIX}%`));
  await restore();
});

describe("resolveImageEngine", () => {
  it("routes each look class and mode to the engines set in code, whatever the retired keys say", async () => {
    await setRetiredKey("image_engine_t2i", "flux-3");
    await setRetiredKey("image_engine_i2i", "flux-3-edit");
    assert.deepEqual(IMAGE_ENGINE_IDS, {
      photoreal: { t2i: "gpt-image-2-6", i2i: "gpt-image-2-6-edit" },
      styled: { t2i: "nano-banana-2-1", i2i: "nano-banana-2-1-edit" },
    });
    assert.deepEqual(await currentImageEngineIds(), { t2i: "gpt-image-2-6", i2i: "gpt-image-2-6-edit" }, "no look is photoreal");
    assert.deepEqual(await currentImageEngineIds("styled"), { t2i: "nano-banana-2-1", i2i: "nano-banana-2-1-edit" });
    assert.deepEqual((await currentRenderRouting()).recipeVersions, { t2i: null, i2i: null }, "no prompt recipe is promoted: both modes read the baseline");
    assert.equal((await resolveImageEngine("t2i")).id, "gpt-image-2-6");
    assert.equal((await resolveImageEngine("i2i")).id, "gpt-image-2-6-edit");
    assert.equal((await resolveImageEngine("t2i", null, "styled")).id, "nano-banana-2-1");
    assert.equal((await resolveImageEngine("i2i", null, "styled")).id, "nano-banana-2-1-edit");
  });

  it("every engine a look class routes to can draw its mode", async () => {
    for (const lookClass of ["photoreal", "styled"] as const) {
      for (const mode of ["t2i", "i2i"] as const) {
        const engine = await resolveImageEngine(mode, null, lookClass);
        assert.equal(engine.imageMode, mode, `${lookClass} ${mode}`);
      }
    }
  });

  it("an override wins, and the engine it returns carries the code's definition", async () => {
    const engine = await resolveImageEngine("t2i", "muse-image");
    assert.equal(engine.id, "muse-image");
    assert.equal(engine.endpointId, MUSE_IMAGE.endpointId);
    assert.equal(engine.imageMode, "t2i");
    assert.ok(engine.sizeVocabulary);
  });

  it("refuses, never defaults: no code definition, inactive, non-image, wrong mode, no vocabulary", async () => {
    const orphan = `${PREFIX}${randomUUID().slice(0, 12)}`;
    // An active engine with no size vocabulary: a clone of one that has none.
    const noVocabulary = `${PREFIX}novocab-${randomUUID().slice(0, 8)}`;
    testEngineRow(NANO_BANANA_PRO, noVocabulary, noVocabulary);
    const cases: Array<[string, boolean, "t2i" | "i2i", string]> = [
      [orphan, false, "t2i", "not in the catalogue"],
      ["muse-image", true, "t2i", "inactive"],
      ["openai-general", false, "t2i", "kind is llm"],
      ["nano-banana-2-edit", false, "t2i", "draws pictures from a reference photo instead"],
      [noVocabulary, false, NANO_BANANA_PRO.imageMode as "t2i" | "i2i", "no size vocabulary"],
    ];
    for (const [id, off, mode, why] of cases) {
      if (off) switchOff(id);
      await assert.rejects(resolveImageEngine(mode, id), (err: unknown) =>
        err instanceof ImageEngineRoutingError && err.message.includes(why), `${id}: ${why}`);
      await restore();
    }
  });
});

describe("the retired engines (prompt tuner plan, E. Retirements)", () => {
  const RETIRED = [
    "flux-pro-v1-1", "flux-2-pro", "flux-3", "flux-3-edit", "seedream-5-pro", "seedream-5-pro-edit",
    "nano-banana-pro", "nano-banana-pro-t2i", "gpt-image-2", "gpt-image-2-edit", "gpt-image-2-5", "gpt-image-2-5-edit",
  ];
  const KEPT = ["nano-banana-2", "nano-banana-2-edit", "nano-banana-2-1", "nano-banana-2-1-edit", "gpt-image-2-6", "gpt-image-2-6-edit", "muse-image", "muse-image-edit"];

  it("stay in the catalogue, so old results still name them, but none is active", () => {
    for (const id of RETIRED) {
      const def = ALL_ENGINES.find((e) => e.id === id);
      assert.ok(def, `${id} is still in the catalogue`);
      assert.equal(def!.isActive, false, `${id} is retired`);
    }
  });

  it("every kept image engine is active, and no other image engine is", () => {
    const activeImage = ALL_ENGINES.filter((e) => e.kind === "image" && e.isActive).map((e) => e.id).sort();
    assert.deepEqual(activeImage, [...KEPT].sort());
  });

  it("a retired engine cannot draw, even when named", async () => {
    for (const id of RETIRED) {
      const def = ALL_ENGINES.find((e) => e.id === id)!;
      const mode = (def.imageMode ?? "t2i") as "t2i" | "i2i";
      await assert.rejects(resolveImageEngine(mode, id), (err: unknown) =>
        err instanceof ImageEngineRoutingError && err.message.includes("inactive"), id);
    }
  });
});

describe("attribution", () => {
  it("a stored engine wins; a null left by an older release reads as that release's engine for its mode", () => {
    assert.equal(attemptImageEngineId({ actualImageEngineId: "x-engine", generationMode: "i2i" }), "x-engine");
    assert.equal(attemptImageEngineId({ actualImageEngineId: null, generationMode: "i2i" }), "nano-banana-2-edit");
    assert.equal(attemptImageEngineId({ actualImageEngineId: null, generationMode: "t2i" }), "nano-banana-2");
  });

  it("the moderation hash follows the mode's current engine, and an older attempt reads stale", () => {
    const engines = { t2i: "nano-banana-2", i2i: "nano-banana-2-edit" };
    const before = computeScenarioInputHash("generic_t2i", 1, "{NAME} lifts a truck.", ENRICHMENT, engines);
    const changedOtherMode = computeScenarioInputHash("generic_t2i", 1, "{NAME} lifts a truck.", ENRICHMENT, { ...engines, i2i: "other" });
    const changedOwnMode = computeScenarioInputHash("generic_t2i", 1, "{NAME} lifts a truck.", ENRICHMENT, { ...engines, t2i: "other" });
    assert.equal(changedOtherMode, before, "the i2i key does not touch a t2i scenario");
    assert.notEqual(changedOwnMode, before);
    const attempt = { reviewRenderInputHash: before } as never;
    assert.equal(isAttemptStale(attempt, before), false);
    assert.equal(isAttemptStale(attempt, changedOwnMode), true);
  });
});

describe("the worker renders through the engine recorded at construction", () => {
  it("an attempt renders through its recorded engine's code definition, and records its request settings", async () => {
    const [fact] = await db.insert(factsTable).values({ text: "{NAME} lifts a truck.", isActive: false, enrichment: ENRICHMENT }).returning({ id: factsTable.id });
    factIds.push(fact!.id);
    const [attempt] = await db.insert(imagePromptAttemptsTable).values({
      factId: fact!.id,
      renderJobId: randomUUID(),
      generationMode: "t2i",
      subjectRenderMode: "t2i_fallback",
      targetEngine: "nano_banana_2",
      // An attempt queued before routing moved off Nano Banana 2 still renders through it.
      actualImageEngineId: "nano-banana-2",
      sourceImageAnalysis: {} as never,
      identityPolicy: {} as never,
      renderControls: { aspectRatio: "portrait" } as never,
      factEnrichmentSnapshot: ENRICHMENT as never,
      archetypeStrategyVersion: "v2",
      compiledPrompt: { imagePrompt: "a truck, lifted" } as never,
    }).returning({ id: imagePromptAttemptsTable.id });

    const calls: Array<{ endpoint: string; input: Record<string, unknown> }> = [];
    __setRenderFalForTest({
      async submit(endpoint, input) {
        calls.push({ endpoint, input });
        throw new Error("stub: stop before download");
      },
      async status() { return "UNKNOWN"; },
      async result() { throw new Error("unused"); },
      async history() { throw new Error("unused"); },
    });
    // The key is set here, around the one call that needs it: the suite shares
    // one process, and another file's tests (falPricing) delete both key
    // variables, so a key set once in `before` may be gone by now (PR #1071's CI).
    const savedKey = process.env["FAL_KEY"];
    process.env["FAL_KEY"] ||= "test-key";
    try {
      await imageGenerationHandler.run({ attemptId: attempt!.id }, {} as never);
    } finally {
      __setRenderFalForTest(null);
      if (savedKey === undefined) delete process.env["FAL_KEY"]; else process.env["FAL_KEY"] = savedKey;
    }
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.endpoint, "fal-ai/nano-banana-2", "the code's endpoint");
    const codeResolutions = NANO_BANANA_2_SIZES.options.map((o) => (o.params as Record<string, unknown>)["resolution"]);
    assert.ok(codeResolutions.includes(calls[0]!.input["resolution"]), `a resolution from the code's vocabulary, got ${String(calls[0]!.input["resolution"])}`);
    const [row] = await db.select().from(imagePromptAttemptsTable).where(eq(imagePromptAttemptsTable.id, attempt!.id));
    assert.equal(row!.actualImageEngineId, "nano-banana-2");
  });
});

describe("a render is routed by its look, resolved once at queue time (compiler review, Phase 1)", () => {
  const LOOK = `${PREFIX}look-${randomUUID().slice(0, 8)}`;
  const queued: number[] = [];

  async function enqueue(lookStyleId: string | null) {
    const { buildAndEnqueueImagePromptAttempt } = await import("../lib/imagePromptAttempts.js");
    const { resolveRenderReviewInput } = await import("../lib/imagePrompt/resolveRenderReviewInput.js");
    const { syntheticAnalysisForReference, defaultScenarioRenderControls } = await import("../lib/reviewRenderScenarios.js");
    const [fact] = await db.insert(factsTable).values({ text: "{NAME} lifts a truck.", isActive: false, enrichment: ENRICHMENT }).returning({ id: factsTable.id });
    factIds.push(fact!.id);
    const resolved = await resolveRenderReviewInput("{NAME} lifts a truck.", ENRICHMENT, {
      subjectRenderMode: "human_identity_i2i",
      sourceImageAnalysis: syntheticAnalysisForReference("male"),
      referenceImageUrl: "https://example.com/ref.png",
      lookStyleId,
      renderControls: defaultScenarioRenderControls(),
    });
    const { attemptId } = await buildAndEnqueueImagePromptAttempt({
      factId: fact!.id, userId: null, enrichment: ENRICHMENT, renderedFactText: resolved.renderedFactText,
      analysis: resolved.analysis, subjectRenderMode: resolved.subjectRenderMode, identityPolicy: resolved.identityPolicy,
      renderControls: resolved.renderControls,
    });
    queued.push(attemptId);
    const [row] = await db.select().from(imagePromptAttemptsTable).where(eq(imagePromptAttemptsTable.id, attemptId));
    return { resolved, row: row! };
  }

  before(async () => {
    const { lookStylesTable } = await import("@workspace/db/schema");
    await db.insert(lookStylesTable).values({ id: LOOK, label: "Test look", promptSuffix: "Rendered as a watercolour.", promptSuffixReference: "Repainted as a watercolour.", isActive: true });
  });

  after(async () => {
    const { lookStylesTable, asyncJobsTable } = await import("@workspace/db/schema");
    for (const id of queued) await db.delete(asyncJobsTable).where(inArray(asyncJobsTable.dedupeKey, [`image_prompt:attempt:${id}`, `image_prompt_generation:attempt:${id}`]));
    if (queued.length) await db.delete(imagePromptAttemptsTable).where(inArray(imagePromptAttemptsTable.id, queued));
    await db.delete(lookStylesTable).where(eq(lookStylesTable.id, LOOK));
  });

  it("no look goes to GPT Image 2.6 and a chosen look to Nano Banana 2.1, each with the look frozen on the attempt", async () => {
    const plain = await enqueue(null);
    assert.equal(plain.resolved.lookClass, "photoreal");
    assert.equal(plain.row.actualImageEngineId, "gpt-image-2-6-edit");
    assert.equal((plain.row.renderControls as { resolvedRenderStyle?: { selection: string } }).resolvedRenderStyle?.selection, "default");

    const styled = await enqueue(LOOK);
    assert.equal(styled.resolved.lookClass, "styled");
    assert.equal(styled.row.actualImageEngineId, "nano-banana-2-1-edit");
    const frozen = (styled.row.renderControls as { resolvedRenderStyle?: { selection: string; prompt: string; styleId: string } }).resolvedRenderStyle;
    assert.equal(frozen?.selection, "selected");
    assert.equal(frozen?.styleId, LOOK);
    assert.equal(frozen?.prompt, "Repainted as a watercolour.", "the reference-photo variant, frozen as resolved");
  });

  it("a look edited after queueing changes neither the queued engine nor its frozen style text", async () => {
    const { lookStylesTable } = await import("@workspace/db/schema");
    const styled = await enqueue(LOOK);
    await db.update(lookStylesTable).set({ promptSuffixReference: "Redrawn as a charcoal sketch.", isActive: false }).where(eq(lookStylesTable.id, LOOK));
    try {
      const [row] = await db.select().from(imagePromptAttemptsTable).where(eq(imagePromptAttemptsTable.id, styled.row.id));
      assert.equal(row!.actualImageEngineId, "nano-banana-2-1-edit");
      assert.equal((row!.renderControls as { resolvedRenderStyle?: { prompt: string } }).resolvedRenderStyle?.prompt, "Repainted as a watercolour.");
    } finally {
      await db.update(lookStylesTable).set({ promptSuffixReference: "Repainted as a watercolour.", isActive: true }).where(eq(lookStylesTable.id, LOOK));
    }
  });

  it("an unusable look is refused before anything is stored, never treated as no look", async () => {
    const { RenderStyleRefusedError } = await import("../lib/imagePrompt/styleResolution.js");
    const before = queued.length;
    await assert.rejects(enqueue(`${PREFIX}missing-look`), (err: unknown) => err instanceof RenderStyleRefusedError && err.reason === "not_found");
    assert.equal(queued.length, before, "no attempt was queued");
  });
});

describe("the retired keys", () => {
  it("the generic config route refuses both", async () => {
    const app = buildTestApp({ kind: "authenticated", userId: adminUserId }, adminRouter);
    for (const key of RETIRED_KEYS) {
      const res = await request(app).patch(`/api/admin/config/${key}`).send({ value: "anything" });
      assert.equal(res.status, 403, key);
    }
    assert.deepEqual(await currentImageEngineIds(), { t2i: "gpt-image-2-6", i2i: "gpt-image-2-6-edit" });
  });
});
});
