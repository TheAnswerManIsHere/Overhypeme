/**
 * @purpose The pricing page's reads as typed stubs for browser specs: a catalogue with the Legendary membership (monthly and annual) and the credit pack, the member pictures read and the credits read at a chosen balance. The session stays real.
 */
import type { Page } from "@playwright/test";

export const CATALOGUE = {
  plans: [
    {
      id: "prod_legendary", name: "Legendary", description: null,
      metadata: { overhype_membership: "true", overhype_credits_monthly: "40", overhype_credits_annual: "400" },
      prices: [
        { id: "price_m", unit_amount: 399, currency: "usd", recurring: { interval: "month", interval_count: 1 } },
        { id: "price_y", unit_amount: 2499, currency: "usd", recurring: { interval: "year", interval_count: 1 } },
      ],
    },
    {
      id: "prod_pack", name: "Credit pack", description: null,
      metadata: { overhype_credit_pack: "true", overhype_credits: "30" },
      prices: [{ id: "price_pack", unit_amount: 499, currency: "usd", recurring: null }],
    },
  ],
};

/** The pricing page's reads and the credits read, as typed stubs; the session is real. */
export async function stubPricingReads(page: Page, balance = 7): Promise<void> {
  await page.route("**/api/stripe/plans", (r) => r.fulfill({ json: CATALOGUE }));
  await page.route("**/api/member-pictures", (r) => r.fulfill({ json: { pictures: [], credits: balance } }));
  await page.route("**/api/me/credits*", (r) => r.fulfill({ json: { balance, lines: [], hasOlder: false } }));
}
