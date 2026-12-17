import { pgTable, varchar, text, boolean, timestamp, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

/**
 * The delivery checks' current results (Operations watch, Phase 1; plan
 * `docs/plans/PLAN_OPS_CANARY.md`; Issue #1982; migration 0237).
 *
 * One row per check (`artifacts/api-server/src/lib/deliveryChecks/table.ts`): the hourly signed Stripe
 * heartbeat in this environment, and, in production, the outside probe of the
 * development payment address. Current state only, no history: Sentry holds the
 * incident history. Diagnostic storage, off the alert path: an alert is raised
 * before and independently of any write here, and a missing or unreadable row
 * is shown as such on Operations, never read as a pass.
 */
export const DELIVERY_CHECK_STATUSES = ["never", "pending", "passing", "failing", "not_running", "interrupted", "asleep"] as const;
export type DeliveryCheckStatus = typeof DELIVERY_CHECK_STATUSES[number];

export const deliveryCheckResultsTable = pgTable("delivery_check_results", {
  checkId: varchar("check_id", { length: 64 }).primaryKey(),
  /** The latest reading. `failing` below is the episode, which only a genuine pass clears. */
  status: varchar("status", { length: 24 }).$type<DeliveryCheckStatus>().notNull().default("never"),
  /** Plain words for Operations: what was seen and where to look. */
  reason: text("reason"),
  /** An open failure episode. Pending, interrupted and refused readings leave it as it is. */
  failing: boolean("failing").notNull().default(false),
  failingSince: timestamp("failing_since", { withTimezone: true }),
  /** The newest attempt's identity (environment, account, mode, hour) and when it was made. */
  lastAttemptId: text("last_attempt_id"),
  lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }),
  /** The heartbeat sent and not yet judged. */
  outstandingAttemptId: text("outstanding_attempt_id"),
  outstandingEmittedAt: timestamp("outstanding_emitted_at", { withTimezone: true }),
  lastPassAt: timestamp("last_pass_at", { withTimezone: true }),
  lastPassAttemptId: text("last_pass_attempt_id"),
  /** The last time an attempt reached a verdict, pass or fail: what "stopped running" is measured from. */
  lastJudgedAt: timestamp("last_judged_at", { withTimezone: true }),
  /** Episodes: a repeat is suppressed only when the previous hour's attempt is recorded failed and alerted. */
  lastFailedAttemptId: text("last_failed_attempt_id"),
  lastAlertedAttemptId: text("last_alerted_attempt_id"),
  /** The probe: when development first became uncheckable (asleep) in an unbroken run. */
  uncheckableSince: timestamp("uncheckable_since", { withTimezone: true }),
  /** The episode a long-running condition (seven days uncheckable, a stopped check) was last alerted for. */
  longAlertedRef: text("long_alerted_ref"),
  /** The heartbeat's Stripe account, mode and its one dedicated canary customer there. */
  stripeAccountId: varchar("stripe_account_id", { length: 64 }),
  livemode: boolean("livemode"),
  canaryCustomerId: varchar("canary_customer_id", { length: 255 }),
  /** The last destination inventory: diagnostic only, never a reason to skip the next one. */
  isolationCheckedAt: timestamp("isolation_checked_at", { withTimezone: true }),
  isolationDetail: text("isolation_detail"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  check("delivery_check_results_status_check", sql`${t.status} IN ('never', 'pending', 'passing', 'failing', 'not_running', 'interrupted', 'asleep')`),
]);

export type DeliveryCheckResult = typeof deliveryCheckResultsTable.$inferSelect;
