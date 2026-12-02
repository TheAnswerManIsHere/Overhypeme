import { pgTable, bigint, varchar, text, numeric, timestamp, date, integer, boolean, index, check, primaryKey } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

/**
 * The platform's cost ledger, part 1: what the running service spends on AI
 * (launch Phase 11, increment 1; plan docs/plans/PLAN_PHASE11_SPEND_CONTROLS.md,
 * approved by David 2026-12-02; Issue #1435).
 *
 * Two layers with different lifetimes (plan, *Two layers*):
 *  - `ai_cost_records`: one row per provider submission, retries included. No
 *    account id, job id, fact id, file name or prompt text. Kept 120 days,
 *    deleted a whole day at a time once the day is final.
 *  - `ai_cost_daily_totals`: kept for good, with no identifier of any kind.
 *
 * Nothing here is joined to a person, and that is the property: provenance
 * keeps fal request ids beside an account for good, so a request id on a
 * detail row is blanked at the account's deletion and the detail itself dies
 * at 120 days.
 */

export const AI_COST_PROVIDERS = ["fal", "openai"] as const;
export type AiCostProvider = (typeof AI_COST_PROVIDERS)[number];
export const AI_COST_INITIATORS = ["member", "visitor", "admin", "system"] as const;
export type AiCostInitiator = (typeof AI_COST_INITIATORS)[number];
/** Paid only when a purchase funded the work (plan, *What the tripwire counts*). */
export const AI_COST_FUNDING = ["paid", "unpaid"] as const;
export type AiCostFunding = (typeof AI_COST_FUNDING)[number];
/** answered: the provider answered; failed: dispatched, then errored; uncertain: we cannot tell whether it was received. */
export const AI_COST_OUTCOMES = ["answered", "failed", "uncertain"] as const;
export type AiCostOutcome = (typeof AI_COST_OUTCOMES)[number];
/** rate: published rate times quantity; usage: reported usage times a dated price table; estimate: a catalogue or fallback figure. */
export const AI_COST_BASES = ["rate", "usage", "estimate"] as const;
export type AiCostBasis = (typeof AI_COST_BASES)[number];
/** Kept distinct, as the render billing reader keeps them (plan, *Checking against the bill*). */
export const AI_COST_BILL_STATES = ["not_looked_up", "none_yet", "read_failed", "billed"] as const;
export type AiCostBillState = (typeof AI_COST_BILL_STATES)[number];

export const aiCostRecordsTable = pgTable("ai_cost_records", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
  /** The UTC day the submission was made; the unit of totals, finality and retention. */
  day: date("day", { mode: "string" }).notNull(),
  provider: varchar("provider", { length: 16 }).$type<AiCostProvider>().notNull(),
  /** The fal endpoint or OpenAI model. */
  endpoint: text("endpoint").notNull(),
  /** Kind of work, from the closed list in the API server's costContext; "unlabelled" when none was set. */
  kind: varchar("kind", { length: 48 }).notNull(),
  initiator: varchar("initiator", { length: 12 }).$type<AiCostInitiator>().notNull(),
  funding: varchar("funding", { length: 8 }).$type<AiCostFunding>().notNull(),
  outcome: varchar("outcome", { length: 16 }).$type<AiCostOutcome>().notNull(),
  recordedCostUsd: numeric("recorded_cost_usd", { precision: 12, scale: 6 }).notNull(),
  costBasis: varchar("cost_basis", { length: 16 }).$type<AiCostBasis>().notNull(),
  /** fal's request id, for matching its bill; null for OpenAI, when none came back, and after the account's deletion. */
  providerRequestId: text("provider_request_id"),
  billedUsd: numeric("billed_usd", { precision: 12, scale: 6 }),
  billState: varchar("bill_state", { length: 16 }).$type<AiCostBillState>().notNull().default("not_looked_up"),
  billCheckedAt: timestamp("bill_checked_at", { withTimezone: true }),
}, (t) => [
  index("IDX_ai_cost_records_day").on(t.day),
  index("IDX_ai_cost_records_provider_request_id").on(t.providerRequestId).where(sql`${t.providerRequestId} IS NOT NULL`),
  check("ai_cost_records_provider_check", sql`(${t.provider})::text = ANY (ARRAY[('fal'::character varying)::text, ('openai'::character varying)::text])`),
  check("ai_cost_records_initiator_check", sql`(${t.initiator})::text = ANY (ARRAY[('member'::character varying)::text, ('visitor'::character varying)::text, ('admin'::character varying)::text, ('system'::character varying)::text])`),
  check("ai_cost_records_funding_check", sql`(${t.funding})::text = ANY (ARRAY[('paid'::character varying)::text, ('unpaid'::character varying)::text])`),
  check("ai_cost_records_outcome_check", sql`(${t.outcome})::text = ANY (ARRAY[('answered'::character varying)::text, ('failed'::character varying)::text, ('uncertain'::character varying)::text])`),
  check("ai_cost_records_cost_basis_check", sql`(${t.costBasis})::text = ANY (ARRAY[('rate'::character varying)::text, ('usage'::character varying)::text, ('estimate'::character varying)::text])`),
  check("ai_cost_records_bill_state_check", sql`(${t.billState})::text = ANY (ARRAY[('not_looked_up'::character varying)::text, ('none_yet'::character varying)::text, ('read_failed'::character varying)::text, ('billed'::character varying)::text])`),
]);

export type AiCostRecord = typeof aiCostRecordsTable.$inferSelect;

/** Permanent daily totals. No identifier: a day's rows are recomputed from detail while the day is open. */
export const aiCostDailyTotalsTable = pgTable("ai_cost_daily_totals", {
  day: date("day", { mode: "string" }).notNull(),
  provider: varchar("provider", { length: 16 }).$type<AiCostProvider>().notNull(),
  endpoint: text("endpoint").notNull(),
  kind: varchar("kind", { length: 48 }).notNull(),
  initiator: varchar("initiator", { length: 12 }).$type<AiCostInitiator>().notNull(),
  funding: varchar("funding", { length: 8 }).$type<AiCostFunding>().notNull(),
  submissions: integer("submissions").notNull(),
  recordedUsd: numeric("recorded_usd", { precision: 14, scale: 6 }).notNull(),
  /** Sum of the bills read for this group's submissions. */
  billedUsd: numeric("billed_usd", { precision: 14, scale: 6 }).notNull(),
  /** Recorded cost of submissions no bill was matched to, so "final" never reads as "fully reconciled". */
  unmatchedRecordedUsd: numeric("unmatched_recorded_usd", { precision: 14, scale: 6 }).notNull(),
}, (t) => [
  // Named: the default name is 68 characters and PostgreSQL truncates at 63.
  primaryKey({ name: "ai_cost_daily_totals_pk", columns: [t.day, t.provider, t.endpoint, t.kind, t.initiator, t.funding] }),
]);

/** One row per UTC day the ledger has touched: whether it is final, and its frozen coverage. */
export const aiCostDaysTable = pgTable("ai_cost_days", {
  day: date("day", { mode: "string" }).primaryKey(),
  /** Set once; after it, the day's totals never change and its detail may be removed. */
  finalizedAt: timestamp("finalized_at", { withTimezone: true }),
  /** Frozen at finalization: covered only on durable evidence (plan, *The completeness statement*). */
  coverage: varchar("coverage", { length: 12 }),
  /** Member pictures delivered that day, for the cost-per-picture figure (increment 2 fills it). */
  picturesDelivered: integer("pictures_delivered"),
}, (t) => [
  check("ai_cost_days_coverage_check", sql`${t.coverage} IS NULL OR (${t.coverage})::text = ANY (ARRAY[('covered'::character varying)::text, ('unknown'::character varying)::text])`),
]);

/** Every server start, durably, with the release it runs (plan, *The completeness statement*). */
export const serverStartsTable = pgTable("server_starts", {
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  instanceId: varchar("instance_id", { length: 64 }).notNull(),
  /** The full source commit, or null for an unversioned run. */
  release: varchar("release", { length: 40 }),
  /** Whether this release records AI costs; always true from this release on. */
  recordsCosts: boolean("records_costs").notNull(),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("IDX_server_starts_started_at").on(t.startedAt)]);

/** A recording server's presence, one row per ten-minute slot per process. */
export const costRecordingObservationsTable = pgTable("cost_recording_observations", {
  slot: timestamp("slot", { withTimezone: true }).notNull(),
  instanceId: varchar("instance_id", { length: 64 }).notNull(),
  release: varchar("release", { length: 40 }),
}, (t) => [primaryKey({ columns: [t.slot, t.instanceId] })]);

// ── Increment 2: the bills and revenue (Issue #1448) ─────────────────

/**
 * What a provider billed the whole account for one UTC day, kept for good and
 * re-read over a trailing window so a late bill corrects the day. `scope` is
 * "account" for the whole account; a narrower billing scope (an OpenAI
 * project) is its own row.
 */
export const providerDailyBillsTable = pgTable("provider_daily_bills", {
  provider: varchar("provider", { length: 16 }).$type<AiCostProvider>().notNull(),
  day: date("day", { mode: "string" }).notNull(),
  scope: varchar("scope", { length: 64 }).notNull().default("account"),
  billedUsd: numeric("billed_usd", { precision: 14, scale: 6 }).notNull(),
  readAt: timestamp("read_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ name: "provider_daily_bills_pk", columns: [t.provider, t.day, t.scope] }),
  check("provider_daily_bills_provider_check", sql`(${t.provider})::text = ANY (ARRAY[('fal'::character varying)::text, ('openai'::character varying)::text])`),
]);

/**
 * Stripe's money for one UTC day, mode and currency, in minor units, from its
 * balance transactions. Gross, refunds and disputes are this app's; fees are
 * this app's (`app_fees_minor`) and the shared account's own charges
 * (`account_fees_minor`), which the page shows apart until increment 3 sets
 * Overhype.me's share of them. Kept for good: no payment, customer or person.
 */
export const revenueDailyTotalsTable = pgTable("revenue_daily_totals", {
  day: date("day", { mode: "string" }).notNull(),
  livemode: boolean("livemode").notNull(),
  currency: varchar("currency", { length: 3 }).notNull(),
  charges: integer("charges").notNull(),
  grossMinor: bigint("gross_minor", { mode: "number" }).notNull(),
  refundsMinor: bigint("refunds_minor", { mode: "number" }).notNull(),
  disputesMinor: bigint("disputes_minor", { mode: "number" }).notNull(),
  appFeesMinor: bigint("app_fees_minor", { mode: "number" }).notNull(),
  accountFeesMinor: bigint("account_fees_minor", { mode: "number" }).notNull(),
  readAt: timestamp("read_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ name: "revenue_daily_totals_pk", columns: [t.day, t.livemode, t.currency] })]);

/** The bill and revenue sources the ledger reads; each has a row once first tried. */
export const COST_SOURCES = ["fal_requests", "fal_account", "openai_account", "stripe"] as const;
export type CostSource = (typeof COST_SOURCES)[number];

/** When each source was last tried, read and refused, so the page tells "not read yet" from "could not be read". */
export const costSourceReadsTable = pgTable("cost_source_reads", {
  source: varchar("source", { length: 32 }).$type<CostSource>().primaryKey(),
  /** The first try, so a source never read once is still "unread for two days" from then. */
  firstAttemptAt: timestamp("first_attempt_at", { withTimezone: true }),
  lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }),
  lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
  lastFailureAt: timestamp("last_failure_at", { withTimezone: true }),
  /** A short reason (an HTTP status, "not configured"); never a key or a response body. */
  lastError: varchar("last_error", { length: 200 }),
  /** When the two-day unread alert last rang for this source; cleared by a read. */
  alertedAt: timestamp("alerted_at", { withTimezone: true }),
});
