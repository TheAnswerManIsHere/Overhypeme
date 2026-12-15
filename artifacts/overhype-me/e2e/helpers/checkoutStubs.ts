/**
 * @purpose The checkout page's outside world as stubs for browser specs (PLAN_OWN_CHECKOUT_PAGE.md, Phase 2): a stand-in Stripe.js served at js.stripe.com that draws a labelled card field and a Pay button and reports a live total, and the attempt read and purchase starts answered as each spec needs. The session stays real; the server's side is proven on the fake Stripe account (`api-server/src/__tests__/checkoutPage.attempts.test.ts`), and the real form in the sandbox.
 */
import type { BrowserContext, Page } from "@playwright/test";

/** The amount the stand-in form reports as Stripe's live total. */
export const STUB_TOTAL = "$24.99";

/**
 * A stand-in for Stripe.js's embedded form: `Stripe(pk).initCheckoutFormSdk()`
 * with `createForm().mount()` drawing a card field and a Pay button, `on("change")`
 * reporting a total, and Pay running the page's confirm handler, whose
 * `actions.confirm` answers success.
 */
const STRIPE_JS_STUB = `
(function () {
  function Stripe(pk) {
    return {
      initCheckoutFormSdk: function () {
        var changeHandlers = [];
        var session = { total: { total: { amount: ${JSON.stringify(STUB_TOTAL)}, minorUnitsAmount: 2499 } }, status: { type: "open" } };
        return {
          on: function (event, fn) { if (event === "change") { changeHandlers.push(fn); setTimeout(function () { fn(session); }, 0); } },
          loadActions: function () {
            return Promise.resolve({ type: "success", actions: {
              getSession: function () { return session; },
              confirm: function () {
                // The spec learns of the payment before the page re-reads the attempt, as Stripe records it before answering.
                return Promise.resolve(window.__checkoutStubPaid ? window.__checkoutStubPaid() : null).then(function () { return { type: "success", session: session }; });
              },
            } });
          },
          createForm: function () {
            var confirmHandlers = [];
            var root = null;
            return {
              mount: function (el) {
                root = document.createElement("div");
                root.setAttribute("data-testid", "stripe-stub-form");
                root.innerHTML = '<label>Card number <input data-testid="stripe-stub-card" autocomplete="cc-number"></label>' +
                  '<button type="button" data-testid="stripe-stub-pay">Pay</button>';
                root.querySelector("button").addEventListener("click", function () {
                  confirmHandlers.forEach(function (fn) { fn({ elementType: "checkoutForm" }); });
                });
                el.appendChild(root);
              },
              on: function (event, fn) { if (event === "confirm") confirmHandlers.push(fn); },
              destroy: function () { if (root) root.remove(); },
            };
          },
        };
      },
    };
  }
  Stripe.version = "dahlia";
  window.Stripe = Stripe;
})();
`;

/** Serve the stand-in at Stripe.js's address, for every page in the context. */
export async function stubStripeJs(target: Page | BrowserContext): Promise<void> {
  await target.route("https://js.stripe.com/**", (r) => r.fulfill({ contentType: "application/javascript", body: STRIPE_JS_STUB }));
}

export const MEMBERSHIP_SUMMARY = { kind: "membership", name: "Legendary", interval: "year", credits: 400 };
export const PACK_SUMMARY = { kind: "pack", name: "Credit pack", credits: 30 };

/**
 * A new attempt that opens a form, for either purchase, and a confirm that
 * grants once the attempt reads completed after Pay. Returns what the page sent.
 */
export async function stubCheckoutPurchase(page: Page, opts: { kind?: "membership" | "pack" } = {}): Promise<{ starts: unknown[]; confirms: unknown[] }> {
  const kind = opts.kind ?? "membership";
  const starts: unknown[] = [];
  const confirms: unknown[] = [];
  let paid = false;
  await page.route("**/api/stripe/config", (r) => r.fulfill({ json: { publishableKey: "pk_test_e2e_stub" } }));
  await page.route("**/api/stripe/checkout/attempt*", (r) => r.fulfill({
    json: paid ? { state: "completed", kind, sessionId: "cs_test_e2e" } : { state: "none", kind },
  }));
  const startRoute = kind === "pack" ? "**/api/stripe/credit-pack/checkout" : "**/api/stripe/checkout";
  await page.route(startRoute, (r) => {
    starts.push(r.request().postDataJSON());
    return r.fulfill({ json: { state: "open", clientSecret: "cs_test_e2e_secret_stub", sessionId: "cs_test_e2e", summary: kind === "pack" ? PACK_SUMMARY : MEMBERSHIP_SUMMARY } });
  });
  await page.route("**/api/stripe/checkout/confirm", (r) => {
    confirms.push(r.request().postDataJSON());
    return r.fulfill({ json: kind === "pack" ? { source: "credit_pack", result: "granted", credits: 30 } : { source: "subscription", result: "granted", tier: "legendary" } });
  });
  await page.exposeFunction("__checkoutStubPaid", () => { paid = true; });
  return { starts, confirms };
}
