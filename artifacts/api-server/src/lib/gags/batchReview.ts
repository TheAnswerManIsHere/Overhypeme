/**
 * Batch render approval (launch Phase 13, increment 2; plan
 * docs/plans/PLAN_PHASE13_ADMIN_CONSOLE.md, *Batch render approval*).
 *
 * The moderation queue's "Renders to review" view lists every finished render,
 * across the facts at Test Renders, that is the newest render of its gag's
 * current content for its kind and is not that kind's pick. Approving a
 * selection runs the single-render approval (`approveGagRender`) once per
 * render, server-side, one at a time, each under its own locks, with the pick
 * the admin saw checked inside the approval's transaction. Approving examples
 * never publishes a fact.
 */
import { createHash } from "node:crypto";

import { db } from "@workspace/db";
import { factsTable, pendingReviewsTable } from "@workspace/db/schema";
import { and, asc, eq, inArray, isNotNull } from "drizzle-orm";
import { GAG_EXAMPLE_KINDS, pickSet, type FactGagsView, type GagExampleKind, type GagView, type VisualPromptStrategyOverride } from "@workspace/api-zod";

import { buildFactGagsView } from "./gagView";
import { approveGagRender, GagError } from "./gagStore";
import { ordinalsForFacts } from "./ordinals";
import { logger } from "../logger";
import { stableStringify } from "../factRenderScenarios";

/** How many reviews at Test Renders the list reads; past this it says it is partial. */
export const RENDERS_REVIEW_SCAN = 200;

/**
 * The kind's current pick, by the rule the approval checks under its locks:
 * the draft's pick when the gag has a draft change, else the published one.
 */
export function currentPick(gag: Pick<GagView, "pendingContent" | "pendingExamples" | "approvedExamples">, kind: GagExampleKind): number | null {
  return pickSet(gag)[kind]?.attemptId ?? null;
}

export interface RenderToReview {
  reviewId: number;
  factId: number;
  factText: string;
  gagId: number;
  slot: number;
  /** Its name: place in the fact's current list (lib/gags/ordinals.ts). */
  ordinal: number;
  kind: GagExampleKind;
  attemptId: number;
  imageUrl: string | null;
  /** The gag's scene as drawn: its current content, which the render matches. */
  scene: string | null;
  /** The kind's pick the admin sees now; sent back with the approval. */
  pickAttemptId: number | null;
}

export interface AwaitingRender { gag: GagView; kind: GagExampleKind; attemptId: number; imageUrl: string | null; pickAttemptId: number | null }

/** The renders of one fact's view that await approval. */
export function rendersToReviewOf(view: Pick<FactGagsView, "gags">): AwaitingRender[] {
  const out: AwaitingRender[] = [];
  for (const gag of view.gags) {
    if (gag.draftRemoved) continue;
    for (const kind of GAG_EXAMPLE_KINDS) {
      const w = gag.roles[kind].working;
      const pick = currentPick(gag, kind);
      if (w && w.status === "done" && !w.stale && w.latestAttemptId != null && w.latestAttemptId !== pick) {
        out.push({ gag, kind, attemptId: w.latestAttemptId, imageUrl: w.imageUrl ?? null, pickAttemptId: pick });
      }
    }
  }
  return out;
}

function sceneOf(content: VisualPromptStrategyOverride | null): string | null {
  return content?.coreSceneOverride?.trim() || null;
}

/** Reviews at Test Renders with their fact, oldest first, at most `RENDERS_REVIEW_SCAN`. */
async function reviewsAtTestRenders(): Promise<{ rows: Array<{ reviewId: number; factId: number; factText: string; hashtags: unknown }>; capped: boolean }> {
  const rows = await db
    .select({ reviewId: pendingReviewsTable.id, factId: pendingReviewsTable.stagingFactId, factText: factsTable.text, hashtags: pendingReviewsTable.hashtags })
    .from(pendingReviewsTable)
    .innerJoin(factsTable, eq(factsTable.id, pendingReviewsTable.stagingFactId))
    .where(and(eq(pendingReviewsTable.status, "pending"), eq(pendingReviewsTable.workflowStage, "test_renders"), isNotNull(pendingReviewsTable.stagingFactId)))
    .orderBy(asc(pendingReviewsTable.createdAt), asc(pendingReviewsTable.id))
    .limit(RENDERS_REVIEW_SCAN + 1);
  return {
    rows: rows.slice(0, RENDERS_REVIEW_SCAN).map((r) => ({ reviewId: r.reviewId, factId: r.factId!, factText: r.factText, hashtags: r.hashtags })),
    capped: rows.length > RENDERS_REVIEW_SCAN,
  };
}

export async function listRendersToReview(): Promise<{ renders: RenderToReview[]; capped: boolean }> {
  const { rows, capped } = await reviewsAtTestRenders();
  const views = await Promise.all(rows.map((r) => buildFactGagsView(r.factId)));
  const renders: RenderToReview[] = [];
  rows.forEach((r, i) => {
    const view = views[i];
    if (!view) return;
    for (const item of rendersToReviewOf(view)) {
      renders.push({
        reviewId: r.reviewId,
        factId: r.factId,
        factText: r.factText,
        gagId: item.gag.id,
        slot: item.gag.slot,
        ordinal: item.gag.ordinal,
        kind: item.kind,
        attemptId: item.attemptId,
        imageUrl: item.imageUrl,
        scene: sceneOf(item.gag.pendingContent ?? item.gag.approvedContent),
        pickAttemptId: item.pickAttemptId,
      });
    }
  });
  return { renders, capped };
}

export interface ApproveBatchItem {
  reviewId: number;
  factId: number;
  gagId: number;
  attemptId: number;
  pickAttemptId: number | null;
}

export type BatchOutcomeKind = "approved" | "published" | "refused" | "failed";

/** A batch's aggregate line: how many items ended each way. */
export function tallyOutcomes(results: Array<{ outcome: BatchOutcomeKind }>): Record<BatchOutcomeKind, number> {
  const n = (o: BatchOutcomeKind) => results.filter((r) => r.outcome === o).length;
  return { approved: n("approved"), published: n("published"), refused: n("refused"), failed: n("failed") };
}

export type BatchOutcome =
  | { outcome: "approved" }
  | { outcome: "refused"; code: string; reason: string }
  | { outcome: "failed"; reason: string };

/**
 * Approves each selected render through the single-render path, in order.
 * The review must be the fact's open review at Test Renders; the approval's
 * own scope check (`resolveScope`) refuses anything else. One render's
 * refusal or failure never stops the others.
 */
export async function approveRenderBatch(items: ApproveBatchItem[], adminId: string): Promise<Array<ApproveBatchItem & BatchOutcome & { ordinal: number | null }>> {
  const out: Array<ApproveBatchItem & BatchOutcome> = [];
  const atTestRenders = new Set(
    (await db.select({ id: pendingReviewsTable.id }).from(pendingReviewsTable)
      .where(and(inArray(pendingReviewsTable.id, [...new Set(items.map((i) => i.reviewId))]), eq(pendingReviewsTable.status, "pending"), eq(pendingReviewsTable.workflowStage, "test_renders"))))
      .map((r) => r.id),
  );
  for (const item of items) {
    if (!atTestRenders.has(item.reviewId)) {
      out.push({ ...item, outcome: "refused", code: "REVIEW_MOVED", reason: "This fact is no longer at Test Renders." });
      continue;
    }
    try {
      await approveGagRender(item.factId, item.gagId, item.attemptId, { adminId, reviewId: item.reviewId }, { pickAttemptId: item.pickAttemptId });
      out.push({ ...item, outcome: "approved" });
    } catch (err) {
      if (err instanceof GagError) out.push({ ...item, outcome: "refused", code: err.code, reason: err.message });
      else {
        logger.error({ err, item }, "[batch-approve] a render approval failed");
        out.push({ ...item, outcome: "failed", reason: "The approval failed; try this render again." });
      }
    }
  }
  // Each outcome is named by its gag's place in the list as it stands after
  // the batch, the same lists the screen reloads beside it; a gag no longer in
  // its fact's list has no number (#1669).
  const ordinals = await ordinalsForFacts(out.map((o) => o.factId));
  return out.map((o) => ({ ...o, ordinal: ordinals.get(o.gagId) ?? null }));
}

// ─── Batch publishing ───────────────────────────────────────────────────────

/**
 * What an admin saw of a fact ready to publish, as one token: the wording, the
 * hashtags, and each gag's content and picks. A fact whose token differs at
 * publish time changed since it was selected, and is refused rather than
 * published.
 */
export function publishRevision(factText: string, hashtags: unknown, view: Pick<FactGagsView, "gags">): string {
  const gags = [...view.gags].sort((a, b) => a.slot - b.slot).map((g) => ({
    id: g.id,
    slot: g.slot,
    removed: g.draftRemoved,
    content: g.pendingContent ?? g.approvedContent,
    picks: Object.fromEntries(GAG_EXAMPLE_KINDS.map((k) => [k, currentPick(g, k)])),
  }));
  return createHash("sha256").update(stableStringify({ factText, hashtags: Array.isArray(hashtags) ? hashtags : [], gags })).digest("hex");
}

export interface ReadyToPublish {
  reviewId: number;
  factId: number;
  factText: string;
  hashtags: string[];
  revision: string;
  gags: Array<{ gagId: number; slot: number; ordinal: number; examples: Record<GagExampleKind, string | null> }>;
}

/** Facts at Test Renders whose every offered gag has its approved male example (the draft passes the go-live rule). */
export async function listReadyToPublish(): Promise<{ facts: ReadyToPublish[]; capped: boolean }> {
  const { rows, capped } = await reviewsAtTestRenders();
  const views = await Promise.all(rows.map((r) => buildFactGagsView(r.factId)));
  const facts: ReadyToPublish[] = [];
  rows.forEach((r, i) => {
    const view = views[i];
    if (!view?.draftReady.ok) return;
    const hashtags = (Array.isArray(r.hashtags) ? r.hashtags : []).filter((t): t is string => typeof t === "string");
    facts.push({
      reviewId: r.reviewId,
      factId: r.factId,
      factText: r.factText,
      hashtags,
      revision: publishRevision(r.factText, hashtags, view),
      gags: view.gags.filter((g) => !g.draftRemoved).sort((a, b) => a.slot - b.slot).map((g) => {
        const set = pickSet(g);
        return { gagId: g.id, slot: g.slot, ordinal: g.ordinal, examples: Object.fromEntries(GAG_EXAMPLE_KINDS.map((k) => [k, set[k]?.imageUrl ?? null])) as Record<GagExampleKind, string | null> };
      }),
    });
  });
  return { facts, capped };
}

/** The current revision of one review's fact, or null when it is not at Test Renders. */
export async function currentPublishRevision(reviewId: number): Promise<string | null> {
  const [row] = await db
    .select({ factId: pendingReviewsTable.stagingFactId, factText: factsTable.text, hashtags: pendingReviewsTable.hashtags, stage: pendingReviewsTable.workflowStage, status: pendingReviewsTable.status })
    .from(pendingReviewsTable)
    .innerJoin(factsTable, eq(factsTable.id, pendingReviewsTable.stagingFactId))
    .where(eq(pendingReviewsTable.id, reviewId))
    .limit(1);
  if (!row || row.factId == null || row.status !== "pending" || row.stage !== "test_renders") return null;
  const view = await buildFactGagsView(row.factId);
  if (!view) return null;
  return publishRevision(row.factText, row.hashtags ?? [], view);
}
