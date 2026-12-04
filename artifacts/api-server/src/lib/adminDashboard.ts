/**
 * @purpose The admin dashboard's reads: the status strip, what needs the admin now, the moderation pipeline, spending today, and the eight weekly numbers — each composed from the function the screen that clears it already uses.
 * @subsystem admin-console
 *
 * Launch Phase 13, increment 1 (plan docs/plans/PLAN_PHASE13_ADMIN_CONSOLE.md,
 * *Increment 1 — Dashboard and menu*; Issue #1507). Every section is read on
 * its own and carries its own status: one source failing says "unavailable"
 * in its place and never hides the others, and never reads as zero
 * (async-ui-status.md). A row whose source does not exist yet is absent.
 */
import {
  asyncJobsTable,
  commentsTable,
  creditPurchasesTable,
  db,
  entitlementSourceDisputesTable,
  factReadingsTable,
  factsTable,
  imagePromptAttemptsTable,
  memesTable,
  membershipEntitlementsTable,
  membershipHistoryTable,
  ncmecReportsTable,
  pendingReviewsTable,
  shareIntentsTable,
  usersTable,
  isTerminalDisputeStatus,
} from "@workspace/db";
import { and, count, desc, eq, gte, inArray, lt, min, sql } from "drizzle-orm";
import { PENDING_REVIEW_STAGES, type PendingReviewStage } from "@workspace/api-zod";
import { logger } from "./logger";
import { operationalHealthCached } from "./operationalHealth";
import type { StripeCheckDashboard } from "./stripeCheck/panel";
import { readOnlyEnforcement } from "./readOnlyMode";
import { readPauseStatus } from "./costLedger/pause";
import { buildCostsReport, type CostsReport } from "./costLedger/report";
import { utcDay } from "./costLedger/record";
import { safetySummary } from "./moderation/safetyCases";
import { isUnfiledSql } from "./moderation/ncmecJobs";
import { isLiveMode, getVerifiedStripeClient } from "./stripeClient";
import { qualifySource } from "./membershipState";
import type { EntitlementSourceType } from "@workspace/db/schema";
import { rendersToReviewOf } from "./gags/batchReview";
import { buildFactGagsView } from "./gags/gagView";
import { GAG_EXAMPLE_KINDS, type FactGagsView } from "@workspace/api-zod";
import { fillState } from "./gags/prefill";
import { loadGagsForFacts } from "./gags/resolver";
import { readRecentIncidentsCached } from "../routes/adminOperations";
import { firstCountedDay, shareOpenDays } from "./shareOpens";
import { openReportCounts } from "./reports/counts";

/** A section of the dashboard: its data, or "unavailable" — never a silent zero. */
export type Section<T> = { status: "ok"; data: T } | { status: "unavailable" };

async function section<T>(name: string, read: () => Promise<T>): Promise<Section<T>> {
  try {
    return { status: "ok", data: await read() };
  } catch (err) {
    logger.error({ err, section: name }, "[dashboard] a section could not be read");
    return { status: "unavailable" };
  }
}

const iso = (d: Date | string | null | undefined): string | null =>
  d == null ? null : (d instanceof Date ? d : new Date(d)).toISOString();

/** The four stages a pending review can sit at (`PENDING_REVIEW_STAGES`, lib/api-zod/src/moderationWorkflow.ts). */
export const PIPELINE_STAGES = PENDING_REVIEW_STAGES;
export type PipelineStage = PendingReviewStage;

/** How many reviews the per-fact checks (go-live, fill) read at most; past it the count says "at least". */
const PER_FACT_CAP = 200;

// ─── The status strip ───────────────────────────────────────────────────────

export interface StatusStrip {
  site: Section<{ healthy: boolean; ongoingIncidents: number | null }>;
  readOnly: Section<{ enforcing: "on" | "off"; status: "ok" | "stale" | "unavailable" }>;
  ai: Section<{ enforcing: "paused" | "running" | "unconfirmed"; paused: boolean }>;
  background: Section<{ stuckQueues: number; heldJobs: number; failedEmails: number; judged: boolean }>;
  stripe: Section<{ mode: "live" | "test"; paymentsHealthy: boolean | null }>;
}

async function failedEmails(): Promise<{ count: number; since: string | null }> {
  const [row] = await db
    .select({ n: count(), since: min(asyncJobsTable.updatedAt) })
    .from(asyncJobsTable)
    .where(and(eq(asyncJobsTable.queue, "email"), eq(asyncJobsTable.status, "failed")));
  return { count: Number(row?.n ?? 0), since: iso(row?.since) };
}

async function statusStrip(emailsP: Promise<{ count: number; since: string | null }>): Promise<StatusStrip> {
  const healthP = operationalHealthCached();
  const [site, readOnly, ai, background, stripe] = await Promise.all([
    section("site", async () => {
      const [health, incidents] = await Promise.all([healthP, readRecentIncidentsCached()]);
      const ongoing = incidents.status === "ok" ? incidents.incidents.filter((i) => i.ongoing).length : null;
      return { healthy: health.healthy && (ongoing ?? 0) === 0, ongoingIncidents: ongoing };
    }),
    section("readOnly", async () => {
      const r = await readOnlyEnforcement();
      return { enforcing: r.enforcing, status: r.status };
    }),
    section("ai", async () => {
      const p = await readPauseStatus();
      return { enforcing: p.enforcement.enforcing, paused: p.state.paused };
    }),
    section("background", async () => {
      const [health, emails] = await Promise.all([healthP, emailsP]);
      const jobs = health.jobs;
      return jobs.status === "ok"
        ? { stuckQueues: jobs.detail.unclaimedQueues.length, heldJobs: jobs.detail.held.length, failedEmails: emails.count, judged: true }
        : { stuckQueues: 0, heldJobs: 0, failedEmails: emails.count, judged: false };
    }),
    section("stripe", async () => {
      const [live, health] = await Promise.all([isLiveMode(), healthP]);
      const p = health.payments;
      return { mode: live ? ("live" as const) : ("test" as const), paymentsHealthy: p.status === "ok" ? p.healthy : null };
    }),
  ]);
  return { site, readOnly, ai, background, stripe };
}

// ─── Needs you ──────────────────────────────────────────────────────────────

export interface CountRow {
  count: number;
  /** The oldest item's time (its age, or how long it has waited). */
  oldest: string | null;
}

export interface DisputeRow {
  /** "stripe": read from Stripe with deadlines; "records": Stripe could not be read, from our records, no deadlines. */
  source: "stripe" | "records";
  count: number;
  /** The soonest evidence deadline among them (Stripe only). */
  nextDueBy: string | null;
}

export interface NeedsYou {
  safety: Section<CountRow>;
  disputes: Section<DisputeRow>;
  triage: Section<CountRow>;
  /** The AI's suggestions on the facts at triage (increment 3); advice, never a decision. */
  triageSuggestions: Section<TriageSuggestionSummary>;
  /** Open reports that involve a minor or an intimate picture (launch Phase 9). */
  reportsUrgent: Section<CountRow>;
  /** Every other open report. */
  reportsOther: Section<CountRow>;
  rendersAwaiting: Section<CountRow & { capped: boolean }>;
  readyToPublish: Section<CountRow & { capped: boolean }>;
  stuck: Section<CountRow & { capped: boolean }>;
  heldComments: Section<CountRow>;
  failedEmails: Section<{ count: number; since: string | null }>;
  /** The automatic check against Stripe (launch Phase 10, increment 4): what waits, and the week's automatic repairs. */
  paymentProblems: Section<StripeCheckDashboard>;
}

async function safetyRow(): Promise<CountRow> {
  const [summary, [oldest]] = await Promise.all([
    safetySummary(),
    db.select({ at: min(ncmecReportsTable.createdAt) }).from(ncmecReportsTable).where(isUnfiledSql()),
  ]);
  return { count: summary.needsFiling, oldest: summary.needsFiling > 0 ? iso(oldest?.at) : null };
}

/**
 * The disputes Stripe says need a response, memberships and credit packs
 * alike. Our records name the candidates (a membership dispute not yet
 * terminal; a pack with a dispute open), which also confines the read to this
 * app's objects in a Stripe account that serves other business; Stripe gives
 * each one's current status and evidence deadline.
 */
const DISPUTE_CACHE_MS = 10 * 60_000;
/** Keyed by the Stripe mode it was read in, so a switch of mode never answers from the other mode's reading. */
let disputeCache: { at: number; live: boolean; row: DisputeRow } | null = null;
export function __resetDisputeCacheForTest(): void { disputeCache = null; }

/** Test seam: the client the disputes row reads Stripe with. Returns a restore function. */
type DisputeClient = { client: { disputes: { retrieve(id: string): Promise<unknown>; list(params: unknown): Promise<unknown> } }; liveMode: boolean };
let disputeClientForTest: (() => Promise<DisputeClient>) | null = null;
export function __setDisputeClientForTest(fn: () => Promise<DisputeClient>): () => void {
  const previous = disputeClientForTest;
  disputeClientForTest = fn;
  return () => { disputeClientForTest = previous; };
}

const NEEDS_RESPONSE = new Set(["needs_response", "warning_needs_response"]);
/** How many Stripe reads run at once; every candidate is still read, in groups of this size. */
const DISPUTE_READ_GROUP = 25;

/** Runs `read` over every item, `DISPUTE_READ_GROUP` at a time, keeping order. */
async function inGroups<T, R>(items: T[], read: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += DISPUTE_READ_GROUP) {
    out.push(...await Promise.all(items.slice(i, i + DISPUTE_READ_GROUP).map(read)));
  }
  return out;
}

type StripeDispute = { id: string; status: string; evidence_details?: { due_by?: number | null } | null };
type DisputeLister = { list(params: { payment_intent: string; limit: number; starting_after?: string }): Promise<{ data: StripeDispute[]; has_more: boolean }> };

/** Every dispute on one payment, following Stripe's pagination to the end. */
async function allDisputesOn(disputes: DisputeLister, paymentIntent: string): Promise<StripeDispute[]> {
  const all: StripeDispute[] = [];
  let startingAfter: string | undefined;
  for (;;) {
    const page = await disputes.list({ payment_intent: paymentIntent, limit: 100, ...(startingAfter ? { starting_after: startingAfter } : {}) });
    all.push(...page.data);
    if (!page.has_more || page.data.length === 0) return all;
    startingAfter = page.data[page.data.length - 1]!.id;
  }
}

async function disputeCandidates(live: boolean): Promise<{ disputeIds: string[]; packIntents: string[] }> {
  const [memberships, packs] = await Promise.all([
    // A membership dispute is in the mode of the source it holds: one kept from
    // test mode must neither count nor be read with the other mode's key.
    db.select({ id: entitlementSourceDisputesTable.stripeDisputeId, status: entitlementSourceDisputesTable.status })
      .from(entitlementSourceDisputesTable)
      .innerJoin(membershipEntitlementsTable, eq(membershipEntitlementsTable.id, entitlementSourceDisputesTable.sourceId))
      .where(and(eq(entitlementSourceDisputesTable.isTerminal, false), eq(membershipEntitlementsTable.livemode, live))),
    db.select({ ref: creditPurchasesTable.providerRef })
      .from(creditPurchasesTable)
      .where(and(eq(creditPurchasesTable.disputeOpen, true), eq(creditPurchasesTable.livemode, live))),
  ]);
  return {
    disputeIds: memberships.filter((m) => !isTerminalDisputeStatus(m.status)).map((m) => m.id),
    packIntents: packs.map((p) => p.ref),
  };
}

async function disputesRow(): Promise<DisputeRow> {
  const live = await isLiveMode();
  if (disputeCache && disputeCache.live === live && Date.now() - disputeCache.at < DISPUTE_CACHE_MS) return disputeCache.row;
  const candidates = await disputeCandidates(live);
  const fallback: DisputeRow = { source: "records", count: candidates.disputeIds.length + candidates.packIntents.length, nextDueBy: null };
  if (fallback.count === 0) {
    const row: DisputeRow = { source: "stripe", count: 0, nextDueBy: null };
    disputeCache = { at: Date.now(), live, row };
    return row;
  }
  try {
    const { client, liveMode } = (disputeClientForTest ? await disputeClientForTest() : await getVerifiedStripeClient()) as Awaited<ReturnType<typeof getVerifiedStripeClient>>;
    // The client and the candidates must be in the same mode; a switch between
    // the two reads is answered from our records rather than mixed.
    if (liveMode !== live) throw new Error("the Stripe mode changed while the disputes were read");
    const seen = new Map<string, { status: string; dueBy: number | null }>();
    // Every candidate is read: a dispute left unread could be the one that needs
    // a response, or the one due soonest. Any failed read falls back to records.
    const retrieved = await inGroups(candidates.disputeIds, (id) => client.disputes.retrieve(id) as Promise<StripeDispute>);
    const listed = await inGroups(candidates.packIntents, (pi) => allDisputesOn(client.disputes as unknown as DisputeLister, pi));
    for (const d of [...retrieved, ...listed.flat()]) {
      seen.set(d.id, { status: d.status, dueBy: d.evidence_details?.due_by ?? null });
    }
    const open = [...seen.values()].filter((d) => NEEDS_RESPONSE.has(d.status));
    const dues = open.map((d) => d.dueBy).filter((n): n is number => n != null).sort((a, b) => a - b);
    const row: DisputeRow = { source: "stripe", count: open.length, nextDueBy: dues.length ? new Date(dues[0]! * 1000).toISOString() : null };
    disputeCache = { at: Date.now(), live, row };
    return row;
  } catch (err) {
    logger.warn({ err }, "[dashboard] Stripe disputes could not be read; showing our records");
    return fallback;
  }
}

async function stageCounts(): Promise<Map<PipelineStage, CountRow>> {
  const rows = await db
    .select({ stage: pendingReviewsTable.workflowStage, n: count(), oldest: min(pendingReviewsTable.createdAt) })
    .from(pendingReviewsTable)
    .where(eq(pendingReviewsTable.status, "pending"))
    .groupBy(pendingReviewsTable.workflowStage);
  const out = new Map<PipelineStage, CountRow>();
  for (const s of PIPELINE_STAGES) out.set(s, { count: 0, oldest: null });
  for (const r of rows) {
    if ((PIPELINE_STAGES as readonly string[]).includes(r.stage)) out.set(r.stage as PipelineStage, { count: Number(r.n), oldest: iso(r.oldest) });
  }
  return out;
}

interface ReviewRow { id: number; stagingFactId: number | null; workflowStage: string; createdAt: Date }

async function pendingAt(stages: PipelineStage[]): Promise<{ rows: ReviewRow[]; capped: boolean }> {
  const rows = await db
    .select({ id: pendingReviewsTable.id, stagingFactId: pendingReviewsTable.stagingFactId, workflowStage: pendingReviewsTable.workflowStage, createdAt: pendingReviewsTable.createdAt })
    .from(pendingReviewsTable)
    .where(and(eq(pendingReviewsTable.status, "pending"), inArray(pendingReviewsTable.workflowStage, stages)))
    .orderBy(pendingReviewsTable.createdAt)
    .limit(PER_FACT_CAP + 1);
  return { rows: rows.slice(0, PER_FACT_CAP), capped: rows.length > PER_FACT_CAP };
}

/**
 * The renders on one fact a moderator could approve now: per picture, the
 * newest render, finished, drawn from the gag's current content, and not
 * already the pick for that kind. Returns their attempt ids.
 */
export function rendersAwaitingApproval(view: Pick<FactGagsView, "gags">): number[] {
  // The queue's "Renders to review" view reads the same rule (lib/gags/batchReview.ts).
  return rendersToReviewOf(view).map((r) => r.attemptId);
}

/**
 * At Test Renders, read from the Gags panel's own view of each fact
 * (`buildFactGagsView`), so the dashboard and the screen that clears the row
 * cannot disagree:
 *   - **ready to publish**: the draft set meets the go-live rule production
 *     approval applies (`draftReady`);
 *   - **renders awaiting approval**: at least one picture whose newest render
 *     finished, was drawn from the gag's current content (not `stale`), and is
 *     not the pick for that kind — the plan's "finished render attempts that are
 *     the latest for their gag's current content and kind, with no approval".
 *     A fact whose renders all failed, are still drawing, or are already picked
 *     is not in it. Its age is the oldest such render's.
 */
async function renderRows(): Promise<{ awaiting: CountRow & { capped: boolean }; ready: CountRow & { capped: boolean } }> {
  const { rows, capped } = await pendingAt(["test_renders"]);
  const withFact = rows.filter((r): r is ReviewRow & { stagingFactId: number } => r.stagingFactId != null);
  const views = await Promise.all(withFact.map((r) => buildFactGagsView(r.stagingFactId)));
  const ready: ReviewRow[] = [];
  const awaitingAttempts: number[] = [];
  const awaitingFacts = new Map<number, number[]>();
  withFact.forEach((r, i) => {
    const view = views[i];
    if (!view) return;
    if (view.draftReady.ok) ready.push(r);
    const eligible = rendersAwaitingApproval(view);
    if (eligible.length) { awaitingFacts.set(r.id, eligible); awaitingAttempts.push(...eligible); }
  });
  const drawnAt = new Map<number, Date>();
  if (awaitingAttempts.length) {
    const rowsAt = await db.select({ id: imagePromptAttemptsTable.id, at: imagePromptAttemptsTable.createdAt }).from(imagePromptAttemptsTable).where(inArray(imagePromptAttemptsTable.id, awaitingAttempts));
    for (const a of rowsAt) drawnAt.set(a.id, a.at);
  }
  const oldestRender = [...awaitingFacts.values()].flat().map((id) => drawnAt.get(id)).filter((d): d is Date => !!d).sort((a, b) => a.getTime() - b.getTime())[0];
  return {
    awaiting: { count: awaitingFacts.size, oldest: oldestRender ? iso(oldestRender) : null, capped },
    ready: { count: ready.length, oldest: ready.length ? iso(ready[0]!.createdAt) : null, capped },
  };
}

/**
 * Stuck: a reading that failed (Reading), gag ideas that failed, or a fill from
 * the ideas that failed for good (Gags) — the same states the moderation
 * queue and the Gags screen read.
 */
async function stuckRow(): Promise<CountRow & { capped: boolean }> {
  const { rows, capped } = await pendingAt(["reading", "gags"]);
  const factIds = rows.map((r) => r.stagingFactId).filter((n): n is number => n != null);
  if (factIds.length === 0) return { count: 0, oldest: null, capped };
  const [readings, facts, gagsByFact] = await Promise.all([
    db.selectDistinctOn([factReadingsTable.factId], { factId: factReadingsTable.factId, status: factReadingsTable.status, at: factReadingsTable.createdAt })
      .from(factReadingsTable)
      .where(inArray(factReadingsTable.factId, factIds))
      .orderBy(factReadingsTable.factId, desc(factReadingsTable.id)),
    db.select({ id: factsTable.id, ideas: factsTable.visualConceptStatus }).from(factsTable).where(inArray(factsTable.id, factIds)),
    loadGagsForFacts(factIds),
  ]);
  const reading = new Map(readings.map((r) => [r.factId, r]));
  const ideas = new Map(facts.map((f) => [f.id, f.ideas]));
  const verdicts = await Promise.all(rows.map(async (r) => {
    const f = r.stagingFactId;
    if (f == null) return false;
    if (r.workflowStage === "reading") return reading.get(f)?.status === "failed";
    if (r.workflowStage !== "gags") return false;
    return ideas.get(f) === "failed" || (await fillState(f, r, gagsByFact.get(f) ?? [])) === "failed";
  }));
  const stuck = rows.filter((_, i) => verdicts[i]);
  return { count: stuck.length, oldest: stuck.length ? iso(stuck[0]!.createdAt) : null, capped };
}

export interface TriageSuggestionSummary {
  accept: number;
  reject: number;
  /** Being written, or not yet asked. */
  waiting: number;
  unavailable: number;
}

async function triageSuggestionsRow(): Promise<TriageSuggestionSummary> {
  const [row] = await db.select({
    accept: sql<number>`count(*) FILTER (WHERE ${pendingReviewsTable.aiSuggestionStatus} = 'ok' AND ${pendingReviewsTable.aiSuggestion} = 'accept')::int`,
    reject: sql<number>`count(*) FILTER (WHERE ${pendingReviewsTable.aiSuggestionStatus} = 'ok' AND ${pendingReviewsTable.aiSuggestion} <> 'accept')::int`,
    unavailable: sql<number>`count(*) FILTER (WHERE ${pendingReviewsTable.aiSuggestionStatus} = 'unavailable')::int`,
    waiting: sql<number>`count(*) FILTER (WHERE ${pendingReviewsTable.aiSuggestionStatus} IS NULL OR ${pendingReviewsTable.aiSuggestionStatus} = 'pending')::int`,
  }).from(pendingReviewsTable)
    .where(and(eq(pendingReviewsTable.status, "pending"), eq(pendingReviewsTable.workflowStage, "triage")));
  return row ?? { accept: 0, reject: 0, unavailable: 0, waiting: 0 };
}

async function heldCommentsRow(): Promise<CountRow> {
  const [row] = await db.select({ n: count(), oldest: min(commentsTable.createdAt) }).from(commentsTable).where(eq(commentsTable.status, "pending"));
  return { count: Number(row?.n ?? 0), oldest: iso(row?.oldest) };
}

async function needsYou(stages: Promise<Map<PipelineStage, CountRow>>, emailsP: Promise<{ count: number; since: string | null }>): Promise<NeedsYou> {
  const rendersP = renderRows();
  const reportsP = openReportCounts();
  reportsP.catch(() => {}); // each report row reports its own failure
  const [safety, disputes, triage, triageSuggestions, reportsUrgent, reportsOther, rendersAwaiting, readyToPublish, stuck, heldComments, emails, paymentProblems] = await Promise.all([
    section("safety", safetyRow),
    section("disputes", disputesRow),
    section("triage", async () => (await stages).get("triage")!),
    section("triageSuggestions", triageSuggestionsRow),
    section("reportsUrgent", async () => (await reportsP).urgent),
    section("reportsOther", async () => (await reportsP).other),
    section("rendersAwaiting", async () => (await rendersP).awaiting),
    section("readyToPublish", async () => (await rendersP).ready),
    section("stuck", stuckRow),
    section("heldComments", heldCommentsRow),
    section("failedEmails", () => emailsP),
    section("paymentProblems", async () => {
      const { readStripeCheckDashboard } = await import("./stripeCheck/panel");
      return readStripeCheckDashboard();
    }),
  ]);
  return { safety, disputes, triage, triageSuggestions, reportsUrgent, reportsOther, rendersAwaiting, readyToPublish, stuck, heldComments, failedEmails: emails, paymentProblems };
}

// ─── Pipeline and spending ──────────────────────────────────────────────────

export interface Pipeline {
  stages: Record<PipelineStage, CountRow>;
  liveThisWeek: number;
}

async function pipeline(stages: Promise<Map<PipelineStage, CountRow>>, now: Date): Promise<Pipeline> {
  const weekAgo = new Date(now.getTime() - 7 * 86_400_000);
  const [m, [live]] = await Promise.all([
    stages,
    db.select({ n: count() }).from(pendingReviewsTable)
      .where(and(eq(pendingReviewsTable.status, "approved"), gte(pendingReviewsTable.reviewedAt, weekAgo))),
  ]);
  return { stages: Object.fromEntries(PIPELINE_STAGES.map((s) => [s, m.get(s)!])) as Record<PipelineStage, CountRow>, liveThisWeek: Number(live?.n ?? 0) };
}

export interface Spending {
  todayUsd: number;
  unpaidTodayUsd: number;
  tripwireTodayUsd: number;
  monthUsd: number;
  /** The month's AI costs include days whose bill is not read yet. */
  monthIncomplete: boolean;
}

async function spending(now: Date): Promise<Spending> {
  const today = utcDay(now);
  const [pause, month] = await Promise.all([
    readPauseStatus(now),
    buildCostsReport({ from: `${today.slice(0, 8)}01`, to: today }, now),
  ]);
  const todayLine = month.days.find((d) => d.day === today);
  return {
    todayUsd: todayLine?.aiTopLineUsd ?? 0,
    unpaidTodayUsd: pause.unpaidTodayUsd,
    tripwireTodayUsd: pause.thresholdTodayUsd,
    monthUsd: month.ai.topLineUsd,
    monthIncomplete: month.unknownDays > 0,
  };
}

// ─── The summary ────────────────────────────────────────────────────────────

/** The Seed tile's own "Not yet opened" (lib/seedInvites.ts), so the menu and the tile cannot disagree. */
async function unopenedInvites(): Promise<{ count: number }> {
  const { seedInviteSummary } = await import("./seedInvites");
  return { count: (await seedInviteSummary()).notYetOpened };
}

export interface DashboardSummary {
  checkedAt: string;
  strip: StatusStrip;
  needsYou: NeedsYou;
  pipeline: Section<Pipeline>;
  spending: Section<Spending>;
  /** Seed invites nobody has opened yet (launch Phase 13, increment 4): the Invites menu count, the same reading as the Seed tile's "Not yet opened". */
  unopenedInvites: Section<{ count: number }>;
}

export async function dashboardSummary(now = new Date()): Promise<DashboardSummary> {
  const stages = stageCounts();
  const emails = failedEmails();
  // A rejected shared read is reported by each section that awaits it.
  stages.catch(() => undefined);
  emails.catch(() => undefined);
  const [strip, needs, pipe, spend, invites] = await Promise.all([
    statusStrip(emails),
    needsYou(stages, emails),
    section("pipeline", () => pipeline(stages, now)),
    section("spending", () => spending(now)),
    section("unopenedInvites", unopenedInvites),
  ]);
  return { checkedAt: now.toISOString(), strip, needsYou: needs, pipeline: pipe, spending: spend, unopenedInvites: invites };
}

// ─── The eight numbers ──────────────────────────────────────────────────────

export interface Window { from: string; to: string }

/** The last 7 whole UTC days, and the 7 before (costs are kept as UTC-day totals). */
export function weekWindows(now: Date): { current: Window; previous: Window } {
  const day = (offset: number) => utcDay(new Date(now.getTime() - offset * 86_400_000));
  return { current: { from: day(7), to: day(1) }, previous: { from: day(14), to: day(8) } };
}

const startOf = (d: string) => new Date(`${d}T00:00:00.000Z`);
const endOf = (d: string) => new Date(startOf(d).getTime() + 86_400_000);

async function countBetween(table: typeof usersTable | typeof pendingReviewsTable | typeof memesTable | typeof shareIntentsTable, w: Window): Promise<number> {
  const col = table.createdAt;
  const [row] = await db.select({ n: count() }).from(table).where(and(gte(col, startOf(w.from)), lt(col, endOf(w.to))));
  return Number(row?.n ?? 0);
}

/**
 * People who signed themselves up in the window. An account an admin added is
 * not a new member: only the two sign-up paths set registered_under_onboarding
 * (routes/auth.ts and routes/localAuth.ts); the admin "Add user" route leaves it null.
 */
async function countNewMembers(w: Window): Promise<number> {
  const col = usersTable.createdAt;
  const [row] = await db.select({ n: count() }).from(usersTable)
    .where(and(gte(col, startOf(w.from)), lt(col, endOf(w.to)), eq(usersTable.registeredUnderOnboarding, true)));
  return Number(row?.n ?? 0);
}

export type Pair = { current: number; previous: number };

export interface Numbers {
  windows: { current: Window; previous: Window; timeZone: "UTC" };
  newMembers: Section<Pair>;
  factsSubmitted: Section<Pair>;
  memesMade: Section<Pair>;
  shares: Section<Pair>;
  /** Null for a window not fully collected yet: shown as "not yet collected", never zero. */
  linkOpens: Section<{ current: number | null; previous: number | null }>;
  overhypes: Section<Pair>;
  payingMembers: Section<{ now: number; joined: number; cancelled: number }>;
  money: Section<{
    current: MoneyWindow;
    previous: MoneyWindow;
  }>;
}

export interface MoneyWindow {
  /** Revenue net of refunds and disputes, by currency, in minor units. */
  revenue: Array<{ currency: string; netMinor: number }>;
  /** AI spend only — never the report's whole-ledger net. */
  aiUsd: number;
  /** Some days' AI costs are not billed yet. */
  incomplete: boolean;
  testMode: boolean;
}

/** The money number's window: revenue and AI spend only, never the report's whole-ledger `netUsd`. */
export function moneyOf(r: Pick<CostsReport, "revenue" | "unknownDays" | "stripeMode"> & { ai: Pick<CostsReport["ai"], "topLineUsd"> }): MoneyWindow {
  return {
    revenue: r.revenue.map((l) => ({ currency: l.currency, netMinor: l.netMinor })),
    aiUsd: r.ai.topLineUsd,
    incomplete: r.unknownDays > 0,
    testMode: r.stripeMode === "test",
  };
}

/**
 * Paying members: the plan's "non-test" population — live-mode Stripe-backed
 * membership sources (subscriptions and lifetime payments) that the membership
 * policy itself accepts right now (`qualifySource`: the product allowlist, an
 * open dispute's hold, a lost chargeback, the lifecycle and its grace), counted
 * once per person. A complimentary admin grant pays nothing and is not counted.
 * New and cancelled memberships in the window are the live-mode ones: a history
 * row is joined to its subscription's source for its mode.
 */
async function readPayingMembers(win: Window, now = new Date()): Promise<{ now: number; joined: number; cancelled: number }> {
  const liveSubscription = sql`EXISTS (
    SELECT 1 FROM ${membershipEntitlementsTable} s
    WHERE s.provider_ref = ${membershipHistoryTable.stripeSubscriptionId} AND s.livemode IS TRUE)`;
  const inWindow = and(gte(membershipHistoryTable.createdAt, startOf(win.from)), lt(membershipHistoryTable.createdAt, endOf(win.to)));
  const [sources, [joined], [cancelled]] = await Promise.all([
    db.select({
      id: membershipEntitlementsTable.id,
      userId: membershipEntitlementsTable.userId,
      sourceType: membershipEntitlementsTable.sourceType,
      providerRef: membershipEntitlementsTable.providerRef,
      isMembershipProduct: membershipEntitlementsTable.isMembershipProduct,
      lifecycleStatus: membershipEntitlementsTable.lifecycleStatus,
      graceExpiresAt: membershipEntitlementsTable.graceExpiresAt,
      disputeLossRevokedAt: membershipEntitlementsTable.disputeLossRevokedAt,
      hasOpenDispute: sql<boolean>`EXISTS (
        SELECT 1 FROM ${entitlementSourceDisputesTable} d
        WHERE d.source_id = ${membershipEntitlementsTable.id} AND NOT d.is_terminal
      )`,
    })
      .from(membershipEntitlementsTable)
      .where(and(
        inArray(membershipEntitlementsTable.sourceType, ["stripe_subscription", "stripe_lifetime_payment"]),
        eq(membershipEntitlementsTable.livemode, true),
      )),
    db.select({ n: count() }).from(membershipHistoryTable).where(and(eq(membershipHistoryTable.event, "subscription_activated"), inWindow, liveSubscription)),
    db.select({ n: count() }).from(membershipHistoryTable).where(and(eq(membershipHistoryTable.event, "subscription_cancelled"), inWindow, liveSubscription)),
  ]);
  const paying = new Set(
    sources
      .filter((s) => qualifySource({ ...s, sourceType: s.sourceType as EntitlementSourceType, hasOpenDispute: s.hasOpenDispute === true }, now).qualifies)
      .map((s) => s.userId),
  );
  return { now: paying.size, joined: Number(joined?.n ?? 0), cancelled: Number(cancelled?.n ?? 0) };
}

export async function dashboardNumbers(now = new Date()): Promise<Numbers> {
  const w = weekWindows(now);
  const pair = (read: (win: Window) => Promise<number>) => async (): Promise<Pair> => {
    const [current, previous] = await Promise.all([read(w.current), read(w.previous)]);
    return { current, previous };
  };
  const reportsP = Promise.all([buildCostsReport(w.current, now), buildCostsReport(w.previous, now)]);
  reportsP.catch(() => undefined);

  const [newMembers, factsSubmitted, memesMade, shares, linkOpens, overhypes, payingMembers, money] = await Promise.all([
    section("newMembers", pair((win) => countNewMembers(win))),
    section("factsSubmitted", pair((win) => countBetween(pendingReviewsTable, win))),
    section("memesMade", pair((win) => countBetween(memesTable, win))),
    section("shares", pair((win) => countBetween(shareIntentsTable, win))),
    section("linkOpens", async () => {
      const first = await firstCountedDay();
      const [current, previous] = await Promise.all([shareOpenDays(w.current, first), shareOpenDays(w.previous, first)]);
      return { current, previous };
    }),
    section("overhypes", async () => {
      const [cur, prev] = await reportsP;
      return { current: cur.unit.picturesDelivered, previous: prev.unit.picturesDelivered };
    }),
    section("payingMembers", () => readPayingMembers(w.current)),
    section("money", async () => {
      const [cur, prev] = await reportsP;
      return { current: moneyOf(cur), previous: moneyOf(prev) };
    }),
  ]);
  return { windows: { ...w, timeZone: "UTC" }, newMembers, factsSubmitted, memesMade, shares, linkOpens, overhypes, payingMembers, money };
}

// ─── The menu's counts ──────────────────────────────────────────────────────

export interface MenuCounts {
  moderation: number | null;
  safety: number | null;
  refundsDisputes: number | null;
  emailQueue: number | null;
  /** Unopened Seed invites: information, not work waiting, so the collapsed menu's total leaves it out. */
  invites: number | null;
}

/** The admin menu's counts, from the same reads as the dashboard, so the two cannot disagree. */
export function menuCountsOf(s: DashboardSummary): MenuCounts {
  const n = <T extends { count: number }>(x: Section<T>) => (x.status === "ok" ? x.data.count : null);
  const pipe = s.pipeline;
  const pending = pipe.status === "ok"
    ? PIPELINE_STAGES.reduce((acc, st) => acc + pipe.data.stages[st].count, 0)
    : null;
  const comments = n(s.needsYou.heldComments);
  return {
    moderation: pending == null || comments == null ? null : pending + comments,
    safety: n(s.needsYou.safety),
    refundsDisputes: n(s.needsYou.disputes),
    emailQueue: n(s.needsYou.failedEmails),
    invites: n(s.unopenedInvites),
  };
}

/**
 * The summary as the admin pages read it: every admin page's menu asks for it,
 * so one reading is shared for a few seconds and concurrent readers share one
 * build. Short enough that a cleared item leaves the dashboard within one
 * refresh.
 */
const SUMMARY_CACHE_MS = 15_000;
let summaryCache: { at: number; value: DashboardSummary } | null = null;
let summaryInFlight: Promise<DashboardSummary> | null = null;
export function __resetDashboardCacheForTest(): void { summaryCache = null; summaryInFlight = null; __resetDisputeCacheForTest(); __resetNumbersCacheForTest(); }

export async function dashboardSummaryCached(): Promise<DashboardSummary> {
  if (summaryCache && Date.now() - summaryCache.at < SUMMARY_CACHE_MS) return summaryCache.value;
  if (!summaryInFlight) {
    summaryInFlight = dashboardSummary()
      .then((value) => { summaryCache = { at: Date.now(), value }; return value; })
      .finally(() => { summaryInFlight = null; });
  }
  return summaryInFlight;
}


/**
 * The menu's counts on their own, for every admin page's menu: the same
 * functions the dashboard's rows read (so the two cannot disagree), without
 * the rest of the summary's work. A count that could not be read is null.
 */
export async function menuCounts(): Promise<MenuCounts> {
  const value = <T>(p: Promise<T>) => p.then((v) => v, (err: unknown) => { logger.warn({ err }, "[dashboard] a menu count could not be read"); return null; });
  const [stages, comments, safety, disputes, emails, invites] = await Promise.all([
    value(stageCounts()), value(heldCommentsRow()), value(safetySummary()), value(disputesRow()), value(failedEmails()), value(unopenedInvites()),
  ]);
  const pending = stages ? PIPELINE_STAGES.reduce((acc, s) => acc + stages.get(s)!.count, 0) : null;
  return {
    moderation: pending == null || comments == null ? null : pending + comments.count,
    safety: safety?.needsFiling ?? null,
    refundsDisputes: disputes?.count ?? null,
    emailQueue: emails?.count ?? null,
    invites: invites?.count ?? null,
  };
}

/** The numbers, shared for a minute: they are heavy and move slowly. */
const NUMBERS_CACHE_MS = 60_000;
let numbersCache: { at: number; value: Numbers } | null = null;
let numbersInFlight: Promise<Numbers> | null = null;
export function __resetNumbersCacheForTest(): void { numbersCache = null; numbersInFlight = null; }

export async function dashboardNumbersCached(): Promise<Numbers> {
  if (numbersCache && Date.now() - numbersCache.at < NUMBERS_CACHE_MS) return numbersCache.value;
  if (!numbersInFlight) {
    numbersInFlight = dashboardNumbers()
      .then((value) => { numbersCache = { at: Date.now(), value }; return value; })
      .finally(() => { numbersInFlight = null; });
  }
  return numbersInFlight;
}
