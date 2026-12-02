/**
 * @purpose Which billing cycle a membership is on, by one precedence shared by the profile's subscription panel and the pricing page (#1447): the application record first, the Stripe mirror second, because the mirror is a lagging cache.
 * @subsystem membership
 */

/**
 * The application record's `plan` ("annual" or "monthly") is written
 * synchronously by the entitlement refresh the moment a purchase or a switch
 * succeeds; the mirror's price interval is written by the webhook and lags.
 * The mirror answers only when the application record does not.
 */
export function planIntervalOf(appPlan: string | null | undefined, mirrorInterval: string | null | undefined): string | null {
  if (appPlan === "annual") return "year";
  if (appPlan === "monthly") return "month";
  return mirrorInterval ?? null;
}
