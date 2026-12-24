/**
 * @purpose Membership credits (launch Phase 7, increment 5; plan PLAN_PHASE7_IMAGE_OFFERING.md §5): the credits a paid membership invoice grants, decided by that invoice's own lines, retrieved inside the trust boundary. Prepare only: the grant is applied by the credit pack's `applyPack`, which writes the lot, the purchase row and its reconciliation in the claim's transaction.
 * @subsystem membership
 *
 * Trust boundary: an event names the invoice and nothing else. The invoice,
 * its lines, each line's price and product, the subscription and the payment
 * are all retrieved; a credit count never comes from a caller or a payload.
 *
 * What a line grants: a line that pays a full period of a qualifying
 * membership price (a subscription line that is not a proration, quantity
 * one, a positive amount, a monthly or annual price of a membership product)
 * grants that period's credits. A trial line (zero), a proration and another
 * product's line grant nothing; an invoice carrying a full annual period and
 * prorations (the monthly-to-annual switch) grants the annual amount once. A
 * late monthly payment that lands after a switch is decided by its own
 * monthly line.
 *
 * Which credits: the terms snapshotted for that price when it was sold,
 * written into the subscription's metadata by the checkout route and by the
 * plan switch (`MEMBERSHIP_SNAPSHOT_KEYS`), one slot per billing period, so a
 * switch to annual adds the annual terms beside the monthly ones and a late
 * monthly invoice still finds its own (Codex, PR #1432 round 1). A later edit
 * of the product's metadata changes future sales only; a price no snapshot
 * names (a plan switched to outside this app) reads the product's metadata.
 */
import type Stripe from "stripe";
import type { CreditMembershipPeriod } from "@workspace/db";
import type { StripeApi } from "../stripeApi";
import { logger } from "../logger";
import { asId, listAllPages } from "../entitlementVerification";
import { productGrantsMembership } from "../membershipPricing";
import { STRIPE_APP_TAG } from "../stripeAppTag";
import { claimPackLease, readMoney, releasePackLease, type PackPrepared } from "./pack";

/** Product metadata: credits granted per paid month, and per paid year. */
export const MEMBERSHIP_CREDITS_KEYS = { month: "overhype_credits_monthly", year: "overhype_credits_annual" } as const;
/**
 * Subscription metadata the checkout route and the plan switch write: per
 * billing period, the price sold and the credits it granted per period then.
 * One slot per period, so selling the other period never overwrites it.
 */
export const MEMBERSHIP_SNAPSHOT_KEYS = {
  month: { price: "overhype_credits_month_price", credits: "overhype_credits_month" },
  year: { price: "overhype_credits_year_price", credits: "overhype_credits_year" },
} as const;

const MAX_PERIOD_CREDITS = 100_000;

function parseCredits(raw: string | undefined): number | null {
  if (!raw || !/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return n >= 1 && n <= MAX_PERIOD_CREDITS ? n : null;
}

/** The period a price bills, when it is one membership credits are defined for: exactly one month or one year. */
export function creditPeriodOf(price: Pick<Stripe.Price, "recurring"> | null | undefined): "month" | "year" | null {
  const r = price?.recurring;
  if (!r || r.interval_count !== 1) return null;
  return r.interval === "month" ? "month" : r.interval === "year" ? "year" : null;
}

/** The credits a membership product grants per paid period, or null when it grants none. Fails closed. */
export function membershipCreditsOf(product: Pick<Stripe.Product, "metadata"> | null | undefined, period: "month" | "year"): number | null {
  return parseCredits(product?.metadata?.[MEMBERSHIP_CREDITS_KEYS[period]]);
}

/**
 * The snapshot the checkout route and the plan switch write for a membership
 * price: its period's slot, with the credits it grants per period, or an
 * explicit "0" when its product grants none, so a later edit cannot reach a
 * membership sold without credits (Codex, PR #1432 round 3). Empty only for a
 * price with no monthly or yearly period.
 */
export function membershipSnapshotFor(price: Stripe.Price): Record<string, string> {
  const product = typeof price.product === "object" ? price.product as Stripe.Product : null;
  const period = creditPeriodOf(price);
  if (!period) return {};
  const keys = MEMBERSHIP_SNAPSHOT_KEYS[period];
  return { [keys.price]: price.id, [keys.credits]: String(membershipCreditsOf(product, period) ?? 0) };
}

/** A snapshotted credit count: a whole number in range, or 0 for terms sold with none; null when unreadable. */
export function snapshotCredits(raw: string | undefined): number | null {
  return raw === "0" ? 0 : parseCredits(raw);
}

/** The terms frozen on a membership's checkout session: its period and the Hy each one grants. Null when unreadable, inconsistent, or sold with none. */
export function membershipTermsOf(metadata: Stripe.Metadata | null | undefined): { period: "month" | "year"; hy: number } | null {
  const sold = (["month", "year"] as const).filter((p) => metadata?.[MEMBERSHIP_SNAPSHOT_KEYS[p].price]);
  if (sold.length !== 1) return null;
  const hy = snapshotCredits(metadata?.[MEMBERSHIP_SNAPSHOT_KEYS[sold[0]!].credits]);
  return hy ? { period: sold[0]!, hy } : null;
}

/**
 * Why a membership checkout of this price is refused, or null when it may be
 * sold. Lifetime is no longer sold (plan §5): membership is monthly or annual,
 * so a one-time price is refused; an existing lifetime source keeps
 * qualifying exactly as before, since this decides only a NEW checkout.
 */
export function membershipCheckoutRefusal(price: Pick<Stripe.Price, "active" | "type">): string | null {
  if (!price.active) return "Invalid price: price is not active";
  if (price.type !== "recurring") return "Lifetime membership is no longer sold. Choose monthly or annual.";
  return null;
}

type Line = Stripe.InvoiceLineItem;

function isFullPeriodSubscriptionLine(line: Line): boolean {
  const parent = line.parent;
  return parent?.type === "subscription_item_details"
    && parent.subscription_item_details != null
    && parent.subscription_item_details.proration === false
    && line.amount > 0
    && (line.quantity ?? 0) === 1;
}

// Expandable since Clover: an id, or the Price itself when a caller expanded it.
const priceIdOf = (line: Line): string | null => asId(line.pricing?.price_details?.price);

/** The PaymentIntent that paid the invoice, or null when none did; a failed or incomplete read throws. */
export async function paymentIntentForInvoice(stripe: StripeApi, invoiceId: string): Promise<string | null> {
  const payments = await listAllPages<Stripe.InvoicePayment>((p) => stripe.invoicePayments.list({ invoice: invoiceId, ...p }));
  if (!payments.complete) throw new Error(`payments of ${invoiceId} could not be fully listed (${payments.reason})`);
  for (const payment of payments.items) {
    if (payment.status !== "paid") continue;
    const intent = payment.payment?.payment_intent;
    if (typeof intent === "string") return intent;
    if (intent && typeof intent === "object") return intent.id;
  }
  return null;
}

/**
 * The period a grant's deciding lines bill: their one period, or `mixed` when
 * they disagree (Issue #1921). Null when no line decided anything.
 */
export function periodOfLines(periods: ReadonlyArray<"month" | "year">): CreditMembershipPeriod | null {
  if (periods.length === 0) return null;
  return periods.every((p) => p === periods[0]) ? periods[0]! : "mixed";
}

/** A line that pays a full period of a membership price billed monthly or yearly, with its retrieved price. */
interface QualifyingLine { priceId: string; product: Stripe.Product; period: "month" | "year" }

/**
 * The lines of an invoice that qualify for membership credits, with their
 * retrieved prices: the one definition the grant and the history fill share
 * (Issue #1921), so the fill reads lines exactly as the grant read them. Null
 * when a price could not be read (retryable). `prices` may be shared across
 * invoices to read each price once.
 */
async function qualifyingLines(stripe: StripeApi, lines: Line[], prices = new Map<string, Stripe.Price>()): Promise<QualifyingLine[] | null> {
  const out: QualifyingLine[] = [];
  for (const line of lines) {
    if (!isFullPeriodSubscriptionLine(line)) continue;
    const id = priceIdOf(line);
    if (!id) continue;
    let price = prices.get(id);
    if (!price) {
      try {
        price = await stripe.prices.retrieve(id, { expand: ["product"] });
      } catch (err) {
        logger.warn({ err, priceId: id }, "membership credits: price could not be retrieved");
        return null;
      }
      prices.set(id, price);
    }
    if (!productGrantsMembership(price.product as Stripe.Product)) continue;
    const period = creditPeriodOf(price);
    if (period) out.push({ priceId: id, product: price.product as Stripe.Product, period });
  }
  return out;
}

/** The billing period of every qualifying line of an invoice, for filling in an older purchase (Issue #1921). */
export async function qualifyingPeriods(stripe: StripeApi, lines: Line[], prices?: Map<string, Stripe.Price>): Promise<Array<"month" | "year"> | null> {
  return (await qualifyingLines(stripe, lines, prices))?.map((l) => l.period) ?? null;
}

/**
 * Credits per line, decided from retrieved prices, and the period of the lines
 * that granted them (Issue #1921); null when a price could not be read (retryable).
 */
async function creditsOfLines(
  stripe: StripeApi,
  lines: Line[],
  snapshot: Record<string, string>,
): Promise<{ credits: number; priceId: string | null; period: CreditMembershipPeriod | null } | null> {
  const qualifying = await qualifyingLines(stripe, lines);
  if (!qualifying) return null;
  let credits = 0;
  let priceId: string | null = null;
  const periods: Array<"month" | "year"> = [];
  for (const { priceId: id, product, period } of qualifying) {
    const slot = MEMBERSHIP_SNAPSHOT_KEYS[period];
    const fromSnapshot = snapshot[slot.price] === id ? snapshotCredits(snapshot[slot.credits]) : null;
    const lineCredits = fromSnapshot ?? membershipCreditsOf(product, period);
    if (!lineCredits) continue;
    credits += lineCredits;
    priceId ??= id;
    periods.push(period);
  }
  return { credits, priceId, period: periodOfLines(periods) };
}

/**
 * An invoice and every one of its lines, paginated: the one read the grant and the history fill share (Issue
 * #1921). A failure names its reason, retryable every time.
 */
export async function readInvoiceLines<R extends string = never>(
  stripe: StripeApi,
  invoiceId: string,
  /** A refusal decided from the invoice alone, before any further page is read. */
  refuse?: (invoice: Stripe.Invoice) => R | null,
): Promise<{ invoice: Stripe.Invoice; lines: Line[] } | { reason: R | "retrieval_failed" | "invoice_mismatch" | "incomplete_enumeration" }> {
  let invoice: Stripe.Invoice;
  try {
    invoice = await stripe.invoices.retrieve(invoiceId);
  } catch (err) {
    logger.warn({ err, invoiceId }, "membership credits: invoice could not be retrieved");
    return { reason: "retrieval_failed" };
  }
  if (invoice.id !== invoiceId) return { reason: "invoice_mismatch" };
  const refused = refuse?.(invoice);
  if (refused) return { reason: refused };
  if (invoice.lines && !invoice.lines.has_more) return { invoice, lines: invoice.lines.data };
  const all = await listAllPages<Line>((p) => stripe.invoices.listLineItems(invoiceId, p));
  return all.complete ? { invoice, lines: all.items } : { reason: "incomplete_enumeration" };
}

/**
 * Whether a subscription is this app's: the checkout route tags it (the
 * Stripe account is shared, decisions.md 2026-10-28). Used to decide whether
 * an invoice whose account is not linked yet is worth a redelivery.
 */
export function isAppSubscription(sub: Pick<Stripe.Subscription, "metadata">): boolean {
  return sub.metadata?.[STRIPE_APP_TAG.key] === STRIPE_APP_TAG.value;
}

/**
 * Prepare the credit grant of a paid membership invoice for `userId`, under
 * the paying PaymentIntent's lease, with its refunds and disputes read. A
 * no-op when it grants nothing (trial, proration only, another product, no
 * credits defined); a retryable no-op when something could not be read.
 */
export async function prepareMembershipGrant(
  stripe: StripeApi,
  invoiceId: string,
  subscription: Pick<Stripe.Subscription, "id" | "metadata">,
  userId: string,
): Promise<PackPrepared> {
  const read = await readInvoiceLines(stripe, invoiceId, (i) => (i.status !== "paid" || i.amount_paid <= 0 ? "no_paid_amount" : null));
  if ("reason" in read) return { kind: "noop", reason: read.reason };
  const { invoice, lines } = read;

  const decided = await creditsOfLines(stripe, lines, subscription.metadata ?? {});
  if (!decided) return { kind: "noop", reason: "retrieval_failed" };
  if (decided.credits === 0 || !decided.priceId) return { kind: "noop", reason: "no_membership_credits" };

  let paymentIntentId: string | null;
  try {
    paymentIntentId = await paymentIntentForInvoice(stripe, invoiceId);
  } catch (err) {
    logger.warn({ err, invoiceId }, "membership credits: invoice payments could not be read");
    return { kind: "noop", reason: "retrieval_failed" };
  }
  if (!paymentIntentId) {
    // Paid out of band: nothing in Stripe can refund or dispute it, and no
    // charge backs the credits. Logged for an operator, granted nothing.
    logger.warn({ invoiceId, userId }, "membership credits: paid invoice has no PaymentIntent — no credits granted");
    return { kind: "noop", reason: "no_payment_intent" };
  }

  const lease = await claimPackLease(paymentIntentId);
  if (!lease) return { kind: "noop", reason: "source_busy" };
  const money = await readMoney(stripe, paymentIntentId);
  if (!money) { await releasePackLease(lease); return { kind: "noop", reason: "incomplete_enumeration" }; }
  return {
    kind: "credit_pack", lease, paymentIntentId, money, purchaseKind: "membership",
    grant: {
      purchaseKind: "membership", userId, paymentIntentId, ledgerRef: invoiceId,
      sessionId: null, invoiceId, priceId: decided.priceId,
      credits: decided.credits, amountCents: invoice.amount_paid, currency: invoice.currency, livemode: invoice.livemode,
      membershipPeriod: decided.period, packCount: null,
    },
  };
}
