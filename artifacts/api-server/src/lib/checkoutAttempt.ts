/**
 * @purpose One purchase attempt on the checkout page (PLAN_OWN_CHECKOUT_PAGE.md, Phase 2): finding the Checkout Session an attempt opened, reading what state it is in (open, completed, outcome not yet known, expired), and the order summary the page shows, taken from the terms the server validated and froze on the session.
 * @subsystem membership
 */
import type Stripe from "stripe";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@workspace/db";
import { creditPurchasesTable, stripeCheckoutRequestLedgerTable } from "@workspace/db/schema";
import { isStripeResourceMissing, type StripeApi } from "./stripeApi.js";
import { logger } from "./logger.js";
import { creditPeriodOf, MEMBERSHIP_SNAPSHOT_KEYS, snapshotCredits } from "./credits/membership.js";
import { isPackSession, packCreditsOf, packMaxQuantityOf } from "./credits/pack.js";

/**
 * Where an attempt stands. `none`: no session was ever opened for it.
 * `unknown`: the buyer submitted and Stripe has not settled the payment, or
 * Stripe could not be read; nothing new may be offered until it is known.
 */
export type AttemptState = "none" | "open" | "completed" | "unknown" | "expired";

/** What the attempt is buying: decided by the server from the price, never by the page. */
export type PurchaseKind = "membership" | "pack";

/** The longest attempt id accepted. The page mints a UUID; anything longer is not one of ours. */
const MAX_ATTEMPT_ID_LENGTH = 100;

/** An attempt id as the page sends it, or null when it is missing or malformed. */
export function attemptIdOf(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const id = raw.trim();
  return id.length > 0 && id.length <= MAX_ATTEMPT_ID_LENGTH && /^[A-Za-z0-9-]+$/.test(id) ? id : null;
}

/** The session an attempt opened, from the ledger the purchase starts write. */
export async function ledgerSessionId(userId: string, priceId: string, requestKey: string): Promise<string | null> {
  const [row] = await db.select({ sessionId: stripeCheckoutRequestLedgerTable.sessionId })
    .from(stripeCheckoutRequestLedgerTable)
    .where(and(
      eq(stripeCheckoutRequestLedgerTable.userId, userId),
      eq(stripeCheckoutRequestLedgerTable.priceId, priceId),
      eq(stripeCheckoutRequestLedgerTable.requestKey, requestKey),
    ))
    .orderBy(desc(stripeCheckoutRequestLedgerTable.createdAt))
    .limit(1);
  return row?.sessionId ?? null;
}

/** The state a Checkout Session is in, as the page treats it. */
export function stateOfSession(session: Pick<Stripe.Checkout.Session, "status" | "payment_status">): Exclude<AttemptState, "none"> {
  if (session.status === "open") return "open";
  if (session.status === "expired") return "expired";
  if (session.status === "complete") {
    return session.payment_status === "paid" || session.payment_status === "no_payment_required" ? "completed" : "unknown";
  }
  return "unknown";
}

/** The purchase a session is for: a pack by its frozen terms, otherwise a membership. */
export function kindOfSession(session: Pick<Stripe.Checkout.Session, "metadata" | "mode">): PurchaseKind {
  return isPackSession(session) ? "pack" : "membership";
}

/**
 * Read an attempt's session. A session Stripe no longer has (another account
 * after a mode switch) is expired: a new attempt is the way on. Any other
 * failure to read it is `unknown`, never `none`, so the page offers no second
 * payment while the first one's outcome is unread.
 */
export async function readAttemptSession(stripe: StripeApi, sessionId: string): Promise<
  | { state: Exclude<AttemptState, "none">; session: Stripe.Checkout.Session }
  | { state: "expired" | "unknown"; session: null }
> {
  try {
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    return { state: stateOfSession(session), session };
  } catch (err) {
    if (isStripeResourceMissing(err)) return { state: "expired", session: null };
    // The error, never the session: a form session carries its client secret.
    logger.warn({ err, sessionId }, "checkout attempt: the session could not be read from Stripe");
    return { state: "unknown", session: null };
  }
}

/** What a read of an attempt answers: its state, the purchase it is for when known, and the session id of a paid one (never a secret). An open session read where a form must not be handed out is `unknown`. */
export function answerOf(read: Awaited<ReturnType<typeof readAttemptSession>>, sessionId: string, opts: { openIsUnknown?: boolean } = {}): {
  state: Exclude<AttemptState, "none">; kind?: PurchaseKind; sessionId?: string;
} {
  const state = opts.openIsUnknown && read.state === "open" ? "unknown" : read.state;
  return {
    state,
    ...(read.session ? { kind: kindOfSession(read.session) } : {}),
    ...(state === "completed" ? { sessionId } : {}),
  };
}

/**
 * Whether the Hypium a paid membership comes with has arrived, read from that
 * purchase's own grant, which the paid-invoice webhook records under its
 * invoice; never guessed from the balance, which other events move. Null when
 * there is nothing to wait for (not a paid membership, or one sold with no
 * Hypium) and when it cannot be read: an unread grant is not an outstanding one.
 */
export async function membershipHypium(userId: string, session: Stripe.Checkout.Session | null): Promise<"arrived" | "outstanding" | null> {
  if (!session || kindOfSession(session) !== "membership" || stateOfSession(session) !== "completed") return null;
  if (session.payment_status !== "paid" || !session.amount_total) return null;
  const sold = Object.values(MEMBERSHIP_SNAPSHOT_KEYS).some((k) => (snapshotCredits(session.metadata?.[k.credits]) ?? 0) > 0);
  const invoiceId = typeof session.invoice === "string" ? session.invoice : session.invoice?.id;
  if (!sold || !invoiceId) return null;
  try {
    const [grant] = await db.select({ id: creditPurchasesTable.id }).from(creditPurchasesTable)
      .where(and(eq(creditPurchasesTable.userId, userId), eq(creditPurchasesTable.invoiceId, invoiceId))).limit(1);
    return grant ? "arrived" : "outstanding";
  } catch (err) {
    logger.warn({ err, userId, invoiceId }, "checkout attempt: the membership's Hypium could not be read");
    return null;
  }
}

/** The order summary: what is being bought, as the server validated and froze it. The amount comes from Stripe's live session on the page. */
export type CheckoutSummary =
  | { kind: "membership"; name: string; interval: "month" | "year"; credits: number | null }
  | { kind: "pack"; name: string; credits: number; maxQuantity: number };

function productName(price: Stripe.Price): string {
  const product = price.product;
  return typeof product === "object" && product && !("deleted" in product && product.deleted) ? (product as Stripe.Product).name : "";
}

/** The summary of a session, from its frozen metadata and the validated price's product name. */
export function summaryOf(session: Pick<Stripe.Checkout.Session, "metadata" | "mode">, price: Stripe.Price): CheckoutSummary | null {
  const metadata = session.metadata ?? {};
  if (isPackSession(session)) {
    // The pack's frozen terms carry the same keys its product does, read by the same rule.
    const credits = packCreditsOf({ metadata }, { isMembership: false });
    // `credits` is per pack; `maxQuantity` is the frozen range's top, 1 for a session opened before quantity existed.
    const maxQuantity = packMaxQuantityOf(metadata);
    return credits === null || maxQuantity === null ? null : { kind: "pack", name: productName(price), credits, maxQuantity };
  }
  const period = creditPeriodOf(price);
  if (!period) return null;
  return { kind: "membership", name: productName(price), interval: period, credits: snapshotCredits(metadata[MEMBERSHIP_SNAPSHOT_KEYS[period].credits]) };
}

/**
 * Where Stripe sends the buyer back when a payment needs a redirect (a bank's
 * own page): the checkout page, on the same attempt, which re-reads it. The
 * address carries the attempt and price, never the client secret, and alone
 * establishes nothing.
 */
export function checkoutReturnUrl(base: string, priceId: string, attemptId: string): string {
  const query = new URLSearchParams({ price: priceId, attempt: attemptId });
  return `${base}/checkout?${query.toString()}`;
}
