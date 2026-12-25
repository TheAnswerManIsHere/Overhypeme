/**
 * @purpose Carry who started a piece of work, what kind it is and whether a purchase funded it, to the provider seam that records its AI cost
 * @subsystem cost-ledger
 *
 * Launch Phase 11, increment 1 (plan docs/plans/PLAN_PHASE11_SPEND_CONTROLS.md,
 * *Kind of work and who started it*, *What the tripwire counts*; Issue #1435).
 * The context is ambient: a request or a job sets it where it begins, the code
 * doing the work names its kind, and the seam reads it when a submission
 * leaves for a provider. The account, where there is one, is kept for its own
 * daily figure and never reaches the ledger row (Issue #2071).
 *
 * Funding is paid ONLY where a member picture's admission drew a purchased
 * credit; everything else, and anything that cannot be told, is unpaid, so a
 * fault errs towards the tripwire.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import type { NextFunction, Request, Response } from "express";
import type { AiCostFunding, AiCostInitiator } from "@workspace/db/schema";

/** Every kind of AI work, closed: a call with none is recorded as "unlabelled", and CI fails on one. */
export const COST_KINDS = [
  "member_picture",
  "safety_check",
  "photo_check",
  "prompt_planning",
  "review_render",
  "engine_comparison",
  "gag_writing",
  "enrichment",
  "reading",
  "visual_concepts",
  "embeddings",
  "reference_research",
  "submission_helper",
  "comment_screening",
  "admin_analysis",
  // "Max it": the upscale and its output check (Phase 17 plan 3, M8). Unpaid, and not a member picture's
  // cost, so the cost per delivered picture is unchanged.
  "picture_enlargement",
  // PROTOTYPE (#2235): an admin directing an Overhype Reel: drafts, read-backs and test renders.
  "reel_builder",
  // Retired with the triage suggestion (Issue #1607); kept so past records
  // read under their recorded kind. No queue maps to it.
  "triage_suggestion",
  "unlabelled",
] as const;
export type CostKind = (typeof COST_KINDS)[number];

/**
 * The kinds whose spending is what a member picture costs (plan, *Revenue and
 * the unit figure*: every render, the output check and the photo check): the
 * Costs page's cost per delivered picture sums these. A new kind of work a
 * member picture pays for is added here, beside the kind itself.
 */
export const MEMBER_PICTURE_KINDS: readonly CostKind[] = ["member_picture", "photo_check"];

export interface CostContext {
  kind?: CostKind;
  initiator: AiCostInitiator;
  funding: AiCostFunding;
  /**
   * The account whose work this is (Issue #2071), an admin's own included.
   * Never on the ledger row: it is written beside it, for the account's daily
   * figure. Absent for a visitor, the system and an operator's run.
   */
  accountId?: string;
  /** The member picture a render submission draws, so its cost can be told from a failed picture's. */
  attemptId?: number;
  /** The image request row a render submission belongs to, so the record and the "already counted" mark commit together. */
  generationRequestId?: number;
  /** The kind is a default (a job queue's, a route group's), not named by the work: a child job does not inherit it. */
  kindIsDefault?: boolean;
  /**
   * The output size of a submission whose request names none, for a per-megapixel price (an upscale:
   * the source size times the factor; Phase 17 plan 3, M8). Never stored with a job.
   */
  outputSize?: { width: number; height: number };
  /** What the caller expects the submission to cost, when no published rate is fresh (an upscale's own estimate). */
  estimateUsd?: number;
}

const DEFAULT_CONTEXT: CostContext = { initiator: "system", funding: "unpaid" };
const store = new AsyncLocalStorage<CostContext>();

/** The context in force here; outside any, the system's own unpaid, unlabelled work. */
export function currentCostContext(): CostContext {
  return store.getStore() ?? DEFAULT_CONTEXT;
}

/** Run `fn` with the current context changed by `patch`. */
export function withCostContext<T>(patch: Partial<CostContext>, fn: () => T): T {
  return store.run({ ...currentCostContext(), ...(patch.kind ? { kindIsDefault: false } : {}), ...patch }, fn);
}

/**
 * Name the kind of work `fn` does only where nothing more specific was named:
 * a route group's or a job queue's default. A default is never stored with a
 * job it enqueues, so the job takes its own queue's kind.
 */
export function withDefaultCostKind<T>(kind: CostKind, fn: () => T): T {
  const ctx = currentCostContext();
  if (ctx.kind && !ctx.kindIsDefault) return fn();
  return store.run({ ...ctx, kind, kindIsDefault: true }, fn);
}

/** Name the kind of work `fn` does. */
export function withCostKind<T>(kind: CostKind, fn: () => T): T {
  return withCostContext({ kind }, fn);
}

/** Run `fn` under exactly `ctx` (a request's middleware, a scheduled task). */
export function runWithCostContext<T>(ctx: CostContext, fn: () => T): T {
  return store.run(ctx, fn);
}

/** What a job keeps, so its worker records the work as the enqueuer's (`async_jobs.cost_context`). */
export interface StoredCostContext {
  kind?: CostKind;
  initiator: AiCostInitiator;
  funding: AiCostFunding;
  accountId?: string;
}

export function storableCostContext(ctx: CostContext = currentCostContext()): StoredCostContext {
  return { ...(ctx.kind && !ctx.kindIsDefault ? { kind: ctx.kind } : {}), initiator: ctx.initiator, funding: ctx.funding, ...(ctx.accountId ? { accountId: ctx.accountId } : {}) };
}

const INITIATORS = new Set<string>(["member", "visitor", "admin", "system"]);
const KINDS = new Set<string>(COST_KINDS);

/** Read a stored context back; anything unreadable is the system's unpaid work, never paid. */
export function parseStoredCostContext(raw: unknown): StoredCostContext {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    ...(typeof r.kind === "string" && KINDS.has(r.kind) ? { kind: r.kind as CostKind } : {}),
    initiator: typeof r.initiator === "string" && INITIATORS.has(r.initiator) ? (r.initiator as AiCostInitiator) : "system",
    funding: r.funding === "paid" ? "paid" : "unpaid",
    ...(typeof r.accountId === "string" && r.accountId ? { accountId: r.accountId } : {}),
  };
}

/**
 * The kind of work each queue does when its enqueuer named none; null for a
 * queue that makes no AI call. Every registered queue is listed: a test holds
 * the list to the registrations, so a new queue cannot record as unlabelled.
 */
export const QUEUE_COST_KIND: Record<string, CostKind | null> = {
  email: null,
  ncmec_submit: null,
  operations_drill: null,
  stripe_check: null,
  stripe_check_member: null,
  // Screen-size copies (Issue #2017): resizing on our server, no paid work.
  picture_copies: null,
  image_prompt_generation: "prompt_planning",
  image_generation: "review_render",
  photo_subject_check: "photo_check",
  picture_enlargement: "picture_enlargement",
  // Redrawing an Overhype from its maxed source (PLAN_PHASE17_MEME_MAXIT.md D5) makes no AI call.
  overhype_enlargement: null,
  comparison_prepare: "engine_comparison",
  comparison_render: "engine_comparison",
  fact_visual_concepts: "visual_concepts",
  fact_bulk: "enrichment",
  enrichment: "enrichment",
  fact_reading: "reading",
  gag_fold: "gag_writing",
  gag_prefill: "gag_writing",
  reel_take: "reel_builder",
};

/** Run a job's handler under the context its enqueuer stored, with its queue's kind where none was named. */
export function runWithJobCostContext<T>(queue: string, stored: unknown, fn: () => T): T {
  const ctx = parseStoredCostContext(stored);
  return store.run(ctx.kind ? ctx : { ...ctx, kind: QUEUE_COST_KIND[queue] ?? undefined, kindIsDefault: true }, fn);
}

/** Default kinds by route group: used only where the work names none, never inherited by a job a request enqueues. */
const ROUTE_DEFAULT_KINDS: Array<[prefix: string, kind: CostKind]> = [
  ["/api/ai/tokenize-enrichment", "enrichment"],
  ["/api/ai/", "submission_helper"],
  ["/api/facts", "submission_helper"],
  ["/api/admin", "admin_analysis"],
];

/**
 * Who started any AI work a request pays for: a member, an admin or a visitor,
 * unpaid unless a purchase-funded admission says otherwise, with its route
 * group's default kind. After the auth middleware, which sets `req.user`.
 */
export function costContextMiddleware() {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const user = (req as Request & { user?: { id?: string; isAdmin?: boolean } }).user;
    const kind = ROUTE_DEFAULT_KINDS.find(([prefix]) => req.originalUrl.startsWith(prefix))?.[1];
    store.run({ initiator: user ? (user.isAdmin ? "admin" : "member") : "visitor", funding: "unpaid", ...(user?.id ? { accountId: user.id } : {}), ...(kind ? { kind, kindIsDefault: true } : {}) }, next);
  };
}
