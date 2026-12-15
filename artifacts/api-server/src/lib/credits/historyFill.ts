/**
 * @purpose The recurring fill of the facts a Hypium history line names, for purchases and movements recorded before they were (Issue #1921, plan PLAN_CREDIT_HISTORY_WORDS.md, *Filling existing data*): pack counts locally, membership periods from each original invoice, and the cause of a take-back or give-back where the purchase's complete refund and dispute records allow only one. Idempotent; never overwrites a recorded fact; never writes the ledger or a purchase's amounts.
 * @subsystem membership
 *
 * Each run, by the rules the plan settled (Preflight, claim-oracle rule):
 *   - packs: every pack purchase without a count gets 1, in both Stripe modes, with no Stripe call. Before
 *     multi-pack checkout a pack grant admits exactly one line of quantity one (`./pack.ts`), a construct.
 *   - membership periods, active mode only: the original invoice's qualifying lines (`qualifyingPeriods`), read
 *     as the grant reads them. All one period: that period. Otherwise `mixed`. A read that fails leaves the
 *     purchase awaiting, retried next run. The grant amount is never recalculated.
 *   - causes, active mode only: a purchase's latest totals never identify the cause of an earlier movement
 *     (a half refund, a full dispute, a won dispute ends at "refunded only"), so a cause is filled only where
 *     the complete records allow one: refunds and never a counting dispute (a refund that later failed still
 *     counts as a refund having happened), or the reverse. A give-back on a disputes-only purchase is
 *     `dispute_closed` only with a closed dispute on record. Every other movement is `unknown`. An incomplete
 *     listing records nothing, so it is retried. A cause the reconciliation captured is never overwritten.
 * The other mode's purchases wait until that mode is active; the pass never switches modes.
 */
import type Stripe from "stripe";
import { sql } from "drizzle-orm";
import { db, creditMovementCausesTable, CREDIT_CAUSED_KINDS, type CreditMembershipPeriod, type CreditMovementCause } from "@workspace/db";
import type { StripeApi } from "../stripeApi";
import { listAllPages } from "../entitlementVerification";
import { logger } from "../logger";
import { isClosedDispute } from "./pack";
import { periodOfLines, qualifyingPeriods, readInvoiceLines } from "./membership";

/** How many purchases one run reads from Stripe for each fill; a backlog drains over the follow-up runs. */
export const FILL_BATCH = 100;

export interface FillCounts { filled: number; unknown: number; failed: number }
export interface HistoryFillResult {
  live: boolean;
  /** Pack purchases given their count, in both modes. */
  packs: number;
  periods: FillCounts;
  causes: FillCounts;
  /** Whether purchases of the active mode remain to read: the scheduler runs again soon. */
  more: boolean;
}

/** A purchase's whole refund and dispute history, as Stripe lists it: which causes could ever have moved its Hypium. */
export function possibleCauses(refunds: Pick<Stripe.Refund, "status">[], disputes: Pick<Stripe.Dispute, "status">[]): { refund: boolean; dispute: boolean; disputeClosed: boolean } {
  return {
    // A refund that later failed still happened: it moved Hypium once, then gave it back.
    refund: refunds.some((r) => r.status === "succeeded" || r.status === "failed"),
    // Any dispute but an inquiry counts while it is open, so it could have taken Hypium back.
    dispute: disputes.some((d) => !d.status.startsWith("warning_")),
    disputeClosed: disputes.some(isClosedDispute),
  };
}

/** The cause of an existing movement, from the purchase's complete history: one cause only where one was possible. */
export function historicalCause(kind: (typeof CREDIT_CAUSED_KINDS)[number], possible: ReturnType<typeof possibleCauses>): CreditMovementCause {
  if (possible.refund === possible.dispute) return "unknown";
  if (kind === "reversal") return possible.refund ? "refund" : "dispute";
  if (possible.refund) return "refund_failed";
  return possible.disputeClosed ? "dispute_closed" : "unknown";
}

/** Record causes for ledger rows; refuses any row that is not a take-back or give-back, and never overwrites. */
async function recordHistoricalCauses(rows: Array<{ ledgerId: number; kind: string; cause: CreditMovementCause }>): Promise<void> {
  for (const r of rows) {
    if (!(CREDIT_CAUSED_KINDS as readonly string[]).includes(r.kind)) throw new Error(`Hypium history fill: a cause explains only a take-back or give-back, not ${r.kind}`);
  }
  if (rows.length === 0) return;
  await db.insert(creditMovementCausesTable).values(rows.map(({ ledgerId, cause }) => ({ ledgerId, cause }))).onConflictDoNothing();
}

/** A test seam: limit a run to some accounts, so a test file sharing the database fills only its own rows. */
type Scope = readonly string[] | undefined;
const inScope = (column: ReturnType<typeof sql.raw>, users: Scope) =>
  users ? sql`${column} IN (${sql.join(users.map((u) => sql`${u}`), sql`, `)})` : sql`TRUE`;

async function fillPackCounts(users: Scope): Promise<number> {
  const result = await db.execute(sql`UPDATE credit_purchases SET pack_count = 1 WHERE kind = 'pack' AND pack_count IS NULL AND ${inScope(sql.raw("user_id"), users)}`);
  return result.rowCount ?? 0;
}

async function fillPeriods(stripe: StripeApi, live: boolean, users: Scope): Promise<FillCounts & { more: boolean }> {
  const counts = { filled: 0, unknown: 0, failed: 0 };
  const { rows } = await db.execute<{ id: string | number; invoice_id: string }>(sql`
    SELECT id, invoice_id FROM credit_purchases
    WHERE kind = 'membership' AND membership_period IS NULL AND livemode = ${live} AND invoice_id IS NOT NULL AND ${inScope(sql.raw("user_id"), users)}
    ORDER BY id LIMIT ${FILL_BATCH + 1}`);
  const prices = new Map<string, Stripe.Price>(); // each price read once per run
  for (const row of rows.slice(0, FILL_BATCH)) {
    const read = await readInvoiceLines(stripe, row.invoice_id);
    const periods = "reason" in read ? null : await qualifyingPeriods(stripe, read.lines, prices);
    if (!periods) { counts.failed++; continue; }
    const period: CreditMembershipPeriod = periodOfLines(periods) ?? "mixed";
    await db.execute(sql`UPDATE credit_purchases SET membership_period = ${period} WHERE id = ${Number(row.id)} AND membership_period IS NULL`);
    if (period === "mixed") counts.unknown++; else counts.filled++;
  }
  return { ...counts, more: rows.length > FILL_BATCH };
}

async function fillCauses(stripe: StripeApi, live: boolean, users: Scope): Promise<FillCounts & { more: boolean }> {
  const counts = { filled: 0, unknown: 0, failed: 0 };
  // Every take-back and give-back still without a cause, of the first FILL_BATCH purchases holding any, in one read.
  const { rows: uncaused } = await db.execute<{ provider_ref: string; lot_id: string | number; id: string | number; kind: string }>(sql`
    WITH purchases AS (
      SELECT DISTINCT p.provider_ref, p.lot_id
      FROM credit_purchases p
      JOIN credit_ledger l ON l.lot_id = p.lot_id AND l.kind IN ('reversal', 'reversal_release')
      LEFT JOIN credit_movement_causes mc ON mc.ledger_id = l.id
      WHERE p.livemode = ${live} AND mc.ledger_id IS NULL AND ${inScope(sql.raw("p.user_id"), users)}
      ORDER BY p.lot_id LIMIT ${FILL_BATCH + 1}
    )
    SELECT p.provider_ref, p.lot_id, l.id, l.kind
    FROM purchases p
    JOIN credit_ledger l ON l.lot_id = p.lot_id AND l.kind IN ('reversal', 'reversal_release')
    LEFT JOIN credit_movement_causes mc ON mc.ledger_id = l.id
    WHERE mc.ledger_id IS NULL
    ORDER BY p.lot_id, l.id`);
  const byPurchase = new Map<string, { kind: string; id: number }[]>();
  for (const r of uncaused) byPurchase.set(r.provider_ref, [...(byPurchase.get(r.provider_ref) ?? []), { id: Number(r.id), kind: r.kind }]);
  const purchases = [...byPurchase.entries()];
  for (const [providerRef, movements] of purchases.slice(0, FILL_BATCH)) {
    const [refunds, disputes] = await Promise.all([
      listAllPages<Stripe.Refund>((page) => stripe.refunds.list({ payment_intent: providerRef, ...page })),
      listAllPages<Stripe.Dispute>((page) => stripe.disputes.list({ payment_intent: providerRef, ...page })),
    ]);
    if (!refunds.complete || !disputes.complete) { counts.failed += movements.length; continue; }
    const possible = possibleCauses(refunds.items, disputes.items);
    const rows = movements.map((m) => ({ ledgerId: m.id, kind: m.kind, cause: historicalCause(m.kind as (typeof CREDIT_CAUSED_KINDS)[number], possible) }));
    await recordHistoricalCauses(rows);
    for (const r of rows) if (r.cause === "unknown") counts.unknown++; else counts.filled++;
  }
  return { ...counts, more: purchases.length > FILL_BATCH };
}

/** One run of the fill, in the active Stripe mode the verified client holds. */
export async function runCreditHistoryFill(deps: { stripe: StripeApi; live: boolean; users?: readonly string[] }): Promise<HistoryFillResult> {
  const packs = await fillPackCounts(deps.users);
  const periods = await fillPeriods(deps.stripe, deps.live, deps.users);
  const causes = await fillCauses(deps.stripe, deps.live, deps.users);
  return {
    live: deps.live, packs,
    periods: { filled: periods.filled, unknown: periods.unknown, failed: periods.failed },
    causes: { filled: causes.filled, unknown: causes.unknown, failed: causes.failed },
    more: periods.more || causes.more,
  };
}

export interface HistoryCoverage {
  live: boolean;
  /** Pack purchases with no count yet. */
  packsAwaiting: number;
  /** Membership purchases not yet examined. */
  periodsAwaiting: number;
  /** Membership purchases whose lines billed different periods: Q9's words for good. */
  periodsMixed: number;
  /** Take-backs and give-backs with no cause yet. */
  causesAwaiting: number;
  /** Take-backs and give-backs whose cause the records cannot attribute: the neutral words for good. */
  causesUnknown: number;
}

/** What remains outstanding, per Stripe mode. Read-only, repeatable at any time, so a second look needs no old log. */
export async function creditHistoryCoverage(): Promise<HistoryCoverage[]> {
  const { rows } = await db.execute<{ live: boolean; packs_awaiting: number; periods_awaiting: number; periods_mixed: number; causes_awaiting: number; causes_unknown: number }>(sql`
    WITH modes AS (SELECT DISTINCT livemode AS live FROM credit_purchases)
    SELECT m.live,
      (SELECT count(*)::int FROM credit_purchases p WHERE p.livemode = m.live AND p.kind = 'pack' AND p.pack_count IS NULL) AS packs_awaiting,
      (SELECT count(*)::int FROM credit_purchases p WHERE p.livemode = m.live AND p.kind = 'membership' AND p.membership_period IS NULL) AS periods_awaiting,
      (SELECT count(*)::int FROM credit_purchases p WHERE p.livemode = m.live AND p.membership_period = 'mixed') AS periods_mixed,
      (SELECT count(*)::int FROM credit_purchases p JOIN credit_ledger l ON l.lot_id = p.lot_id AND l.kind IN ('reversal', 'reversal_release')
         LEFT JOIN credit_movement_causes mc ON mc.ledger_id = l.id WHERE p.livemode = m.live AND mc.ledger_id IS NULL) AS causes_awaiting,
      (SELECT count(*)::int FROM credit_purchases p JOIN credit_ledger l ON l.lot_id = p.lot_id AND l.kind IN ('reversal', 'reversal_release')
         JOIN credit_movement_causes mc ON mc.ledger_id = l.id WHERE p.livemode = m.live AND mc.cause = 'unknown') AS causes_unknown
    FROM modes m ORDER BY m.live`);
  return rows.map((r) => ({
    live: r.live, packsAwaiting: r.packs_awaiting, periodsAwaiting: r.periods_awaiting, periodsMixed: r.periods_mixed,
    causesAwaiting: r.causes_awaiting, causesUnknown: r.causes_unknown,
  }));
}

/** The scheduled run: the verified client and its mode, the counts logged per run with the coverage left. */
export async function scheduledCreditHistoryFill(): Promise<{ followUpMs?: number }> {
  const { getVerifiedStripeClient } = await import("../stripeClient");
  const { client, liveMode } = await getVerifiedStripeClient();
  const result = await runCreditHistoryFill({ stripe: client, live: liveMode });
  // What remains, once a backlog has drained: the follow-up runs in between log their counts alone.
  const coverage = result.more ? undefined : await creditHistoryCoverage();
  logger.info({ result, coverage }, "[credit-history] fill pass");
  if (result.periods.failed > 0 || result.causes.failed > 0) logger.warn({ result }, "[credit-history] some purchases could not be read from Stripe; retried next run");
  return result.more ? { followUpMs: 10 * 60 * 1000 } : {};
}
