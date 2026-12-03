/**
 * @purpose What the admin Billing panel and the admin dashboard read about the automatic check against Stripe: the newest run, the run in progress, every open item in words with what to do about it, and a count of the week's repairs — all for the active mode.
 * @subsystem payments
 *
 * Launch Phase 10, increment 4 (plan section E, *The panel* and *On the admin
 * dashboard*; Admin/User UX Impact). Read from the worklist, the coverage row
 * and `admin_actions`, with no copy kept for either surface.
 */
import { and, eq, gte, inArray, sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { adminActionsTable, asyncJobsTable, usersTable, IN_FLIGHT_JOB_STATUSES, type StripeCheckAction, type StripeCheckKind, type StripeCheckRunSummary, type StripeCheckProgress } from "@workspace/db/schema";
import { STRIPE_CHECK_CADENCE_MS, STRIPE_CHECK_QUEUE } from "./run";
import { readStripeCheckState, type StripeCheckState } from "./state";

/** Past this since the last complete run, the panel says the check is overdue (the task's cadence plus its grace). */
export const STRIPE_CHECK_OVERDUE_MS = STRIPE_CHECK_CADENCE_MS + 6 * 60 * 60_000;
/** An item not re-read for longer than this says "not rechecked since". */
const RECHECK_STALE_MS = 36 * 60 * 60_000;

const KIND_TITLE: Record<StripeCheckKind, string> = {
  access_kept: "Access kept that should have ended",
  access_missing: "Access missing that is paid for",
  record_differs: "Membership record out of date",
  payment_unrecorded: "Payment with no record here",
  credits_missing: "Credits not granted",
  credits_not_taken_back: "Credits not taken back",
  credits_owed_back: "Credits owed back",
  dispute_unrecorded: "Dispute with no record here",
  dispute_differs: "Dispute record out of date",
  two_billable_subscriptions: "Two memberships billing",
  no_owner: "Payment with no account",
  unverifiable: "Payment that could not be verified",
  unreadable: "Could not be read from Stripe",
};

/** Why an item was not fixed automatically, and what to do (increment 4a: automatic repair is not built yet). */
function whatToDo(action: StripeCheckAction, explained: boolean): { why: string; todo: string } {
  switch (action) {
    case "repair":
      return {
        why: "Automatic repair is not switched on yet.",
        todo: explained
          ? "A missed Stripe event explains it: replay that event under Missed Stripe events, and the next check will confirm."
          : "No missed event explains it: correct it from Stripe's dashboard, or wait for automatic repair.",
      };
    case "another_action":
      return { why: "No repair from Stripe can settle this; a person has to decide.", todo: "Look the object up in Stripe's dashboard and act there." };
    case "reread":
      return { why: "Stripe could not be read for it.", todo: "Nothing yet: the next check reads it again. If this stays, check Stripe's status." };
  }
}

export interface StripeCheckItemView {
  id: number;
  objectId: string;
  kind: StripeCheckKind;
  title: string;
  action: StripeCheckAction;
  sentence: string;
  explained: boolean;
  why: string;
  todo: string;
  member: { id: string; label: string } | null;
  firstSeenAt: string;
  lastVerifiedAt: string;
  /** True when no run has re-read it for a day and a half. */
  notRechecked: boolean;
}

export interface StripeCheckView {
  mode: "live" | "test";
  /** False when no Stripe account is declared for the active mode: the check cannot run. */
  declared: boolean;
  lastRun: StripeCheckRunSummary | null;
  lastCompleteRunAt: string | null;
  /** The run in progress: queued (no progress yet) or reading/recording. */
  running: { jobId: number; status: string; progress: StripeCheckProgress | null } | null;
  overdue: boolean;
  items: StripeCheckItemView[];
}

/** Overdue: no complete run (or, before the first, no run) for longer than the cadence and its grace. */
function overdueOf(state: StripeCheckState, now: Date): boolean {
  const reference = state.coverage?.lastCompleteRunAt ?? state.coverage?.lastRunAt ?? null;
  return reference !== null && now.getTime() - reference.getTime() > STRIPE_CHECK_OVERDUE_MS;
}

const memberLabel = (u: { displayName: string | null; firstName: string | null; lastName: string | null; email: string | null }): string =>
  u.displayName || [u.firstName, u.lastName].filter(Boolean).join(" ") || u.email || "a member";

export async function readStripeCheckView(now = new Date()): Promise<StripeCheckView> {
  const state = await readStripeCheckState();
  const [job] = await db.select({ id: asyncJobsTable.id, status: asyncJobsTable.status }).from(asyncJobsTable)
    .where(and(eq(asyncJobsTable.queue, STRIPE_CHECK_QUEUE), inArray(asyncJobsTable.status, [...IN_FLIGHT_JOB_STATUSES])))
    .limit(1);
  const userIds = [...new Set(state.open.map((i) => i.userId).filter((x): x is string => !!x))];
  const users = userIds.length
    ? await db.select({ id: usersTable.id, displayName: usersTable.displayName, firstName: usersTable.firstName, lastName: usersTable.lastName, email: usersTable.email })
      .from(usersTable).where(inArray(usersTable.id, userIds))
    : [];
  const byId = new Map(users.map((u) => [u.id, u]));
  const lastComplete = state.coverage?.lastCompleteRunAt ?? null;
  return {
    mode: state.mode,
    declared: state.accountId !== null,
    lastRun: state.coverage?.lastRunSummary ?? null,
    lastCompleteRunAt: lastComplete?.toISOString() ?? null,
    running: job ? { jobId: job.id, status: job.status, progress: state.coverage?.runProgress ?? null } : null,
    overdue: overdueOf(state, now),
    items: state.open.map((i) => {
      const u = i.userId ? byId.get(i.userId) : undefined;
      return {
        id: i.id,
        objectId: i.objectId,
        kind: i.kind,
        title: KIND_TITLE[i.kind],
        action: i.action,
        sentence: i.sentence,
        explained: i.explained,
        ...whatToDo(i.action, i.explained),
        member: u ? { id: u.id, label: memberLabel(u) } : null,
        firstSeenAt: i.firstSeenAt.toISOString(),
        lastVerifiedAt: i.lastVerifiedAt.toISOString(),
        notRechecked: now.getTime() - i.lastVerifiedAt.getTime() > RECHECK_STALE_MS,
      };
    }),
  };
}

/** The admin dashboard's payments line: open items, the oldest, the last run, and the week's checks. */
export interface StripeCheckDashboard {
  mode: "live" | "test";
  open: number;
  oldestOpenAt: string | null;
  lastRun: { at: string; complete: boolean } | null;
  overdue: boolean;
  /** Repairs made automatically in the last seven days, by kind; empty until automatic repair exists (increment 4b). */
  repairedThisWeek: { total: number; byKind: Record<string, number> };
}

export async function readStripeCheckDashboard(now = new Date()): Promise<StripeCheckDashboard> {
  const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60_000);
  const [state, repairs] = await Promise.all([
    readStripeCheckState(),
    db.select({ kind: sql<string>`${adminActionsTable.detail}->>'kind'`, n: sql<number>`count(*)::int` })
      .from(adminActionsTable)
      .where(and(eq(adminActionsTable.action, "stripe_check_repair"), gte(adminActionsTable.createdAt, weekAgo), sql`${adminActionsTable.detail}->>'phase' = 'outcome'`, sql`${adminActionsTable.detail}->>'outcome' = 'repaired'`))
      .groupBy(sql`${adminActionsTable.detail}->>'kind'`),
  ]);
  const lastRun = state.coverage?.lastRunSummary ?? null;
  return {
    mode: state.mode,
    open: state.open.length,
    oldestOpenAt: state.open[0]?.firstSeenAt.toISOString() ?? null,
    lastRun: lastRun ? { at: lastRun.finishedAt, complete: lastRun.complete } : null,
    overdue: overdueOf(state, now),
    repairedThisWeek: { total: repairs.reduce((s, r) => s + r.n, 0), byKind: Object.fromEntries(repairs.map((r) => [r.kind ?? "other", r.n])) },
  };
}
