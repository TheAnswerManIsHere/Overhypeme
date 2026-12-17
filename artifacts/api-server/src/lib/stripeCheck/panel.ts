/**
 * @purpose What the admin Billing panel and the admin dashboard read about the automatic check against Stripe: the newest run, the run in progress, every open item in words with what to do about it, and a count of the week's repairs — all for the active mode.
 * @subsystem payments
 *
 * Launch Phase 10, increment 4 (plan section E, *The panel* and *On the admin
 * dashboard*; Admin/User UX Impact). Read from the worklist, the coverage row
 * and `admin_actions`, with no copy kept for either surface.
 */
import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { adminActionsTable, asyncJobsTable, usersTable, IN_FLIGHT_JOB_STATUSES, type StripeCheckAction, type StripeCheckKind, type StripeCheckRunSummary, type StripeCheckProgress } from "@workspace/db/schema";
import { STRIPE_CHECK_CADENCE_MS, STRIPE_CHECK_QUEUE } from "./run";
import { isRepairable } from "./repair";
import { readStripeCheckState, type StripeCheckState } from "./state";
import { byOf } from "./history";
import { stripeCheckLinks, type StripeCheckLink } from "./links";

/** Past this since the last complete run, the panel says the check is overdue (the task's cadence plus its grace). */
export const STRIPE_CHECK_OVERDUE_MS = STRIPE_CHECK_CADENCE_MS + 6 * 60 * 60_000;
/** An item not re-read for longer than this says "not rechecked since". */
const RECHECK_STALE_MS = 36 * 60 * 60_000;

const KIND_TITLE: Record<StripeCheckKind, string> = {
  access_kept: "Access kept that should have ended",
  access_missing: "Access missing that is paid for",
  record_differs: "Membership record out of date",
  payment_unrecorded: "Payment with no record here",
  credits_missing: "Hypium not granted",
  credits_not_taken_back: "Hypium not taken back",
  credits_owed_back: "Hypium owed back",
  dispute_unrecorded: "Dispute with no record here",
  dispute_differs: "Dispute record out of date",
  two_billable_subscriptions: "Two memberships billing",
  no_owner: "Payment with no account",
  unverifiable: "Payment that could not be verified",
  unreadable: "Could not be read from Stripe",
  catalogue_differs: "Offers differ from the approved prices",
};

/** Why the last run did not repair a remaining item, read from its summary (increment 4b). */
type LastAttempt =
  | { kind: "held"; limit: number; members: number }
  | { kind: "not_repaired"; outcome: "failed" | "refused"; reason: string }
  | { kind: "none" };

function lastAttemptOf(run: StripeCheckRunSummary | null, objectId: string, kind: StripeCheckKind): LastAttempt {
  if (!run) return { kind: "none" };
  if (run.brake?.held.includes(objectId)) return { kind: "held", limit: run.brake.limit, members: run.brake.members };
  const failed = run.notRepaired?.find((n) => n.objectId === objectId && n.kind === kind);
  if (failed) return { kind: "not_repaired", outcome: failed.outcome, reason: failed.reason };
  return { kind: "none" };
}

/** Why an item was not fixed automatically, and what to do. */
function whatToDo(action: StripeCheckAction, explained: boolean, last: LastAttempt, repairable: boolean): { why: string; todo: string } {
  switch (action) {
    case "repair":
      if (!repairable) return { why: "No repair from Stripe applies to it.", todo: "Look the object up in Stripe's dashboard and act there." };
      if (last.kind === "held") {
        return {
          why: last.limit === 0
            ? "It would remove access or Hypium, and every removal is held for a person (the limit is 0)."
            : `It would remove access or Hypium, and the last check's removals reached ${last.members} members, more than its limit of ${last.limit}. None was applied.`,
          todo: "Confirm in Stripe's dashboard that this member's access or Hypium should go, then press Repair from Stripe.",
        };
      }
      if (last.kind === "not_repaired") {
        return {
          why: `The automatic repair ${last.outcome === "failed" ? "failed" : "was refused"}: ${last.reason}.`,
          todo: last.outcome === "failed"
            ? "Press Repair from Stripe to try again; the next check also tries again."
            : "Look the object up in Stripe's dashboard and act there.",
        };
      }
      return {
        why: "Not repaired yet: the last check did not reach it.",
        todo: explained
          ? "Press Repair from Stripe, or wait for the next check. A missed Stripe event explains it and is replayed after the repair."
          : "Press Repair from Stripe, or wait for the next check.",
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
  /** Whether Repair from Stripe is offered on its row. */
  repairable: boolean;
  /** True when the last run held its repair under the brake. */
  heldByBrake: boolean;
  member: { id: string; label: string } | null;
  firstSeenAt: string;
  lastVerifiedAt: string;
  /** True when no run has re-read it for a day and a half. */
  notRechecked: boolean;
  /** Where to research it in Stripe's dashboard, deepest first (Issue #1622). */
  links: StripeCheckLink[];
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
  /** What the last run repaired, in words, with each member's name. */
  repaired: Array<{ objectId: string; kind: StripeCheckKind; title: string; sentence: string; removed: boolean; member: { id: string; label: string } | null }>;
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
  const lastRun = state.coverage?.lastRunSummary ?? null;
  const repairedItems = lastRun?.repairedItems ?? [];
  const userIds = [...new Set([...state.open.map((i) => i.userId), ...repairedItems.map((r) => r.userId)].filter((x): x is string => !!x))];
  const users = userIds.length
    ? await db.select({ id: usersTable.id, displayName: usersTable.displayName, firstName: usersTable.firstName, lastName: usersTable.lastName, email: usersTable.email, stripeCustomerId: usersTable.stripeCustomerId })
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
    repaired: repairedItems.map((r) => {
      const u = r.userId ? byId.get(r.userId) : undefined;
      return { objectId: r.objectId, kind: r.kind as StripeCheckKind, title: KIND_TITLE[r.kind as StripeCheckKind] ?? r.kind, sentence: r.sentence, removed: r.removed, member: u ? { id: u.id, label: memberLabel(u) } : null };
    }),
    items: state.open.map((i) => {
      const u = i.userId ? byId.get(i.userId) : undefined;
      const repairable = i.action === "repair" && isRepairable(i.kind, i.objectId);
      const last = lastAttemptOf(lastRun, i.objectId, i.kind);
      return {
        id: i.id,
        objectId: i.objectId,
        kind: i.kind,
        title: KIND_TITLE[i.kind],
        action: i.action,
        sentence: i.sentence,
        explained: i.explained,
        ...(i.kind === "catalogue_differs"
          ? {
              why: "The account's offers do not match the approved launch prices, so the app refuses to sell any offer that differs; the check itself never changes Stripe's catalogue.",
              todo: "Read Offers on this page for every difference, then press Apply there to make the account match. Wording on a product is the one thing to change by hand, in Stripe's dashboard.",
            }
          : whatToDo(i.action, i.explained, last, repairable)),
        repairable,
        heldByBrake: last.kind === "held",
        member: u ? { id: u.id, label: memberLabel(u) } : null,
        firstSeenAt: i.firstSeenAt.toISOString(),
        lastVerifiedAt: i.lastVerifiedAt.toISOString(),
        notRechecked: now.getTime() - i.lastVerifiedAt.getTime() > RECHECK_STALE_MS,
        links: stripeCheckLinks({ objectId: i.objectId, kind: i.kind, sentence: i.sentence, live: i.livemode, customerId: u?.stripeCustomerId ?? null, email: u?.email ?? null }),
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
  /** Repairs the check made by itself in the last seven days, by kind, with the newest few in words. */
  repairedThisWeek: { total: number; byKind: Record<string, number>; newest: Array<{ at: string; sentence: string }> };
  /** Removals the last run held under the brake (they are open items too). */
  heldByBrake: number;
}

export async function readStripeCheckDashboard(now = new Date()): Promise<StripeCheckDashboard> {
  const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60_000);
  // The check's own repairs: the dashboard's line says "fixed automatically". Read from what the
  // record stores (`byOf`), not a null actor, which a deleted admin's repair also has (PR #1606).
  const repaired = and(eq(adminActionsTable.action, "stripe_check_repair"), sql`${byOf("admin_actions")} = 'automatic'`, gte(adminActionsTable.createdAt, weekAgo), sql`${adminActionsTable.detail}->>'phase' = 'outcome'`, sql`${adminActionsTable.detail}->>'outcome' = 'repaired'`);
  const [state, repairs, newest] = await Promise.all([
    readStripeCheckState(),
    db.select({ kind: sql<string>`${adminActionsTable.detail}->>'kind'`, n: sql<number>`count(*)::int` })
      .from(adminActionsTable)
      .where(repaired)
      .groupBy(sql`${adminActionsTable.detail}->>'kind'`),
    db.select({ at: adminActionsTable.createdAt, sentence: sql<string | null>`${adminActionsTable.detail}->>'sentence'` })
      .from(adminActionsTable).where(repaired).orderBy(desc(adminActionsTable.createdAt)).limit(3),
  ]);
  const lastRun = state.coverage?.lastRunSummary ?? null;
  return {
    mode: state.mode,
    open: state.open.length,
    oldestOpenAt: state.open[0]?.firstSeenAt.toISOString() ?? null,
    lastRun: lastRun ? { at: lastRun.finishedAt, complete: lastRun.complete } : null,
    overdue: overdueOf(state, now),
    repairedThisWeek: {
      total: repairs.reduce((s, r) => s + r.n, 0),
      byKind: Object.fromEntries(repairs.map((r) => [r.kind ?? "other", r.n])),
      newest: newest.filter((r) => r.sentence).map((r) => ({ at: r.at.toISOString(), sentence: r.sentence! })),
    },
    heldByBrake: lastRun?.brake?.engaged ? lastRun.brake.held.length : 0,
  };
}
