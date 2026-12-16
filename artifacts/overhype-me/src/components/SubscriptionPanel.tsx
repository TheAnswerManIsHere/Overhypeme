import { useState, useEffect, useCallback, useRef, useId } from "react";
import { Link, useLocation } from "wouter";
import { Button } from "@/components/ui/Button";
import { SubscriptionInfo } from "@/components/SubscriptionInfo";
import { formatAmount, findAnnualPriceId, getAnnualSavingsPercent } from "@/components/subscriptionHelpers";
import { Star, CreditCard, Zap, ExternalLink, AlertCircle, RefreshCw, ArrowUpCircle, XCircle, CheckCircle2, RotateCcw } from "lucide-react";
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";
import { planIntervalOf } from "@/lib/membershipPlan";
import { LEGENDARY_GIST } from "@/components/pricing/legendaryPerks";
import { useUnsavedChanges } from "@/lib/unsavedChanges";
import { ProfileCard } from "@/components/profile/ProfileGroup";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { failureCopy, failureOf } from "@/lib/failure-copy";
import { FocusedDialog } from "@/components/FocusedDialog";
import { formatShortDate } from "@/lib/formatDate";
import { HY } from "@/lib/creditWord";
import { redoUnavailableLine } from "@/components/ai-picture/OverhypeRedo";

// Phase 17, increment 1: every failure here is worded by the failure-copy table, never the server's text.
const PORTAL_FAILED = { fallback: "The billing page didn't open. Try again in a moment." };
/**
 * A billing change whose outcome is unknown: Stripe can apply it and the answer still be lost (a
 * timeout, a dropped connection), so the words never claim whether it happened (Codex, PR #1846 round 1).
 */
const ACTION_UNCONFIRMED = "We couldn't confirm your change. Wait a moment, refresh this page and check your membership before you try again. Contact support if you're unsure.";
const ACTION_FAILED = { fallback: ACTION_UNCONFIRMED };

/** A refused billing action's words: a coded refusal (made before any change) keeps its own line; anything else is unconfirmed. */
function actionFailure(status: number, data: unknown): string {
  const failure = failureOf(status, data);
  return failure.code || failure.memberMessage || status < 500 ? failureCopy(failure, ACTION_FAILED) : ACTION_UNCONFIRMED;
}
const PREVIEW_FAILED = { fallback: "We couldn't work out the cost of switching. Close this and try again." };

interface Subscription {
  id: string;
  status: string;
  current_period_end: number;
  cancel_at_period_end: boolean;
  items?: { data: Array<{ price: { id: string; unit_amount: number; recurring: { interval: string } | null } }> };
}

interface AppSubscription {
  id: number;
  userId: string;
  stripeSubscriptionId: string;
  plan: string;
  status: string;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
}

interface SubscriptionResponse {
  subscription: Subscription | null;
  appSubscription: AppSubscription | null;
  membershipTier: "unregistered" | "registered" | "legendary";
  isLifetime: boolean;
  /** The monthly redo (Phase 17 plan 2, C7): this membership month's still to use, and when the next arrives. Null when not Legendary. */
  redo?: { available: boolean; nextAt: string | null } | null;
}

/** The Profile's line about the monthly redo. */
export function redoStatusLine(redo: { available: boolean; nextAt: string | null }): string {
  const next = redo.nextAt ? formatShortDate(redo.nextAt) : null;
  if (redo.available) return `This month's redo is available: return an Overhype made this month and get its ${HY} back.${next ? ` It renews on ${next}.` : ""}`;
  return redoUnavailableLine("used", redo.nextAt)!;
}

interface PaymentRecord {
  id: number;
  event: string;
  plan: string | null;
  amount: number | null;
  currency: string | null;
  stripePaymentIntentId: string | null;
  stripeSubscriptionId: string | null;
  stripeInvoiceId: string | null;
  createdAt: string;
}

interface PlanPrice {
  id: string;
  unit_amount: number;
  currency: string;
  recurring: { interval: string; interval_count?: number } | null;
}

interface PlanProduct {
  id: string;
  name: string;
  description: string | null;
  metadata: Record<string, string>;
  prices: PlanPrice[];
}

interface ProrationPreview {
  amountDue: number;
  currency: string;
  lines: Array<{ description: string | null; amount: number }>;
}


/**
 * What the three subscription-mutation routes return when the Stripe call
 * succeeded but our own entitlement row could not be refreshed from it.
 *
 * The change IS live at Stripe — that half of the response is authoritative.
 * What is unknown is our local projection, which stays whatever it was until
 * the webhook lands. Treating that response as an ordinary success (the
 * previous behavior) showed the user a confidently wrong membership state with
 * nothing on screen to suggest otherwise, which is the failure the two-altitude
 * status rule exists to prevent.
 */
const STALE_LOCAL_STATE_MESSAGE =
  "Your change was accepted by our payment provider, but our own records haven't caught up yet. " +
  "The membership details below may be out of date for a minute or two — they'll correct themselves automatically.";

/**
 * How long we keep re-checking after a stale response, in ms from the mutation.
 *
 * The tail has to outlast the BACKGROUND work, not the caller's deadline. When
 * the server abandons its wait at 10s the refresh keeps going — lease
 * acquisition, then a bounded retrieval phase, then the apply — so a fixed set
 * of rechecks ending at 20s could see nothing but the old projection and leave
 * the banner up forever even though the state converged at 40s. These cover the
 * server's own worst case with room to spare, and stop as soon as the mutation's
 * settled predicate holds.
 */
const STALE_RECHECK_DELAYS_MS = [2000, 5000, 10000, 20000, 35000, 50000, 70000, 90000];

interface ConfirmDialogProps {
  title: string;
  children: React.ReactNode;
  confirmLabel: string;
  isDestructive?: boolean;
  loading: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  /** The confirmation saves something the server refuses while read-only: gray it out then (#1109). */
  pausesWhenReadOnly?: boolean;
  /** Why the action failed, shown inside the dialog, which stays open (the panel's banner sits behind it). */
  error?: string | null;
  /** False while what the confirmation depends on has not loaded (a plan switch's cost preview): confirming is disabled. */
  ready?: boolean;
}

function ConfirmDialog({ title, children, confirmLabel, isDestructive = false, loading, onConfirm, onCancel, pausesWhenReadOnly = false, error = null, ready = true }: ConfirmDialogProps) {
  const titleId = useId();
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <FocusedDialog aria-labelledby={titleId} onEscape={loading ? undefined : onCancel} className="bg-card border border-primary/25 rounded-2xl p-6 max-w-md w-full space-y-4 shadow-[0_0_40px_rgba(249,115,22,0.18),inset_0_1px_0_rgba(255,255,255,0.06)]">
        <h3 id={titleId} className="font-display text-lg uppercase tracking-wide text-foreground">{title}</h3>
        <div className="text-sm text-muted-foreground space-y-2">{children}</div>
        {error && (
          <div role="alert" className="flex items-center gap-2 text-sm text-destructive bg-destructive/10 border border-destructive/30 rounded-sm p-3">
            <AlertCircle className="w-4 h-4 shrink-0" />
            {error}
          </div>
        )}
        <div className="flex gap-3 pt-2">
          <PausedWhenReadOnly active={pausesWhenReadOnly}>
            <Button
              variant="outline"
              size="sm"
              onClick={onConfirm}
              disabled={loading || !ready}
              className={isDestructive ? "border-destructive text-destructive hover:bg-destructive/10" : "border-primary text-primary hover:bg-primary/10"}
            >
              {loading ? <BusyLabel>Processing...</BusyLabel> : confirmLabel}
            </Button>
          </PausedWhenReadOnly>
          <Button variant="outline" size="sm" onClick={onCancel} disabled={loading}>
            Go Back
          </Button>
        </div>
      </FocusedDialog>
    </div>
  );
}

/**
 * `hasBillingAccount` is the profile read's fact (plan PLAN_PROFILE_REDESIGN.md):
 * Manage billing shows exactly when the account has a billing account for the
 * portal to open. Go Legendary shows exactly when the account is not a member
 * (PR287 step 22), so a member with no billing account sees neither (Q10: 1).
 */
export function SubscriptionPanel({ refetchTrigger, hasBillingAccount }: { refetchTrigger?: unknown; hasBillingAccount: boolean }) {
  const [currentPath, setLocation] = useLocation();
  const [subData, setSubData] = useState<SubscriptionResponse | null | undefined>(undefined);
  const [history, setHistory] = useState<PaymentRecord[]>([]);
  const [plans, setPlans] = useState<PlanProduct[]>([]);
  const [portalLoading, setPortalLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [localStateWarning, setLocalStateWarning] = useState<string | null>(null);
  const staleTimersRef = useRef<Array<ReturnType<typeof setTimeout>>>([]);

  // Cancel dialog state
  const [showCancelDialog, setShowCancelDialog] = useState(false);
  const [cancelLoading, setCancelLoading] = useState(false);
  const [cancelSuccessMessage, setCancelSuccessMessage] = useState<string | null>(null);

  // Reactivate state
  const [reactivateLoading, setReactivateLoading] = useState(false);

  // Plan switch dialog state
  const [showSwitchDialog, setShowSwitchDialog] = useState(false);
  const [switchLoading, setSwitchLoading] = useState(false);
  const [prorationPreview, setProrationPreview] = useState<ProrationPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [targetAnnualPriceId, setTargetAnnualPriceId] = useState<string | null>(null);
  // An open dialog's own failure (Issue #1820): shown inside it, not in the banner behind it.
  const [dialogError, setDialogError] = useState<string | null>(null);

  // Returns what it fetched as well as storing it, so a recheck can ask whether
  // the projection has caught up rather than only redrawing with it.
  const fetchSubData = useCallback(async (): Promise<SubscriptionResponse | null> => {
    try {
      const resp = await fetch("/api/stripe/subscription", { credentials: "include" });
      const data = (await resp.json()) as SubscriptionResponse;
      setSubData(data);
      return data;
    } catch {
      setSubData(null);
      return null;
    }
  }, []);

  const clearStaleTimers = useCallback(() => {
    staleTimersRef.current.forEach(clearTimeout);
    staleTimersRef.current = [];
  }, []);

  /**
   * A mutation route told us its Stripe call landed but our local entitlement
   * row did not refresh. Say so, and keep re-checking — the webhook that fixes
   * it usually arrives within seconds, and the banner is the honest state until
   * it does rather than a spinner pretending the page is still loading.
   *
   * `settled` is what the corrected state looks like for THIS mutation. Without
   * it the banner could only be cleared by another mutation or a remount, so a
   * panel that had already caught up and was displaying the corrected
   * subscription would keep insisting its records were behind — the same class
   * of lie as the confident-but-wrong success it replaced, pointing the other
   * way.
   */
  const handleLocalStateStale = useCallback(
    (settled: (data: SubscriptionResponse) => boolean) => {
      setLocalStateWarning(STALE_LOCAL_STATE_MESSAGE);
      clearStaleTimers();
      staleTimersRef.current = STALE_RECHECK_DELAYS_MS.map((ms) =>
        setTimeout(() => {
          void fetchSubData().then((data) => {
            if (data && settled(data)) {
              setLocalStateWarning(null);
              clearStaleTimers();
            }
          });
        }, ms),
      );
    },
    [clearStaleTimers, fetchSubData],
  );

  useEffect(() => clearStaleTimers, [clearStaleTimers]);

  useEffect(() => {
    void fetchSubData();
    fetch("/api/stripe/payment-history", { credentials: "include" })
      .then(r => r.json())
      .then((d: { history: PaymentRecord[] }) => setHistory(d.history ?? []))
      .catch(() => {});
    fetch("/api/stripe/plans", { credentials: "include" })
      .then(r => r.json())
      .then((d: { plans: PlanProduct[] }) => setPlans(d.plans ?? []))
      .catch(() => {});

    const params = new URLSearchParams(window.location.search);
    if (params.get("from_portal") === "1") {
      setLocation(currentPath + window.location.hash, { replace: true });
      const delays = [2000, 4000, 7000, 12000];
      const timers = delays.map((ms) => setTimeout(() => void fetchSubData(), ms));
      return () => timers.forEach(clearTimeout);
    }
    return;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetchSubData]);

  // When the parent confirms a checkout (e.g. Legendary for Life), refetch everything.
  useEffect(() => {
    if (!refetchTrigger) return;
    void fetchSubData();
    fetch("/api/stripe/payment-history", { credentials: "include" })
      .then(r => r.json())
      .then((d: { history: PaymentRecord[] }) => setHistory(d.history ?? []))
      .catch(() => {});
  }, [refetchTrigger, fetchSubData]);

  /**
   * The portal opens in this tab (Issue #1189). A new tab opened after the
   * network request is outside the tap's user activation, so a strict
   * browser (Safari, iOS) blocks it as a pop-up. Navigating this tab is never
   * blocked, and the portal's return address (`/profile?from_portal=1`)
   * brings the member back here, where the panel re-reads the subscription.
   */
  // Going to Stripe leaves the page, so unsaved changes on it are asked about first.
  const { guard } = useUnsavedChanges();

  async function openPortal() {
    setPortalLoading(true);
    setError(null);
    try {
      const resp = await fetch("/api/stripe/portal", {
        method: "POST",
        credentials: "include",
      });
      const data = (await resp.json().catch(() => null)) as { url?: string } | null;
      if (resp.ok && data?.url) {
        // Stays "Opening..." while the page leaves.
        window.location.href = data.url;
        return;
      }
      setError(failureCopy(failureOf(resp.status, data), PORTAL_FAILED));
    } catch (err) {
      setError(failureCopy(err, PORTAL_FAILED));
    }
    setPortalLoading(false);
  }

  async function handleCancel() {
    setCancelLoading(true);
    setError(null);
    setDialogError(null);
    setLocalStateWarning(null);
    try {
      const resp = await fetch("/api/stripe/subscription/cancel", {
        method: "POST",
        credentials: "include",
      });
      const data = (await resp.json().catch(() => ({}))) as { subscription?: unknown; localStateStale?: boolean; targetChanged?: boolean };
      if (!resp.ok) {
        setDialogError(actionFailure(resp.status, data));
        // The server refused because the subscription it would have acted on is
        // not the one we were showing — it has already repaired its own state,
        // so refetching makes the panel truthful and a second click deliberate.
        if (data.targetChanged) void fetchSubData();
      } else {
        // Optimistically flip cancelAtPeriodEnd so the button hides immediately
        // without waiting for the Stripe webhook to update the sync table.
        setSubData(prev => {
          if (!prev) return prev;
          return {
            ...prev,
            subscription: prev.subscription ? { ...prev.subscription, cancel_at_period_end: true } : prev.subscription,
            appSubscription: prev.appSubscription ? { ...prev.appSubscription, cancelAtPeriodEnd: true } : prev.appSubscription,
          };
        });
        setShowCancelDialog(false);
        setCancelSuccessMessage("Your subscription has been cancelled. You'll keep access until the end of the billing period.");
        // Background refetch to sync full server state
        void fetchSubData();
        // Settled = the server also shows the subscription as cancelling.
        if (data.localStateStale) {
          handleLocalStateStale((d) => d.appSubscription?.cancelAtPeriodEnd === true);
        }
      }
    } catch {
      setDialogError(ACTION_UNCONFIRMED);
    } finally {
      setCancelLoading(false);
    }
  }

  async function handleReactivate() {
    setReactivateLoading(true);
    setError(null);
    setCancelSuccessMessage(null);
    setLocalStateWarning(null);
    try {
      const resp = await fetch("/api/stripe/subscription/reactivate", {
        method: "POST",
        credentials: "include",
      });
      const data = (await resp.json().catch(() => ({}))) as { subscription?: unknown; localStateStale?: boolean; targetChanged?: boolean };
      if (!resp.ok) {
        setError(actionFailure(resp.status, data));
        // The server refused because the subscription it would have acted on is
        // not the one we were showing — it has already repaired its own state,
        // so refetching makes the panel truthful and a second click deliberate.
        if (data.targetChanged) void fetchSubData();
      } else {
        // Optimistically flip cancelAtPeriodEnd back to false so the reactivate
        // button disappears immediately without waiting for the Stripe webhook.
        setSubData(prev => {
          if (!prev) return prev;
          return {
            ...prev,
            subscription: prev.subscription ? { ...prev.subscription, cancel_at_period_end: false } : prev.subscription,
            appSubscription: prev.appSubscription ? { ...prev.appSubscription, cancelAtPeriodEnd: false } : prev.appSubscription,
          };
        });
        setCancelSuccessMessage("Your subscription has been reactivated and will renew as normal.");
        // Background refetch to sync full server state
        void fetchSubData();
        // Settled = the server also shows the cancellation withdrawn.
        if (data.localStateStale) {
          handleLocalStateStale((d) => d.appSubscription?.cancelAtPeriodEnd === false);
        }
      }
    } catch {
      setError(ACTION_UNCONFIRMED);
    } finally {
      setReactivateLoading(false);
    }
  }

  async function openSwitchDialog() {
    setError(null);
    setDialogError(null);
    setProrationPreview(null);

    // Find annual price from plans
    const annualPriceId = findAnnualPriceId(plans, price?.id);
    if (!annualPriceId) {
      setError("The annual plan isn't available right now. Try again later.");
      return;
    }
    setTargetAnnualPriceId(annualPriceId);
    setShowSwitchDialog(true);
    setPreviewLoading(true);
    try {
      const resp = await fetch(`/api/stripe/subscription/switch-preview?targetPriceId=${encodeURIComponent(annualPriceId)}`, {
        credentials: "include",
      });
      const data = (await resp.json().catch(() => null)) as ProrationPreview | null;
      // A failure is said in the dialog the member opened, which stays open (Issue #1820).
      if (!resp.ok || !data) setDialogError(failureCopy(failureOf(resp.status, data), PREVIEW_FAILED));
      else setProrationPreview(data);
    } catch (err) {
      setDialogError(failureCopy(err, PREVIEW_FAILED));
    } finally {
      setPreviewLoading(false);
    }
  }

  async function handleSwitchPlan() {
    if (!targetAnnualPriceId || !prorationPreview) return;
    setSwitchLoading(true);
    setError(null);
    setDialogError(null);
    setLocalStateWarning(null);
    try {
      const resp = await fetch("/api/stripe/subscription/switch-plan", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetPriceId: targetAnnualPriceId }),
      });
      const data = (await resp.json().catch(() => ({}))) as { subscription?: unknown; localStateStale?: boolean; targetChanged?: boolean };
      if (!resp.ok) {
        setDialogError(actionFailure(resp.status, data));
        // The server refused because the subscription it would have acted on is
        // not the one we were showing — it has already repaired its own state,
        // so refetching makes the panel truthful and a second click deliberate.
        if (data.targetChanged) void fetchSubData();
      } else {
        setShowSwitchDialog(false);
        void fetchSubData();
        if (data.localStateStale) {
          // Already schedules its own re-checks, on a longer tail than the
          // optimistic ones below — don't stack two sets of timers.
          // Settled = the server reports the annual plan we switched to.
          handleLocalStateStale((d) => d.appSubscription?.plan === "annual");
        } else {
          // Delayed refetches to catch webhook-driven DB updates
          const delays = [2000, 5000, 10000];
          delays.forEach((ms) => setTimeout(() => void fetchSubData(), ms));
        }
      }
    } catch {
      setDialogError(ACTION_UNCONFIRMED);
    } finally {
      setSwitchLoading(false);
    }
  }

  const sub = subData?.subscription ?? null;
  const appSub = subData?.appSubscription ?? null;
  const membershipTier = subData?.membershipTier ?? "unregistered";
  const isLifetime = subData?.isLifetime ?? false;
  // Legendary covers paid recurring members AND Legendary-for-Life users
  // (lifetime is a billing artifact; their membershipTier is still 'legendary').
  // The `|| isLifetime` is a defensive fallback in case the tier hasn't synced yet.
  const isLegendary = membershipTier === "legendary" || isLifetime;

  // App DB first, mirror second -- the same precedence as `cancelAtPeriodEnd`
  // and `planInterval` below. The entitlement refresh writes `currentPeriodEnd`
  // in the same live-Stripe retrieval that writes `plan`, so right after a
  // monthly -> annual switch it already holds the annual renewal date while the
  // mirror still carries the monthly one. Mirror-first here left the card
  // reading "Annual" above next month's date. The mirror still answers when the
  // app DB has no date.
  const periodEnd = appSub?.currentPeriodEnd
    ? new Date(appSub.currentPeriodEnd).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" })
    : sub?.current_period_end
    ? new Date(sub.current_period_end * 1000).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" })
    : null;

  // Prefer the app DB (appSub.cancelAtPeriodEnd) over the Stripe sync table
  // (sub.cancel_at_period_end) because the app DB is updated synchronously by
  // our cancel/reactivate endpoints, while the sync table lags until the webhook
  // arrives. Using || was wrong: after reactivate, sync table still has true while
  // app DB has false — true || false = true kept the UI stuck in "cancelling".
  const cancelAtPeriodEnd = appSub != null
    ? appSub.cancelAtPeriodEnd
    : !!(sub?.cancel_at_period_end);

  const price = sub?.items?.data?.[0]?.price;

  // WHICH BILLING CYCLE THIS SUBSCRIPTION IS ON -- app DB first, mirror second.
  //
  // The precedence this replaces was inverted, and the comment it carried says
  // why it was meant to exist: "Live Stripe price data takes precedence over the
  // DB-cached plan to avoid showing 'Switch to Annual' immediately after an
  // upgrade (before webhook fires)." That intent is right. The premise was not:
  // `price` comes from `sub`, which is the `stripe.subscriptions` MIRROR -- a row
  // the webhook WRITES, not live Stripe data. So the value given precedence was
  // precisely the one that lags, and the value demoted (`appSub.plan`, written
  // synchronously by the entitlement refresh the moment a switch succeeds) was
  // the one that was already correct. The result was the exact symptom the
  // comment set out to prevent: an annual subscriber shown as Monthly, with
  // "Switch to Annual" still offered on a plan they had just paid to leave.
  //
  // Same rule as `cancelAtPeriodEnd` and `periodEnd` above: the app DB is
  // authoritative here, the mirror is a lagging cache.
  const planInterval = planIntervalOf(appSub?.plan, price?.recurring?.interval);

  // The charged AMOUNT exists only in the mirror -- there is no app-DB fallback
  // for it, which is why it is not simply re-derived above. So it is shown only
  // while the mirror still agrees about which plan is active: a stale amount
  // beside a corrected plan label reads as authoritative and is wrong, and no
  // amount is the honest answer until the sync catches up.
  const priceAgreesWithPlan = price?.recurring?.interval === planInterval;

  const planLabel = isLifetime
    ? "Legendary for Life"
    : planInterval === "year" ? "Annual"
    : planInterval === "month" ? "Monthly"
    : "Legendary";

  // isMonthly: active recurring monthly legendary subscriber (not lifetime).
  const isMonthly = isLegendary && !isLifetime && planInterval === "month";
  const annualPriceAvailable = findAnnualPriceId(plans, price?.id) !== null;
  const savingsPercent = getAnnualSavingsPercent(plans, price);


  // Show cancel/reactivate/switch controls for active recurring legendary
  // subscribers (not lifetime).
  //
  // Gated on the APP DB (`appSub`) first, not the Stripe sync table (`sub`) —
  // the same precedence, and for the same reason, as `cancelAtPeriodEnd` above.
  // `appSub` is written synchronously by checkout verification and by our own
  // cancel/reactivate endpoints; `sub` only appears once the Stripe webhook has
  // synced that subscription into the mirror, which can lag by minutes. Gating
  // on `sub` alone hid this whole block — Switch to Annual AND Cancel
  // Subscription — from a genuinely active subscriber for the length of that
  // window, with no other control offering either action.
  //
  // Showing them early is safe because nothing behind them reads the mirror:
  // every mutation route resolves its target through `getMutationTarget`, which
  // selects from the app DB and then re-retrieves the subscription live from
  // Stripe, refusing when it no longer qualifies.
  const showSubscriptionControls = isLegendary && !isLifetime && (!!appSub || !!sub);

  // The billing action follows the account's billing account, not its payment
  // history or tier: history missed a customer whose purchase had not completed,
  // and the tier offered the portal to an admin-granted member with no customer,
  // whose click the portal route refuses.
  const manageBilling = (
    <Button variant="outline" size="sm" onClick={() => guard(() => { void openPortal(); })} disabled={portalLoading} className="gap-2 self-start" data-testid="membership-manage-billing">
      <ExternalLink className="w-4 h-4" />
      {portalLoading ? <BusyLabel>Opening...</BusyLabel> : "Manage billing & receipts"}
    </Button>
  );
  const goLegendary = (
    <Link href="/pricing">
      <Button size="sm" data-testid="membership-go-legendary">Go Legendary</Button>
    </Link>
  );

  return (
    <ProfileCard title="Membership" icon={<Star className="w-5 h-5 text-primary" />} testId="profile-membership">

      {/*
        Rendered above both branches, not inside the Legendary one: a plan
        switch is exactly the mutation that can move a user OFF membership, so
        a warning scoped to the Legendary block would vanish in the one case
        where the stale state is most confusing.
      */}
      {localStateWarning && (
        <div
          role="status"
          className="flex items-start gap-2 text-sm text-amber-400 bg-amber-500/10 border border-amber-500/30 rounded-sm p-3 mb-4"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{localStateWarning}</span>
        </div>
      )}

      {subData === undefined && (
        <div className="animate-pulse h-20 bg-secondary rounded-sm" />
      )}

      {subData !== undefined && !isLegendary && (
        <div className="flex flex-col gap-4 p-4 bg-secondary/50 rounded-sm border border-border">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-sm bg-secondary flex items-center justify-center">
                <Zap className="w-5 h-5 text-muted-foreground" />
              </div>
              <div>
                <p className="font-bold text-foreground">Free Plan</p>
                <p className="text-sm text-muted-foreground" data-testid="free-plan-legendary-gist">Go Legendary. {LEGENDARY_GIST}</p>
              </div>
            </div>
            {goLegendary}
          </div>
          {hasBillingAccount && manageBilling}
        </div>
      )}

      {subData !== undefined && isLegendary && (
        <div className="space-y-4">
          <SubscriptionInfo
            variant="full"
            hideHistory
            data={{
              isLifetime,
              cancelAtPeriodEnd,
              periodEnd,
              status: sub?.status ?? appSub?.status ?? (isLegendary ? "active" : null),
              plan: planLabel,
              history,
            }}
            reactivateButton={
              !isLifetime && cancelAtPeriodEnd && periodEnd ? (
                <PausedWhenReadOnly>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleReactivate}
                  disabled={reactivateLoading}
                  className="gap-2 self-start border-orange-500/40 text-orange-400 hover:bg-orange-500/10 hover:border-orange-500/60"
                >
                  <RefreshCw className="w-4 h-4" />
                  {reactivateLoading ? <BusyLabel>Reactivating...</BusyLabel> : "Reactivate Subscription"}
                </Button>
                </PausedWhenReadOnly>
              ) : undefined
            }
          />

          {subData?.redo && (
            <div className="flex items-start gap-2 text-sm text-muted-foreground" data-testid="profile-redo-status">
              <RotateCcw className="mt-0.5 w-4 h-4 shrink-0 text-primary" />
              <span>{redoStatusLine(subData.redo)}</span>
            </div>
          )}

          {price && !isLifetime && priceAgreesWithPlan && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <CreditCard className="w-4 h-4 text-primary" />
              <span>${(price.unit_amount / 100).toFixed(2)}{price.recurring ? `/${price.recurring.interval}` : " one-time"}</span>
            </div>
          )}

          {error && (
            <div className="flex items-center gap-2 text-sm text-destructive bg-destructive/10 border border-destructive/30 rounded-sm p-3">
              <AlertCircle className="w-4 h-4 shrink-0" />
              {error}
            </div>
          )}

          {cancelSuccessMessage && (
            <div className="flex items-center gap-2 text-sm text-green-400 bg-green-500/10 border border-green-500/30 rounded-sm p-3">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              {cancelSuccessMessage}
            </div>
          )}

          {/* Subscription action controls — only for active recurring subscribers */}
          {showSubscriptionControls && !cancelAtPeriodEnd && (
            <div className="flex flex-col gap-3 pt-1">
              {/* Monthly-to-annual switch */}
              {isMonthly && annualPriceAvailable && (
                <PausedWhenReadOnly>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={openSwitchDialog}
                  className="gap-2 self-start border-primary/40 text-primary hover:bg-primary/10"
                >
                  <ArrowUpCircle className="w-4 h-4" />
                  Switch to Annual{savingsPercent ? ` — save ${savingsPercent}%` : ""}
                </Button>
                </PausedWhenReadOnly>
              )}

              <Button
                variant="outline"
                size="sm"
                onClick={() => { setError(null); setDialogError(null); setCancelSuccessMessage(null); setShowCancelDialog(true); }}
                className="gap-2 self-start border-destructive/40 text-destructive hover:bg-destructive/10"
              >
                <XCircle className="w-4 h-4" />
                Cancel Subscription
              </Button>
            </div>
          )}

          {/* A member is never offered Go Legendary (PR287 step 22; Q10: 1), so with no
              billing account for the portal to open there is no billing action here. */}
          {hasBillingAccount && manageBilling}

          {/* Payment history — rendered last, matching original placement */}
          {history.length > 0 && (
            <SubscriptionInfo
              variant="full"
              data={{
                isLifetime: false,
                cancelAtPeriodEnd: false,
                periodEnd: null,
                status: null,
                plan: null,
                history,
              }}
            />
          )}
        </div>
      )}

      {/* Payment history for non-premium users — always shown when available */}
      {subData !== undefined && !isLegendary && history.length > 0 && (
        <SubscriptionInfo
          variant="full"
          data={{
            isLifetime: false,
            cancelAtPeriodEnd: false,
            periodEnd: null,
            status: null,
            plan: null,
            history,
          }}
        />
      )}

      {/* Cancel Confirmation Dialog */}
      {showCancelDialog && (
        <ConfirmDialog
          title="Cancel Subscription"
          confirmLabel="Yes, Cancel"
          isDestructive={true}
          loading={cancelLoading}
          onConfirm={handleCancel}
          onCancel={() => { setShowCancelDialog(false); setDialogError(null); }}
          error={dialogError}
        >
          {periodEnd ? (
            <>
              <p>
                Your subscription will remain active until <strong className="text-foreground">{periodEnd}</strong>.
                After that date, you will lose access to premium features.
              </p>
              <p>You can reactivate at any time before that date.</p>
            </>
          ) : (
            <>
              <p>
                Your subscription will be cancelled at the end of the current billing period.
                You will lose access to premium features after that date.
              </p>
              <p>You can reactivate at any time before the period ends.</p>
            </>
          )}
        </ConfirmDialog>
      )}

      {/* Plan Switch Dialog */}
      {showSwitchDialog && (
        <ConfirmDialog
          title="Switch to Annual Billing"
          confirmLabel="Confirm Switch"
          pausesWhenReadOnly
          loading={switchLoading || previewLoading}
          // The switch is confirmed only once its cost has been shown (Issue #1820 review):
          // a failed preview leaves the dialog open with its error and nothing to confirm.
          ready={prorationPreview !== null}
          onConfirm={handleSwitchPlan}
          onCancel={() => { setShowSwitchDialog(false); setProrationPreview(null); setDialogError(null); }}
          error={dialogError}
        >
          {previewLoading && <p><BusyLabel>Loading proration preview...</BusyLabel></p>}
          {prorationPreview && !previewLoading && (
            <div className="space-y-3">
              <p>You will be switched to annual billing immediately. Here is the cost breakdown:</p>
              <div className="bg-secondary/50 rounded-sm border border-border p-3 space-y-1.5">
                {prorationPreview.lines.map((line, i) => (
                  <div key={i} className="flex justify-between text-xs gap-4">
                    <span className="text-muted-foreground">{line.description ?? "Adjustment"}</span>
                    <span className={`font-medium shrink-0 ${line.amount < 0 ? "text-green-500" : "text-foreground"}`}>
                      {line.amount < 0 ? "-" : ""}{formatAmount(Math.abs(line.amount), prorationPreview.currency)}
                    </span>
                  </div>
                ))}
                <div className="flex justify-between text-sm font-bold border-t border-border/50 pt-1.5 mt-1">
                  <span>Due now</span>
                  <span className={prorationPreview.amountDue < 0 ? "text-green-500" : "text-foreground"}>
                    {prorationPreview.amountDue < 0 ? "Credit: " : ""}{formatAmount(Math.abs(prorationPreview.amountDue), prorationPreview.currency)}
                  </span>
                </div>
              </div>
            </div>
          )}
        </ConfirmDialog>
      )}
    </ProfileCard>
  );
}
