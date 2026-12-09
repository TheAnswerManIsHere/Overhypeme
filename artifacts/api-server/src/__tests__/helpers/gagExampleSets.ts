/**
 * Test helpers for a gag's example renders and sets (migration 0143, 0157;
 * plan docs/plans/PLAN_FACT_LIFECYCLE_REBUILD.md, item 12): a finished render
 * of given content for one subject kind, and a complete male, female and pet
 * set recorded at either stage, so a test can meet the go-live rule. Since
 * the Phase 7 amendment (plan PLAN_PHASE7_AI_PICTURE_FLOW.md) the go-live rule
 * also asks a new or changed gag for a reviewed description of its content, so
 * `giveExampleSet` records one too (`giveReviewedDescription`); a test of that
 * rule removes it or calls `insertExampleRender` alone. Since the face
 * cut-out hardening (Issue #1733, plan PLAN_EXAMPLE_MASK_HARDENING.md) a gag's
 * male example also needs a face cut-out placement, so `giveExampleSet` places
 * one (`givePlacement`); a test of that rule passes `{ placement: false }`.
 */
import { randomUUID } from "node:crypto";
import { db, exampleFaceMasksTable, factGagDescriptionsTable, factGagExamplesTable } from "@workspace/db";
import { gagContentFingerprint } from "../../lib/gags/descriptions";
import { imagePromptAttemptsTable } from "@workspace/db/schema";
import { GAG_EXAMPLE_KINDS, SCENARIO_FOR_KIND, buildPlaceholderFactEnrichment, type GagExampleKind } from "@workspace/api-zod";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Executor = typeof db | Tx;

/** A finished (or failed) unstyled render of `content` for one kind. */
export async function insertExampleRender(
  factId: number,
  gagId: number,
  content: unknown,
  kind: GagExampleKind,
  opts: { failed?: boolean; executor?: Executor } = {},
): Promise<number> {
  const [row] = await (opts.executor ?? db).insert(imagePromptAttemptsTable).values({
    factId,
    gagId,
    reviewRenderScenarioKey: SCENARIO_FOR_KIND[kind],
    renderJobId: randomUUID(),
    generationMode: "t2i",
    subjectRenderMode: "t2i_fallback",
    targetEngine: "nano_banana_2",
    sourceImageAnalysis: {} as never,
    identityPolicy: {} as never,
    renderControls: {} as never,
    factEnrichmentSnapshot: { ...buildPlaceholderFactEnrichment(), visualPromptStrategyOverride: content } as never,
    archetypeStrategyVersion: "v2",
    generatedImageObjectPath: opts.failed ? null : `/objects/ai-bg-v2/${factId}/${randomUUID()}.png`,
    error: opts.failed ? "vendor failed" : null,
  }).returning({ id: imagePromptAttemptsTable.id });
  return row!.id;
}

/** Record a complete set of renders of `content` as the gag's examples at `stage`. Returns the attempt ids per kind. */
export async function giveExampleSet(
  factId: number,
  gagId: number,
  content: unknown,
  stage: "approved" | "pending",
  executor: Executor = db,
  opts: { placement?: boolean } = {},
): Promise<Record<GagExampleKind, number>> {
  const out = {} as Record<GagExampleKind, number>;
  for (const kind of GAG_EXAMPLE_KINDS) {
    out[kind] = await insertExampleRender(factId, gagId, content, kind, { executor });
    await executor.insert(factGagExamplesTable).values({ gagId, subjectKind: kind, stage, attemptId: out[kind] });
  }
  await giveReviewedDescription(gagId, content, executor);
  if (opts.placement !== false) await givePlacement(out.male, executor);
  return out;
}

/** A valid face cut-out placement on one example picture, as a moderator's Save leaves it. */
export const TEST_PLACEMENT = { oval: { x: 0.4, y: 0.2, w: 0.2, h: 0.3 }, label: { x: 0.3, y: 0.62, w: 0.4, h: 0.07 }, bend: null, rotation: null, tip: null };
export async function givePlacement(attemptId: number, executor: Executor = db): Promise<void> {
  await executor.insert(exampleFaceMasksTable).values({ attemptId, mask: TEST_PLACEMENT }).onConflictDoNothing();
}

/** A reviewed description of `content` on the gag (no reviewer), as a moderator's approval leaves it. */
export async function giveReviewedDescription(gagId: number, content: unknown, executor: Executor = db, text = "{NAME} does the thing."): Promise<void> {
  const fp = gagContentFingerprint(content);
  if (!fp) return;
  const now = new Date();
  await executor.insert(factGagDescriptionsTable)
    .values({ gagId, contentFingerprint: fp, text, origin: "moderator", reviewedAt: now })
    .onConflictDoUpdate({ target: [factGagDescriptionsTable.gagId, factGagDescriptionsTable.contentFingerprint], set: { text, origin: "moderator", reviewedAt: now } });
}

