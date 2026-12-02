/**
 * @purpose Read Overhype.me's takings and Stripe's fees per UTC day from the Stripe balance, so revenue sits beside costs and outlives any account
 * @subsystem cost-ledger
 *
 * Launch Phase 11, increment 2 (plan docs/plans/PLAN_PHASE11_SPEND_CONTROLS.md,
 * *Revenue and the unit figure*, the Stripe inventory row; Issue #1448).
 *
 * One source, Stripe's balance transactions, read over a trailing window each
 * hour and stored as daily totals, so a later deletion of a payer never
 * changes past revenue (nothing here names a payment, customer or person).
 *
 * - **Revenue** is charges that succeeded on a day, less refunds and disputes
 *   dated on their own day (a refund next month lowers next month). Stripe's
 *   fees are a cost, not a deduction from revenue.
 * - **This app's** transactions only: the Stripe account also serves other
 *   business (decisions.md, 2026-10-28). A charge, refund or dispute counts
 *   when its charge, or that charge's customer, carries the app tag or a
 *   userId (`isThisAppsStripeObject`, the excluded-classes inventory's rule).
 * - **Fees.** This app's transactions' own fees (`app_fees_minor`), and the
 *   account's standalone Stripe charges (Billing, Radar and the like:
 *   `account_fees_minor`), which belong to the whole account. The page shows
 *   the second apart until increment 3 sets Overhype.me's share of it.
 * - **One currency is summed per row**: amounts are Stripe's settlement
 *   amounts, in the balance's currency; each currency is its own row, never
 *   converted.
 * - **Test or live**, as the server's Stripe mode is when read; the page
 *   labels test-mode figures.
 *
 * Ownership is memoised for one run only and looked up one charge at a time:
 * pre-launch volume is a handful of payments a day, and a charge's metadata is
 * cheap to re-read hourly. Revisit with a cross-run cache if volume grows.
 */
import type Stripe from "stripe";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@workspace/db";
import { revenueDailyTotalsTable } from "@workspace/db/schema";
import { isThisAppsStripeObject } from "../excludedClassesInventory";
import type { StripeApi } from "../stripeApi";
import { fromProvider, trailingDays } from "./bills";
import { utcDay } from "./record";

/** How far back each run re-reads, so a month on the page is whole from the first run. */
export const REVENUE_WINDOW_DAYS = 31;
const MAX_TRANSACTIONS = 20_000;

type Row = Omit<typeof revenueDailyTotalsTable.$inferInsert, "readAt">;

/** What a balance transaction is to the ledger. */
type Category = "charge" | "refund" | "dispute" | "account_fee" | null;

/** Stripe's reporting category, folded to the ledger's. Payouts, transfers and the rest move money; they are not revenue or cost. */
export function categoryOf(bt: Pick<Stripe.BalanceTransaction, "reporting_category" | "type">): Category {
  switch (bt.reporting_category) {
    case "charge":
      return "charge";
    case "refund":
    case "refund_failure":
      return "refund";
    case "dispute":
    case "dispute_reversal":
      return "dispute";
    case "fee":
      return "account_fee";
    default:
      return null;
  }
}

/** The charge id a charge, refund or dispute transaction belongs to. */
function chargeIdOf(source: Stripe.BalanceTransaction["source"]): string | null {
  if (!source || typeof source === "string") return null;
  const s = source as { object?: string; id?: string; charge?: string | { id: string } | null };
  if (s.object === "charge") return s.id ?? null;
  if (s.charge) return typeof s.charge === "string" ? s.charge : s.charge.id;
  return null;
}

/**
 * Whether a charge is this app's, by its own metadata or its customer's.
 * Memoised per run: one read per charge and per customer, whatever the number
 * of refunds and disputes against it.
 */
function appOwnership(stripe: StripeApi) {
  const charges = new Map<string, Promise<boolean>>();
  const customers = new Map<string, Promise<boolean>>();
  const customerIsOurs = (id: string) => {
    if (!customers.has(id)) {
      // A failed lookup is Stripe's failure, never "not ours": it propagates,
      // so the read fails and the stored days stay as they were (PR #1451
      // round 1, 4766184676).
      customers.set(id, stripe.customers.retrieve(id).then((c) => isThisAppsStripeObject(null, c as object)));
    }
    return customers.get(id)!;
  };
  return (chargeId: string, known?: Stripe.Charge): Promise<boolean> => {
    if (!charges.has(chargeId)) {
      charges.set(chargeId, (async () => {
        const charge = known ?? (await stripe.charges.retrieve(chargeId));
        if (isThisAppsStripeObject(charge.metadata, null)) return true;
        const cust = charge.customer;
        if (!cust) return false;
        if (typeof cust === "object") return isThisAppsStripeObject(null, cust);
        return customerIsOurs(cust);
      })());
    }
    return charges.get(chargeId)!;
  };
}

/**
 * Fold balance transactions into daily rows for `livemode` as they stream in,
 * so only the day totals are held. Exported for tests.
 */
export async function foldTransactions(stripe: StripeApi, txns: AsyncIterable<Stripe.BalanceTransaction> | Iterable<Stripe.BalanceTransaction>, livemode: boolean): Promise<Row[]> {
  const isOurs = appOwnership(stripe);
  const rows = new Map<string, Row>();
  const row = (day: string, currency: string): Row => {
    const key = `${day}|${currency}`;
    let r = rows.get(key);
    if (!r) rows.set(key, (r = { day, livemode, currency, charges: 0, grossMinor: 0, refundsMinor: 0, disputesMinor: 0, appFeesMinor: 0, accountFeesMinor: 0 }));
    return r;
  };
  let seen = 0;
  for await (const bt of txns) {
    if (++seen > MAX_TRANSACTIONS) throw new Error(`more than ${MAX_TRANSACTIONS} Stripe transactions in ${REVENUE_WINDOW_DAYS} days`);
    const category = categoryOf(bt);
    if (!category) continue;
    const r = row(utcDay(new Date(bt.created * 1000)), bt.currency.toLowerCase().slice(0, 3));
    if (category === "account_fee") {
      // A standalone Stripe fee is a debit; a fee credit, a credit.
      r.accountFeesMinor -= bt.amount;
      continue;
    }
    const chargeId = chargeIdOf(bt.source);
    if (!chargeId) continue;
    const knownCharge = bt.source && typeof bt.source === "object" && (bt.source as { object?: string }).object === "charge" ? (bt.source as Stripe.Charge) : undefined;
    if (!(await isOurs(chargeId, knownCharge))) continue;
    r.appFeesMinor += bt.fee;
    if (category === "charge") {
      r.charges += 1;
      r.grossMinor += bt.amount;
    } else if (category === "refund") {
      r.refundsMinor -= bt.amount; // a refund is negative; a failed refund puts it back
    } else {
      r.disputesMinor -= bt.amount; // a dispute is negative; a reversal puts it back
    }
  }
  return [...rows.values()];
}

/** The Stripe client and mode the read uses; injected by tests. */
export type RevenueClient = () => Promise<{ client: StripeApi; liveMode: boolean }>;

const defaultClient: RevenueClient = async () => (await import("../stripeClient")).getVerifiedStripeClient();

/**
 * One run: read the window's balance transactions and replace its days'
 * totals for this mode. Stripe's failure is a `ProviderReadError` (noted by
 * `readSource`); our database's propagates. A failed read changes no day.
 */
export async function readRevenue(opts: { client?: RevenueClient; now?: Date } = {}): Promise<number> {
  const now = opts.now ?? new Date();
  const days = trailingDays(now, REVENUE_WINDOW_DAYS);
  const gte = Math.floor(Date.parse(`${days[0]}T00:00:00.000Z`) / 1000);
  const { rows, livemode } = await fromProvider(async () => {
    const { client, liveMode } = await (opts.client ?? defaultClient)();
    const txns = client.balanceTransactions.list({ created: { gte }, limit: 100, expand: ["data.source"] });
    return { rows: await foldTransactions(client, txns, liveMode), livemode: liveMode };
  });
  await db.transaction(async (tx) => {
    await tx.delete(revenueDailyTotalsTable).where(and(eq(revenueDailyTotalsTable.livemode, livemode), inArray(revenueDailyTotalsTable.day, days)));
    if (rows.length) await tx.insert(revenueDailyTotalsTable).values(rows.map((r) => ({ ...r, readAt: now })));
  });
  return rows.length;
}
