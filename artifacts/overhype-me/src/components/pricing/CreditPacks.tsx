/**
 * @purpose The pricing page's credit packs (launch Phase 7, increment 4): one-time purchases of credits for Overhypes, their checkout, and the confirmation when Stripe sends the buyer back.
 * @subsystem membership
 */
import { useEffect, useRef, useState } from "react";
import { useLocation, useSearch } from "wouter";
import { Flame } from "lucide-react";
import { useAuth } from "@workspace/replit-auth-web";
import { Button } from "@/components/ui/Button";
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";
import { isReadOnlyNow } from "@/lib/readOnlyNotice";
import { loginHrefHere } from "@/lib/safe-return-to";
import type { CreditPackOffer } from "@/lib/stripePlans";

const fmt = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const PENDING = "Your credits will arrive as soon as Stripe confirms the payment.";

type Confirming = { state: "idle" } | { state: "confirming" } | { state: "done"; balance: number } | { state: "pending"; message: string };

/**
 * Each pack as a card with Buy. A purchase needs an account: a signed-out
 * visitor is sent to sign in. On return from Stripe (`?pack=success&session_id=`)
 * the purchase is confirmed through the same grant the webhook makes, and the
 * new balance is shown; a payment Stripe has not settled yet says the credits
 * will arrive on their own.
 */
export function CreditPacks({ offers }: { offers: CreditPackOffer[] }) {
  const { isAuthenticated } = useAuth();
  const [, setLocation] = useLocation();
  const search = new URLSearchParams(useSearch());
  const returnedSession = search.get("pack") === "success" ? search.get("session_id") : null;
  const [loadingPriceId, setLoadingPriceId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<Confirming>({ state: "idle" });
  const requestIds = useRef<Record<string, string>>({});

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
          const body = (await r.json().catch(() => ({}))) as { credits?: number; error?: string };
          if (r.ok && typeof body.credits === "number") { if (!cancelled) setConfirming({ state: "done", balance: body.credits }); return; }
          message = body.error ?? PENDING;
          if (r.status !== 400) break;
        } catch {
          message = PENDING;
        }
      }
      if (!cancelled) setConfirming({ state: "pending", message });
    })();
    return () => { cancelled = true; };
  }, [returnedSession, isAuthenticated]);

  async function buy(priceId: string) {
    if (isReadOnlyNow()) return; // purchases are paused while the site is read-only (#1109)
    if (!isAuthenticated) { setLocation(loginHrefHere()); return; }
    setLoadingPriceId(priceId);
    setError(null);
    try {
      const clientRequestId = requestIds.current[priceId] ?? (requestIds.current[priceId] = crypto.randomUUID());
      const resp = await fetch("/api/stripe/credit-pack/checkout", {
        method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ priceId, clientRequestId }),
      });
      const data = (await resp.json()) as { url?: string; error?: string };
      if (data.url) window.location.href = data.url;
      else setError(data.error ?? "Something went wrong");
    } catch {
      setError("Network error — please try again");
    } finally {
      setLoadingPriceId(null);
    }
  }

  if (offers.length === 0 && confirming.state === "idle") return null;
  return (
    <section id="credits" className="max-w-3xl mx-auto px-4 py-12" aria-labelledby="credit-packs-heading" data-testid="credit-packs">
      <div className="flex items-center gap-2 mb-2">
        <Flame className="w-5 h-5 text-primary" />
        <h2 id="credit-packs-heading" className="font-display font-bold text-[28px] uppercase tracking-tight">Credits for Overhypes</h2>
      </div>
      <p className="text-sm text-muted-foreground mb-6">
        One credit makes one Overhype. Credits never expire, and you can buy them with or without Legendary.
      </p>

      {confirming.state === "confirming" && (
        <p className="mb-4 rounded-[12px] border border-border bg-card p-3 text-sm" role="status" data-testid="credit-pack-confirming">Adding your credits…</p>
      )}
      {confirming.state === "done" && (
        <p className="mb-4 rounded-[12px] border border-primary/50 bg-primary/10 p-3 text-sm" role="status" data-testid="credit-pack-confirmed">
          Your credits are in. You now have {confirming.balance} {confirming.balance === 1 ? "credit" : "credits"}.
        </p>
      )}
      {confirming.state === "pending" && (
        <p className="mb-4 rounded-[12px] border border-border bg-card p-3 text-sm" role="status" data-testid="credit-pack-pending">{confirming.message}</p>
      )}
      {error && (
        <p className="mb-4 rounded-[12px] border border-destructive/40 bg-destructive/20 p-3 text-sm text-destructive" role="alert">{error}</p>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {offers.map((o) => (
          <div key={o.priceId} className="flex items-center justify-between gap-4 rounded-[16px] border border-border bg-card p-5" data-testid="credit-pack">
            <div>
              <div className="font-display font-bold text-[18px] uppercase tracking-tight">{o.credits} credits</div>
              <div className="text-[12px] text-muted-foreground">{fmt(o.unitAmount)} one-time</div>
            </div>
            <PausedWhenReadOnly>
              <Button onClick={() => buy(o.priceId)} disabled={loadingPriceId === o.priceId} data-testid="credit-pack-buy">
                {loadingPriceId === o.priceId ? "Loading…" : "Buy"}
              </Button>
            </PausedWhenReadOnly>
          </div>
        ))}
      </div>
      <p className="mt-4 text-[12px] text-muted-foreground" data-testid="credit-pack-terms">
        Credits are not refunded if you delete your account.
      </p>
    </section>
  );
}
