/**
 * @purpose An account's credits (launch Phase 7, plan PLAN_PHASE7_IMAGE_OFFERING.md §1): the balance derived from the append-only ledger, its entries, and an admin's adjustment, which draws a debit from the oldest lots first. The one writer of `credit_ledger` in application code (scripts/check-credit-ledger-writer.mjs); the free credit is granted by a database trigger when an account is first verified (migration 0172).
 * @subsystem membership
 */
import { db, creditLedgerTable, usersTable, type CreditLedgerKind } from "@workspace/db";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Executor } from "../visualConceptOwner";
import { lotsWithRemaining } from "./lots";
import { settleDeficits } from "./reversals";
import { readCreditMode, resolveCreditMode, visibleInMode } from "./mode";

/** The most one admin adjustment may move, either way: a typo guard, not a policy. */
export const ADMIN_ADJUSTMENT_MAX = 1000;
export const ADMIN_ADJUSTMENT_NOTE_MAX = 1000;
const CREDIT_LEDGER_PAGE = 100;

/**
 * One change to an account's credits as a person sees it: an adjustment, a
 * grant or a picture. The ledger may hold several rows for one change, one per
 * lot it drew on (an admin's removal of 2 across two grants); this is their
 * total (Issue #1301).
 */
export interface CreditEntry {
  id: number;
  kind: CreditLedgerKind;
  credits: number;
  note: string | null;
  actorLabel: string | null;
  createdAt: Date;
}

/**
 * An account's balance in the Stripe mode `live`: the sum of its ledger rows
 * that mode shows (0 when it has none). With no mode given, the stored mode,
 * read strictly (`./mode.ts`); an unreadable mode throws, never guesses.
 */
export async function creditBalance(userId: string, executor: Executor = db, live?: boolean): Promise<number> {
  const mode = await resolveCreditMode(live, executor);
  const [row] = await executor
    .select({ balance: sql<number>`COALESCE(SUM(${creditLedgerTable.credits}), 0)::int` })
    .from(creditLedgerTable)
    .where(and(eq(creditLedgerTable.userId, userId), visibleInMode(mode)));
  return row?.balance ?? 0;
}

/**
 * An account's most recent changes in the Stripe mode `live` (the stored mode
 * when none is given), newest first: one entry per change, its visible ledger
 * rows totalled. A change is the rows sharing a kind and a reference, which
 * `(kind, ref, lot)` makes exactly the rows one write produced.
 */
export async function creditEntries(userId: string, limit = CREDIT_LEDGER_PAGE, executor: Executor = db, live?: boolean, offset = 0): Promise<CreditEntry[]> {
  const mode = await resolveCreditMode(live, executor);
  return executor
    .select({
      id: sql<number>`min(${creditLedgerTable.id})::int`,
      kind: creditLedgerTable.kind,
      credits: sql<number>`sum(${creditLedgerTable.credits})::int`,
      note: sql<string | null>`min(${creditLedgerTable.note})`,
      actorLabel: sql<string | null>`min(${creditLedgerTable.actorLabel})`,
      createdAt: sql<Date>`min(${creditLedgerTable.createdAt})`.mapWith(creditLedgerTable.createdAt),
    })
    .from(creditLedgerTable)
    .where(and(eq(creditLedgerTable.userId, userId), visibleInMode(mode)))
    .groupBy(creditLedgerTable.kind, creditLedgerTable.ref)
    .orderBy(desc(sql`min(${creditLedgerTable.id})`))
    .limit(limit)
    .offset(offset);
}

/**
 * How many changes `creditEntries` would list for the account in the mode
 * `live` (the stored mode when none is given): the total a paged ledger shows
 * beside its pages (Admin → Users, a member's Credits tab).
 */
export async function creditEntryCount(userId: string, executor: Executor = db, live?: boolean): Promise<number> {
  const mode = await resolveCreditMode(live, executor);
  const [row] = await executor
    .select({ n: sql<number>`count(DISTINCT (${creditLedgerTable.kind}, ${creditLedgerTable.ref}))::int` })
    .from(creditLedgerTable)
    .where(and(eq(creditLedgerTable.userId, userId), visibleInMode(mode)));
  return row?.n ?? 0;
}

export { lotsWithRemaining };

/** Each lot of an account the mode `live` shows with credits left, oldest first. */
export async function openLots(userId: string, live: boolean, executor: Executor): Promise<Array<{ lotId: number; remaining: number }>> {
  return (await lotsWithRemaining(userId, live, executor)).filter((r) => r.remaining > 0);
}

/**
 * Whether the member's next picture is free: the oldest lot they hold open is
 * the free credit (granted by trigger when the account is first verified,
 * migration 0173). The picture flow and the welcome email ask the same question.
 */
export async function nextPictureIsFree(userId: string, executor: Executor = db, live?: boolean): Promise<boolean> {
  const [oldest] = await openLots(userId, await resolveCreditMode(live, executor), executor);
  return oldest ? lotIsFree(oldest.lotId, executor) : false;
}

/**
 * Whether a lot is the member's free Hy (`free_grant`): the one definition of "the free picture", read by the
 * question above and by the spend that decides a members-only look on the lot it drew (Phase 17 plan 3, L1).
 */
export async function lotIsFree(lotId: number, executor: Executor = db): Promise<boolean> {
  const [lot] = await executor.select({ kind: creditLedgerTable.kind }).from(creditLedgerTable).where(eq(creditLedgerTable.id, lotId)).limit(1);
  return lot?.kind === "free_grant";
}

export class CreditAdjustmentError extends Error {
  constructor(public readonly code: "user_not_found" | "insufficient_balance" | "request_reused", message: string) {
    super(message);
    this.name = "CreditAdjustmentError";
  }
}

export interface AdminAdjustment {
  userId: string;
  /** Non-zero; positive adds a lot, negative draws from the oldest lots. */
  credits: number;
  note: string;
  /** The admin's own id for this adjustment, so a retry is the same adjustment (a no-op). */
  requestId: string;
  admin: { id: string; label: string };
}

/**
 * Apply an admin's adjustment under a lock on the account, so it cannot race a
 * spend or another adjustment. A request id already used for this account and
 * this amount returns `applied: false` and changes nothing; reused for anything
 * else, it is refused. A debit never takes the balance below zero (plan §1: a
 * balance goes negative only by a refund or dispute).
 */
export async function applyAdminAdjustment(input: AdminAdjustment): Promise<{ applied: boolean; balance: number }> {
  return db.transaction(async (tx) => {
    const [account] = await tx.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.id, input.userId)).for("update").limit(1);
    if (!account) throw new CreditAdjustmentError("user_not_found", "User not found");
    // One read of the mode for the whole adjustment: the balance, the lots a
    // debit draws on and the settlement all see the same credits.
    const live = await readCreditMode(tx);

    const kind: CreditLedgerKind = input.credits > 0 ? "admin_grant" : "admin_debit";
    const earlier = await tx
      .select({ userId: creditLedgerTable.userId, credits: creditLedgerTable.credits })
      .from(creditLedgerTable)
      .where(and(inArray(creditLedgerTable.kind, ["admin_grant", "admin_debit"]), eq(creditLedgerTable.ref, input.requestId)));
    if (earlier.length > 0) {
      const same = earlier.every((r) => r.userId === input.userId) && earlier.reduce((s, r) => s + r.credits, 0) === input.credits;
      if (!same) throw new CreditAdjustmentError("request_reused", "This adjustment id was already used for a different adjustment.");
      return { applied: false, balance: await creditBalance(input.userId, tx, live) };
    }

    const row = { userId: input.userId, kind, ref: input.requestId, note: input.note, actorId: input.admin.id, actorLabel: input.admin.label };
    const rows: Array<typeof row & { credits: number; lotId?: number }> = [];
    if (kind === "admin_grant") {
      rows.push({ ...row, credits: input.credits });
    } else {
      let owed = -input.credits;
      const lots = await openLots(input.userId, live, tx);
      // Bounded by the balance as well as the open lots, as a member's spend is
      // (pictures.ts): a debit never takes the balance below zero (plan §1).
      if (lots.reduce((s, l) => s + l.remaining, 0) < owed || (await creditBalance(input.userId, tx, live)) < owed) {
        throw new CreditAdjustmentError("insufficient_balance", "The account does not hold that much Hypium.");
      }
      for (const lot of lots) {
        if (owed === 0) break;
        const take = Math.min(lot.remaining, owed);
        rows.push({ ...row, credits: -take, lotId: lot.lotId });
        owed -= take;
      }
    }
    await tx.insert(creditLedgerTable).values(rows);
    // A grant pays any deficit at once, so its credits are never both
    // spendable and owed (Codex, PR #1413 round 1). Under the account lock taken above.
    if (kind === "admin_grant") await settleDeficits(input.userId, tx, live);
    return { applied: true, balance: await creditBalance(input.userId, tx, live) };
  });
}
