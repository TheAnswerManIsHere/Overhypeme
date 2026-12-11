/**
 * @purpose What an admin ending of a membership record whose Stripe object no longer exists shares with the check: the per-object lock both take, the finding kinds an ending supersedes, which objects name an ended record, and the read-only binding of a check item to the one record it names (with the Billing tab's End this record display flag).
 * @subsystem payments
 *
 * Issue #1820 (plan docs/plans/PLAN_SETTLE_MISSING_STRIPE_RECORD.md,
 * *Never re-raised, and the check still completes*). A check run reads our
 * records, then reaches Stripe, then records what it found minutes later. An
 * admin can end a record in between: without a shared lock the run would
 * reopen the item the ending just closed. So:
 *
 *  - the ending takes the object's lock, sets the ending, and resolves the
 *    open items of the superseded kinds about the object;
 *  - recording takes the member rows it will reference first, then every
 *    object's lock its findings name (in key order, so two recorders cannot
 *    deadlock) — the ending's own order — re-reads which of them are ended
 *    under the lock, and drops a superseded-kind finding about an ended object.
 *
 * Whichever commits first, no superseded-kind item about an ended record is
 * open afterwards. Findings of other kinds (two billable subscriptions, a
 * dispute, credits) are independent billing facts and are recorded as ever.
 *
 * Read-only on purpose: the ending itself (endRecord.ts) reaches the check's
 * run module; this one does not, so the Billing tab's read can import it.
 */
import { and, inArray, isNotNull, sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { membershipEntitlementsTable, type StripeCheckKind } from "@workspace/db/schema";
import { readStripeLiveModeStrict } from "../stripeModeRead";
import { namesAbsentObject } from "./compare";
import { declaredAccountId, modeFilter } from "./state";

/** The finding kinds an administrative ending settles: what our record says about the object itself. */
export const SUPERSEDED_BY_ENDING: ReadonlySet<StripeCheckKind> = new Set<StripeCheckKind>([
  "unverifiable",
  "unreadable",
  "access_kept",
  "access_missing",
  "record_differs",
]);

type Reader = Pick<typeof db, "execute" | "select">;

/**
 * Take the transaction-scoped lock of each object, in one statement, in the
 * order of the lock keys themselves, so any two transactions taking
 * overlapping sets take them in the same order.
 */
export async function lockCheckObjects(tx: Reader, accountId: string, live: boolean, objectIds: Iterable<string>): Promise<void> {
  const keys = [...new Set([...objectIds].map((id) => `stripe-check-object:${accountId}:${live ? "live" : "test"}:${id}`))];
  if (keys.length === 0) return;
  // OFFSET 0 keeps the sorted subquery from being flattened, so the locks are taken in key order.
  await tx.execute(sql`
    SELECT pg_advisory_xact_lock(k) FROM (
      SELECT DISTINCT hashtext(x) AS k FROM unnest(ARRAY[${sql.join(keys.map((k) => sql`${k}`), sql`, `)}]::text[]) AS x ORDER BY 1 OFFSET 0
    ) AS ordered`);
}

const STRIPE_SOURCE_TYPES = ["stripe_subscription", "stripe_lifetime_payment"] as const;

/**
 * Which of these objects name an ended membership record of the mode. Read
 * under `lockCheckObjects`, so an ending committing meanwhile is seen.
 */
export async function endedObjectsAmong(tx: Reader, live: boolean, objectIds: Iterable<string>): Promise<Set<string>> {
  const ids = [...new Set(objectIds)];
  if (ids.length === 0) return new Set();
  const rows = await tx.select({ ref: membershipEntitlementsTable.providerRef }).from(membershipEntitlementsTable).where(and(
    inArray(membershipEntitlementsTable.providerRef, ids),
    inArray(membershipEntitlementsTable.sourceType, [...STRIPE_SOURCE_TYPES]),
    isNotNull(membershipEntitlementsTable.adminEndedAt),
    modeFilter(live),
  ));
  return new Set(rows.map((r) => r.ref!));
}

export type EndableSource = {
  id: number;
  userId: string;
  sourceType: (typeof STRIPE_SOURCE_TYPES)[number];
  providerRef: string;
  adminEndedAt: Date | null;
};

/** The members' Stripe-backed records of the mode naming any of these objects. */
export async function sourcesNaming(userIds: string[], objectIds: string[], live: boolean): Promise<EndableSource[]> {
  if (userIds.length === 0 || objectIds.length === 0) return [];
  const rows = await db.select({
    id: membershipEntitlementsTable.id,
    userId: membershipEntitlementsTable.userId,
    sourceType: membershipEntitlementsTable.sourceType,
    providerRef: membershipEntitlementsTable.providerRef,
    adminEndedAt: membershipEntitlementsTable.adminEndedAt,
  }).from(membershipEntitlementsTable).where(and(
    inArray(membershipEntitlementsTable.userId, userIds),
    inArray(membershipEntitlementsTable.providerRef, objectIds),
    inArray(membershipEntitlementsTable.sourceType, [...STRIPE_SOURCE_TYPES]),
    modeFilter(live),
  ));
  return rows as EndableSource[];
}

/**
 * Which items show End this record: open items of the active mode's account,
 * whose sentence says Stripe does not have the object (`namesAbsentObject`),
 * and whose object is, by the server's own binding, the record of exactly one
 * not-ended source of their member in the mode. One read for the whole page.
 * A display flag only; the fresh Stripe lookup at submit is the only authority.
 */
export async function endableItemIds(items: { id: number; accountId: string; livemode: boolean; userId: string | null; objectId: string; kind: string; sentence: string; status: string }[]): Promise<Set<number>> {
  if (items.length === 0) return new Set();
  const live = await readStripeLiveModeStrict();
  const accountId = declaredAccountId(live);
  if (!accountId) return new Set();
  const candidates = items.filter((i) => i.status === "open" && i.accountId === accountId && i.livemode === live && i.userId
    && namesAbsentObject(i.kind as StripeCheckKind, i.sentence));
  const sources = await sourcesNaming([...new Set(candidates.map((i) => i.userId!))], [...new Set(candidates.map((i) => i.objectId))], live);
  const key = (userId: string, ref: string) => `${userId}\u0000${ref}`;
  const byBinding = new Map<string, EndableSource[]>();
  for (const s of sources) byBinding.set(key(s.userId, s.providerRef), [...(byBinding.get(key(s.userId, s.providerRef)) ?? []), s]);
  return new Set(candidates.filter((i) => {
    const bound = byBinding.get(key(i.userId!, i.objectId)) ?? [];
    return bound.length === 1 && bound[0]!.adminEndedAt === null;
  }).map((i) => i.id));
}
