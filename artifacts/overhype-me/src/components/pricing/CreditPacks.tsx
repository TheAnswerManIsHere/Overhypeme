/**
 * @purpose The pricing page's purchases (launch Phase 7, increment 4; laid out by #1447): a buy button going to the checkout page on a new attempt (PLAN_OWN_CHECKOUT_PAGE.md, Phase 2), and confirming a pack purchase when the buyer lands back on Pricing, independently of whether the catalogue loads.
 * @subsystem membership
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useSearch } from "wouter";
import { useAuth } from "@workspace/replit-auth-web";
import { useQueryClient } from "@tanstack/react-query";
import { MY_CREDITS_QUERY_KEY } from "@/components/account/creditsQuery";
import { isReadOnlyNow } from "@/lib/readOnlyNotice";
import { accountHrefFrom } from "@/lib/account-entry";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { armSound } from "@/components/checkout/celebration/armedSound";
import { freshPurchase } from "@/components/checkout/celebration/earned";
import { checkoutHref, returnFromHere } from "@/lib/pricingRoute";

const PENDING = "Your Hypium will arrive as soon as Stripe confirms the payment.";

/** `added` is this purchase's Hy as the server verified it (null from a server that does not say); `balance` is the balance after it. */
export type PackConfirming = { state: "idle" } | { state: "confirming" } | { state: "done"; added: number | null; balance: number } | { state: "pending"; message: string };

/**
 * A pack purchase needs an account: a signed-out visitor is sent to sign in.
 * On return from Stripe (`?pack=success&session_id=`) the purchase is
 * confirmed through the same grant the webhook makes, and the new balance is
 * reported; a payment Stripe has not settled yet says the credits will arrive
 * on their own. The confirmation runs on the return alone, never on the
 * catalogue, so a catalogue that fails to load cannot swallow it.
 */
export function usePackCheckout() {
  const { isAuthenticated } = useAuth();
  const queryClient = useQueryClient();
  const search = new URLSearchParams(useSearch());
  const returnedSession = search.get("pack") === "success" ? search.get("session_id") : null;
  const [confirming, setConfirming] = useState<PackConfirming>({ state: "idle" });
  const { start: buy, loadingPriceId } = useCheckoutStart();

  useEffect(() => {
    if (!returnedSession || !isAuthenticated) return;
    let cancelled = false;
    setConfirming({ state: "confirming" });
    // A payment Stripe has not settled yet answers 400; ask again a few times before saying the credits will follow.
    (async () => {
      let message = PENDING;
      for (let attempt = 0; attempt < 4 && !cancelled; attempt += 1) {
        if (attempt > 0) await new Promise((r) => setTimeout(r, 2000));
        try {
          const r = await fetch("/api/stripe/checkout/confirm", {
            method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ sessionId: returnedSession }),
          });
          const body = (await r.json().catch(() => ({}))) as { credits?: number; added?: number | null };
          if (r.ok && typeof body.credits === "number") {
            // The header chip and the Credits card read the new balance now, not at their next interval (#1502).
            void queryClient.invalidateQueries({ queryKey: MY_CREDITS_QUERY_KEY });
            const added = typeof body.added === "number" ? body.added : null;
            if (!cancelled) setConfirming({ state: "done", added, balance: body.credits });
            return;
          }
          message = PENDING;
          if (r.status !== 400) break;
        } catch {
          message = PENDING;
        }
      }
      if (!cancelled) setConfirming({ state: "pending", message });
    })();
    return () => { cancelled = true; };
  }, [returnedSession, isAuthenticated, queryClient]);

  return { buy, loadingPriceId, confirming };
}

/**
 * Start a purchase: go to the checkout page for this price, on a new attempt
 * (PLAN_OWN_CHECKOUT_PAGE.md, Phase 2). The attempt id is minted on the press
 * and written into the address before checkout starts, so a reload resumes
 * that purchase, and pressing buy again later is a purchase of its own. The
 * two purchase starts stay separate; the checkout page asks the server which
 * one a price belongs to. Purchases pause while the site is read-only; a
 * signed-out buyer signs in on the way to that checkout, which carries the page
 * they came to Pricing from.
 */
export function useCheckoutStart() {
  const { isAuthenticated } = useAuth();
  const [, setLocation] = useLocation();
  const [loadingPriceId, setLoadingPriceId] = useState<string | null>(null);
  const pressed = useRef(false);

  const start = useCallback((priceId: string) => {
    if (isReadOnlyNow()) return; // purchases are paused while the site is read-only (#1109)
    // Signing in goes on to this same checkout, so what they chose is not asked again.
    // The buyer's last touch on our own page: it lets the celebration be heard, and starts what may be celebrated.
    armSound();
    if (!isAuthenticated) { setLocation(accountHrefFrom(checkoutHref(priceId, freshPurchase(), returnFromHere()))); return; }
    // A double click is one press: the first navigation wins.
    if (pressed.current) return;
    pressed.current = true;
    setLoadingPriceId(priceId);
    setLocation(checkoutHref(priceId, freshPurchase(), returnFromHere()));
  }, [isAuthenticated, setLocation]);

  return { start, loadingPriceId };
}

/** What the return from Stripe says, shown above the offers. */
export function PackConfirmation({ confirming }: { confirming: PackConfirming }) {
  if (confirming.state === "confirming") {
    return <p className="rounded-[12px] border border-border bg-card p-3 text-sm" role="status" data-testid="credit-pack-confirming"><BusyLabel>Adding your Hypium…</BusyLabel></p>;
  }
  if (confirming.state === "done") {
    return (
      <p className="rounded-[12px] border border-primary/50 bg-primary/10 p-3 text-sm" role="status" data-testid="credit-pack-confirmed">
        {confirming.added !== null ? `${confirming.added} Hy added. ` : "Your Hypium is in. "}You now have {confirming.balance} Hy.
      </p>
    );
  }
  if (confirming.state === "pending") {
    return <p className="rounded-[12px] border border-border bg-card p-3 text-sm" role="status" data-testid="credit-pack-pending">{confirming.message}</p>;
  }
  return null;
}
