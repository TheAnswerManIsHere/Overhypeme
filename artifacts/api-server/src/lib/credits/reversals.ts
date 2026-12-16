/**
 * @purpose How money returned on a purchase of credits moves the ledger (launch Phase 7, increment 4; plan PLAN_PHASE7_IMAGE_OFFERING.md §1): a reconciliation appends only the difference between what a purchase's refunds and disputes should take back and what is already taken; a lot taken below zero is a deficit that other lots repay; a won dispute gives back, repayments first. Every write runs inside the caller's transaction, under the account lock it holds.
 * @subsystem membership
 *
 * The model, all of it derived from `credit_ledger` rows:
 *   - a lot's remaining = its grant + every row that names it;
 *   - what a purchase has taken back = -(its `reversal` + `reversal_release` rows), ref `<PaymentIntent>#<n>`;
 *   - a lot below zero is in deficit. A deficit is paid by a pair: `deficit_repay` (-k on the paying lot) and
 *     `deficit_settle` (+k on the lot in deficit), ref `deficit:<lot in deficit>#<n>`. The balance does not move;
 *     the credits stop being spendable and stop counting as the payer's unspent (plan §1: "No credit is at once
 *     spendable, refundable and owed").
 *   - releasing undoes in reverse: a release goes to the purchase's own lot; once that lot is above zero again,
 *     repayments it received go back to the lots that paid them, newest first (`deficit_settle_return`,
 *     `deficit_repay_return`), so the member is back to the full later grant.
 *   - settlement runs only among the lots the active Stripe mode shows (`./mode.ts`, launch Phase 10 increment 2):
 *     a hidden lot's debt is neither collected nor paid while hidden, so a test debt is never repaid by a live
 *     lot, nor a live debt by a test lot. A debt outstanding at a switch waits, frozen, in its own mode.
 */
import { and, eq, inArray, like, sql } from "drizzle-orm";
import { creditLedgerTable, creditMovementCausesTable, type CreditMovementCause } from "@workspace/db";
import { lotsWithRemaining } from "./lots";
import { resolveCreditMode, visibleInMode } from "./mode";
import type { Executor } from "../visualConceptOwner";

/** One rounding rule, on the cumulative amount returned (plan §1): two half refunds equal one whole. */
export function takebackFor(terms: { credits: number; amountCents: number }, returnedCents: number): number {
  const returned = Math.min(Math.max(returnedCents, 0), terms.amountCents);
  return Math.round((terms.credits * returned) / terms.amountCents);
}

async function lotRemaining(lotId: number, tx: Executor): Promise<number> {
  const [row] = await tx.select({
    remaining: sql<number>`COALESCE(SUM(${creditLedgerTable.credits}), 0)::int`,
  }).from(creditLedgerTable).where(sql`${creditLedgerTable.id} = ${lotId} OR ${creditLedgerTable.lotId} = ${lotId}`);
  return row?.remaining ?? 0;
}

/** A LIKE pattern for refs `<prefix>#<anything>`, with the prefix's own wildcards escaped (a PaymentIntent id has `_`). */
const seqPattern = (prefix: string): string => `${prefix.replace(/[\\%_]/g, (c) => `\\${c}`)}#%`;

/** The next free sequence number for refs `<prefix>#<n>`; the account lock keeps it from being taken twice. */
async function nextSeq(prefix: string, tx: Executor): Promise<number> {
  const [row] = await tx.select({
    n: sql<number>`COALESCE(MAX(NULLIF(split_part(${creditLedgerTable.ref}, '#', 2), '')::int), 0)::int`,
  }).from(creditLedgerTable).where(like(creditLedgerTable.ref, seqPattern(prefix)));
  return (row?.n ?? 0) + 1;
}

/** Credits a purchase has taken back so far: the negation of its reversal and release rows. */
export async function takenBack(providerRef: string, lotId: number, tx: Executor): Promise<number> {
  const [row] = await tx.select({ sum: sql<number>`COALESCE(SUM(${creditLedgerTable.credits}), 0)::int` })
    .from(creditLedgerTable)
    .where(and(
      inArray(creditLedgerTable.kind, ["reversal", "reversal_release"]),
      eq(creditLedgerTable.lotId, lotId),
      like(creditLedgerTable.ref, seqPattern(providerRef)),
    ));
  return -(row?.sum ?? 0);
}

/**
 * Bring the account's lots to their settled state: first give back every
 * repayment no longer needed (`returnSurplusRepayments`), then pay every
 * deficit from lots that still hold credits, oldest deficit first, oldest
 * payer first. Called after anything that can create a deficit (a reversal) or
 * give credits that could pay one or free a repayment (a grant, a release). A
 * picture credit returned to an older lot is settled here at the account's
 * next ledger event (Fable, PR #1413 round 1), so the render worker's return
 * path takes no account lock.
 */
export async function settleDeficits(userId: string, tx: Executor, live: boolean): Promise<void> {
  await returnSurplusRepayments(userId, tx, live);
  for (;;) {
    const lots = await lotsWithRemaining(userId, live, tx);
    const inDeficit = lots.find((l) => l.remaining < 0);
    if (!inDeficit) return;
    const payers = lots.filter((l) => l.remaining > 0 && l.lotId !== inDeficit.lotId);
    if (payers.length === 0) return;
    let owed = -inDeficit.remaining;
    const ref = `deficit:${inDeficit.lotId}#${await nextSeq(`deficit:${inDeficit.lotId}`, tx)}`;
    const rows: Array<typeof creditLedgerTable.$inferInsert> = [];
    let paid = 0;
    for (const p of payers) {
      if (owed === 0) break;
      const take = Math.min(p.remaining, owed);
      rows.push({ userId, kind: "deficit_repay", credits: -take, ref, lotId: p.lotId });
      owed -= take;
      paid += take;
    }
    rows.push({ userId, kind: "deficit_settle", credits: paid, ref, lotId: inDeficit.lotId });
    await tx.insert(creditLedgerTable).values(rows);
  }
}

/**
 * Give back repayments a lot received, to the lots that paid them, newest
 * first, as far as the lot is now above zero.
 */
async function returnRepayments(userId: string, lotId: number, surplus: number, tx: Executor): Promise<number> {
  if (surplus <= 0) return 0;
  // What each paying lot has net paid this lot: its repays and repay-returns under this lot's deficit refs.
  const paid = await tx.select({
    payer: creditLedgerTable.lotId,
    net: sql<number>`(-SUM(${creditLedgerTable.credits}))::int`,
    last: sql<number>`MAX(${creditLedgerTable.id})::int`,
  }).from(creditLedgerTable)
    .where(and(
      inArray(creditLedgerTable.kind, ["deficit_repay", "deficit_repay_return"]),
      like(creditLedgerTable.ref, seqPattern(`deficit:${lotId}`)),
    ))
    .groupBy(creditLedgerTable.lotId);
  const owing = paid.filter((p) => p.net > 0 && p.payer != null).sort((a, b) => b.last - a.last);
  if (owing.length === 0) return 0;
  let left = surplus;
  const ref = `deficit:${lotId}#${await nextSeq(`deficit:${lotId}`, tx)}`;
  const rows: Array<typeof creditLedgerTable.$inferInsert> = [];
  let returned = 0;
  for (const p of owing) {
    if (left === 0) break;
    const give = Math.min(p.net, left);
    rows.push({ userId, kind: "deficit_repay_return", credits: give, ref, lotId: p.payer! });
    left -= give;
    returned += give;
  }
  rows.push({ userId, kind: "deficit_settle_return", credits: -returned, ref, lotId });
  await tx.insert(creditLedgerTable).values(rows);
  return returned;
}

/**
 * Give every repayment back that is no longer needed, until none is: a lot
 * above zero that still holds credits another lot paid in returns them, and a
 * payer that receives them may itself be above zero and holding repayments,
 * so the pass repeats (Codex, PR #1413 round 1: a release must travel down a
 * chain of repayments). Each return moves credits back along an edge that was
 * paid, so the total outstanding repayment strictly falls and the loop ends.
 */
async function returnSurplusRepayments(userId: string, tx: Executor, live: boolean): Promise<void> {
  for (;;) {
    let moved = 0;
    for (const lot of await lotsWithRemaining(userId, live, tx)) {
      if (lot.remaining > 0) moved += await returnRepayments(userId, lot.lotId, lot.remaining, tx);
    }
    if (moved === 0) return;
  }
}

/** A purchase's reading of its refunds and disputes: the stored one, or a new one from Stripe. */
export interface MoneyReading { refundedCents: number; disputedCents: number }

/**
 * Why a take-back (`take`) or a give-back (`give`) moved, from what changed
 * between the purchase's stored reading and the new one (Issue #1921; plan
 * PLAN_CREDIT_HISTORY_WORDS.md, *Recording a cause*). The direction of the
 * movement is classified first and then explained only by what moved in that
 * direction, so opposing changes in one reading (a dispute ending while a
 * partial refund appears) are never mixed. A give-back is a closed dispute
 * only with the dispute records showing one closed (Q7); a counted dispute
 * that stopped counting without closing, or both totals falling, is unknown.
 * An inquiry moves no money (`readDisputes`), so it is never a cause.
 */
export function causeOfMovement(
  direction: "take" | "give",
  stored: MoneyReading,
  next: MoneyReading & { disputeClosed: boolean },
): CreditMovementCause {
  if (direction === "take") {
    const refund = next.refundedCents > stored.refundedCents;
    const dispute = next.disputedCents > stored.disputedCents;
    return refund && dispute ? "both" : refund ? "refund" : dispute ? "dispute" : "unknown";
  }
  const refund = next.refundedCents < stored.refundedCents;
  const dispute = next.disputedCents < stored.disputedCents;
  if (refund && !dispute) return "refund_failed";
  if (dispute && !refund && next.disputeClosed) return "dispute_closed";
  return "unknown";
}

/**
 * Bring a purchase's taken-back credits to `target`, appending only the
 * difference as its next numbered reconciliation. Taking more may put its lot
 * in deficit, which other lots then pay; giving back returns repayments first.
 * A target equal to what is applied writes nothing, so a redelivered event is a
 * no-op. Returns the credits moved (positive: taken back). The row it writes
 * gets its cause, in the same transaction (Issue #1921): `cause` is asked for
 * the direction that actually moved.
 */
export async function reconcileTakeback(
  input: { userId: string; providerRef: string; lotId: number; target: number; cause: (direction: "take" | "give") => CreditMovementCause },
  tx: Executor,
  live: boolean,
): Promise<number> {
  const applied = await takenBack(input.providerRef, input.lotId, tx);
  const delta = input.target - applied;
  if (delta === 0) return 0;
  const ref = `${input.providerRef}#${await nextSeq(input.providerRef, tx)}`;
  const direction = delta > 0 ? "take" : "give";
  const [row] = await tx.insert(creditLedgerTable)
    .values({ userId: input.userId, kind: direction === "take" ? "reversal" : "reversal_release", credits: -delta, ref, lotId: input.lotId })
    .returning({ id: creditLedgerTable.id });
  await tx.insert(creditMovementCausesTable)
    .values({ ledgerId: row!.id, cause: input.cause(direction) })
    .onConflictDoNothing();
  await settleDeficits(input.userId, tx, live);
  return delta;
}

/** Credits a purchase's lot still holds unspent and unowed (never below zero): what a refund of it can still take. */
export async function unspentOfLot(lotId: number, tx: Executor): Promise<number> {
  return Math.max(0, await lotRemaining(lotId, tx));
}

/**
 * The credits an account paid for (packs and membership invoices) in the
 * Stripe mode `live` (the stored mode when none is given) that are still unspent and unowed: what deleting the
 * account loses (plan §5, Q8: 1), and the base of a suggested refund. A lot in
 * deficit counts as none; a purchase in the other mode is not shown
 * (`./mode.ts`).
 */
export async function unspentPaidCredits(userId: string, tx: Executor, live?: boolean): Promise<number> {
  const mode = await resolveCreditMode(live, tx);
  const rows = await tx.execute<{ unspent: number }>(sql`
    SELECT COALESCE(SUM(GREATEST(0, l.credits + COALESCE((SELECT SUM(d.credits) FROM credit_ledger d WHERE d.lot_id = l.id), 0))), 0)::int AS unspent
    FROM credit_purchases p JOIN credit_ledger l ON l.id = p.lot_id
    WHERE p.user_id = ${userId} AND ${visibleInMode(mode, "l")}`);
  return Number(rows.rows[0]?.unspent ?? 0);
}

/** Whether any lot of the account the mode `live` shows is in deficit. */
export async function hasDeficit(userId: string, tx: Executor, live: boolean): Promise<boolean> {
  return (await lotsWithRemaining(userId, live, tx)).some((l) => l.remaining < 0);
}

