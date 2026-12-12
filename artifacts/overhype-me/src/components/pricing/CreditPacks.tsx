/**
 * @purpose The pricing page's credit-pack purchase (launch Phase 7, increment 4; laid out by #1447): starting a pack checkout, and confirming the purchase when Stripe sends the buyer back, independently of whether the catalogue loads.
 * @subsystem membership
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useSearch } from "wouter";
import { useAuth } from "@workspace/replit-auth-web";
import { useQueryClient } from "@tanstack/react-query";
import { MY_CREDITS_QUERY_KEY } from "@/components/account/creditsQuery";
import { isReadOnlyNow } from "@/lib/readOnlyNotice";
import { accountHrefHere } from "@/lib/account-entry";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { failureCopy, failureOf } from "@/lib/failure-copy";

const PENDING = "Your credits will arrive as soon as Stripe confirms the payment.";

export type PackConfirming = { state: "idle" } | { state: "confirming" } | { state: "done"; balance: number } | { state: "pending"; message: string };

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
  const { start: buy, loadingPriceId, error } = useCheckoutStart("/api/stripe/credit-pack/checkout");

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
          const body = (await r.json().catch(() => ({}))) as { credits?: number };
          if (r.ok && typeof body.credits === "number") {
            // The header chip and the Credits card read the new balance now, not at their next interval (#1502).
            void queryClient.invalidateQueries({ queryKey: MY_CREDITS_QUERY_KEY });
            if (!cancelled) setConfirming({ state: "done", balance: body.credits });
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

  return { buy, loadingPriceId, error, confirming };
}

/** The code `POST /api/stripe/checkout` answers when the buyer already holds a subscription that can still bill. */
export const ALREADY_A_MEMBER_CODE = "membership_already_active";

/**
 * Start a Stripe checkout at one of the two checkout routes, the pack's or the
 * membership's, which stay separate. Purchases pause while the site is
 * read-only; a signed-out buyer is sent to sign in; one request id per price
 * makes a repeated click the same checkout.
 */
export function useCheckoutStart(endpoint: "/api/stripe/credit-pack/checkout" | "/api/stripe/checkout") {
  const { isAuthenticated } = useAuth();
  const [, setLocation] = useLocation();
  const [loadingPriceId, setLoadingPriceId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The membership checkout's refusal of a buyer whose subscription can still bill (launch Phase 10, section D).
  const [alreadyMember, setAlreadyMember] = useState(false);
  const requestIds = useRef<Record<string, string>>({});

  const start = useCallback(async (priceId: string) => {
    if (isReadOnlyNow()) return; // purchases are paused while the site is read-only (#1109)
    if (!isAuthenticated) { setLocation(accountHrefHere()); return; }
    setLoadingPriceId(priceId);
    setError(null);
    setAlreadyMember(false);
    try {
      const clientRequestId = (requestIds.current[priceId] ??= crypto.randomUUID());
      const resp = await fetch(endpoint, {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ priceId, clientRequestId }),
      });
      const data = (await resp.json()) as { url?: string; error?: string; code?: string };
      if (data.url) window.location.href = data.url;
      else if (data.code === ALREADY_A_MEMBER_CODE) setAlreadyMember(true);
      else setError(failureCopy(failureOf(resp.status, data), { fallback: "Couldn't start the checkout. Try again." }));
    } catch (err) {
      setError(failureCopy(err, { fallback: "That didn't work. Try again." }));
    } finally {
      setLoadingPriceId(null);
    }
  }, [endpoint, isAuthenticated, setLocation]);

  return { start, loadingPriceId, error, alreadyMember };
}

/** What the return from Stripe says, shown above the offers. */
export function PackConfirmation({ confirming }: { confirming: PackConfirming }) {
  if (confirming.state === "confirming") {
    return <p className="rounded-[12px] border border-border bg-card p-3 text-sm" role="status" data-testid="credit-pack-confirming"><BusyLabel>Adding your credits…</BusyLabel></p>;
  }
  if (confirming.state === "done") {
    return (
      <p className="rounded-[12px] border border-primary/50 bg-primary/10 p-3 text-sm" role="status" data-testid="credit-pack-confirmed">
        Your credits are in. You now have {confirming.balance} {confirming.balance === 1 ? "credit" : "credits"}.
      </p>
    );
  }
  if (confirming.state === "pending") {
    return <p className="rounded-[12px] border border-border bg-card p-3 text-sm" role="status" data-testid="credit-pack-pending">{confirming.message}</p>;
  }
  return null;
}
