/**
 * Who may start a purchase while Stripe is in test mode (Issue #1604; plan
 * docs/plans/PLAN_TEST_PURCHASE_PERMISSION.md, approved by David 2026-12-04).
 * ────────────────────────────────────────────────────────────────────────────
 * The dev site's address is public and its registration is open, so in test
 * mode anyone could buy credits with Stripe's public test card and spend them
 * on real AI pictures. Q16: 2 — a per-account switch an admin sets in
 * Admin → Users, on by default for admins. Q17: 1 — a buyer without it keeps
 * the buy buttons and sees REFUSAL_MESSAGE. In live mode the switch does
 * nothing.
 *
 * `users.may_test_purchase` is an admin's explicit choice, or null for "no one
 * has chosen". The effective value of null is whether the account is really an
 * admin by all three grants (`isRealAdminRow`), which deliberately ignores the
 * view-as-user toggle: an admin's permission does not change with what they are
 * viewing. A plain account permission — never an input to tier, role,
 * entitlement or credits.
 *
 * The gate takes the `liveMode` that `getVerifiedStripeClient()` returned with
 * the client that will create the session, never a separate mode read
 * (`stripeClient.ts`, above `getUncachableStripeClient`).
 *
 * @purpose The effective "may make test purchases" value (explicit choice or the real-admin default) and the test-mode purchase-start refusal both checkout routes return.
 * @subsystem payments
 */

import { isRealAdminRow } from "./adminIdentity";

export const TEST_PURCHASES_NOT_ALLOWED_CODE = "test_purchases_not_allowed";
export const TEST_PURCHASE_REFUSAL_MESSAGE = "Buying is open to testers only right now.";

export interface TestPurchaseSubject {
  id: string;
  email: string | null;
  emailVerifiedAt: Date | string | null;
  isAdmin: boolean | null;
  mayTestPurchase: boolean | null;
}

/** The switch as it applies: an explicit choice wins; otherwise really-an-admin. */
export function effectiveMayTestPurchase(row: TestPurchaseSubject): boolean {
  return row.mayTestPurchase ?? isRealAdminRow(row);
}

/**
 * What Admin → Users shows: the effective value, and whether it is still the
 * admin default (no one has chosen). The stored column alone would show every
 * admin as "off" until someone set it.
 */
export function testPurchaseView(row: TestPurchaseSubject): { mayTestPurchase: boolean; mayTestPurchaseIsDefault: boolean } {
  return { mayTestPurchase: effectiveMayTestPurchase(row), mayTestPurchaseIsDefault: row.mayTestPurchase == null };
}

/** The 403 body a refused buyer gets (Q17: 1). */
export const TEST_PURCHASE_REFUSAL_BODY = { error: TEST_PURCHASE_REFUSAL_MESSAGE, code: TEST_PURCHASES_NOT_ALLOWED_CODE } as const;

/** May this account start a purchase now? Live mode always admits. */
export function mayStartPurchase(input: { liveMode: boolean; user: TestPurchaseSubject }): boolean {
  return input.liveMode || effectiveMayTestPurchase(input.user);
}
