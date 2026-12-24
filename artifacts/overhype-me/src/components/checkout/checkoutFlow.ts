/**
 * @purpose The checkout page's purchase-resolution flow (PLAN_OWN_CHECKOUT_PAGE.md, Phase 2): read where one attempt stands, then hand out its form under the purchase permissions, confirm a paid one through the existing verified confirmation, keep checking one whose outcome is not yet known, and offer a fresh start for one that expired. Pure requests and answers, no React, so every state is testable alone.
 * @subsystem membership
 */
import { PRICING_PATH } from "@/lib/pricingRoute";
import { failureCopy, failureOf, TRY_AGAIN } from "@/lib/failure-copy";

export type PurchaseKind = "membership" | "pack";

/** The code `POST /api/stripe/checkout` answers when the buyer already holds a subscription that can still bill. */
const ALREADY_A_MEMBER_CODE = "membership_already_active";

/** What is being bought, as the server validated and froze it on the session. The amount is Stripe's, read live on the page. */
export type CheckoutSummary =
  | { kind: "membership"; name: string; interval: "month" | "year"; credits: number | null }
  /** `credits` is one pack's Hy; `maxQuantity` is how many packs the session allows (1 for one opened before quantity existed). */
  | { kind: "pack"; name: string; credits: number; maxQuantity: number };

/** A verified purchase. `added` is a pack's Hy as the server verified it, `balance` the balance after it; null for a membership, whose Hypium comes with its invoice. */
export interface Purchased { kind: PurchaseKind; sessionId: string; added: number | null; balance: number | null; /** The server's description of what may be celebrated, as it came; absent when there is nothing to. */ celebrate?: unknown }

/**
 * Every state the page can show. `unknown` never says no charge was made and
 * offers nothing new to pay; `refused` carries a gate's own wording.
 */
export type CheckoutView =
  | { state: "loading" }
  | { state: "open"; clientSecret: string; summary: CheckoutSummary | null; kind: PurchaseKind; sessionId: string | null }
  | { state: "confirming" }
  | { state: "done"; next: string; purchase: Purchased }
  | { state: "unknown" }
  | { state: "expired" }
  | { state: "already-member" }
  | { state: "refused"; message: string }
  | { state: "failed"; message: string }
  | { state: "signed-out" };

/** The two purchase starts, which stay separate; the server tells the page which one a price belongs to. */
export const START_ENDPOINT: Record<PurchaseKind, string> = {
  membership: "/api/stripe/checkout",
  pack: "/api/stripe/credit-pack/checkout",
};

const FAILED_TO_LOAD = "Checkout couldn't load.";

/** A fresh attempt id: the request id the purchase ledger keys on. */
export function newAttemptId(): string {
  return crypto.randomUUID();
}

/**
 * Where a verified purchase goes on to when Pricing was opened on its own: Profile for a membership, Pricing for
 * a pack, each with today's return parameters, so they show today's
 * confirmation (and Profile counts the upgrade once per session).
 */
export function destinationAfter(kind: PurchaseKind, sessionId: string): string {
  const query = new URLSearchParams(kind === "membership" ? { checkout: "success", session_id: sessionId } : { pack: "success", session_id: sessionId });
  return `${kind === "membership" ? "/profile" : PRICING_PATH}?${query.toString()}`;
}

type Fetch = typeof fetch;

async function json(res: Response): Promise<Record<string, unknown>> {
  return (await res.json().catch(() => ({}))) as Record<string, unknown>;
}

/** An answer that names a session's state, from the attempt read or a purchase start. */
type AttemptAnswer = { state?: unknown; kind?: unknown; sessionId?: unknown; clientSecret?: unknown; summary?: unknown };

/**
 * Confirm a paid attempt through the existing verified confirmation. Only a
 * verified purchase moves on; a payment Stripe has not settled stays
 * `unknown`, and is checked again.
 */
export async function confirmPurchase(kind: PurchaseKind, sessionId: string, f: Fetch = fetch): Promise<CheckoutView> {
  try {
    const res = await f("/api/stripe/checkout/confirm", {
      method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId }),
    });
    const body = await json(res);
    if (res.ok) {
      const number = (v: unknown) => (typeof v === "number" ? v : null);
      return { state: "done", next: destinationAfter(kind, sessionId), purchase: { kind, sessionId, added: number(body.added), balance: number(body.credits), ...(body.celebrate ? { celebrate: body.celebrate } : {}) } };
    }
    if (res.status === 401) return { state: "signed-out" };
    // The session belongs to another account: say so, and offer nothing to pay.
    if (res.status === 403) return { state: "refused", message: failureCopy(failureOf(res.status, body), { fallback: "This purchase belongs to a different account." }) };
    return { state: "unknown" };
  } catch {
    return { state: "unknown" };
  }
}

/** What an answer naming a settled or unsettled session means for the page. Null: it is an open form, or none. */
async function settle(answer: AttemptAnswer, fallbackKind: PurchaseKind, f: Fetch): Promise<CheckoutView | null> {
  const kind = answer.kind === "membership" || answer.kind === "pack" ? answer.kind : fallbackKind;
  if (answer.state === "completed" && typeof answer.sessionId === "string") return confirmPurchase(kind, answer.sessionId, f);
  if (answer.state === "completed" || answer.state === "unknown") return { state: "unknown" };
  if (answer.state === "expired") return { state: "expired" };
  return null;
}

/**
 * Hand out the attempt's form: the purchase start for its kind, which applies
 * every purchase permission and answers the open form's client secret, or the
 * state a session that is no longer open is in.
 */
export async function startPurchase(kind: PurchaseKind, priceId: string, attemptId: string, f: Fetch = fetch): Promise<CheckoutView> {
  let res: Response;
  try {
    res = await f(START_ENDPOINT[kind], {
      method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ priceId, clientRequestId: attemptId }),
    });
  } catch (err) {
    return { state: "failed", message: failureCopy(err, TRY_AGAIN) };
  }
  const body = await json(res) as AttemptAnswer & { code?: unknown };
  if (res.status === 401) return { state: "signed-out" };
  if (res.ok) {
    if (body.state === "open" && typeof body.clientSecret === "string") {
      return { state: "open", clientSecret: body.clientSecret, summary: (body.summary as CheckoutSummary | null) ?? null, kind, sessionId: typeof body.sessionId === "string" ? body.sessionId : null };
    }
    return (await settle(body, kind, f)) ?? { state: "failed", message: FAILED_TO_LOAD };
  }
  if (body.code === ALREADY_A_MEMBER_CODE) return { state: "already-member" };
  // A gate's refusal — tester, read-only, unverified account, a price not on sale — in its own words, as Pricing shows it.
  const failure = failureOf(res.status, body);
  const message = failureCopy(failure, { fallback: "Couldn't start the checkout. Try again." });
  return failure.kind === "refused" || failure.kind === "read_only" ? { state: "refused", message } : { state: "failed", message };
}

/**
 * Resolve an attempt: read it (which creates nothing), then confirm it, keep
 * checking it, offer a fresh start, or hand out its form.
 * `afterPayment`: the buyer submitted a payment in the form, so an attempt that
 * still reads open is being settled, never offered a second form.
 * `recheck`: the page is re-checking an outcome it could not read. A read that
 * fails again stays `unknown`; an open, unpaid session goes back to its form
 * through the purchase start, under every purchase permission.
 */
export async function resolveAttempt(priceId: string, attemptId: string, opts: { afterPayment?: boolean; recheck?: boolean } = {}, f: Fetch = fetch): Promise<CheckoutView> {
  const stayUnknown = opts.afterPayment || opts.recheck;
  let res: Response;
  try {
    res = await f(`/api/stripe/checkout/attempt?${new URLSearchParams({ price: priceId, attempt: attemptId }).toString()}`, { credentials: "include" });
  } catch (err) {
    return stayUnknown ? { state: "unknown" } : { state: "failed", message: failureCopy(err, TRY_AGAIN) };
  }
  const body = await json(res) as AttemptAnswer;
  if (res.status === 401) return { state: "signed-out" };
  if (!res.ok) {
    if (stayUnknown) return { state: "unknown" };
    if (res.status >= 400 && res.status < 500) return { state: "refused", message: failureCopy(failureOf(res.status, body), { fallback: "This isn't something you can buy here." }) };
    return { state: "failed", message: failureCopy(failureOf(res.status, body), { fallback: FAILED_TO_LOAD }) };
  }
  const kind: PurchaseKind = body.kind === "pack" ? "pack" : "membership";
  const settled = await settle(body, kind, f);
  if (settled) return settled;
  if (opts.afterPayment) return { state: "unknown" };
  if (body.state === "none" || body.state === "open") return startPurchase(kind, priceId, attemptId, f);
  return { state: "failed", message: FAILED_TO_LOAD };
}
