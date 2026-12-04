/**
 * The AI's triage suggestion (launch Phase 13, increment 3; plan
 * docs/plans/PLAN_PHASE13_ADMIN_CONSOLE.md, approved by David 2026-12-03;
 * Q7: 1 — the AI suggests only).
 *
 * When a review's duplicate check has a result, a durable job asks a text model
 * for a verdict — accept, duplicate, spam, offensive or lame, the reject
 * reasons' vocabulary — and one sentence of reason. The duplicate verdict is
 * an input, so the suggestion never contradicts it silently.
 *
 * A suggestion belongs to the wording David sees: it is requested with a hash
 * of the wording and the duplicate evidence it judges (`aiSuggestionInput`),
 * and a finished job stores its result only while that hash still matches and
 * the review is still pending at triage, checked under the review's row lock
 * in the same write. Superseded work is discarded and never overwrites newer
 * advice. Nothing reads the suggestion to change a review's state.
 *
 * The call runs in the cost ledger under "triage_suggestion" (the queue's
 * kind) and, like every paid call, waits while paid AI is paused: the queue
 * defers the job and the view says the suggestion is waiting for the pause.
 */
import { createHash } from "node:crypto";

import { db } from "@workspace/db";
import { adminActionsTable, factsTable, pendingReviewsTable } from "@workspace/db/schema";
import { eq, sql } from "drizzle-orm";

import { enqueueJob, registerJobHandler, RESUMES_FROM_CHECKPOINTS, type JobHandler } from "./asyncJobs";
import type { AsyncJobRow } from "@workspace/db/schema";
import { assertJobOwnership, fencedTransaction } from "./jobFence";
import { callUtilityLLM, JUDGEMENT_REASONING_EFFORT, UTILITY_LLM_ENGINE_ID } from "./utilityLLM";
import { lockReview } from "./reviewLocks";
import { currentPauseRefusal, isAiPaused } from "./costLedger/pause";
import { logger } from "./logger";
import type { Executor } from "./visualConceptOwner";

export const TRIAGE_SUGGESTION_QUEUE = "triage_suggestion";

export const TRIAGE_SUGGESTIONS = ["accept", "duplicate", "spam", "offensive", "lame"] as const;
export type TriageSuggestion = (typeof TRIAGE_SUGGESTIONS)[number];

export const TRIAGE_SUGGESTION_CONFIG_KEYS = { system: "triage_suggestion_system" } as const;

const SYSTEM_PROMPT =
  "You help a moderator triage submissions to Overhype.me, a humor site of playful, exaggerated, Chuck-Norris-style boasts " +
  "written as templates about a person ({NAME} stands for whoever the fact is about). For one submission, suggest ONE verdict: " +
  "\"accept\" (a genuine boast worth preparing), \"duplicate\" (the same joke as an existing fact or pending submission), " +
  "\"spam\" (promotion, links, gibberish or not a boast at all), \"offensive\" (hateful, sexual, about a minor, or cruel to a real group), " +
  "or \"lame\" (a boast, but flat, unclear or not funny). You are given the duplicate check's verdict and the closest match. " +
  "If the check says it is a duplicate, say \"duplicate\" unless the match is plainly a different joke. " +
  "If the check says it is not a duplicate, do not say \"duplicate\" unless the closest match is plainly the same joke. " +
  "Whenever your verdict disagrees with the check, your reason must open by saying so, for example " +
  "\"The duplicate check says it is not a duplicate, but ...\". " +
  "You only advise: the moderator decides. " +
  'Respond ONLY with JSON: {"verdict": "accept|duplicate|spam|offensive|lame", "reason": "one short sentence the moderator can read"}.';

export async function getTriageSuggestionSystem(): Promise<string> {
  return SYSTEM_PROMPT;
}

/** Its label and description for the AI Settings page's read-only row (codeOwnedPrompts.ts). */
export const TRIAGE_SUGGESTION_PROMPT_DEF = {
  key: TRIAGE_SUGGESTION_CONFIG_KEYS.system,
  value: SYSTEM_PROMPT,
  label: "Triage suggestion — System Prompt",
  description: "LLM system prompt for the triage suggestion: a suggested verdict and one sentence of reason for each submission. It advises only; the moderator decides.",
};

type ReviewRow = typeof pendingReviewsTable.$inferSelect;

/** What a suggestion judges: the wording and the duplicate evidence, as one hash. */
export function suggestionInput(review: Pick<ReviewRow, "submittedText" | "duplicateOutcome" | "matchingFactId" | "matchingReviewId">): string {
  return createHash("sha256").update(JSON.stringify({
    text: review.submittedText,
    duplicate: review.duplicateOutcome ?? null,
    fact: review.matchingFactId ?? null,
    review: review.matchingReviewId ?? null,
  })).digest("hex");
}

interface SuggestionPayload { reviewId: number; input: string }

/**
 * Ask for a suggestion of the review as it now stands, in the caller's
 * transaction: the review reads "pending" with the input it will judge, and
 * any earlier suggestion — of other wording or evidence — is cleared. The
 * caller holds the review's lock or has just written the row.
 */
export async function requestTriageSuggestion(tx: Executor, review: Pick<ReviewRow, "id" | "submittedText" | "duplicateOutcome" | "matchingFactId" | "matchingReviewId" | "aiSuggestionInput" | "aiSuggestionStatus">): Promise<void> {
  const input = suggestionInput(review);
  // The same wording and evidence already has its suggestion, or one on the way.
  if (review.aiSuggestionInput === input && (review.aiSuggestionStatus === "ok" || review.aiSuggestionStatus === "pending")) return;
  await tx.update(pendingReviewsTable).set({
    aiSuggestionStatus: "pending",
    aiSuggestionInput: input,
    aiSuggestion: null,
    aiSuggestionReason: null,
    aiSuggestionModel: null,
    aiSuggestionNote: null,
    aiSuggestedAt: null,
  }).where(eq(pendingReviewsTable.id, review.id));
  await enqueueJob({
    queue: TRIAGE_SUGGESTION_QUEUE,
    payload: { reviewId: review.id, input } satisfies SuggestionPayload,
    dedupeKey: `${TRIAGE_SUGGESTION_QUEUE}:${review.id}:${input}`,
  }, tx as never);
}

/**
 * Ask for a suggestion of a review as it stands now, under its lock: the row
 * is re-read inside the transaction, so a wording edit that committed first is
 * what gets judged, and a review that left triage gets nothing.
 */
export async function requestSuggestionFor(reviewId: number): Promise<void> {
  await db.transaction(async (tx) => {
    const review = await lockReview(tx, reviewId) as ReviewRow | undefined;
    if (!review || review.status !== "pending" || review.workflowStage !== "triage") return;
    await requestTriageSuggestion(tx, review);
  });
}

/** The model's answer, or null when it is not one of the five verdicts with a reason. */
export function parseSuggestion(raw: string | null | undefined): { verdict: TriageSuggestion; reason: string } | null {
  if (!raw) return null;
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { return null; }
  if (!parsed || typeof parsed !== "object") return null;
  const { verdict, reason } = parsed as { verdict?: unknown; reason?: unknown };
  if (typeof verdict !== "string" || !(TRIAGE_SUGGESTIONS as readonly string[]).includes(verdict)) return null;
  const why = typeof reason === "string" ? reason.trim().slice(0, 400) : "";
  if (!why) return null;
  return { verdict: verdict as TriageSuggestion, reason: why };
}

/** The duplicate evidence in words, for the prompt. */
async function evidenceWords(review: ReviewRow): Promise<string> {
  if (review.duplicateOutcome == null) return "The duplicate check has not run.";
  if (review.duplicateOutcome === "unavailable") return "The duplicate check could not run.";
  let match = "";
  if (review.matchingFactId != null) {
    const [f] = await db.select({ text: factsTable.text }).from(factsTable).where(eq(factsTable.id, review.matchingFactId)).limit(1);
    if (f) match = `Closest existing fact: "${f.text}".`;
  } else if (review.matchingReviewId != null) {
    const [r] = await db.select({ text: pendingReviewsTable.submittedText }).from(pendingReviewsTable).where(eq(pendingReviewsTable.id, review.matchingReviewId)).limit(1);
    if (r) match = `Matching pending submission: "${r.text}".`;
  }
  return `Duplicate check: ${review.duplicateOutcome === "duplicate" ? "a duplicate" : "not a duplicate"}. ${match}`.trim();
}

type Asker = (system: string, user: string) => Promise<{ raw: string | null; model: string }>;

/** The call's own token budget; the AI Settings page shows the request built from it. */
export const TRIAGE_SUGGESTION_MAX_TOKENS = 200;

const askModel: Asker = async (system, user) => {
  const response = await callUtilityLLM({
    maxTokens: TRIAGE_SUGGESTION_MAX_TOKENS,
    reasoningEffort: JUDGEMENT_REASONING_EFFORT,
    responseFormat: { type: "json_object" },
    messages: [{ role: "system", content: system }, { role: "user", content: user }],
  });
  return { raw: response.choices[0]?.message?.content ?? null, model: response.model };
};
let asker: Asker = askModel;
/** Test seam: the model call. */
export function __setTriageSuggestionAskerForTest(fn: Asker | null): void { asker = fn ?? askModel; }

/** Store a result only while the review is pending at triage and still holds the input it was asked about. */
async function store(reviewId: number, input: string, set: Partial<typeof pendingReviewsTable.$inferInsert>): Promise<boolean> {
  return fencedTransaction(db, async (tx) => {
    const review = await lockReview(tx, reviewId) as ReviewRow | undefined;
    if (!review || review.status !== "pending" || review.workflowStage !== "triage") return false;
    if (review.aiSuggestionInput !== input || suggestionInput(review) !== input) return false;
    await tx.update(pendingReviewsTable).set(set).where(eq(pendingReviewsTable.id, reviewId));
    return true;
  });
}

export async function runTriageSuggestion(payload: SuggestionPayload): Promise<"stored" | "superseded" | "unusable"> {
  const [review] = await db.select().from(pendingReviewsTable).where(eq(pendingReviewsTable.id, payload.reviewId)).limit(1);
  if (!review || review.status !== "pending" || review.workflowStage !== "triage") return "superseded";
  if (review.aiSuggestionInput !== payload.input || suggestionInput(review) !== payload.input) return "superseded";
  // The completion checkpoint: a run stopped after storing its answer is not
  // asked again on resume, so the paid call is never repeated for it.
  if (review.aiSuggestionStatus === "ok") return "stored";
  const user = `Submission: "${review.submittedText}"\n${await evidenceWords(review)}`;
  await assertJobOwnership();
  const { raw, model } = await asker(await getTriageSuggestionSystem(), user);
  const parsed = parseSuggestion(raw);
  if (!parsed) return "unusable";
  const stored = await store(review.id, payload.input, {
    aiSuggestion: parsed.verdict,
    aiSuggestionReason: parsed.reason,
    aiSuggestionModel: model.slice(0, 80),
    aiSuggestionStatus: "ok",
    aiSuggestionNote: null,
    aiSuggestedAt: new Date(),
  });
  return stored ? "stored" : "superseded";
}

export const triageSuggestionJobHandler: JobHandler = {
  async run(payload) {
    const p = payload as SuggestionPayload;
    if (!p || typeof p.reviewId !== "number" || typeof p.input !== "string") return { ok: false, error: "bad payload", retryable: false, code: "bad_payload" };
    try {
      const outcome = await runTriageSuggestion(p);
      if (outcome === "unusable") return { ok: false, error: "the model's answer was not a verdict with a reason" };
      return { ok: true, result: { outcome } };
    } catch (err) {
      // A pause is the queue's to defer; anything else is retried.
      if (isAiPaused(err)) throw err;
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  },
  async onAbandon(row: AsyncJobRow) {
    const p = row.payload as SuggestionPayload | null;
    if (!p) return;
    try {
      await store(p.reviewId, p.input, { aiSuggestionStatus: "unavailable", aiSuggestionNote: "The suggestion failed after several tries.", aiSuggestedAt: new Date() });
    } catch (err) {
      logger.warn({ err, reviewId: p.reviewId }, "[triage-suggestion] could not record the failure");
    }
  },
};

export function registerTriageSuggestionHandler(): void {
  registerJobHandler(TRIAGE_SUGGESTION_QUEUE, triageSuggestionJobHandler, { lane: "fast", executionLimitMs: 2 * 60_000, ...RESUMES_FROM_CHECKPOINTS });
}

// ─── What the triage view shows ──────────────────────────────────────────────

export interface TriageSuggestionView {
  status: "none" | "pending" | "ok" | "unavailable";
  suggestion: TriageSuggestion | null;
  reason: string | null;
  model: string | null;
  at: string | null;
  /** Why there is none, in words. */
  note: string | null;
  /**
   * The duplicate check's verdict, when the suggestion disagrees with it; null
   * when they agree or the check gave no verdict. The screen says so in its own
   * words, so a disagreement is never silent whatever the model's reason says.
   */
  differsFromDuplicateCheck: "duplicate" | "distinct" | null;
}

/**
 * The duplicate verdict a screen shows (duplicateVerdict.ts `DuplicateState`),
 * spelled out here because that module imports this one.
 */
export type DuplicateCheckState = "duplicate" | "distinct" | "unavailable" | "not_checked";

/**
 * Whether a suggested verdict disagrees with the duplicate check the screen
 * shows: "duplicate" against a check that found none, or any other verdict
 * against a check that found one. A check with no verdict (not run, stale,
 * unavailable) has nothing to disagree with.
 */
export function duplicateDisagreement(suggestion: TriageSuggestion | null, check: DuplicateCheckState | null | undefined): "duplicate" | "distinct" | null {
  if (suggestion == null) return null;
  if (check === "distinct") return suggestion === "duplicate" ? "distinct" : null;
  if (check === "duplicate") return suggestion === "duplicate" ? null : "duplicate";
  return null;
}

/**
 * The suggestion as the triage view reads it; a pending one stays pending while
 * paid AI is paused, its note saying so. `duplicateCheck` is the duplicate
 * verdict the same screen shows (`duplicateView(review).state`), which a shown
 * suggestion is compared with.
 */
export async function triageSuggestionView(review: Pick<ReviewRow, "aiSuggestion" | "aiSuggestionReason" | "aiSuggestionModel" | "aiSuggestionStatus" | "aiSuggestionNote" | "aiSuggestedAt">, paused?: boolean, duplicateCheck?: DuplicateCheckState): Promise<TriageSuggestionView> {
  const base = { suggestion: null, reason: null, model: null, at: null, differsFromDuplicateCheck: null };
  if (review.aiSuggestionStatus == null) return { status: "none", ...base, note: "No suggestion: submitted before suggestions." };
  if (review.aiSuggestionStatus === "pending") {
    const isPaused = paused ?? (await currentPauseRefusal()) != null;
    // Still pending: the job finishes once paid AI resumes, so the screen
    // keeps watching it, and says why it waits.
    return { status: "pending", ...base, note: isPaused ? "Paid AI is paused; the suggestion waits for it." : null };
  }
  if (review.aiSuggestionStatus === "unavailable") return { status: "unavailable", ...base, note: review.aiSuggestionNote ?? "The suggestion is unavailable." };
  return {
    status: "ok",
    suggestion: review.aiSuggestion ?? null,
    reason: review.aiSuggestionReason ?? null,
    model: review.aiSuggestionModel ?? null,
    at: review.aiSuggestedAt ? review.aiSuggestedAt.toISOString() : null,
    note: null,
    differsFromDuplicateCheck: duplicateDisagreement(review.aiSuggestion ?? null, duplicateCheck),
  };
}

/** The AI Settings row's engine: the shared utility model at judgement effort. */
export const TRIAGE_SUGGESTION_ENGINE_ID = UTILITY_LLM_ENGINE_ID;

// ─── How often David's decision matched it ───────────────────────────────────

/**
 * Over every review whose suggestion was shown (status ok) and that was
 * decided at triage: accepted (it was provisionally approved) or rejected
 * there (rejected with no provisional approval). A match is an accept that
 * was suggested, or a rejection whose reason is the one suggested.
 */
export async function suggestionAgreement(): Promise<{ decided: number; matched: number }> {
  const r = await db.execute<{ decided: string; matched: string }>(sql`
    WITH judged AS (
      SELECT p.ai_suggestion, p.status, p.reason,
        EXISTS (SELECT 1 FROM ${adminActionsTable} a WHERE a.review_id = p.id AND a.action = 'provisional_approval') AS accepted
      FROM ${pendingReviewsTable} p
      WHERE p.ai_suggestion_status = 'ok' AND p.ai_suggestion IS NOT NULL
    )
    SELECT
      count(*) FILTER (WHERE accepted OR status = 'rejected') AS decided,
      count(*) FILTER (WHERE (accepted AND ai_suggestion = 'accept') OR (NOT accepted AND status = 'rejected' AND reason::text = ai_suggestion)) AS matched
    FROM judged`);
  const row = r.rows[0];
  return { decided: Number(row?.decided ?? 0), matched: Number(row?.matched ?? 0) };
}
