/**
 * @purpose The one rule for a fact going live: between one and three gags, each with an approved male, female and pet render of its current content.
 * @subsystem visual-pipeline
 *
 * Plan docs/plans/PLAN_FACT_LIFECYCLE_REBUILD.md, oracle item 12 and the
 * Source-of-Truth Analysis (*Whether a fact may go live*): one predicate,
 * evaluated server-side on the DRAFT set at "Approve for production" and
 * "Publish changes", and on the PUBLISHED set at activation and
 * "Reactivate". It replaces the old gate, which asked for one approved gag
 * and let unfinished ones stay hidden.
 *
 * The sets (migration 0157, lib/db/src/schema/factGags.ts):
 *   - draft: every non-removed gag not removed in the draft; its content is
 *     its pending content, else its published content; its examples are its
 *     pending picks when it has pending content, else its published examples.
 *   - published: every non-removed gag with published content, with its
 *     published examples.
 * "Of its current content" is checked against each example's own frozen
 * render input (`sameRenderedGag`), not assumed from the write path.
 * Grandfathering (Q11) does not exempt a gag here: it only keeps a gag
 * offered; going live again needs a full set (plan, *Questions for David*).
 *
 * Each gag's male example (its hero render, the one the public sees) also
 * needs a valid face cut-out placement (Issue #1733; plan
 * docs/plans/PLAN_EXAMPLE_MASK_HARDENING.md, David's Q12: 1, 2026-12-09).
 * Inside a transaction the placements are read FOR SHARE, so a Clear racing
 * a publish waits for its commit. Clearing a live fact's placement stays
 * allowed; the fact is held to the rule when it next goes live.
 */
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db, factGagsTable, imagePromptAttemptsTable, type FactGag } from "@workspace/db";
import { GAG_EXAMPLE_KINDS, MAX_GAGS_PER_FACT, REQUIRED_GAG_EXAMPLE_KINDS, gagName, joinWithAnd, type GagExampleKind } from "@workspace/api-zod";
import { examplesFor, loadExamples, type GagExamples } from "./examples";
import { sameRenderedGag } from "./gagStore";
import { missingDescriptionsForPublish } from "./descriptions";
import { ordinalsOf } from "./ordinals";
import { loadFaceMasks } from "../exampleFaceMasks";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Executor = typeof db | Tx;

export type GagSet = "draft" | "published";

/** One gag of a set that is not ready, and why. */
export interface GagGoLiveGap {
  slot: number;
  /** Its name in the refusal: place in the fact's current list (lib/gags/ordinals.ts). */
  ordinal: number;
  /** Kinds with no approved render. */
  missing: GagExampleKind[];
  /** Kinds whose approved render shows other content than the gag holds. */
  outdated: GagExampleKind[];
  /**
   * The draft set only: the gag's content is new or changed in this publish
   * and has no reviewed description (plan PLAN_PHASE7_AI_PICTURE_FLOW.md,
   * *Coverage is kept at publication*; lib/gags/descriptions.ts).
   */
  needsDescription?: boolean;
  /** Its male example has no face cut-out placed (Issue #1733). */
  needsFaceMask?: boolean;
}

export interface GoLiveCheck {
  ok: boolean;
  /** How many gags the set holds. */
  gagCount: number;
  gaps: GagGoLiveGap[];
}

/** A gag's content and examples as the named set holds them; null when the gag is not in that set. */
function gagInSet(gag: FactGag, examples: GagExamples, set: GagSet): { content: unknown; examples: GagExamples["approved"] } | null {
  if (gag.removedAt != null || (set === "draft" && gag.draftRemoved)) return null;
  const draftChange = set === "draft" && gag.pendingContent != null;
  const content = draftChange ? gag.pendingContent : gag.approvedContent;
  return content == null ? null : { content, examples: draftChange ? examples.pending : examples.approved };
}

/**
 * Evaluate the go-live rule on one of a fact's gag sets. Call inside the
 * transaction that acts on it, with the fact locked. A caller that has just
 * read (and locked) the fact's non-removed gags passes them in.
 */
export async function checkGoLive(factId: number, set: GagSet, executor: Executor = db, loaded?: FactGag[]): Promise<GoLiveCheck> {
  const gags = loaded ?? await executor.select().from(factGagsTable)
    .where(and(eq(factGagsTable.factId, factId), isNull(factGagsTable.removedAt)))
    .orderBy(asc(factGagsTable.slot));
  const examples = await loadExamples(gags.map((g) => g.id), executor);
  const members = gags
    .map((g) => ({ gag: g, inSet: gagInSet(g, examplesFor(examples, g.id), set) }))
    .filter((m): m is { gag: FactGag; inSet: NonNullable<ReturnType<typeof gagInSet>> } => m.inSet != null);

  const attemptIds = members.flatMap((m) => GAG_EXAMPLE_KINDS.map((k) => m.inSet.examples[k]?.attemptId).filter((id): id is number => id != null));
  const snapshots = new Map<number, unknown>();
  if (attemptIds.length) {
    // Only the gag the render drew, not the whole snapshot: this runs on every poll of the Gags view.
    const rows = await executor.select({ id: imagePromptAttemptsTable.id, drew: sql<unknown>`${imagePromptAttemptsTable.factEnrichmentSnapshot} -> 'visualPromptStrategyOverride'` })
      .from(imagePromptAttemptsTable).where(inArray(imagePromptAttemptsTable.id, attemptIds));
    for (const r of rows) snapshots.set(r.id, r.drew);
  }

  // A publish makes a gag's draft content what members are offered, so new
  // or changed content needs its reviewed description first. A gag published
  // and unchanged is never held up by this (the backfill blocks nothing).
  const undescribed = set === "draft"
    ? new Set((await missingDescriptionsForPublish(members.map((m) => m.gag), executor)).map((m) => m.gagId))
    : new Set<number>();

  // The hero render of each gag in the set needs its face cut-out placed.
  const heroIds = members.map((m) => m.inSet.examples.male?.attemptId).filter((id): id is number => id != null);
  const placed = await loadFaceMasks(heroIds, executor);

  const ordinals = ordinalsOf(gags);
  const gaps: GagGoLiveGap[] = [];
  for (const { gag, inSet } of members) {
    const missing: GagExampleKind[] = [];
    const outdated: GagExampleKind[] = [];
    // Only the required kinds hold a gag back (0177): an optional example,
    // missing or drawn from an older version, is never shown to members.
    for (const kind of REQUIRED_GAG_EXAMPLE_KINDS) {
      const ex = inSet.examples[kind];
      if (!ex) { missing.push(kind); continue; }
      const drew = snapshots.get(ex.attemptId);
      if (drew == null || !sameRenderedGag(drew, inSet.content)) outdated.push(kind);
    }
    const needsDescription = undescribed.has(gag.id);
    const hero = inSet.examples.male;
    // A gag with no male render is already held back by `missing`.
    const needsFaceMask = hero != null && !placed.has(hero.attemptId);
    if (missing.length || outdated.length || needsDescription || needsFaceMask) {
      gaps.push({
        slot: gag.slot, ordinal: ordinals.get(gag.id)!, missing, outdated,
        ...(needsDescription ? { needsDescription: true } : {}),
        ...(needsFaceMask ? { needsFaceMask: true } : {}),
      });
    }
  }
  const gagCount = members.length;
  return { ok: gagCount >= 1 && gagCount <= MAX_GAGS_PER_FACT && gaps.length === 0, gagCount, gaps };
}

/** The refusal in words: "A fact needs at least one visual gag." / "Gag 1 needs its male render approved." */
export function describeGoLive(check: GoLiveCheck): string {
  if (check.gagCount === 0) return "A fact needs at least one visual gag before it can go live.";
  const parts = check.gaps.map((g) => {
    const words: string[] = [];
    if (g.missing.length) words.push(`needs ${joinWithAnd(g.missing)} render${g.missing.length > 1 ? "s" : ""} approved`);
    if (g.outdated.length) words.push(`has ${joinWithAnd(g.outdated)} render${g.outdated.length > 1 ? "s" : ""} of an older version of it; approve new ones`);
    if (g.needsDescription) words.push("needs its description reviewed");
    if (g.needsFaceMask) words.push("needs its face cut-out placed on the male render");
    return `${gagName(g.ordinal)} ${words.join(" and ")}.`;
  });
  return parts.join(" ") || "Every visual gag needs its male render approved.";
}

/** The go-live rule was not met. */
export class GoLiveError extends Error {
  constructor(public readonly check: GoLiveCheck) {
    super(describeGoLive(check));
    this.name = "GoLiveError";
  }
}
