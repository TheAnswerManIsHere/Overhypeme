/**
 * @purpose The checkout page, /checkout?price=&attempt= (PLAN_OWN_CHECKOUT_PAGE.md, Phase 2): one page for Legendary and Hypium packs where the buyer pays without leaving overhype.me — our header and order summary around Stripe's embedded form — resolving the purchase attempt in the address through every state it can be in: loading, open, paid and being confirmed, outcome not yet known, expired, refused, and failed to load. Its own address, so a future app can open it for a given price.
 * @subsystem membership
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { Lock } from "lucide-react";
import { useAuth } from "@workspace/replit-auth-web";
import { Layout } from "@/components/layout/Layout";
import { Button } from "@/components/ui/Button";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { AlreadyMember } from "@/components/pricing/AlreadyMember";
import { CREDITS_NOT_REFUNDED } from "@/components/pricing/purchaseCopy";
import { preloadStripe, StripeCheckoutForm } from "@/components/checkout/StripeCheckoutForm";
import {
  checkoutHref,
  newAttemptId,
  resolveAttempt,
  type CheckoutSummary,
  type CheckoutView,
} from "@/components/checkout/checkoutFlow";
import { loginHrefHere } from "@/lib/safe-return-to";

/** How long the page waits before checking an unsettled payment again: first this, then twice as long each time, up to RECHECK_MAX_MS. */
export const RECHECK_MS = 4000;
const RECHECK_MAX_MS = 30_000;

const CHECKING = "We're checking whether your payment went through. This page checks again on its own; there's no need to pay again.";

/** The publishable key, with a retry that asks again: a failed or empty answer is never final for the page. */
function usePublishableKey(): { key: string | null; failed: boolean; retry: () => void } {
  const [state, setState] = useState<{ key: string | null; failed: boolean }>({ key: null, failed: false });
  const [asks, setAsks] = useState(0);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/stripe/config", { credentials: "include" })
      .then((r) => r.json() as Promise<{ publishableKey?: string | null }>)
      .then((d) => {
        // Stripe.js starts downloading now, alongside the attempt read.
        if (d.publishableKey) void preloadStripe(d.publishableKey).catch(() => undefined);
        if (!cancelled) setState(d.publishableKey ? { key: d.publishableKey, failed: false } : { key: null, failed: true });
      })
      .catch(() => { if (!cancelled) setState({ key: null, failed: true }); });
    return () => { cancelled = true; };
  }, [asks]);
  const retry = useCallback(() => {
    setState({ key: null, failed: false });
    setAsks((n) => n + 1);
  }, []);
  return { ...state, retry };
}

/** What is being bought, in our words, and Stripe's live amount beside it. */
function OrderSummary({ summary, amount }: { summary: CheckoutSummary | null; amount: string | null }) {
  const name = summary?.name || (summary?.kind === "pack" ? "Credit pack" : "Legendary");
  const detail = !summary ? null
    : summary.kind === "pack" ? `${summary.credits} credits, bought once. They never expire.`
    : summary.interval === "year"
      ? (summary.credits ? `${summary.credits} credits up front, billed yearly.` : "Billed yearly.")
      : (summary.credits ? `${summary.credits} credits every month, billed monthly.` : "Billed monthly.");
  const per = summary?.kind === "membership" ? (summary.interval === "year" ? " / year" : " / month") : "";
  return (
    <section aria-label="Order summary" className="border border-border bg-card p-4 md:p-6" data-testid="checkout-summary">
      <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">You're buying</p>
      <h2 className="mt-1 font-display text-[28px] uppercase leading-none tracking-tight text-primary md:text-[36px]" data-testid="checkout-summary-name">{name}</h2>
      {detail && <p className="mt-2 text-sm text-muted-foreground" data-testid="checkout-summary-detail">{detail}</p>}
      <div className="mt-4 flex items-baseline justify-between border-t border-border pt-3">
        <span className="text-sm font-semibold text-foreground">Total today</span>
        <span className="font-display text-[24px] text-foreground" data-testid="checkout-summary-amount">
          {amount ?? <span className="text-muted-foreground" aria-label="Loading">—</span>}
          {amount && per && <span className="ml-0.5 font-sans text-sm text-muted-foreground">{per}</span>}
        </span>
      </div>
      <p className="mt-4 text-[11px] text-muted-foreground md:text-xs" data-testid="checkout-credits-note">{CREDITS_NOT_REFUNDED}</p>
    </section>
  );
}

function Notice({ testId, tone = "plain", children }: { testId: string; tone?: "plain" | "alert"; children: React.ReactNode }) {
  return (
    <div
      className={`border p-4 text-sm ${tone === "alert" ? "border-destructive/40 bg-destructive/20 text-destructive" : "border-border bg-card text-foreground"}`}
      role={tone === "alert" ? "alert" : "status"}
      data-testid={testId}
    >
      {children}
    </div>
  );
}

/**
 * The checkout page can be zoomed (WCAG 1.4.4): the site's viewport otherwise
 * caps the scale, and a payment is the last place to stop someone enlarging
 * what they are agreeing to. Restored on leaving the page.
 */
function useZoomablePage() {
  useEffect(() => {
    const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
    if (!meta) return;
    const before = meta.content;
    meta.content = "width=device-width, initial-scale=1.0";
    return () => { meta.content = before; };
  }, []);
}

export default function Checkout() {
  useZoomablePage();
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const [, setLocation] = useLocation();
  const params = new URLSearchParams(useSearch());
  const priceId = params.get("price");
  const attemptId = params.get("attempt");
  const publishable = usePublishableKey();
  const [view, setView] = useState<CheckoutView>({ state: "loading" });
  const [amount, setAmount] = useState<string | null>(null);
  const [formFailed, setFormFailed] = useState(false);
  const run = useRef(0);

  // A visitor signs in first and comes back to this address.
  useEffect(() => {
    if (!authLoading && !isAuthenticated) setLocation(loginHrefHere(), { replace: true });
  }, [authLoading, isAuthenticated, setLocation]);


  // Whether the buyer submitted a payment in this page for this attempt. Kept apart from "the outcome
  // could not be read": only a submitted payment stops an open session from being offered again.
  const paymentSubmitted = useRef(false);

  const resolve = useCallback((opts: { afterPayment?: boolean; recheck?: boolean } = {}) => {
    if (!priceId || !attemptId) return;
    const mine = ++run.current;
    void resolveAttempt(priceId, attemptId, opts).then((next) => {
      if (mine === run.current) setView(next);
    });
  }, [priceId, attemptId]);

  useEffect(() => {
    if (!isAuthenticated || !priceId || !attemptId) return;
    paymentSubmitted.current = false;
    setView({ state: "loading" });
    setAmount(null);
    setFormFailed(false);
    resolve();
  }, [isAuthenticated, priceId, attemptId, resolve]);

  // An outcome not yet known is checked again until it is, less often the longer it takes. A re-check
  // that cannot read Stripe stays here; one that finds an unpaid open session hands its form back
  // through the purchase start, unless a payment was submitted, which is only ever confirmed.
  const rechecks = useRef(0);
  useEffect(() => {
    if (view.state !== "unknown") { rechecks.current = 0; return; }
    const wait = Math.min(RECHECK_MS * 2 ** rechecks.current, RECHECK_MAX_MS);
    const timer = setTimeout(() => {
      rechecks.current += 1;
      resolve({ recheck: true, afterPayment: paymentSubmitted.current });
    }, wait);
    return () => clearTimeout(timer);
  }, [view, resolve]);

  useEffect(() => {
    if (view.state === "done") setLocation(view.next, { replace: true });
    if (view.state === "signed-out") setLocation(loginHrefHere(), { replace: true });
  }, [view, setLocation]);

  const onPaid = useCallback(() => {
    paymentSubmitted.current = true;
    setView({ state: "confirming" });
    resolve({ afterPayment: true });
  }, [resolve]);

  const freshAttempt = useCallback(() => { if (priceId) setLocation(checkoutHref(priceId, newAttemptId()), { replace: true }); }, [priceId, setLocation]);
  // A signed-in visitor's address opened without an attempt gets one written into it, so a reload
  // resumes the same purchase. A visitor is sent to sign in first (above), and gets theirs on return:
  // writing one now would replace that navigation.
  useEffect(() => { if (isAuthenticated && !attemptId) freshAttempt(); }, [isAuthenticated, attemptId, freshAttempt]);
  // Try again re-runs whatever failed: the key request, the form, the attempt.
  const retry = (
    <button
      type="button"
      className="font-semibold underline underline-offset-2"
      onClick={() => { if (publishable.failed) publishable.retry(); setFormFailed(false); setView({ state: "loading" }); resolve(); }}
      data-testid="checkout-retry"
    >Try again</button>
  );

  let body: React.ReactNode;
  if (!priceId) {
    body = <Notice testId="checkout-no-price">Choose what to buy on the <Link href="/pricing" className="font-semibold text-primary underline underline-offset-2">Pricing</Link> page.</Notice>;
  } else if (view.state === "open") {
    body = (
      <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] md:gap-8">
        <OrderSummary summary={view.summary} amount={amount} />
        <section aria-label="Payment" data-testid="checkout-payment">
          {publishable.failed || formFailed ? (
            <Notice testId="checkout-form-failed" tone="alert">
              The payment form couldn't load. {retry}
            </Notice>
          ) : publishable.key ? (
            <StripeCheckoutForm
              publishableKey={publishable.key}
              clientSecret={view.clientSecret}
              onTotal={setAmount}
              onPaid={onPaid}
              onLoadError={() => setFormFailed(true)}
            />
          ) : (
            <Notice testId="checkout-form-loading"><BusyLabel>Loading the payment form…</BusyLabel></Notice>
          )}
          <p className="mt-3 flex items-center gap-2 text-[12px] text-muted-foreground">
            <Lock className="h-3.5 w-3.5 shrink-0" />
            Card details go straight to Stripe, who processes the payment. We never see them.
          </p>
        </section>
      </div>
    );
  } else if (view.state === "confirming" || view.state === "done") {
    body = <Notice testId="checkout-confirming"><BusyLabel>Confirming your purchase…</BusyLabel></Notice>;
  } else if (view.state === "unknown") {
    body = <Notice testId="checkout-unknown"><BusyLabel>{CHECKING}</BusyLabel></Notice>;
  } else if (view.state === "expired") {
    body = (
      <Notice testId="checkout-expired">
        <p>This checkout timed out before it was paid, so nothing was charged.</p>
        <Button size="sm" className="mt-3" onClick={freshAttempt} data-testid="checkout-start-again">Start again</Button>
      </Notice>
    );
  } else if (view.state === "already-member") {
    body = <AlreadyMember />;
  } else if (view.state === "refused") {
    body = <Notice testId="checkout-refused" tone="alert">{view.message}</Notice>;
  } else if (view.state === "failed") {
    body = (
      <Notice testId="checkout-failed" tone="alert">
        {view.message} {retry}
      </Notice>
    );
  } else {
    body = <Notice testId="checkout-loading"><BusyLabel>Loading checkout…</BusyLabel></Notice>;
  }

  return (
    <Layout>
      <div className="mx-auto max-w-5xl px-4 pb-12 pt-4 md:px-8 md:pt-10" data-testid="checkout-page">
        <Link href="/pricing" className="text-[12px] font-semibold uppercase tracking-wider text-muted-foreground hover:text-primary" data-testid="checkout-back">
          ← Back to pricing
        </Link>
        <h1 className="mt-2 font-display text-[36px] uppercase leading-[0.95] tracking-tight md:text-[56px]">
          Check<span className="text-primary">out</span>
        </h1>
        <div className="mt-4 md:mt-6">{body}</div>
      </div>
    </Layout>
  );
}
