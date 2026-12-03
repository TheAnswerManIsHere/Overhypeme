/**
 * @purpose The worklist and newest run of the automatic check against Stripe for the active mode, read without reaching Stripe: what the health check, the Billing panel and the dashboard read.
 * @subsystem payments
 *
 * Its own module so the health check (lib/operationalHealth.ts) can read it
 * without importing the run, which imports the health check's Stripe events
 * comparison.
 */
import { and, eq } from "drizzle-orm";
import { db } from "@workspace/db";
import { stripeCheckCoverageTable, stripeCheckItemsTable, type StripeCheckCoverageRow, type StripeCheckItemRow } from "@workspace/db/schema";
import { expectedAccountIdFor } from "../stripeAccountGuard";
import { readStripeLiveModeStrict } from "../stripeModeRead";

let accountIdOf: (live: boolean) => string | undefined = (live) => expectedAccountIdFor(live);
/** Test seam: the declared account id per mode. */
export function __setStripeCheckAccountForTest(fn: ((live: boolean) => string | undefined) | null): void {
  accountIdOf = fn ?? ((live) => expectedAccountIdFor(live));
}
export function declaredAccountId(live: boolean): string | undefined {
  return accountIdOf(live);
}

export async function readCoverage(accountId: string, live: boolean): Promise<StripeCheckCoverageRow | null> {
  const [row] = await db.select().from(stripeCheckCoverageTable)
    .where(and(eq(stripeCheckCoverageTable.accountId, accountId), eq(stripeCheckCoverageTable.livemode, live))).limit(1);
  return row ?? null;
}

export interface StripeCheckState {
  mode: "live" | "test";
  accountId: string | null;
  coverage: StripeCheckCoverageRow | null;
  open: StripeCheckItemRow[];
}

/** The newest run and every open item, for the active mode. */
export async function readStripeCheckState(): Promise<StripeCheckState> {
  const live = await readStripeLiveModeStrict();
  const accountId = declaredAccountId(live) ?? null;
  if (!accountId) return { mode: live ? "live" : "test", accountId: null, coverage: null, open: [] };
  const [coverage, open] = await Promise.all([
    readCoverage(accountId, live),
    db.select().from(stripeCheckItemsTable)
      .where(and(eq(stripeCheckItemsTable.accountId, accountId), eq(stripeCheckItemsTable.livemode, live), eq(stripeCheckItemsTable.status, "open")))
      .orderBy(stripeCheckItemsTable.firstSeenAt),
  ]);
  return { mode: live ? "live" : "test", accountId, coverage, open };
}
