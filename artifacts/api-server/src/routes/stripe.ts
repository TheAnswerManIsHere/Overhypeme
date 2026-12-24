import { Router, type IRouter, type Request, type Response } from "express";
import { redoAllowance } from "../lib/credits/redo";
import type Stripe from "stripe";
import { isStripeResourceMissing, type StripeApi } from "../lib/stripeApi.js";
import { z } from "zod";
import {
  getUncachableStripeClient,
  getVerifiedStripeClient,
  getStripePublishableKey,
  getVerifiedStripeMode,
} from "../lib/stripeClient";
import { stripeStorage } from "../lib/stripeStorage";
import { getSiteBaseUrl } from "../lib/siteUrl";
import { db } from "@workspace/db";
import { membershipEntitlementsTable, stripeCheckoutRequestLedgerTable, usersTable } from "@workspace/db/schema";
import {
  applyPrepared,
  prepareOneTimeCheckout,
  refreshSubscriptionSource,
  refreshSubscriptionSourceAfterMutation,
  releasePrepared,
  runNotifications,
} from "../lib/membershipRefresh";
import { runBoundedApply } from "../lib/membershipLease";
import { loadSourceSnapshots } from "../lib/membershipSources";
import {
  QUALIFIABLE_SUBSCRIPTION_STATUSES,
  getEffectiveMembership,
  qualifySource,
} from "../lib/membershipState";
import { eq, desc, and } from "drizzle-orm";
import { logger } from "../lib/logger";
import { paymentErrorResponse } from "../lib/paymentErrorResponse";
import { STRIPE_UNVERIFIED_CONFIRM_MESSAGE, STRIPE_UNVERIFIED_RECEIPT_MESSAGE } from "@workspace/api-zod";
import { handleReceiptRequest } from "../lib/receiptHandler";
import { resolveCheckoutRequestKey } from "../lib/checkoutIdempotency";
import { mayStartPurchase, TEST_PURCHASE_REFUSAL_BODY } from "../lib/testPurchasePermission";
import { priceGrantsMembership } from "../lib/membershipPricing";
import { STRIPE_APP_TAG } from "../lib/stripeAppTag";
import { applyPack, isPackSession, PACK_QUANTITY, PACK_SESSION_KEYS, packCreditsOf, preparePackGrant, releasePackPrepared } from "../lib/credits/pack";
import { creditBalance } from "../lib/credits/ledger";
import { membershipCheckoutRefusal, membershipSnapshotFor, membershipTermsOf } from "../lib/credits/membership";
import { OFFER_UPDATING, offerOnSale } from "../lib/stripeCatalogue/gate";
import { CATALOGUE_CURRENCY } from "../lib/stripeCatalogue/definition";
import { holdsBillableMembershipSubscription } from "../lib/billableSubscriptions";
import {
  answerOf,
  attemptIdOf,
  checkoutReturnUrl,
  kindOfSession,
  ledgerSessionId,
  membershipHypium, readAttemptSession,
  stateOfSession,
  summaryOf,
  type AttemptState,
  type PurchaseKind,
} from "../lib/checkoutAttempt";

const router: IRouter = Router();

// GET /stripe/config — return publishable key for frontend
router.get("/stripe/config", async (_req: Request, res: Response) => {
  try {
    // The authoritative mode, same source as the payment clients — see
    // getVerifiedStripeMode. A publishable key from one account paired with a
    // checkout client for another is the same divergence as the catalog one
    // below, one step earlier.
    const publishableKey = await getStripePublishableKey(await getVerifiedStripeMode());
    res.json({ publishableKey });
  } catch {
    res.json({ publishableKey: null });
  }
});

// GET /stripe/plans — list all active products+prices from Stripe (synced to local DB)
// Any product a registered user pays for qualifies them for Legendary membership.
router.get("/stripe/plans", async (_req: Request, res: Response) => {
  try {
    // NOT the 60-second cached read. After a toggle handled by another instance
    // that would hand a customer prices from the old account, which they would
    // then submit to a checkout client built for the new one — where Stripe
    // rejects the price as missing. Catalog and client resolve the mode from one
    // bounded, authoritative source.
    const live = await getVerifiedStripeMode();
    const products = await stripeStorage.listProductsWithPrices(live);
    res.json({ plans: products });
  } catch {
    res.json({ plans: [] });
  }
});

/**
 * The ONE subscription the panel describes AND its controls act on.
 *
 * Shared deliberately. When only the GET path used this selection, cancel,
 * reactivate, switch-preview and switch-plan each independently took the first
 * entry of `subscriptions.list({ status: "active" })` — so if newer
 * subscription B was disputed or on a non-membership price while older A was
 * the qualifying source, the panel described A and every button mutated B. A
 * user could be told their subscription was cancelled while A kept billing.
 *
 * `qualifies` is returned rather than folded in, because the two consumers want
 * different things from a non-qualifying result: the panel still renders the
 * newest row so a fully-cancelled user sees their history instead of an empty
 * card, while a mutation must refuse — cancelling an already-cancelled
 * subscription is not a request anyone made.
 */
async function selectMembershipSubscription(userId: string): Promise<{
  hasLifetime: boolean;
  source: typeof membershipEntitlementsTable.$inferSelect | null;
  qualifies: boolean;
}> {
  // ONE snapshot, and REPEATABLE READ is what makes that true. Qualification
  // and the row that gets returned must come from the same read: a webhook
  // cancelling or disputing B between the two statements leaves B in
  // `qualifyingIds` from the first while the second returns its new
  // non-qualifying state — selecting B over the older qualifying A and
  // recreating exactly the mismatch this selection exists to prevent.
  //
  // A bare transaction does NOT prevent that. Under the pool's default READ
  // COMMITTED isolation every statement takes a fresh snapshot, so grouping the
  // two reads changes only their atomicity on write, which this read path has
  // none of. The isolation level is the fix; the transaction alone was the
  // appearance of one. Safe to raise because this is a pure read: a
  // serialization failure has nothing to undo and no write to retry.
  //
  // "Does a lifetime row exist" is likewise the wrong question under a model
  // that deliberately RETAINS refunded and dispute-revoked rows. Ask whether one
  // currently QUALIFIES — `loadSourceSnapshots` resolves the dispute hold as a
  // query, which is what makes qualification here mean the same thing it means
  // in the derivation.
  const { hasLifetime, subscriptionSnapshots, appSubRows } = await db.transaction(async (tx) => {
    const snapshots = await loadSourceSnapshots(tx, userId);
    const rows = await tx.select().from(membershipEntitlementsTable)
      .where(and(
        eq(membershipEntitlementsTable.userId, userId),
        eq(membershipEntitlementsTable.sourceType, "stripe_subscription"),
      ))
      .orderBy(desc(membershipEntitlementsTable.createdAt));
    return {
      hasLifetime: snapshots.some(
        (snapshot) =>
          (snapshot.sourceType === "stripe_lifetime_payment" ||
            snapshot.sourceType === "admin_grant") &&
          qualifySource(snapshot, new Date()).qualifies,
      ),
      subscriptionSnapshots: snapshots.filter(
        (snapshot) => snapshot.sourceType === "stripe_subscription",
      ),
      appSubRows: rows,
    };
  }, { isolationLevel: "repeatable read" });

  // The newest source that still GRANTS access, not simply the newest row. The
  // model supports more than one subscription source, and picking by recency
  // alone returns a cancelled subscription B while access rests on an older
  // active A.
  const now = new Date();
  const qualifyingIds = new Set(
    subscriptionSnapshots
      .filter((snapshot) => qualifySource(snapshot, now).qualifies)
      .map((snapshot) => snapshot.id),
  );
  const qualifying = appSubRows.find((row) => qualifyingIds.has(row.id)) ?? null;
  return {
    hasLifetime,
    source: qualifying ?? appSubRows[0] ?? null,
    qualifies: qualifying !== null,
  };
}

// GET /stripe/subscription — current user's subscription + membership state
router.get("/stripe/subscription", async (req: Request, res: Response) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  try {
    const userId = req.user.id;
    // authMiddleware already loaded the canonical user row, so prefer
    // req.user.membershipTier over re-querying the DB here.
    const tier = req.user.membershipTier ?? "unregistered";
    const { hasLifetime, source, qualifies } = await selectMembershipSubscription(userId);

    // The shape GET /stripe/subscription has always returned, rebuilt from the
    // entitlement source so the client contract is unchanged.
    const appSub = source
      ? {
          id: source.id,
          userId: source.userId,
          stripeSubscriptionId: source.providerRef,
          plan: source.plan,
          status: source.lifecycleStatus,
          currentPeriodEnd: source.currentPeriodEnd,
          cancelAtPeriodEnd: source.cancelAtPeriodEnd ?? false,
          createdAt: source.createdAt,
          updatedAt: source.updatedAt,
        }
      : null;

    // Also fetch the live subscription from Stripe-synced data for renewal dates
    // BY ID, so both halves of this response describe the same subscription.
    const stripeSub = appSub?.stripeSubscriptionId
      ? await stripeStorage.getSubscriptionForUser(userId, appSub.stripeSubscriptionId)
      : null;

    // The monthly redo (Phase 17 plan 2, C7): whether this membership month's is still to use, and when the next arrives.
    const redo = tier === "legendary" ? await redoAllowance(userId) : null;

    res.json({
      subscription: stripeSub,
      appSubscription: appSub,
      membershipTier: tier,
      isLifetime: hasLifetime,
      // Whether `appSubscription` is a subscription that still grants access, or
      // only the newest retained record kept for display (Issue #1870). The card
      // offers a lifetime member the subscription's controls only when it is the
      // former: beside a lifetime, the tier cannot tell an ended subscription
      // from a live one. From the same snapshot as `isLifetime`.
      subscriptionQualifies: qualifies,
      redo: redo?.legendary ? { available: redo.available, nextAt: redo.nextAt?.toISOString() ?? null } : null,
    });
  } catch (err) {
    const { logger } = await import("../lib/logger");
    logger.error({ err }, "GET /stripe/subscription DB error");
    res.status(503).json({ error: "Service unavailable — could not load subscription data" });
  }
});

/**
 * The Stripe customer a checkout is created for: the account's own, re-created
 * when Stripe no longer has it, bound conditionally so two racing first
 * checkouts end on one customer. Shared by the membership and credit-pack
 * checkouts (launch Phase 7, increment 4).
 */
async function checkoutCustomerFor(
  stripe: Awaited<ReturnType<typeof getUncachableStripeClient>>,
  user: NonNullable<Awaited<ReturnType<typeof stripeStorage.getUserById>>>,
): Promise<string> {
  let customerId = user.stripeCustomerId ?? undefined;
  if (customerId) {
    // Verify the saved customer still exists in Stripe. It may have been
    // deleted, or the Stripe account / API keys may have been rotated since
    // the ID was stored. If it's gone, fall through to create a fresh one.
    let stale = false;
    try {
      const existing = await stripe.customers.retrieve(customerId);
      if ((existing as { deleted?: boolean }).deleted) stale = true;
    } catch (e) {
      if ((e as { code?: string }).code === "resource_missing") {
        stale = true;
      } else {
        throw e;
      }
    }
    if (stale) {
      // CLEAR THE COLUMN, not just the local variable.
      //
      // The conditional bind below only fires on a NULL column, so leaving a
      // known-dead id stored meant the bind necessarily lost, the adopt-the-
      // winner re-read handed back that same dead id, and session creation
      // failed — turning a path that used to recover on its own into a hard
      // error. Compare-and-swap on the exact stale value so this cannot stomp
      // a good id another request bound in the meantime.
      await stripeStorage.clearStripeCustomerIfMatches(user.id, customerId);
      logger.info(
        { userId: user.id, staleCustomerId: customerId },
        "the saved Stripe customer is gone from this account — clearing it and creating a fresh one",
      );
      customerId = undefined;
    }
  }
  if (!customerId) {
    const customer = await stripe.customers.create({
      email: user.email ?? undefined,
      metadata: { [STRIPE_APP_TAG.key]: STRIPE_APP_TAG.value, userId: user.id },
    });
    // Bind CONDITIONALLY, and settle the race before any session exists.
    //
    // The unconditional setter is last-writer-wins: two racing first
    // checkouts each created a customer and the user ended up pointing at
    // only one of them. A paid session on the other belongs to nobody — its
    // verification resolves no user, `user_unresolvable` is permanent, and the
    // purchase is silently lost. So the loser adopts the winner's customer
    // here, while the customer it created is still session-free and therefore
    // harmless to abandon.
    if (await stripeStorage.bindStripeCustomerIfUnset(user.id, customer.id)) {
      customerId = customer.id;
    } else {
      const rebound = await stripeStorage.getUserById(user.id);
      customerId = rebound?.stripeCustomerId ?? customer.id;
      logger.info(
        { userId: user.id, abandonedCustomerId: customer.id, customerId },
        "another checkout bound this user's Stripe customer first — using theirs",
      );
    }
  }
  return customerId!;
}

/**
 * The opening every purchase start shares, in this order: the Stripe client and
 * its mode from one strict read, the buyer's row, then the tester gate (Issue
 * #1604) — before anything that talks to Stripe or writes a row, so a refused
 * buyer leaves no customer, ledger row or session, and the gate and the session
 * can never disagree about the mode. Null means the response is already sent.
 */
async function openPurchase(req: Request, res: Response): Promise<{
  stripe: StripeApi;
  user: NonNullable<Awaited<ReturnType<typeof stripeStorage.getUserById>>>;
} | null> {
  const { client: stripe, liveMode } = await getVerifiedStripeClient();
  const user = await stripeStorage.getUserById(req.user!.id);
  if (!user) { res.status(404).json({ error: "User not found" }); return null; }
  if (!mayStartPurchase({ liveMode, user })) { res.status(403).json(TEST_PURCHASE_REFUSAL_BODY); return null; }
  return { stripe, user };
}

/**
 * Which purchase start sells a price, by the same rules the two starts apply
 * (a membership by its product tag and a recurring active price; a pack by an
 * active one-time price with a positive amount and a credit-pack product), or
 * null when neither sells it. The starts still apply their own checks.
 */
async function kindOfPrice(stripe: StripeApi, price: Stripe.Price): Promise<PurchaseKind | null> {
  const product = typeof price.product === "object" && !("deleted" in price.product && price.product.deleted) ? price.product as Stripe.Product : null;
  const isMembership = await priceGrantsMembership(price, { retrieveProduct: async (id) => product?.id === id ? product : stripe.products.retrieve(id) });
  if (isMembership) return membershipCheckoutRefusal(price) ? null : "membership";
  const sellable = price.active && price.type === "one_time" && (price.unit_amount ?? 0) > 0;
  return sellable && product && packCreditsOf(product, { isMembership }) !== null ? "pack" : null;
}

/** What a purchase start answers when the attempt already has a session that is not an open form. No client secret. */
type AttemptAnswer = { state: Exclude<AttemptState, "none" | "open">; kind?: PurchaseKind; sessionId?: string };

/**
 * The session this attempt already opened, resolved BEFORE the permissions
 * that could refuse a recovery (PLAN_OWN_CHECKOUT_PAGE.md, Phase 2): a
 * completed, processing or expired attempt is answered as it stands, so a
 * purchase's own new subscription never blocks its confirmation. An open
 * form is handed back to the caller, which still applies every purchase
 * permission before giving out its secret. A hosted session still open from
 * before the checkout page existed is closed first, so one attempt never has
 * two ways to pay. Null: the attempt has no session yet.
 */
async function priorAttempt(stripe: StripeApi, userId: string, priceId: string, requestKey: string): Promise<
  { answer: AttemptAnswer } | { open: Stripe.Checkout.Session } | null
> {
  const sessionId = await ledgerSessionId(userId, priceId, requestKey);
  if (!sessionId) return null;
  const read = await readAttemptSession(stripe, sessionId);
  if (read.state === "open" && read.session) {
    if (read.session.ui_mode === "form" && read.session.client_secret) return { open: read.session };
    try {
      const closed = await stripe.checkout.sessions.expire(sessionId);
      return { answer: answerOf({ state: stateOfSession(closed), session: closed }, sessionId, { openIsUnknown: true }) as AttemptAnswer };
    } catch (err) {
      // It may have just been paid; the page reads the attempt again.
      logger.warn({ err, userId, sessionId }, "checkout: a hosted session still open could not be closed");
      return { answer: { state: "unknown", kind: kindOfSession(read.session) } };
    }
  }
  return { answer: answerOf(read, sessionId, { openIsUnknown: true }) as AttemptAnswer };
}

/**
 * The answer that hands out an open form: its client secret, to the signed-in
 * owner only, in a no-store response (app.ts), never logged and never stored
 * (the ledger keeps the session id, and a resume re-reads the secret from Stripe).
 */
function formAnswer(session: Stripe.Checkout.Session, price: Stripe.Price, reused = false) {
  return {
    state: "open" as const,
    clientSecret: session.client_secret,
    sessionId: session.id,
    summary: summaryOf(session, price),
    ...(reused ? { reused: true } : {}),
  };
}

// POST /stripe/checkout — create a Stripe Checkout session
router.post("/stripe/checkout", async (req: Request, res: Response) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }

  const { priceId, clientRequestId } = req.body as { priceId?: string; clientRequestId?: string };
  if (!priceId) { res.status(400).json({ error: "priceId required" }); return; }

  try {
    const opened = await openPurchase(req, res);
    if (!opened) return;
    const { stripe, user } = opened;

    // Validate + resolve price — confirm it exists and is active in Stripe.
    // Expand the product so we can read its membership tag without a 2nd call.
    const priceObj = await stripe.prices.retrieve(priceId, { expand: ["product"] });
    const refusal = membershipCheckoutRefusal(priceObj);
    if (refusal) {
      res.status(400).json({ error: refusal });
      return;
    }

    // Positive membership allowlist (source of truth: the product's
    // `overhype_membership=true` tag). Only membership prices may be checked
    // out here — this endpoint exists solely to purchase Legendary. Reject any
    // other active price (render credits, merch, a cheaper SKU, a $0 price)
    // BEFORE creating the Checkout Session or writing the ledger, so a
    // non-membership purchase can never mint Legendary via price tampering.
    // (Future non-membership purchases get their own flow; the grant layer in
    // membershipGrant/webhookHandlers stays the authoritative gate regardless.)
    const isMembershipPrice = await priceGrantsMembership(priceObj, {
      retrieveProduct: (id) => stripe.products.retrieve(id),
    });
    if (!isMembershipPrice) {
      res.status(400).json({ error: "Invalid price: not a membership plan" });
      return;
    }
    // The sale gate (Phase 17, Plan 2, B4): only an approved offer, exactly as defined, is sold.
    if (!offerOnSale(priceObj, ["monthly", "annual"])) { res.status(409).json(OFFER_UPDATING); return; }
    const base = getSiteBaseUrl();
    const requestKey = resolveCheckoutRequestKey({
      userId: user.id,
      priceId,
      clientRequestId,
    });
    const attemptId = attemptIdOf(clientRequestId);

    const prior = await priorAttempt(stripe, user.id, priceId, requestKey);
    if (prior && "answer" in prior) { res.json(prior.answer); return; }

    // Only once the price is known to be sellable: a refused request leaves no customer behind.
    const customerId = await checkoutCustomerFor(stripe, user);

    // A second membership while one can still bill is refused (launch Phase 10,
    // section D) — whenever a payable form is handed out, a resumed one as much
    // as a new one (PLAN_OWN_CHECKOUT_PAGE.md, Phase 2). Stripe is asked now,
    // never our rows or the tier: a purchase minutes old may not be recorded
    // yet, and a lifetime or admin-granted member with no subscription may
    // still subscribe. A read that fails throws and the checkout fails; it
    // never proceeds unchecked.
    if (await holdsBillableMembershipSubscription(stripe, customerId)) {
      // The code is the contract: the client shows "You already have a membership" with Manage billing.
      res.status(409).json({ error: "You already have a membership.", code: "membership_already_active" });
      return;
    }

    if (prior) { res.json(formAnswer(prior.open, priceObj, true)); return; }

    const session = await stripe.checkout.sessions.create({
      customer: customerId,
      // Stripe's embedded form on our own checkout page (PLAN_OWN_CHECKOUT_PAGE.md, Phase 2).
      ui_mode: "form",
      // Card only. At the pinned Dahlia version this is the parameter; Endive
      // replaces it with `allowed_payment_method_types`. Link's "save my
      // information" stays on inside the card form (David, 2026-12-15).
      payment_method_types: ["card"],
      line_items: [{ price: priceId, quantity: 1 }],
      // The catalogue's currency, named, and Adaptive Pricing off (it defaults to the dashboard
      // setting, on in every account): an offer is charged in the currency it is approved in (B4).
      currency: CATALOGUE_CURRENCY,
      adaptive_pricing: { enabled: false },
      mode: "subscription",
      // Pass userId so the webhook handler can link the purchase to the user even
      // if the Stripe customer lookup fails for any reason (safety net). Every object
      // carries the app tag too: the excluded-classes inventory counts only this
      // app's objects as obligations. The credit snapshot is frozen here as well,
      // so the checkout page's summary reads what was sold, not today's product.
      metadata: { [STRIPE_APP_TAG.key]: STRIPE_APP_TAG.value, userId: user.id, ...membershipSnapshotFor(priceObj) },
      // The credits this price grants per period, frozen at checkout (launch
      // Phase 7, plan §5): a later edit of the product's metadata changes future
      // sign-ups only (lib/credits/membership.ts).
      subscription_data: {
        metadata: { [STRIPE_APP_TAG.key]: STRIPE_APP_TAG.value, userId: user.id, ...membershipSnapshotFor(priceObj) },
        // Since Clover, Checkout defaults a new subscription to flexible billing,
        // which changes how prorations and renewals are calculated. Memberships
        // bill as they always have (PLAN_OWN_CHECKOUT_PAGE.md, Phase 1).
        billing_mode: { type: "classic" },
      },
      // Only a payment that needs a bank's own page leaves ours; it comes back
      // to the checkout page on the same attempt, which re-reads it.
      return_url: attemptId ? checkoutReturnUrl(base, priceId, attemptId) : `${base}/pricing`,
    }, {
      // Its own key space: a hosted session made under the same request key
      // before the checkout page had different parameters.
      idempotencyKey: `form:${requestKey}`,
    });

    if (session.id) {
      await db.insert(stripeCheckoutRequestLedgerTable).values({
        userId: user.id,
        priceId,
        requestKey,
        sessionId: session.id,
      }).onConflictDoNothing();
    }

    res.json(formAnswer(session, priceObj));
  } catch (err) {
    paymentErrorResponse({
      req,
      res,
      err,
      clientMessage: "Unable to start checkout. Please try again.",
      logMessage: "POST /stripe/checkout error",
      extra: { userId: req.user.id, priceId },
    });
  }
});

// GET /stripe/payment-history — current user's payment history
router.get("/stripe/payment-history", async (req: Request, res: Response) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  try {
    const history = await stripeStorage.getPaymentHistory(req.user.id);
    res.json({ history });
  } catch {
    res.json({ history: [] });
  }
});

// GET /stripe/invoice/:invoiceId/receipt — redirect to the customer-facing hosted
// invoice page (no Stripe login required). Verifies the invoice belongs to the
// authenticated user before redirecting, to prevent information disclosure.
router.get("/stripe/invoice/:invoiceId/receipt", async (req: Request, res: Response) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  const { invoiceId } = req.params;
  if (typeof invoiceId !== "string" || !invoiceId.startsWith("in_")) {
    res.status(400).json({ error: "Invalid invoice ID" });
    return;
  }
  try {
    const stripe = await getUncachableStripeClient();
    const result = await handleReceiptRequest(req.user.id, invoiceId, {
      getUserById: (id) => stripeStorage.getUserById(id),
      retrieveInvoice: (id) => stripe.invoices.retrieve(id),
    });
    if (result.type === "redirect") {
      res.redirect(302, result.url);
    } else {
      res.status(result.status).json({ error: result.message });
    }
  } catch (err) {
    paymentErrorResponse({
      req,
      res,
      err,
      clientMessage: "Unable to retrieve receipt. Please try again.",
      // The one route whose purpose is evidence of a charge that ALREADY
      // happened, so the shared default's "No charge was made" is false here.
      unverifiedClientMessage: STRIPE_UNVERIFIED_RECEIPT_MESSAGE,
      logMessage: "GET /stripe/invoice/:invoiceId/receipt error",
      extra: { userId: req.user.id, invoiceId },
    });
  }
});

// GET /stripe/membership — current user's membership tier
router.get("/stripe/membership", async (req: Request, res: Response) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  // authMiddleware already loaded the canonical user row, so prefer
  // req.user.membershipTier over re-querying the DB here.
  const tier = req.user.membershipTier ?? "unregistered";
  res.json({ tier });
});

// GET /stripe/access-revocation-notice — informational notice shown to users
// who were involuntarily downgraded to 'registered' due to a refund or
// dispute. Returns { notice: null } when no notice should be shown.
// The payload intentionally omits all sensitive Stripe data (IDs, amounts).
router.get("/stripe/access-revocation-notice", async (req: Request, res: Response) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  try {
    const notice = await stripeStorage.getAccessRevocationNotice(req.user.id);
    res.json({ notice });
  } catch (err) {
    logger.error({ err, userId: req.user.id }, "GET /stripe/access-revocation-notice error");
    res.json({ notice: null });
  }
});

// POST /stripe/credit-pack/checkout — a one-time credit pack (launch Phase 7,
// increment 4; plan PLAN_PHASE7_IMAGE_OFFERING.md §4). Its own route and its
// own allowlist: only a product tagged as a credit pack, never a membership
// product, and the membership checkout above still refuses every non-membership
// price. The pack's terms (its credits and price) are frozen into the session's
// metadata here, by the server, and the grant is checked against them, so a
// later edit to the product changes future sales only.
router.post("/stripe/credit-pack/checkout", async (req: Request, res: Response) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  const { priceId, clientRequestId } = req.body as { priceId?: string; clientRequestId?: string };
  if (!priceId || typeof priceId !== "string") { res.status(400).json({ error: "priceId required" }); return; }

  try {
    const opened = await openPurchase(req, res);
    if (!opened) return;
    const { stripe, user } = opened;

    const priceObj = await stripe.prices.retrieve(priceId, { expand: ["product"] });
    if (!priceObj.active || priceObj.type !== "one_time" || priceObj.unit_amount == null || priceObj.unit_amount <= 0) {
      res.status(400).json({ error: "Invalid price: not a Hypium pack" });
      return;
    }
    const product = typeof priceObj.product === "string" ? await stripe.products.retrieve(priceObj.product) : priceObj.product;
    const isMembership = await priceGrantsMembership(priceObj, { retrieveProduct: (id) => stripe.products.retrieve(id) });
    const credits = "deleted" in product && product.deleted ? null : packCreditsOf(product as Stripe.Product, { isMembership });
    if (credits == null) { res.status(400).json({ error: "Invalid price: not a Hypium pack" }); return; }
    // The sale gate (Phase 17, Plan 2, B4): only the approved pack, exactly as defined, is sold.
    if (!offerOnSale(priceObj, ["pack"], product)) { res.status(409).json(OFFER_UPDATING); return; }

    const base = getSiteBaseUrl();
    const requestKey = resolveCheckoutRequestKey({ userId: user.id, priceId, clientRequestId });
    const attemptId = attemptIdOf(clientRequestId);
    const prior = await priorAttempt(stripe, user.id, priceId, requestKey);
    if (prior) { res.json("answer" in prior ? prior.answer : formAnswer(prior.open, priceObj, true)); return; }

    const customerId = await checkoutCustomerFor(stripe, user);
    const terms = {
      [STRIPE_APP_TAG.key]: STRIPE_APP_TAG.value,
      userId: user.id,
      [PACK_SESSION_KEYS.pack]: "true",
      [PACK_SESSION_KEYS.credits]: String(credits),
      [PACK_SESSION_KEYS.price]: priceObj.id,
      [PACK_SESSION_KEYS.amount]: String(priceObj.unit_amount),
      [PACK_SESSION_KEYS.currency]: CATALOGUE_CURRENCY,
      [PACK_SESSION_KEYS.maxQuantity]: String(PACK_QUANTITY.maximum),
    };
    const session = await stripe.checkout.sessions.create({
      customer: customerId,
      // Stripe's embedded form on our own checkout page (PLAN_OWN_CHECKOUT_PAGE.md, Phase 2); card only at Dahlia, Link's "save my information" on.
      ui_mode: "form",
      payment_method_types: ["card"],
      // 1 to 99 packs in one payment (B6): the buyer changes the quantity on our page through Stripe.js,
      // Stripe holds it to this range, and the grant checks the paid line against the frozen range.
      line_items: [{ price: priceId, quantity: 1, adjustable_quantity: { enabled: true, ...PACK_QUANTITY } }],
      currency: CATALOGUE_CURRENCY,
      adaptive_pricing: { enabled: false },
      mode: "payment",
      metadata: terms,
      payment_intent_data: { metadata: terms },
      return_url: attemptId ? checkoutReturnUrl(base, priceId, attemptId) : `${base}/pricing`,
    }, { idempotencyKey: `pack:form:${requestKey}` });

    if (session.id) {
      await db.insert(stripeCheckoutRequestLedgerTable).values({ userId: user.id, priceId, requestKey, sessionId: session.id }).onConflictDoNothing();
    }
    res.json(formAnswer(session, priceObj));
  } catch (err) {
    paymentErrorResponse({
      req, res, err,
      clientMessage: "Unable to start checkout. Please try again.",
      logMessage: "POST /stripe/credit-pack/checkout error",
      extra: { userId: req.user.id, priceId },
    });
  }
});

// GET /stripe/checkout/attempt?price=&attempt= — where one purchase attempt on
// the checkout page stands (PLAN_OWN_CHECKOUT_PAGE.md, Phase 2). Reading it is
// separate from permission to buy: it creates nothing, hands out no client
// secret, and is answered for its signed-in owner through every purchase gate,
// so a paid attempt can always be found and confirmed. `kind` tells the page
// which purchase start the price belongs to; the server decides it.
router.get("/stripe/checkout/attempt", async (req: Request, res: Response) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  const priceId = typeof req.query.price === "string" ? req.query.price.trim() : "";
  const attemptId = attemptIdOf(req.query.attempt);
  if (!/^price_[A-Za-z0-9_]+$/.test(priceId) || !attemptId) {
    res.status(400).json({ error: "A price and an attempt are required" });
    return;
  }

  try {
    const requestKey = resolveCheckoutRequestKey({ userId: req.user.id, priceId, clientRequestId: attemptId });
    const sessionId = await ledgerSessionId(req.user.id, priceId, requestKey);
    if (sessionId) {
      let stripe: StripeApi;
      try {
        stripe = (await getVerifiedStripeClient()).client;
      } catch (err) {
        // A session exists, so a payment may have been made: its outcome is unknown, never "none".
        logger.warn({ err, userId: req.user.id, sessionId }, "checkout attempt: Stripe could not be reached to read it");
        res.json({ state: "unknown" });
        return;
      }
      const read = await readAttemptSession(stripe, sessionId);
      const hypium = await membershipHypium(req.user.id, read.session);
      res.json({ ...answerOf(read, sessionId), ...(hypium ? { hypium } : {}) });
      return;
    }

    const { client: stripe } = await getVerifiedStripeClient();
    const price = await stripe.prices.retrieve(priceId, { expand: ["product"] });
    const kind = await kindOfPrice(stripe, price);
    if (!kind) { res.status(400).json({ error: "Invalid price: not on sale" }); return; }
    // The page learns before it starts that the offer is not on sale as approved (B4).
    if (!offerOnSale(price, kind === "pack" ? ["pack"] : ["monthly", "annual"])) { res.status(409).json(OFFER_UPDATING); return; }
    res.json({ state: "none", kind });
  } catch (err) {
    paymentErrorResponse({
      req,
      res,
      err,
      clientMessage: "Unable to load checkout. Please try again.",
      logMessage: "GET /stripe/checkout/attempt error",
      extra: { userId: req.user.id, priceId },
    });
  }
});

// POST /stripe/checkout/confirm — synchronously verify a completed checkout session and
// immediately grant Legendary without waiting for the webhook. Called by the success page
// with the session_id Stripe injects into {CHECKOUT_SESSION_ID} in the success_url.
//
// The webhook remains the source of truth for renewals, cancellations, and refunds.
// This endpoint handles only the initial grant so the UX is instant (~500ms) instead
// of waiting up to 30 seconds for the webhook to arrive.

/**
 * What the app may celebrate (docs/plans/PLAN_PURCHASE_CELEBRATION.md): a membership this very session paid for, whose
 * own subscription is what is active, with the terms frozen when it was sold. A refresh that applied proves neither, and
 * an account can be Legendary for another reason. The confirmation stands whatever this read does.
 */
async function membershipToCelebrate(stripe: StripeApi, session: Stripe.Checkout.Session, subscriptionId: string): Promise<{ kind: "membership"; sessionId: string; hy: number; period: "month" | "year" } | null> {
  const terms = membershipTermsOf(session.metadata);
  if (!terms || session.payment_status !== "paid") return null;
  try {
    const subscription = await stripe.subscriptions.retrieve(subscriptionId);
    return subscription.status === "active" ? { kind: "membership", sessionId: session.id, ...terms } : null;
  } catch (err) {
    logger.warn({ err, sessionId: session.id }, "checkout/confirm: nothing to celebrate, the subscription could not be read");
    return null;
  }
}

const confirmBodySchema = z.object({
  sessionId: z.string().min(1).refine((s) => s.startsWith("cs_"), {
    message: "sessionId must start with cs_",
  }),
});

router.post("/stripe/checkout/confirm", async (req: Request, res: Response) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }

  const parsed = confirmBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid sessionId" });
    return;
  }
  const { sessionId } = parsed.data;

  try {
    const [stripe, user] = await Promise.all([
      getUncachableStripeClient(),
      stripeStorage.getUserById(req.user.id),
    ]);
    if (!user) { res.status(404).json({ error: "User not found" }); return; }

    // The same trust boundary the webhook uses, with `expectedUserId` bound to
    // the caller: the acceptance case is that a valid session belonging to
    // ANOTHER customer cannot be applied to the requesting user, and binding it
    // here is what makes the ownership check a property of the verifier rather
    // than a separate guard this route has to remember.
    const session = await stripe.checkout.sessions.retrieve(sessionId);

    if (session.mode === "subscription") {
      const subscriptionId =
        typeof session.subscription === "string" ? session.subscription : session.subscription?.id;
      if (!subscriptionId) {
        res.status(400).json({ error: "Checkout session has no subscription" });
        return;
      }
      const applied = await refreshSubscriptionSource(stripe, subscriptionId, {
        // The hint must come from the SESSION's own metadata (set by our backend
        // at checkout creation — see POST /stripe/checkout), never from the
        // caller's identity. Hinting with req.user.id would let bindUser link an
        // unbound customer to whichever authenticated caller happens to submit
        // this session id, and then trivially pass expectedUserId because it had
        // just linked the customer to that same id moments before.
        ...(session.metadata?.userId ? { linkHintUserId: session.metadata.userId } : {}),
        expectedUserId: req.user.id,
        // subscription_activated is now recorded unconditionally by applySubscription
        // itself when the source is newly created — passing it here too would
        // double-write the history fact.
      });
      if (!applied.applied) {
        logger.warn({ userId: req.user.id, sessionId, reason: applied.reason }, "checkout/confirm did not apply");
        res.status(applied.reason === "user_mismatch" ? 403 : 400).json({
          error: applied.reason === "user_mismatch"
            ? "This checkout session belongs to a different account"
            : "Checkout could not be confirmed yet — it will apply automatically once Stripe confirms payment",
        });
        return;
      }
      const membership = await getEffectiveMembership(req.user.id);
      const celebrate = membership?.tier === "legendary" ? await membershipToCelebrate(stripe, session, subscriptionId) : null;
      res.json({ source: "subscription", result: "granted", tier: membership?.tier ?? null, ...(celebrate ? { celebrate } : {}) });
      return;
    }

    if (isPackSession(session)) {
      // A credit pack (launch Phase 7, increment 4): the same grant the webhook
      // makes, which its ref makes happen once whichever arrives first.
      const pack = await preparePackGrant(stripe, sessionId, { expectedUserId: req.user.id });
      if (pack.kind === "noop") {
        logger.warn({ userId: req.user.id, sessionId, reason: pack.reason }, "checkout/confirm (credit pack) did not apply");
        res.status(pack.reason === "user_mismatch" ? 403 : 400).json({
          error: pack.reason === "user_mismatch"
            ? "This checkout session belongs to a different account"
            : "Checkout could not be confirmed yet — your Hypium will arrive automatically once Stripe confirms payment",
        });
        return;
      }
      try {
        const applied = await runBoundedApply((tx) => applyPack(tx, pack));
        // `added` is this purchase's Hy, as verified from what was paid — true on a replay and beside any
        // earlier balance (B6); `credits` is the balance after it.
        res.json({
          source: "credit_pack", result: applied.granted ? "granted" : "already_recorded",
          added: pack.grant?.credits ?? null, credits: await creditBalance(req.user.id),
          ...(pack.grant ? { celebrate: { kind: "pack", sessionId, hy: pack.grant.credits } } : {}),
        });
      } finally {
        await releasePackPrepared(pack);
      }
      return;
    }

    const prepared = await prepareOneTimeCheckout(stripe, sessionId, { expectedUserId: req.user.id });
    if (prepared.kind === "noop") {
      logger.warn({ userId: req.user.id, sessionId, reason: prepared.reason }, "checkout/confirm did not apply");
      res.status(prepared.reason === "user_mismatch" ? 403 : 400).json({
        error: prepared.reason === "user_mismatch"
          ? "This checkout session belongs to a different account"
          : "Checkout could not be confirmed yet — it will apply automatically once Stripe confirms payment",
      });
      return;
    }

    try {
      const applied = await runBoundedApply((tx) => applyPrepared(tx, prepared));
      await runNotifications(applied.notifications);
      logger.info(
        { userId: req.user.id, sessionId, applied: applied.applied },
        "checkout/confirm applied through the trust boundary",
      );
      const membership = await getEffectiveMembership(req.user.id);
      res.json({
        source: "lifetime",
        result: applied.applied ? "granted" : "already_recorded",
        tier: membership?.tier ?? null,
      });
    } finally {
      await releasePrepared(prepared);
    }

  } catch (err) {
    paymentErrorResponse({
      req,
      res,
      err,
      clientMessage: "Unable to confirm checkout. Please try again or contact support.",
      // The card may already have been charged by the time this route can fail
      // — Stripe has already redirected the customer back from a completed
      // session. So a guard refusal here must not repeat the default's "No
      // charge was made", which would read as an instruction to buy again.
      unverifiedClientMessage: STRIPE_UNVERIFIED_CONFIRM_MESSAGE,
      logMessage: "POST /stripe/checkout/confirm error",
      extra: { sessionId, userId: req.user.id },
    });
  }
});

// POST /stripe/portal — create a Stripe Customer Portal session
router.post("/stripe/portal", async (req: Request, res: Response) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }

  try {
    const user = await stripeStorage.getUserById(req.user.id);
    if (!user?.stripeCustomerId) {
      res.status(400).json({ error: "No billing account found" });
      return;
    }

    const stripe = await getUncachableStripeClient();
    const base = getSiteBaseUrl();
    const session = await stripe.billingPortal.sessions.create({
      customer: user.stripeCustomerId,
      // Back at Profile's Membership section, where the panel re-reads the subscription.
      return_url: `${base}/profile?from_portal=1#membership`,
    });

    res.json({ url: session.url });
  } catch (err) {
    paymentErrorResponse({
      req,
      res,
      err,
      clientMessage: "Unable to open billing portal. Please try again.",
      logMessage: "POST /stripe/portal error",
      extra: { userId: req.user.id },
    });
  }
});

/**
 * What a mutation route is allowed to act on.
 *
 * `target_changed` is a first-class outcome, not an error dressed up as one.
 * When the displayed subscription turns out to be stale, this helper repairs the
 * local source — and the correct target afterwards may be a DIFFERENT
 * subscription. Silently mutating that one would mean a single click aimed at B
 * cancels A, which the user never saw and never asked for. So the route stops
 * and tells the client to refetch.
 */
type MutationTarget =
  /** `hasLifetime` is from the same selection as the target (Issue #1870), so the two never disagree. */
  | { kind: "subscription"; subscription: Stripe.Subscription; hasLifetime: boolean }
  | { kind: "none"; hasLifetime: boolean }
  | { kind: "target_changed" }
  /** Stripe confirmed it does not have the subscription our record names (Issue #1820). */
  | { kind: "missing_at_provider" };

/** What a member is told when Stripe confirms it does not have their subscription (Issue #1820), exactly. */
export const MISSING_AT_PROVIDER_MESSAGE =
  "We couldn't find this subscription at our payment provider. Contact support and we'll sort it out.";

/**
 * The answer for a target a route cannot act on, or false when it can. Nothing
 * at Stripe or here has been changed when any of these is sent.
 */
function respondUnactionable(res: Response, target: MutationTarget): target is Exclude<MutationTarget, { kind: "subscription" }> {
  if (target.kind === "target_changed") { respondTargetChanged(res); return true; }
  if (target.kind === "missing_at_provider") {
    res.status(409).json({ error: MISSING_AT_PROVIDER_MESSAGE, code: "missing_at_provider" });
    return true;
  }
  if (target.kind === "none") { res.status(400).json({ error: "No active subscription found" }); return true; }
  return false;
}

/**
 * The Stripe subscription a mutation route may act on — the SAME one the panel
 * is describing.
 *
 * Retrieved by id from the server-side selection rather than taken as the first
 * entry of `subscriptions.list({ status: "active" })`. The list order is
 * Stripe's, not ours, so it could hand back a subscription the panel is not
 * showing; and `status: "active"` excludes a `past_due` subscription that still
 * qualifies during its grace window, which left a member in dunning unable to
 * cancel the thing they were being dunned for.
 *
 * The panel's fallback to the newest non-qualifying row is for DISPLAY only and
 * must never become a mutation target.
 */
async function getMutationTarget(stripe: StripeApi, userId: string): Promise<MutationTarget> {
  // The CALLER's client, not a fresh one. `stripe_live_mode` is operator-tunable
  // at runtime, so a second `getUncachableStripeClient()` here could resolve to
  // the other account mid-request: the target would be retrieved from one mode
  // and mutated through the other. One client per request means one mode
  // snapshot across selection, price validation, mutation and refresh.
  const selected = await selectMembershipSubscription(userId);
  if (!selected.qualifies || !selected.source?.providerRef) return { kind: "none", hasLifetime: selected.hasLifetime };

  const live = await retrieveSubscription(stripe, userId, selected.source.providerRef);
  if (live === "missing") return { kind: "missing_at_provider" };

  // The question is whether the LIVE subscription still qualifies — not whether
  // Stripe would technically accept an update on it.
  //
  // Those differ, and the difference is a money bug: `unpaid` and `paused` are
  // both mutable and both non-qualifying, so a locally-stale row that Stripe had
  // moved to one of them passed a mutability check and became the target while
  // an OLDER, actually-qualifying subscription kept billing. Asking the
  // qualification question means this gate and the derivation agree by
  // construction.
  if (QUALIFIABLE_SUBSCRIPTION_STATUSES.has(live.status)) return { kind: "subscription", subscription: live, hasLifetime: selected.hasLifetime };

  // Local state was stale. Repair it authoritatively, then reselect ONCE — one
  // retry, not a loop: if the second selection is also stale, something is
  // actively racing us and refusing beats spinning.
  logger.info(
    { userId, subscriptionId: live.id, status: live.status },
    "the selected subscription no longer qualifies at Stripe — refreshing the local source and reselecting",
  );
  await refreshSubscriptionSourceAfterMutation(stripe, live.id);

  const reselected = await selectMembershipSubscription(userId);
  if (!reselected.qualifies || !reselected.source?.providerRef) return { kind: "none", hasLifetime: reselected.hasLifetime };

  // A DIFFERENT subscription is now the right target — but it is not the one the
  // user was looking at when they clicked, so acting on it would be acting
  // without consent. The local source has been repaired, so the client's refetch
  // will show the truth and a second click means what it says.
  if (reselected.source.providerRef !== live.id) return { kind: "target_changed" };

  const fresh = await retrieveSubscription(stripe, userId, reselected.source.providerRef);
  if (fresh === "missing") return { kind: "missing_at_provider" };
  return QUALIFIABLE_SUBSCRIPTION_STATUSES.has(fresh.status)
    ? { kind: "subscription", subscription: fresh, hasLifetime: reselected.hasLifetime }
    : { kind: "none", hasLifetime: reselected.hasLifetime };
}

/** The 409 a route answers when its target moved out from under the click. */
function respondTargetChanged(res: Response): void {
  res.status(409).json({
    error:
      "Your subscription details have changed since this page loaded. " +
      "Refresh and try again — nothing was modified.",
    targetChanged: true,
    code: "target_changed",
  });
}

/**
 * The subscription, or "missing" when Stripe confirms it does not have it
 * (`resource_missing`). Any other failure is thrown to the route's payment
 * error handling, so a temporary outage reads as "try again" rather than as
 * "you have no subscription" (Issue #1820).
 */
async function retrieveSubscription(stripe: StripeApi, userId: string, subscriptionId: string): Promise<Stripe.Subscription | "missing"> {
  try {
    return await stripe.subscriptions.retrieve(subscriptionId);
  } catch (error) {
    if (!isStripeResourceMissing(error)) throw error;
    logger.warn(
      { err: error, userId, subscriptionId },
      "the qualifying subscription source is not at Stripe",
    );
    return "missing";
  }
}

/** The verb each mutation names in its refusal to a lifetime member with no subscription. */
type MutationVerb = "cancel" | "reactivate" | "switch";

/**
 * The subscription a mutation route acts on, checked against what the member
 * was shown (Issue #1870), or null once a refusal has been sent. Nothing at
 * Stripe has been changed when it returns null.
 *
 * `getMutationTarget` stays the authority: it selects the qualifying
 * subscription and re-checks it live. What the request adds is the identity the
 * card displayed when the member clicked (`subscriptionId`), and for a cancel
 * the lifetime assurance its dialog showed (`lifetimeAssured`). A background
 * read can change what the card shows between a preview and its confirmation,
 * and a concurrent second subscription or an admin's revoke can change what the
 * server selects; either way the click no longer means what the member read, so
 * the route answers `target_changed` and the card asks again. A request naming
 * no subscription is refused the same way: the card always names one.
 *
 * A lifetime member with no subscription to act on is refused with the lifetime
 * wording this route has always used for them. A lifetime source is no longer a
 * refusal by itself: such a member may manage a subscription they also hold.
 */
async function resolveRequestedTarget(
  res: Response,
  stripe: StripeApi,
  userId: string,
  verb: MutationVerb,
  requested: { subscriptionId: unknown; lifetimeAssured?: boolean | null },
): Promise<Stripe.Subscription | null> {
  const target = await getMutationTarget(stripe, userId);
  if (target.kind === "none" && target.hasLifetime) {
    res.status(400).json({ error: `Legendary for Life members do not have a recurring subscription to ${verb}` });
    return null;
  }
  if (respondUnactionable(res, target)) return null;
  const stale =
    requested.subscriptionId !== target.subscription.id ||
    (requested.lifetimeAssured !== undefined && requested.lifetimeAssured !== target.hasLifetime);
  if (stale) { respondTargetChanged(res); return null; }
  return target.subscription;
}

// POST /stripe/subscription/cancel — cancel subscription at period end
router.post("/stripe/subscription/cancel", async (req: Request, res: Response) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }

  try {
    const userId = req.user.id;
    const body = (req.body ?? {}) as { subscriptionId?: unknown; lifetimeAssured?: unknown };

    const stripe = await getUncachableStripeClient();
    // The subscription the PANEL is describing, not whichever entry Stripe's
    // list happens to return first — otherwise the button and the card can
    // disagree about which subscription they mean. A cancel also carries the
    // lifetime assurance its dialog showed, which must still be true: the
    // wording told a lifetime member their access continues.
    const sub = await resolveRequestedTarget(res, stripe, userId, "cancel", {
      subscriptionId: body.subscriptionId,
      // Required: a cancel naming no assurance (null) matches neither answer and is refused.
      lifetimeAssured: typeof body.lifetimeAssured === "boolean" ? body.lifetimeAssured : null,
    });
    if (!sub) return;

    const updated = await stripe.subscriptions.update(sub.id, { cancel_at_period_end: true });

    // Re-retrieve rather than write what we believe we just set. This route
    // completes its Stripe call BEFORE its local write, so a token minted after
    // the lock would order database application rather than provider state: a
    // stalled response could acquire the lock after a newer webhook stored
    // `canceled` and overwrite it with stale `active`. Going through the same
    // authoritative refresh the webhook uses removes the special case instead of
    // trying to order it.
    const localRefresh = await refreshSubscriptionSourceAfterMutation(stripe, sub.id);

    // The Stripe half of this response is authoritative either way; the flag
    // says only that our local entitlement row may lag until its webhook lands.
    res.json({ subscription: updated, ...(localRefresh.applied ? {} : { localStateStale: true }) });
  } catch (err) {
    paymentErrorResponse({
      req,
      res,
      err,
      clientMessage: "Unable to cancel subscription. Please try again.",
      logMessage: "POST /stripe/subscription/cancel error",
      extra: { userId: req.user.id },
    });
  }
});

// POST /stripe/subscription/reactivate — undo cancel_at_period_end
router.post("/stripe/subscription/reactivate", async (req: Request, res: Response) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }

  try {
    const userId = req.user.id;
    const body = (req.body ?? {}) as { subscriptionId?: unknown };

    const stripe = await getUncachableStripeClient();
    // The subscription the PANEL is describing (see the cancel route).
    const sub = await resolveRequestedTarget(res, stripe, userId, "reactivate", { subscriptionId: body.subscriptionId });
    if (!sub) return;

    if (!sub.cancel_at_period_end) {
      res.status(400).json({ error: "Subscription is not set to cancel" });
      return;
    }

    const updated = await stripe.subscriptions.update(sub.id, { cancel_at_period_end: false });

    // Re-retrieve rather than write what we believe we just set — see the cancel
    // route above for why a local write after a Stripe call cannot be ordered.
    const localRefresh = await refreshSubscriptionSourceAfterMutation(stripe, sub.id);

    // The Stripe half of this response is authoritative either way; the flag
    // says only that our local entitlement row may lag until its webhook lands.
    res.json({ subscription: updated, ...(localRefresh.applied ? {} : { localStateStale: true }) });
  } catch (err) {
    paymentErrorResponse({
      req,
      res,
      err,
      clientMessage: "Unable to reactivate subscription. Please try again.",
      logMessage: "POST /stripe/subscription/reactivate error",
      extra: { userId: req.user.id },
    });
  }
});

// GET /stripe/subscription/switch-preview?targetPriceId=... — proration preview
router.get("/stripe/subscription/switch-preview", async (req: Request, res: Response) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }

  const { targetPriceId, subscriptionId } = req.query as { targetPriceId?: string; subscriptionId?: string };
  if (!targetPriceId) { res.status(400).json({ error: "targetPriceId required" }); return; }

  try {
    const stripe = await getUncachableStripeClient();

    // Validate target price exists and is active
    const priceObj = await stripe.prices.retrieve(targetPriceId, { expand: ["product"] });
    if (!priceObj.active) {
      res.status(400).json({ error: "Invalid price: price is not active" });
      return;
    }
    // Membership allowlist: you can only switch onto another membership price —
    // never a non-membership plan (which would keep Legendary while paying for
    // something else).
    if (!(await priceGrantsMembership(priceObj, { retrieveProduct: (id) => stripe.products.retrieve(id) }))) {
      res.status(400).json({ error: "Invalid price: not a membership plan" });
      return;
    }

    // The subscription the card previewed is the one its confirmation names.
    const sub = await resolveRequestedTarget(res, stripe, req.user.id, "switch", { subscriptionId });
    if (!sub) return;

    const currentItem = sub.items.data[0];
    if (!currentItem) {
      res.status(400).json({ error: "Subscription has no price item" });
      return;
    }

    // Enforce monthly→annual only: current must be monthly, target must be annual
    const currentInterval = currentItem.price?.recurring?.interval;
    const targetInterval = priceObj.recurring?.interval;
    if (currentInterval !== "month") {
      res.status(400).json({ error: "Plan switches are only supported from monthly to annual billing" });
      return;
    }
    if (targetInterval !== "year") {
      res.status(400).json({ error: "Target plan must be an annual price" });
      return;
    }
    // The sale gate (Phase 17, Plan 2, B4): a switch commits a new sale of the annual offer.
    if (!offerOnSale(priceObj, ["annual"])) { res.status(409).json(OFFER_UPDATING); return; }

    // Retrieve proration preview via invoice preview
    const upcoming = await stripe.invoices.createPreview({
      customer: typeof sub.customer === "string" ? sub.customer : sub.customer.id,
      subscription: sub.id,
      subscription_details: {
        items: [{ id: currentItem.id, price: targetPriceId }],
        proration_behavior: "create_prorations",
      },
    });

    res.json({
      amountDue: upcoming.amount_due,
      currency: upcoming.currency,
      lines: upcoming.lines.data.map((l: { description: string | null; amount: number }) => ({
        description: l.description,
        amount: l.amount,
      })),
    });
  } catch (err) {
    paymentErrorResponse({
      req,
      res,
      err,
      clientMessage: "Unable to preview subscription change. Please try again.",
      logMessage: "GET /stripe/subscription/switch-preview error",
      extra: { userId: req.user.id, targetPriceId },
    });
  }
});

// POST /stripe/subscription/switch-plan — switch subscription to a new price
router.post("/stripe/subscription/switch-plan", async (req: Request, res: Response) => {
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }

  const { targetPriceId, subscriptionId } = req.body as { targetPriceId?: string; subscriptionId?: unknown };
  if (!targetPriceId) { res.status(400).json({ error: "targetPriceId required" }); return; }

  try {
    const stripe = await getUncachableStripeClient();

    // Validate target price exists and is active
    const priceObj = await stripe.prices.retrieve(targetPriceId, { expand: ["product"] });
    if (!priceObj.active) {
      res.status(400).json({ error: "Invalid price: price is not active" });
      return;
    }
    // Membership allowlist: only switch onto another membership price (see
    // switch-preview) — never a non-membership plan.
    if (!(await priceGrantsMembership(priceObj, { retrieveProduct: (id) => stripe.products.retrieve(id) }))) {
      res.status(400).json({ error: "Invalid price: not a membership plan" });
      return;
    }

    // The subscription the member previewed, which must still be the target.
    const sub = await resolveRequestedTarget(res, stripe, req.user.id, "switch", { subscriptionId });
    if (!sub) return;

    const currentItem = sub.items.data[0];
    if (!currentItem) {
      res.status(400).json({ error: "Subscription has no price item" });
      return;
    }

    // Enforce monthly→annual only: current must be monthly, target must be annual
    const currentSwitchInterval = currentItem.price?.recurring?.interval;
    const targetSwitchInterval = priceObj.recurring?.interval;
    if (currentSwitchInterval !== "month") {
      res.status(400).json({ error: "Plan switches are only supported from monthly to annual billing" });
      return;
    }
    if (targetSwitchInterval !== "year") {
      res.status(400).json({ error: "Target plan must be an annual price" });
      return;
    }
    // The sale gate (Phase 17, Plan 2, B4), as the preview: only the approved annual offer.
    if (!offerOnSale(priceObj, ["annual"])) { res.status(409).json(OFFER_UPDATING); return; }

    const updated = await stripe.subscriptions.update(sub.id, {
      items: [{ id: currentItem.id, price: targetPriceId }],
      proration_behavior: "create_prorations",
      // The new price's credits, frozen now as checkout freezes them (launch
      // Phase 7, plan §5). Metadata merges, so the app tag, the user id and the
      // monthly terms it was sold on stay (one slot per period).
      metadata: membershipSnapshotFor(priceObj),
    });

    // Re-retrieve rather than write what we believe we just set. This matters
    // most here: the plan switch is exactly the path that can move a
    // subscription OFF an allowlisted product, and only a refresh re-evaluates
    // `is_membership_product` against what the user is now subscribed to.
    const localRefresh = await refreshSubscriptionSourceAfterMutation(stripe, sub.id);

    // The Stripe half of this response is authoritative either way; the flag
    // says only that our local entitlement row may lag until its webhook lands.
    res.json({ subscription: updated, ...(localRefresh.applied ? {} : { localStateStale: true }) });
  } catch (err) {
    paymentErrorResponse({
      req,
      res,
      err,
      clientMessage: "Unable to switch subscription plan. Please try again.",
      logMessage: "POST /stripe/subscription/switch-plan error",
      extra: { userId: req.user.id, targetPriceId },
    });
  }
});

export default router;
