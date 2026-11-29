/**
 * @purpose The needs-attention reasons, shared by the server's checks and the admin's Facts list and fact sheet, so a new reason is one edit.
 * @subsystem moderation
 *
 * Plan docs/plans/PLAN_FACT_LIFECYCLE_REBUILD.md, 2C. Each reason's SQL
 * predicate is api-server lib/factAttention.ts; its words are the admin's
 * components/admin/factSheet/factSheetView.ts.
 */
export const ATTENTION_REASONS = [
  "taxonomy_missing",
  "example_stale",
  "example_missing",
  "fingerprint_missing",
  "pictures_failing",
] as const;
export type AttentionReason = (typeof ATTENTION_REASONS)[number];

/** The reason a value names, or undefined when it names none. */
export function attentionReasonOf(value: unknown): AttentionReason | undefined {
  return ATTENTION_REASONS.find((r) => r === value);
}

/**
 * The Facts page's bulk actions (plan 3D): only the mechanical fixes. Neither
 * approves nor publishes anything; a redraw prepares pictures a moderator then
 * approves on the fact sheet. Server: api-server lib/factBulk.ts.
 */
export const FACT_BULK_ACTIONS = ["rerun_taxonomy", "redraw_examples"] as const;
export type FactBulkAction = (typeof FACT_BULK_ACTIONS)[number];

/** The one action a value names, or undefined. */
export function factBulkActionOf(value: unknown): FactBulkAction | undefined {
  return FACT_BULK_ACTIONS.find((a) => a === value);
}

/** The most facts one bulk run may name. */
export const FACT_BULK_MAX_FACTS = 500;

/** Why a selected fact is left out of a bulk run. */
export const FACT_BULK_SKIP_REASONS = ["not_found", "not_approved", "deactivated", "nothing_to_redraw"] as const;
export type FactBulkSkipReason = (typeof FACT_BULK_SKIP_REASONS)[number];

/** What a bulk run would do and cost, stated before it starts. */
export interface FactBulkEstimate {
  action: FactBulkAction;
  /** Facts named. */
  selected: number;
  /** Facts it would act on. */
  eligible: number;
  /** Facts it would leave out, with why. */
  skipped: Array<{ factId: number; reason: FactBulkSkipReason }>;
  /** The most paid AI calls it would make: up to three a taxonomy run (the classification, its corrective re-ask and the character list), or one picture per example to redraw. */
  paidCalls: number;
  /** The most it could cost, in US dollars (each call at its worst case). */
  worstCaseUsd: number;
}

export type FactBulkItemState = "queued" | "running" | "done" | "failed" | "skipped";

/** A bulk run as it stands: one tracked job per fact. */
export interface FactBulkRunStatus {
  batchId: string;
  action: FactBulkAction;
  startedAt: string;
  facts: Record<FactBulkItemState, number>;
  items: Array<{ factId: number; state: FactBulkItemState; reason: FactBulkSkipReason | null; error: string | null }>;
  /** A redraw's pictures, counted from the renders it drew. */
  pictures: { drawing: number; done: number; failed: number } | null;
}
