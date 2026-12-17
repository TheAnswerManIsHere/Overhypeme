/**
 * The one Stripe API version this app speaks, named once.
 *
 * The app's SDK client (stripeRawClient.ts) and the mirror library's client
 * (`stripeApiVersion` in stripeRealDriver.ts and stripeFakeDriver.ts) both take
 * it, so API reads and the mirror share one shape. It is the version the
 * installed SDK was built for: Dahlia, which has the embedded checkout form and
 * is the release family the live webhook endpoint sends
 * (PLAN_OWN_CHECKOUT_PAGE.md, Phase 1).
 *
 * A leaf module with no runtime import, so the fake driver can read it without
 * loading the SDK.
 */
import type Stripe from "stripe";

export const STRIPE_API_VERSION: Stripe.LatestApiVersion = "2026-08-26.dahlia";
