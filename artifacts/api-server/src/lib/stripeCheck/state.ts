/**
 * @purpose The worklist and newest run of the automatic check against Stripe for the active mode, read without reaching Stripe: what the health check, the Billing panel and the dashboard read.
 * @subsystem payments
 *
 * Its own module so the health check (lib/operationalHealth.ts) can read it
 * without importing the run, which imports the health check's Stripe events
 * comparison.
 */
import { and, eq, isNull, lt, or, sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { membershipEntitlementsTable, stripeCheckCoverageTable, stripeCheckItemsTable, type StripeCheckCoverageRow, type StripeCheckItemRow } from "@workspace/db/schema";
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

export const modeName = (live: boolean): "live" | "test" => (live ? "live" : "test");

/** Items of one account and mode; with `open`, only those still open. */
export const itemsOf = (accountId: string, live: boolean, open = false) => and(
  eq(stripeCheckItemsTable.accountId, accountId),
  eq(stripeCheckItemsTable.livemode, live),
  ...(open ? [eq(stripeCheckItemsTable.status, "open")] : []),
);

/** Membership sources of one Stripe mode: live is `livemode` true; test is false, or null (a row written before #454). */
export const modeFilter = (live: boolean) =>
  live ? eq(membershipEntitlementsTable.livemode, true) : or(eq(membershipEntitlementsTable.livemode, false), isNull(membershipEntitlementsTable.livemode));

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
  if (!accountId) return { mode: modeName(live), accountId: null, coverage: null, open: [] };
  const [coverage, open] = await Promise.all([
    readCoverage(accountId, live),
    db.select().from(stripeCheckItemsTable).where(itemsOf(accountId, live, true)).orderBy(stripeCheckItemsTable.firstSeenAt),
  ]);
  return { mode: modeName(live), accountId, coverage, open };
}

/** How many items are open and since when: what the health check reads, without the rows. */
export async function readOpenSummary(): Promise<{ open: number; oldestOpenAt: Date | null }> {
  const live = await readStripeLiveModeStrict();
  const accountId = declaredAccountId(live);
  if (!accountId) return { open: 0, oldestOpenAt: null };
  const [row] = await db.select({ n: sql<number>`count(*)::int`, oldest: sql<Date | null>`min(${stripeCheckItemsTable.firstSeenAt})` })
    .from(stripeCheckItemsTable).where(itemsOf(accountId, live, true));
  return { open: row?.n ?? 0, oldestOpenAt: row?.oldest ? new Date(row.oldest) : null };
}

/** Resolved items are kept for 90 days after resolution, then purged (the webhook audit's window). */
const RESOLVED_ITEM_RETENTION_DAYS = 90;
export async function purgeResolvedStripeCheckItems(now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - RESOLVED_ITEM_RETENTION_DAYS * 24 * 60 * 60_000);
  const gone = await db.delete(stripeCheckItemsTable)
    .where(and(eq(stripeCheckItemsTable.status, "resolved"), lt(stripeCheckItemsTable.resolvedAt, cutoff)))
    .returning({ id: stripeCheckItemsTable.id });
  return gone.length;
}
