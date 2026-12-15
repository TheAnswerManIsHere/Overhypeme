import { pgTable, bigserial, varchar, text, boolean, integer, timestamp, jsonb, index, uniqueIndex, check, primaryKey } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { usersTable } from "./auth";

/**
 * The automatic check against Stripe (launch Phase 10, increment 4; plan
 * `docs/plans/PLAN_PHASE10_MEMBERSHIP_MONEY.md`, section E; migration 0205).
 *
 * Two tables, both the check's own and neither an authority for access or
 * credits: every repair re-reads Stripe, and nothing derives a tier or a
 * balance from them. Dropping both loses nothing Stripe and the app database
 * do not hold; the check starts again from its origin.
 *
 *  - `stripe_check_items`: the worklist. One row per (account, mode, Stripe
 *    object, kind of mismatch). An item stays open until a complete run
 *    verifies it resolved; a recurrence after resolution reopens the same row
 *    as a new episode, which is announced again.
 *  - `stripe_check_coverage`: per (account, mode), how far the discovery of
 *    unrecorded checkouts has got, and the newest run's summary (job records
 *    are purged after 30 days; the panel and the health check never depend on
 *    one surviving).
 */

/** Each finding is one Stripe object and one of these. */
export const STRIPE_CHECK_KINDS = [
  "access_kept",
  "access_missing",
  "record_differs",
  "payment_unrecorded",
  "credits_missing",
  "credits_not_taken_back",
  "credits_owed_back",
  "dispute_unrecorded",
  "dispute_differs",
  "two_billable_subscriptions",
  "no_owner",
  "unverifiable",
  "unreadable",
  // The active account's catalogue or its mirror disagrees with the launch
  // definition (Phase 17, Plan 2, B3; migration 0234). Never repaired by the
  // check: a person corrects the catalogue.
  "catalogue_differs",
] as const;
export type StripeCheckKind = typeof STRIPE_CHECK_KINDS[number];

/**
 * What it takes to put an item right: a repair from Stripe (the webhook's own
 * path, run on Stripe's current answer), another action by a person, or a
 * re-read once Stripe answers.
 */
export const STRIPE_CHECK_ACTIONS = ["repair", "another_action", "reread"] as const;
export type StripeCheckAction = typeof STRIPE_CHECK_ACTIONS[number];

export const stripeCheckItemsTable = pgTable("stripe_check_items", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  /** The Stripe account the check read (the account this environment declares for the mode). */
  accountId: varchar("account_id", { length: 64 }).notNull(),
  livemode: boolean("livemode").notNull(),
  /** The Stripe object the finding is about: a subscription, payment, invoice, checkout or dispute id. */
  objectId: varchar("object_id", { length: 255 }).notNull(),
  kind: varchar("kind", { length: 32 }).notNull().$type<StripeCheckKind>(),
  action: varchar("action", { length: 16 }).notNull().$type<StripeCheckAction>(),
  /** The member it concerns; null when no owner could be established. Goes with the member. */
  userId: varchar("user_id").references(() => usersTable.id, { onDelete: "cascade" }),
  /** One plain sentence: what is wrong. Identifiers and words only, no payment details. */
  sentence: text("sentence").notNull(),
  /** Whether a missed event about this object is in Stripe's list. */
  explained: boolean("explained").notNull().default(false),
  status: varchar("status", { length: 10 }).notNull().default("open").$type<"open" | "resolved">(),
  /** 1 for the first time found; incremented each time it recurs after being resolved. */
  episode: integer("episode").notNull().default(1),
  firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
  /** The last run that found it, or found it gone. */
  lastVerifiedAt: timestamp("last_verified_at", { withTimezone: true }).notNull().defaultNow(),
  /** When this episode's alert was raised; null until it has been. */
  announcedAt: timestamp("announced_at", { withTimezone: true }),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
}, (t) => [
  uniqueIndex("stripe_check_items_identity_uq").on(t.accountId, t.livemode, t.objectId, t.kind),
  index("stripe_check_items_open_idx").on(t.accountId, t.livemode).where(sql`status = 'open'`),
  index("stripe_check_items_user_idx").on(t.userId),
  check("stripe_check_items_kind_chk", sql`${t.kind} IN ('access_kept','access_missing','record_differs','payment_unrecorded','credits_missing','credits_not_taken_back','credits_owed_back','dispute_unrecorded','dispute_differs','two_billable_subscriptions','no_owner','unverifiable','unreadable','catalogue_differs')`),
  check("stripe_check_items_action_chk", sql`${t.action} IN ('repair','another_action','reread')`),
  check("stripe_check_items_status_chk", sql`${t.status} IN ('open','resolved')`),
]);

export type StripeCheckItemRow = typeof stripeCheckItemsTable.$inferSelect;

/** A run's summary, as the panel and the dashboard read it. */
export interface StripeCheckRunSummary {
  jobId: number | null;
  startedAt: string;
  finishedAt: string;
  /** "schedule", or the admin who pressed Check now. */
  actor: string;
  complete: boolean;
  /** Why the run is incomplete, in words; empty when complete. */
  incomplete: string[];
  /** The window searched for unrecorded checkouts. */
  windowFrom: string;
  windowTo: string;
  examined: number;
  findings: number;
  newItems: number;
  resolved: number;
  open: number;
  /** Objects passed over because they belong to a deleted account (never findings). */
  passedOverDeleted: number;
  /**
   * What the run's repair step did (launch Phase 10, increment 4b); absent on
   * a run that repaired nothing (an incomplete one, or one before 4b).
   */
  repaired?: number;
  /** Findings put right from Stripe, in words, newest run only (at most 20). */
  repairedItems?: StripeCheckRepairedItem[];
  /** Findings whose repair failed or was refused, with why, by object. */
  notRepaired?: Array<{ objectId: string; kind: string; outcome: "failed" | "refused"; reason: string }>;
  /** The brake on removals: the limit read for this run, members a removal would have reached, and whether that held every removal. */
  brake?: { limit: number; members: number; engaged: boolean; held: string[] };
  /** Missed Stripe events replayed after the repairs, and how many of those failed. */
  replayed?: number;
  replayFailed?: number;
  /** Missed events left unreplayed because their object's repair was held, failed or refused. */
  replayWithheld?: number;
  /**
   * The catalogue's own outcome (Phase 17, Plan 2, B3), apart from the
   * payments read: unreadable never makes the run incomplete, never stops a
   * repair, and never resolves a catalogue finding. Absent on runs before it.
   */
  catalogue?: { readable: true; findings: number; mirrorInStep: boolean | null } | { readable: false; reason: string };
}

/** One repaired finding as the panel lists it. */
export interface StripeCheckRepairedItem {
  objectId: string;
  kind: string;
  userId: string | null;
  sentence: string;
  /** True when the repair ended access or took credits back. */
  removed: boolean;
}

/** What the panel shows while a run is in progress. */
export interface StripeCheckProgress {
  jobId: number | null;
  startedAt: string;
  step: "reading" | "repairing" | "recording";
  /** Objects read so far. */
  examined: number;
}

export const stripeCheckCoverageTable = pgTable("stripe_check_coverage", {
  accountId: varchar("account_id", { length: 64 }).notNull(),
  livemode: boolean("livemode").notNull(),
  /** How far discovery of unrecorded checkouts has got. Moves only on a complete run. */
  discoveredThrough: timestamp("discovered_through", { withTimezone: true }),
  lastCompleteRunAt: timestamp("last_complete_run_at", { withTimezone: true }),
  lastRunAt: timestamp("last_run_at", { withTimezone: true }),
  lastRunComplete: boolean("last_run_complete"),
  lastRunSummary: jsonb("last_run_summary").$type<StripeCheckRunSummary>(),
  /** The run in progress, if any: its step and counts, for the panel. Cleared when it ends. */
  runProgress: jsonb("run_progress").$type<StripeCheckProgress>(),
}, (t) => [
  primaryKey({ name: "stripe_check_coverage_pk", columns: [t.accountId, t.livemode] }),
]);

export type StripeCheckCoverageRow = typeof stripeCheckCoverageTable.$inferSelect;
