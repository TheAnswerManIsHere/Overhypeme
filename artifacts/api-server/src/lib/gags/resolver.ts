/**
 * @purpose The one place a fact's classification and one of its gags are joined into a render input, and the one answer to "which gags may a caller be offered".
 * @subsystem visual-pipeline
 *
 * Plan docs/plans/PLAN_THREE_GAGS.md, section B. Since migration 0139 a gag's
 * content lives only in `fact_gags`; `facts.enrichment` is the fact's
 * classification and holds no gag (a CHECK refuses one). The planner,
 * compiler and prompt budget still read the shape they always did, an
 * enrichment with a `visualPromptStrategyOverride`: `gagRenderInput` builds it
 * at the moment a render is built, and nothing stores it.
 *
 * Every gag follows the same rules whatever its slot. The default gag is the
 * available gag in the lowest slot; it is derived here and never stored.
 */
import { factPublic } from "../reports/restrictions";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  db,
  factGagsTable,
  factsTable,
  imagePromptAttemptsTable,
  pendingReviewsTable,
  type FactGag,
} from "@workspace/db";
import {
  EMPTY_VISUAL_STRATEGY_OVERRIDE,
  isStandInGagContent,
  visualPromptStrategyOverrideSchema,
  type FactEnrichment,
  mapKinds,
  type PerKind,
  type VisualPromptStrategyOverride,
} from "@workspace/api-zod";
import { publishedDescriptions } from "./descriptions";
import { examplesFor, loadExamples } from "./examples";

export type GagContent = VisualPromptStrategyOverride;

/** The list fields the schema defaults to []: older stored gags can lack any of them. */
const DEFAULTED_LISTS = [
  "requiredVisualDetails",
  "forbiddenVisualDetails",
  "roleBindings",
  "bubbles",
  "compositionGuidance",
  "styleAgnosticPromptAdditions",
  "negativePromptAdditions",
] as const;

/**
 * Stored gag content as a value the editors and readers can take. Migration
 * 0139 moved every old gag byte for byte, so a stored value can be an older,
 * shorter shape (no `roleBindings`, say): the schema fills its defaults. It
 * never refuses: content the schema rejects (an invalid token, say) comes back
 * as stored with its lists filled, so the moderator still sees the text to fix.
 * Read side only; nothing stored changes (Codex, PR #956 round 3).
 */
export function normaliseGagContent(stored: unknown): GagContent | null {
  if (stored == null || typeof stored !== "object" || Array.isArray(stored)) return null;
  const parsed = visualPromptStrategyOverrideSchema.safeParse(stored);
  if (parsed.success) return parsed.data;
  const filled: Record<string, unknown> = { ...EMPTY_VISUAL_STRATEGY_OVERRIDE, ...(stored as Record<string, unknown>) };
  for (const key of DEFAULTED_LISTS) {
    if (!Array.isArray(filled[key])) filled[key] = [];
  }
  return filled as GagContent;
}

type Executor = typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0];

/** The enrichment shape the render pipeline reads: a classification with this gag's content as its override. */
export function gagRenderInput(classification: FactEnrichment, content: GagContent): FactEnrichment {
  return { ...stripGag(classification), visualPromptStrategyOverride: content };
}

/** A classification with no gag in it, whatever was passed. */
export function stripGag(enrichment: FactEnrichment): FactEnrichment {
  if (!("visualPromptStrategyOverride" in enrichment)) return enrichment;
  const copy = { ...enrichment } as Record<string, unknown>;
  delete copy["visualPromptStrategyOverride"];
  return copy as FactEnrichment;
}

/** The content a moderator is working on: the pending change if there is one, else the approved version. */
export function workingContent(gag: FactGag): GagContent | null {
  return ((gag.pendingContent ?? gag.approvedContent) as GagContent | null) ?? null;
}

/** A fact's non-removed gags in slot order. */
export async function loadGags(factId: number, executor: Executor = db): Promise<FactGag[]> {
  return executor
    .select()
    .from(factGagsTable)
    .where(and(eq(factGagsTable.factId, factId), isNull(factGagsTable.removedAt)))
    .orderBy(asc(factGagsTable.slot));
}

/** Non-removed gags of many facts, grouped by fact, each list in slot order. */
export async function loadGagsForFacts(factIds: number[], executor: Executor = db): Promise<Map<number, FactGag[]>> {
  const out = new Map<number, FactGag[]>();
  if (factIds.length === 0) return out;
  const rows = await executor
    .select()
    .from(factGagsTable)
    .where(and(inArray(factGagsTable.factId, factIds), isNull(factGagsTable.removedAt)))
    .orderBy(asc(factGagsTable.factId), asc(factGagsTable.slot));
  for (const r of rows) {
    const list = out.get(r.factId) ?? [];
    list.push(r);
    out.set(r.factId, list);
  }
  return out;
}

export interface AvailableGag {
  gagId: number;
  slot: number;
  content: GagContent;
  /**
   * The approved example render per subject kind (plan PLAN_GAG_EXAMPLES.md):
   * all three, except on a gag approved before example sets (Q11), which may
   * have fewer or none.
   */
  examples: PerKind<number | null>;
  /**
   * The reviewed one-line description of this published content, with
   * personalization tokens still in it; null while it has none (plan
   * PLAN_PHASE7_AI_PICTURE_FLOW.md, lib/gags/descriptions.ts).
   */
  description: string | null;
}

/**
 * The gags a caller without moderator rights may be offered, default first:
 * the PUBLISHED versions of a LIVE fact's non-removed gags, in slot order
 * (migration 0157). A draft change, a draft-only gag and a draft removal are
 * never seen here; the published set keeps being served until the draft is
 * published. Empty for an inactive fact.
 *
 * The backfilled stand-in ("{NAME} stands there confidently.", `isStandIn`)
 * is never offered (David, Q8, Issue #1014): a fact whose only approved gag
 * is the stand-in offers no gag until a real one is approved.
 *
 * Phase 7's contract (plan PLAN_THREE_GAGS.md, decisions 13 and 15): its
 * picker lists exactly these, offers a choice wherever there is more than
 * one, and draws through `resolveOfferedGag`. Tested in availableGags.test.ts.
 */
export async function availableGags(factId: number): Promise<AvailableGag[]> {
  // Content and examples are two reads, and a publish swaps both in one
  // transaction, so they run in one read-only repeatable-read transaction: a
  // member gets the whole previous published set or the whole new one, never
  // a mixture (plan PLAN_FACT_LIFECYCLE_REBUILD.md, Runtime Behavior). No
  // caller can supply its own executor: an ordinary transaction is not one
  // snapshot across two statements (Codex, PR #1133 round 1).
  return db.transaction((tx) => readPublishedGags(factId, tx), { isolationLevel: "repeatable read", accessMode: "read only" });
}

/**
 * The offered gags of the listed facts, in fact then slot order: a public
 * fact's non-removed gags with published content, the stand-in left out. The
 * one statement of that rule, read by `availableGags` and
 * `offeredExamplePictures` alike; only ever called inside a snapshot.
 */
async function readOfferedGagRows(factIds: number[], executor: Executor): Promise<FactGag[]> {
  if (factIds.length === 0) return [];
  const rows = await executor
    .select({ gag: factGagsTable })
    .from(factGagsTable)
    .innerJoin(factsTable, eq(factsTable.id, factGagsTable.factId))
    .where(and(
      inArray(factGagsTable.factId, factIds),
      factPublic(),
      isNull(factGagsTable.removedAt),
      sql`${factGagsTable.approvedContent} IS NOT NULL`,
    ))
    .orderBy(asc(factGagsTable.factId), asc(factGagsTable.slot));
  return rows.map(({ gag }) => gag).filter((gag) => !isStandIn(gag.approvedContent));
}

/** The two reads behind `availableGags`; only ever called inside its snapshot. */
async function readPublishedGags(factId: number, executor: Executor): Promise<AvailableGag[]> {
  const gags = await readOfferedGagRows([factId], executor);
  const [examples, descriptions] = await Promise.all([
    loadExamples(gags.map((gag) => gag.id), executor),
    publishedDescriptions(gags.map((gag) => ({ gagId: gag.id, approvedContent: gag.approvedContent })), executor),
  ]);
  return gags.map((gag) => {
    const set = examplesFor(examples, gag.id).approved;
    return {
      gagId: gag.id,
      slot: gag.slot,
      content: normaliseGagContent(gag.approvedContent)!,
      examples: mapKinds((k) => set[k]?.attemptId ?? null),
      description: descriptions.get(gag.id) ?? null,
    };
  });
}

/** An offered example's picture for a fact: the approved example attempt and the shape it was drawn in. */
export interface OfferedExamplePicture { attemptId: number; renderControls: unknown }

/**
 * For each listed fact, the example its phone card shows (Issue #1673; plan
 * PLAN_FACTS_HERO_HARDENING.md): the approved male example of the first
 * offered gag that has one — the example the fact page shows first, since it
 * lists only offered gags with a male example. Facts without one are absent.
 *
 * The same rule and snapshot as `availableGags` (`readOfferedGagRows`), for a
 * whole batch in three statements however many facts it holds.
 */
export async function offeredExamplePictures(factIds: number[]): Promise<Map<number, OfferedExamplePicture>> {
  const out = new Map<number, OfferedExamplePicture>();
  if (factIds.length === 0) return out;
  return db.transaction(async (tx) => {
    const gags = await readOfferedGagRows(factIds, tx);
    const examples = await loadExamples(gags.map((g) => g.id), tx);
    const chosen = new Map<number, number>();
    for (const g of gags) {
      if (chosen.has(g.factId)) continue;
      const male = examplesFor(examples, g.id).approved.male?.attemptId;
      if (male != null) chosen.set(g.factId, male);
    }
    if (chosen.size === 0) return out;
    const attempts = await tx
      .select({ id: imagePromptAttemptsTable.id, renderControls: imagePromptAttemptsTable.renderControls })
      .from(imagePromptAttemptsTable)
      .where(inArray(imagePromptAttemptsTable.id, [...chosen.values()]));
    const controls = new Map(attempts.map((a) => [a.id, a.renderControls]));
    for (const [factId, attemptId] of chosen) out.set(factId, { attemptId, renderControls: controls.get(attemptId) ?? null });
    return out;
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}

/**
 * The public address of an offered gag's approved example image. The route
 * behind it serves an attempt only while `availableGags` offers it, to anyone,
 * signed in or not (Launch Phase 7, increment 3, "Examples in public").
 */
export function exampleImagePath(attemptId: number): string {
  return `/api/member-pictures/examples/${attemptId}/image`;
}

/** The address of an offered example's saved copy with its face cut-out baked in (#1910): served while the example is offered and has a placement. */
export function exampleCutoutPath(attemptId: number): string {
  return `/api/member-pictures/examples/${attemptId}/cutout`;
}

export class GagNotAvailableError extends Error {
  constructor(public readonly factId: number, public readonly gagId: number | null) {
    super(gagId == null ? `Fact ${factId} has no available gag.` : `Gag ${gagId} is not available on fact ${factId}.`);
    this.name = "GagNotAvailableError";
  }
}

/**
 * Resolve the gag a caller without moderator rights draws: the named one if it
 * is available, else (no name) the default gag. Phase 7's AI-picture flow and
 * its picker call this, so the "only an available gag" rule cannot be skipped.
 */
export async function resolveOfferedGag(factId: number, gagId: number | null): Promise<AvailableGag> {
  const available = await availableGags(factId);
  const chosen = gagId == null ? available[0] : available.find((g) => g.gagId === gagId);
  if (!chosen) throw new GagNotAvailableError(factId, gagId);
  return chosen;
}

/**
 * The gag a moderator-side surface uses when it needs "the fact's gag" and has
 * no specific one (comparison runs, the prompt preview, the gag writer's
 * context): the default gag, the lowest-slot APPROVED one, as `availableGags`
 * puts first. Only a fact with nothing approved (first-time moderation) falls
 * back to its lowest-slot pending content; an approved stand-in scene counts
 * as nothing approved while any real version exists (`isStandIn`). Approved-first across the whole set,
 * never per slot: a pending-only gag in a lower slot must not displace an
 * approved one above it (Codex, PR #956 round 1).
 */
export async function primaryGag(factId: number, executor: Executor = db): Promise<{ gag: FactGag; content: GagContent } | null> {
  const gags = await loadGags(factId, executor);
  const approved = gags.find((g) => g.approvedContent != null && !isStandIn(g.approvedContent));
  if (approved) return { gag: approved, content: approved.approvedContent as GagContent };
  const pending = gags.find((g) => g.pendingContent != null);
  if (pending) return { gag: pending, content: pending.pendingContent as GagContent };
  // Only the stand-in exists: it is still the fact's gag, as before.
  const standIn = gags.find((g) => g.approvedContent != null);
  return standIn ? { gag: standIn, content: standIn.approvedContent as GagContent } : null;
}

/**
 * The stand-in scene a backfill stamped on a fact with none (migration 0092,
 * `PLACEHOLDER_CORE_SCENE_OVERRIDE`) is approved content nobody wrote. A
 * surface choosing "the fact's gag" passes over it while a real version
 * exists (a pending change, or another approved gag): a comparison judged
 * the stand-in on fact 41 while its real scene waited as a pending change.
 */
const isStandIn = isStandInGagContent;

/**
 * The gag a moderation-side surface reads when it needs "the review's gag"
 * (the preview, the gag writer's cycle hash, the approve-the-gags gate): the
 * lowest-slot non-removed gag with content, and its WORKING content (the
 * pending change if there is one, else the approved version).
 */
export async function primaryWorkingGag(factId: number, executor: Executor = db): Promise<{ gag: FactGag; content: GagContent } | null> {
  for (const gag of await loadGags(factId, executor)) {
    const content = workingContent(gag);
    if (content) return { gag, content };
  }
  return null;
}

// ─── Where a gag's renders take their classification from ─────────────────

export interface GagRenderContext {
  factId: number;
  /** The fact's template text (locked). */
  factText: string;
  /** The fact's stored classification. */
  classification: unknown;
  /** The open review the fact is in, if any; renders made now are recorded against it. */
  reviewId: number | null;
  /** The open review's stage, or null with no review. */
  stage: string | null;
  isActive: boolean;
}

/** The fact's open (unresolved) moderation review, if any. */
export async function openReviewForFact(factId: number, executor: Executor = db) {
  const [review] = await executor
    .select({
      id: pendingReviewsTable.id,
      workflowStage: pendingReviewsTable.workflowStage,
      status: pendingReviewsTable.status,
    })
    .from(pendingReviewsTable)
    .where(and(eq(pendingReviewsTable.stagingFactId, factId), eq(pendingReviewsTable.status, "pending")))
    .orderBy(desc(pendingReviewsTable.id))
    .limit(1);
  return review ?? null;
}

export async function loadGagRenderContext(factId: number, executor: Executor = db): Promise<GagRenderContext | null> {
  const [fact] = await executor
    .select({ id: factsTable.id, text: factsTable.text, enrichment: factsTable.enrichment, isActive: factsTable.isActive })
    .from(factsTable)
    .where(eq(factsTable.id, factId))
    .limit(1);
  if (!fact) return null;
  const review = await openReviewForFact(factId, executor);
  return {
    factId,
    factText: fact.text,
    classification: fact.enrichment,
    reviewId: review?.id ?? null,
    stage: review?.workflowStage ?? null,
    isActive: fact.isActive,
  };
}
