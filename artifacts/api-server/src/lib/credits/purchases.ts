/**
 * @purpose What the admin Refunds page shows for each paid purchase of credits (launch Phase 7, increment 5; plan PLAN_PHASE7_IMAGE_OFFERING.md §5, Q7: 1): the credits it granted, how many are still unspent, and the refund those unspent credits suggest, worked out from the purchase's frozen terms. Read only: nothing in the product issues a refund; the operator issues it in Stripe, and the reversal follows from the refund Stripe reports.
 * @subsystem membership
 */
import { count, desc, eq, sql } from "drizzle-orm";
import { creditPurchasesTable, db, usersTable, type CreditPurchaseKind } from "@workspace/db";

/**
 * The suggested refund of a purchase (Q7: 1): its price times the share of its
 * credits still unspent, never more than what is left to return after the
 * refunds and disputes already counted. Annual at $34.99 with 100 of 400 spent
 * suggests $26.24. A refund of exactly this amount takes back exactly the
 * unspent credits (reversals.ts uses the same proportion), so it leaves the
 * member with what they spent and nothing owed.
 */
export function suggestedRefundCents(
  terms: { credits: number; amountCents: number },
  unspent: number,
  alreadyReturnedCents: number,
): number {
  if (terms.credits <= 0 || unspent <= 0) return 0;
  const share = Math.round((terms.amountCents * Math.min(unspent, terms.credits)) / terms.credits);
  return Math.max(0, Math.min(share, terms.amountCents - alreadyReturnedCents));
}

export interface CreditPurchaseRow {
  id: number;
  createdAt: Date;
  kind: CreditPurchaseKind;
  userId: string;
  userEmail: string | null;
  userDisplayName: string | null;
  /** The PaymentIntent that paid it: what the operator refunds in Stripe. */
  stripePaymentIntentId: string;
  stripeInvoiceId: string | null;
  amountCents: number;
  currency: string;
  livemode: boolean;
  creditsGranted: number;
  creditsUnspent: number;
  refundedCents: number;
  disputedCents: number;
  disputeOpen: boolean;
  suggestedRefundCents: number;
}

/** One account's paid purchases of credits, newest first, `limit` from `offset` (a member's Billing tab on Admin → Users). */
export function listCreditPurchasesAt(userId: string, offset: number, limit: number): Promise<{ rows: CreditPurchaseRow[]; total: number }> {
  return listCreditPurchases({ userId, offset, limit, page: 1 });
}

/**
 * A page of paid purchases of credits, newest first, optionally narrowed to
 * accounts matching `search`, or to one account (`userId`). `offset`, when
 * given, is used in place of the page number's.
 */
export async function listCreditPurchases(opts: { search?: string; userId?: string; page: number; limit: number; offset?: number }): Promise<{ rows: CreditPurchaseRow[]; total: number }> {
  const search = opts.search?.trim();
  const where = opts.userId
    ? eq(creditPurchasesTable.userId, opts.userId)
    : search
      ? sql`(${usersTable.email} ilike ${`%${search}%`} OR ${usersTable.displayName} ilike ${`%${search}%`} OR ${usersTable.id}::text ilike ${`%${search}%`})`
      : undefined;
  // A lot's unspent credits: its grant plus every row naming it, never below zero (reversals.ts, unspentOfLot).
  const unspent = sql<number>`GREATEST(0, (SELECT l.credits FROM credit_ledger l WHERE l.id = ${creditPurchasesTable.lotId})
    + COALESCE((SELECT SUM(d.credits) FROM credit_ledger d WHERE d.lot_id = ${creditPurchasesTable.lotId}), 0))::int`;
  const [rows, [totalRow]] = await Promise.all([
    db.select({
      id: creditPurchasesTable.id,
      createdAt: creditPurchasesTable.createdAt,
      kind: creditPurchasesTable.kind,
      userId: creditPurchasesTable.userId,
      userEmail: usersTable.email,
      userDisplayName: usersTable.displayName,
      stripePaymentIntentId: creditPurchasesTable.providerRef,
      stripeInvoiceId: creditPurchasesTable.invoiceId,
      amountCents: creditPurchasesTable.amountCents,
      currency: creditPurchasesTable.currency,
      livemode: creditPurchasesTable.livemode,
      creditsGranted: creditPurchasesTable.credits,
      creditsUnspent: unspent,
      refundedCents: creditPurchasesTable.refundedCents,
      disputedCents: creditPurchasesTable.disputedCents,
      disputeOpen: creditPurchasesTable.disputeOpen,
    })
      .from(creditPurchasesTable)
      .innerJoin(usersTable, eq(usersTable.id, creditPurchasesTable.userId))
      .where(where)
      .orderBy(desc(creditPurchasesTable.createdAt), desc(creditPurchasesTable.id))
      .limit(opts.limit)
      .offset(opts.offset ?? (opts.page - 1) * opts.limit),
    db.select({ total: count() })
      .from(creditPurchasesTable)
      .innerJoin(usersTable, eq(usersTable.id, creditPurchasesTable.userId))
      .where(where),
  ]);
  return {
    total: totalRow?.total ?? 0,
    rows: rows.map((r) => ({
      ...r,
      suggestedRefundCents: suggestedRefundCents(
        { credits: r.creditsGranted, amountCents: r.amountCents },
        r.creditsUnspent,
        r.refundedCents + r.disputedCents,
      ),
    })),
  };
}
