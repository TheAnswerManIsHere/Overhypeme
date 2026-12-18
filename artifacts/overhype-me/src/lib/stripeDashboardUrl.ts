export type StripeDashboardEntity =
  | "customers"
  | "payment_intents"
  | "subscriptions"
  | "payments"
  | "disputes"
  | "invoices"
  | "radar_early_fraud_warnings";

/** The dashboard's root for a mode: every page address in it starts here (the server's twin exports the same). */
export function stripeDashboardBase(liveMode: boolean): string {
  return liveMode ? "https://dashboard.stripe.com" : "https://dashboard.stripe.com/test";
}

export function stripeDashboardUrl(
  entity: StripeDashboardEntity,
  id: string,
  opts: { liveMode: boolean },
): string {
  const base = stripeDashboardBase(opts.liveMode);

  if (entity === "radar_early_fraud_warnings") {
    return `${base}/radar/early-fraud-warnings/${id}`;
  }

  return `${base}/${entity}/${id}`;
}
