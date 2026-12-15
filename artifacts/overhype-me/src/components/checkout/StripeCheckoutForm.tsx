/**
 * @purpose Stripe's embedded checkout form (`ui_mode: form`) mounted inside our checkout page (PLAN_OWN_CHECKOUT_PAGE.md, Phase 2): Stripe.js loaded from js.stripe.com on this page only, the form styled from the site's tokens, card only with Apple Pay, Google Pay and Link switched off, and the live amount and a completed payment reported to the page. Card details stay inside Stripe's iframe.
 * @subsystem membership
 */
import { useEffect, useRef } from "react";
import interRegular from "@fontsource/inter/files/inter-latin-400-normal.woff2?url";
import interSemibold from "@fontsource/inter/files/inter-latin-600-normal.woff2?url";

/**
 * The form's appearance, from the site's tokens: the page's background
 * (#0e0e10), the brand orange (#ff6600), Inter, square corners. The form
 * takes no `rules`, so variables are the whole of it.
 */
const CHECKOUT_APPEARANCE = {
  theme: "night" as const,
  variables: {
    colorBackground: "#0e0e10",
    colorPrimary: "#ff6600",
    colorText: "#fafafa",
    colorTextSecondary: "#a1a1aa",
    colorDanger: "#ef4444",
    fontFamily: "Inter, sans-serif",
    borderRadius: "0px",
  },
};

/**
 * The express buttons the form would otherwise draw: none. Card is the only
 * method on the session; these keep the form itself from offering a wallet.
 */
const NO_EXPRESS_CHECKOUT = {
  applePay: "never",
  googlePay: "never",
  link: "never",
  amazonPay: "never",
  paypal: "never",
  klarna: "never",
} as const;

/** The self-hosted Inter, at an absolute address Stripe's iframe can fetch: no request leaves the site for a typeface. */
function interFonts(): Array<{ family: string; src: string; weight: string }> {
  const at = (path: string) => new URL(path, window.location.origin).toString();
  return [
    { family: "Inter", src: `url(${at(interRegular)})`, weight: "400" },
    { family: "Inter", src: `url(${at(interSemibold)})`, weight: "600" },
  ];
}

export interface StripeCheckoutFormProps {
  publishableKey: string;
  clientSecret: string;
  /** The amount due as Stripe shows it, whenever the session changes (Stripe may present a local currency). */
  onTotal: (amount: string | null) => void;
  /** The buyer's payment went through in the form; the page re-reads the attempt and confirms it. */
  onPaid: () => void;
  /** The form could not be loaded at all. */
  onLoadError: () => void;
}

/**
 * Stripe.js for a publishable key, loaded once. The page starts it as soon as
 * it has the key, so the script downloads while the attempt is being read
 * rather than after; the `pure` entry injects nothing until this is called.
 */
const stripeLoads = new Map<string, Promise<import("@stripe/stripe-js").Stripe | null>>();
export function preloadStripe(publishableKey: string): Promise<import("@stripe/stripe-js").Stripe | null> {
  let load = stripeLoads.get(publishableKey);
  if (!load) {
    load = import("@stripe/stripe-js/pure").then(({ loadStripe }) => loadStripe(publishableKey));
    // A failed load is not kept, so a retry loads again.
    load.catch(() => stripeLoads.delete(publishableKey));
    stripeLoads.set(publishableKey, load);
  }
  return load;
}

/** Stripe's form, mounted once per client secret. */
export function StripeCheckoutForm({ publishableKey, clientSecret, onTotal, onPaid, onLoadError }: StripeCheckoutFormProps) {
  const container = useRef<HTMLDivElement>(null);
  // The latest callbacks, so the form is never remounted because a parent re-rendered.
  const handlers = useRef({ onTotal, onPaid, onLoadError });
  handlers.current = { onTotal, onPaid, onLoadError };

  useEffect(() => {
    let cancelled = false;
    let destroy: (() => void) | null = null;
    (async () => {
      try {
        const stripe = await preloadStripe(publishableKey);
        if (cancelled) return;
        if (!stripe || !container.current) { handlers.current.onLoadError(); return; }
        const sdk = stripe.initCheckoutFormSdk({ clientSecret, appearance: CHECKOUT_APPEARANCE, fonts: interFonts() });
        sdk.on("change", (session) => handlers.current.onTotal(session.total?.total?.amount ?? null));
        const form = sdk.createForm({ layout: "expanded", expressCheckout: { paymentMethods: NO_EXPRESS_CHECKOUT } });
        form.mount(container.current);
        destroy = () => form.destroy();
        const loaded = await sdk.loadActions();
        if (cancelled) return;
        if (loaded.type !== "success") { handlers.current.onLoadError(); return; }
        const { actions } = loaded;
        handlers.current.onTotal(actions.getSession().total?.total?.amount ?? null);
        form.on("confirm", async (event) => {
          try {
            // A card needs no redirect; a bank's own page returns to this attempt's address.
            const result = await actions.confirm({ formConfirmEvent: event, redirect: "if_required" });
            // A declined card's message is shown by the form itself.
            if (result.type === "success") handlers.current.onPaid();
          } catch {
            // Stripe could not finish confirming: the attempt is re-read, never assumed unpaid.
            handlers.current.onPaid();
          }
        });
      } catch {
        if (!cancelled) handlers.current.onLoadError();
      }
    })();
    return () => {
      cancelled = true;
      destroy?.();
    };
  }, [publishableKey, clientSecret]);

  return <div ref={container} data-testid="checkout-stripe-form" className="min-h-[320px]" />;
}
