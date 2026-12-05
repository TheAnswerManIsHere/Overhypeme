import { useState, useEffect, useCallback, useRef } from "react";
import { AdminLayout } from "@/components/admin/AdminLayout";
import { CollapsibleSection } from "@/components/CollapsibleSection";
import { deriveSyncSummary } from "./syncStatusSummary";
import { parseToggleErrorBody, type VerificationSnapshot } from "./stripeVerification";
import { StripeVerificationStatus } from "./StripeVerificationStatus";
import { MissedStripeEventsPanel } from "./MissedStripeEventsPanel";
import { StripeCheckPanel } from "./StripeCheckPanel";
import { PaymentHistoryPanel } from "./PaymentHistoryPanel";
import { Button } from "@/components/ui/Button";
import {
  CreditCard, Zap, Star, CheckCircle, XCircle, AlertTriangle,
  ToggleLeft, ToggleRight, Loader2, RefreshCw, Send, Package,
  Users, Lock, ShieldCheck, Link, Copy, Cpu, Circle,
} from "lucide-react";
import { BusyLabel } from "@/components/ui/BusyLabel";

type SyncResource =
  | "products"
  | "prices"
  | "plans"
  | "customers"
  | "subscriptions"
  | "invoices"
  | "charges"
  | "payment_methods";

interface SyncResourceStatus {
  resource: SyncResource;
  status: "idle" | "running" | "complete" | "error";
  lastSyncedAt: string | null;
  errorMessage: string | null;
  syncedCount: number | null;
}

interface SyncStatusResponse {
  inProgress: boolean;
  resources: SyncResourceStatus[];
  startedAt: string | null;
  finishedAt: string | null;
  durationMs: number | null;
}

const RESOURCE_LABELS: Record<SyncResource, string> = {
  products: "Products",
  prices: "Prices",
  plans: "Plans",
  customers: "Customers",
  subscriptions: "Subscriptions",
  invoices: "Invoices",
  charges: "Charges",
  payment_methods: "Payment Methods",
};

// Display order — mirrors the server's SYNC_RESOURCES ordering so the panel
// reads top-to-bottom in the same order the backfill processes them.
const RESOURCE_DISPLAY_ORDER: readonly SyncResource[] = [
  "products",
  "prices",
  "plans",
  "customers",
  "subscriptions",
  "invoices",
  "charges",
  "payment_methods",
];

function formatRelative(iso: string | null): string {
  if (!iso) return "never";
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "never";
  const diff = Date.now() - t;
  if (diff < 0) return "just now";
  const s = Math.floor(diff / 1000);
  if (s < 5) return "just now";
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  return `${d}d ago`;
}

interface StripeConfig {
  publishableKey: string | null;
}

interface StripePlan {
  id: string;
  name: string;
  description: string | null;
  metadata: Record<string, string>;
  prices: Array<{
    id: string;
    unit_amount: number;
    currency: string;
    recurring: { interval: string; interval_count?: number } | null;
  }>;
}

interface StripeEnvStatus {
  secretKeyTest: boolean;
  secretKeyLive: boolean;
  publishableKeyTest: boolean;
  publishableKeyLive: boolean;
  webhookSecretTest: boolean;
  webhookEndpointTest?: boolean;
  webhookEndpointLive?: boolean;
  webhookSecretLive: boolean;
}

interface StripeSummary {
  activeSubscribers: number;
  registeredMembers: number;
  webhookSecretConfigured: boolean;
  webhookUrl: string | null;
  stripeEnv?: StripeEnvStatus;
  /** Which Stripe driver the server runs; "fake" is CI and local testing only. */
  stripeDriver?: "real" | "fake";
  verification?: VerificationSnapshot;
}

interface AdminConfigRow {
  key: string;
  value: string;
  dataType: string;
  label: string;
}

function CheckRow({ done, label }: { done: boolean; label: string }) {
  return (
    <div className="flex items-center gap-3">
      <span className={`w-5 h-5 shrink-0 flex items-center justify-center rounded-full ${done ? "text-green-400" : "text-muted-foreground"}`}>
        {done ? <CheckCircle className="w-5 h-5" /> : <XCircle className="w-5 h-5" />}
      </span>
      <span className={done ? "text-foreground" : "text-muted-foreground"}>{label}</span>
    </div>
  );
}

export default function AdminBilling() {
  const [liveMode, setLiveMode] = useState<boolean | null>(null);
  /** Bumped when the check panel records something, so the Payment history re-reads (Issue #1275). */
  const [paymentHistoryKey, setPaymentHistoryKey] = useState(0);
  const bumpPaymentHistory = useCallback(() => setPaymentHistoryKey((k) => k + 1), []);
  const [toggleLoading, setToggleLoading] = useState(false);
  const [stripeConfig, setStripeConfig] = useState<StripeConfig | null>(null);
  const [configLoading, setConfigLoading] = useState(true);
  const [plans, setPlans] = useState<StripePlan[]>([]);
  const [plansLoading, setPlansLoading] = useState(true);
  const [summary, setSummary] = useState<StripeSummary | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(true);
  const [testEventUserId, setTestEventUserId] = useState("");
  const [testEventLoading, setTestEventLoading] = useState(false);
  const [testEventResult, setTestEventResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [syncStatus, setSyncStatus] = useState<SyncStatusResponse | null>(null);
  const [syncFinalMessage, setSyncFinalMessage] = useState<{ ok: boolean; message: string } | null>(null);
  const syncPollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const syncPollDeadlineRef = useRef<number>(0);

  // fal.ai Active Endpoints config
  const [falEndpoints, setFalEndpoints] = useState<string>("");
  const [falEndpointsOriginal, setFalEndpointsOriginal] = useState<string>("");
  const [falEndpointsSaving, setFalEndpointsSaving] = useState(false);
  const [falEndpointsSaved, setFalEndpointsSaved] = useState(false);
  const [falEndpointsError, setFalEndpointsError] = useState<string | null>(null);

  // Pricing cache refresh interval
  const [pricingInterval, setPricingInterval] = useState<string>("");
  const [pricingIntervalOriginal, setPricingIntervalOriginal] = useState<string>("");
  const [pricingIntervalSaving, setPricingIntervalSaving] = useState(false);
  const [pricingIntervalSaved, setPricingIntervalSaved] = useState(false);
  const [pricingIntervalError, setPricingIntervalError] = useState<string | null>(null);

  // One sample of the account guard's state, from the endpoint the page already
  // fetches. `useCallback` with no deps so the status component's polling effect
  // is not restarted on every render of this page.
  const fetchVerificationStatus = useCallback(async (): Promise<VerificationSnapshot | null> => {
    const res = await fetch("/api/admin/stripe/summary", { credentials: "include" });
    const value = (await res.json()) as StripeSummary;
    return value.verification ?? null;
  }, []);

  const fetchAll = useCallback(async () => {
    setConfigLoading(true);
    setPlansLoading(true);
    setSummaryLoading(true);

    const [configRes, plansRes, summaryRes, adminConfigRes] = await Promise.allSettled([
      fetch("/api/stripe/config").then(r => r.json()) as Promise<StripeConfig>,
      fetch("/api/stripe/plans").then(r => r.json()) as Promise<{ plans: StripePlan[] }>,
      fetch("/api/admin/stripe/summary", { credentials: "include" }).then(r => r.json()) as Promise<StripeSummary>,
      fetch("/api/admin/config", { credentials: "include" }).then(r => r.json()) as Promise<AdminConfigRow[]>,
    ]);

    if (configRes.status === "fulfilled") {
      setStripeConfig(configRes.value);
      setConfigLoading(false);
    } else {
      setConfigLoading(false);
    }

    if (plansRes.status === "fulfilled") {
      setPlans(plansRes.value.plans ?? []);
      setPlansLoading(false);
    } else {
      setPlansLoading(false);
    }

    if (summaryRes.status === "fulfilled") {
      setSummary(summaryRes.value);
      setSummaryLoading(false);
    } else {
      setSummaryLoading(false);
    }

    if (adminConfigRes.status === "fulfilled") {
      const value = adminConfigRes.value;
      const rows = Array.isArray(value) ? (value as AdminConfigRow[]) : [];
      const liveModeRow = rows.find(r => r.key === "stripe_live_mode");
      setLiveMode(liveModeRow?.value === "true");
      const falRow = rows.find(r => r.key === "fal_active_endpoints");
      const falVal = falRow?.value ?? "";
      setFalEndpoints(falVal);
      setFalEndpointsOriginal(falVal);

      const piRow = rows.find(r => r.key === "pricing_refresh_interval_ms");
      const piVal = piRow?.value ?? "";
      setPricingInterval(piVal);
      setPricingIntervalOriginal(piVal);
    }
  }, []);

  useEffect(() => {
    void fetchAll();
  }, [fetchAll]);

  async function toggleLiveMode() {
    if (liveMode === null) return;
    const newMode = !liveMode;
    setToggleLoading(true);
    setError(null);
    try {
      const resp = await fetch("/api/admin/config/stripe_live_mode", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ value: newMode ? "true" : "false" }),
      });
      if (!resp.ok) {
        // Read the body. The server's refusal names which key points at which
        // account, and that is the whole value of it — the previous
        // `throw new Error("Failed to update")` discarded every server reason
        // and left a mismatched account indistinguishable from a network blip.
        const body: unknown = await resp.json().catch(() => null);
        throw new Error(parseToggleErrorBody(body, "Failed to update"));
      }
      setLiveMode(newMode);
      setStripeConfig(null);
      setConfigLoading(true);
      const cfgRes = await fetch("/api/stripe/config").then(r => r.json()) as StripeConfig;
      setStripeConfig(cfgRes);
      setConfigLoading(false);
      // The server kicked off a full backfill (all 8 resources). Surface
      // its progress in the same panel that the manual sync button uses
      // so the admin sees customers/subscriptions/invoices/etc. land.
      startSyncPolling({ timeoutMs: 180_000 });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to toggle mode");
    } finally {
      setToggleLoading(false);
    }
  }

  async function sendTestEvent() {
    if (!testEventUserId.trim()) return;
    setTestEventLoading(true);
    setTestEventResult(null);
    try {
      const resp = await fetch("/api/admin/stripe/test-event", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ userId: testEventUserId.trim() }),
      });
      const data = (await resp.json()) as { success?: boolean; message?: string; error?: string };
      setTestEventResult({ ok: data.success === true, message: data.message ?? data.error ?? "Unknown result" });
    } catch {
      setTestEventResult({ ok: false, message: "Network error" });
    } finally {
      setTestEventLoading(false);
    }
  }

  // Stop polling and clean up the interval handle.
  const stopSyncPolling = useCallback(() => {
    if (syncPollTimerRef.current !== null) {
      clearInterval(syncPollTimerRef.current);
      syncPollTimerRef.current = null;
    }
  }, []);

  // Reload the plans list — called when a sync completes successfully.
  const refreshPlans = useCallback(async () => {
    setPlansLoading(true);
    try {
      const r = await fetch("/api/stripe/plans");
      const d = (await r.json()) as { plans: StripePlan[] };
      setPlans(d.plans ?? []);
    } catch {
      // leave existing plans in place on error
    } finally {
      setPlansLoading(false);
    }
  }, []);

  // Single fetch of the sync status (used both for polling and the passive
  // page-load fetch that populates the "Last synced X ago" stamp).
  const fetchSyncStatusOnce = useCallback(async (): Promise<SyncStatusResponse | null> => {
    try {
      const r = await fetch("/api/admin/stripe/sync/status", { credentials: "include" });
      if (!r.ok) return null;
      return (await r.json()) as SyncStatusResponse;
    } catch {
      return null;
    }
  }, []);

  // Passive load: hit the status endpoint once on mount so the "Last synced"
  // stamp is populated before the admin clicks anything.
  useEffect(() => {
    void (async () => {
      const initial = await fetchSyncStatusOnce();
      if (initial) setSyncStatus(initial);
    })();
    return () => stopSyncPolling();
  }, [fetchSyncStatusOnce, stopSyncPolling]);

  // Begin polling /sync/status until every tracked resource is in a terminal
  // state (complete or error), or the timeout elapses. Used by both the
  // manual "Sync Stripe data" button and the live-mode toggle (which kicks
  // off a full backfill server-side). Idempotent — safe to call when already
  // polling; the previous interval is cleared first.
  function startSyncPolling(opts: { timeoutMs: number }): void {
    setSyncing(true);
    stopSyncPolling();
    syncPollDeadlineRef.current = Date.now() + opts.timeoutMs;
    syncPollTimerRef.current = setInterval(() => {
      void (async () => {
        const status = await fetchSyncStatusOnce();
        if (status) setSyncStatus(status);

        // Only consider resources that actually ran during this window —
        // a scoped manual sync touches 3 resources; the others may sit at
        // their previous stored state. We treat the run as done when no
        // resource is "running" and the in-process lock is released.
        const allTerminal =
          !!status &&
          !status.inProgress &&
          status.resources.every(r => r.status !== "running");

        if (allTerminal) {
          stopSyncPolling();
          setSyncing(false);
          const errored = status.resources.find(r => r.status === "error");
          if (errored) {
            setSyncFinalMessage({
              ok: false,
              message: `Sync failed: ${RESOURCE_LABELS[errored.resource]} — ${errored.errorMessage ?? "unknown error"}`,
            });
          } else {
            // Only count resources that finished as "complete" in this window
            // — the others may be idle (not part of this scoped run).
            const completed = status.resources.filter(r => r.status === "complete");
            const totals = completed
              .map(r => `${r.syncedCount ?? 0} ${RESOURCE_LABELS[r.resource].toLowerCase()}`)
              .join(", ");
            const dur = status.durationMs !== null ? `${(status.durationMs / 1000).toFixed(1)}s` : "—";
            setSyncFinalMessage({
              ok: true,
              message: totals.length > 0
                ? `Sync complete — ${totals} synced in ${dur}`
                : `Sync complete in ${dur}`,
            });
          }
          void refreshPlans();
          return;
        }

        if (Date.now() > syncPollDeadlineRef.current) {
          stopSyncPolling();
          setSyncing(false);
          setSyncFinalMessage({
            ok: false,
            message: "Sync still running — check back in a moment.",
          });
        }
      })();
    }, 1000);
  }

  async function triggerSync(endpoint: "/api/admin/stripe/sync" | "/api/admin/stripe/full-sync", timeoutMs: number) {
    setSyncing(true);
    setSyncFinalMessage(null);
    try {
      const resp = await fetch(endpoint, { method: "POST", credentials: "include" });
      const data = (await resp.json()) as {
        success?: boolean; message?: string; error?: string; alreadyRunning?: boolean;
      };
      if (resp.status === 409 && data.alreadyRunning) {
        setSyncFinalMessage({ ok: false, message: data.message ?? "Sync already in progress." });
      } else if (!resp.ok || data.success !== true) {
        setSyncFinalMessage({ ok: false, message: data.error ?? data.message ?? "Failed to start sync" });
        setSyncing(false);
        return;
      }
      startSyncPolling({ timeoutMs });
    } catch {
      setSyncFinalMessage({ ok: false, message: "Network error" });
      setSyncing(false);
    }
  }

  async function syncStripe() {
    await triggerSync("/api/admin/stripe/sync", 60_000);
  }

  async function fullSyncStripe() {
    await triggerSync("/api/admin/stripe/full-sync", 180_000);
  }

  async function saveFalEndpoints() {
    if (falEndpoints === falEndpointsOriginal) return;
    // validate JSON array
    try {
      const parsed = JSON.parse(falEndpoints);
      if (!Array.isArray(parsed)) throw new Error("Must be a JSON array");
    } catch (e) {
      setFalEndpointsError(e instanceof Error ? e.message : "Invalid JSON");
      return;
    }
    setFalEndpointsSaving(true);
    setFalEndpointsError(null);
    try {
      const resp = await fetch("/api/admin/config/fal_active_endpoints", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ value: falEndpoints }),
      });
      if (!resp.ok) throw new Error("Failed to save");
      setFalEndpointsOriginal(falEndpoints);
      setFalEndpointsSaved(true);
      setTimeout(() => setFalEndpointsSaved(false), 2500);
    } catch (e) {
      setFalEndpointsError(e instanceof Error ? e.message : "Save failed");
    } finally {
      setFalEndpointsSaving(false);
    }
  }

  async function savePricingInterval() {
    if (pricingInterval === pricingIntervalOriginal) return;
    const ms = parseInt(pricingInterval, 10);
    if (isNaN(ms) || ms < 0) {
      setPricingIntervalError("Must be a non-negative integer (milliseconds)");
      return;
    }
    setPricingIntervalSaving(true);
    setPricingIntervalError(null);
    try {
      const resp = await fetch("/api/admin/config/pricing_refresh_interval_ms", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ value: String(ms) }),
      });
      if (!resp.ok) throw new Error("Failed to save");
      setPricingIntervalOriginal(String(ms));
      setPricingIntervalSaved(true);
      setTimeout(() => setPricingIntervalSaved(false), 2500);
    } catch (e) {
      setPricingIntervalError(e instanceof Error ? e.message : "Save failed");
    } finally {
      setPricingIntervalSaving(false);
    }
  }

  function copyWebhookUrl() {
    const url = summary?.webhookUrl;
    if (!url) return;
    void navigator.clipboard.writeText(url).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }

  const pubKey = stripeConfig?.publishableKey;
  const isConnected = !!pubKey;
  const keyPrefix = pubKey ? pubKey.slice(0, 12) + "..." : null;
  const keyIsLive = pubKey?.startsWith("pk_live_") ?? false;
  const keyIsTest = pubKey?.startsWith("pk_test_") ?? false;

  // Aggregate sync state for the panel's summary line. Null until the status
  // fetch lands, which is also what gates the panel — see the comment there.
  const syncSummary = syncStatus
    ? deriveSyncSummary(syncStatus.resources, syncStatus.inProgress)
    : null;

  const hasProducts = plans.length > 0;
  const hasWebhookSecret = summary?.webhookSecretConfigured ?? false;

  const allPrices = plans.flatMap(p => p.prices);
  const monthlyPrice = allPrices.find(p => p.recurring?.interval === "month");
  const annualPrice = allPrices.find(p => p.recurring?.interval === "year");
  const lifetimePrice = allPrices.find(p => !p.recurring);
  const isFakeStripe = summary?.stripeDriver === "fake";

  return (
    <AdminLayout title="Billing">
      <div className="space-y-6">
        {error && (
          <div className="bg-destructive/10 border border-destructive/30 text-destructive rounded-lg p-3 text-sm flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            {error}
          </div>
        )}

        {/* Mode Toggle — pinned global control, not collapsible */}
        <div className={`bg-card border rounded-lg p-5 ${liveMode ? "border-amber-500/50" : "border-border"}`}>
          <div className="flex items-center justify-between flex-wrap gap-4">
            <div className="flex items-center gap-3">
              {liveMode ? (
                <Zap className="w-5 h-5 text-amber-400" />
              ) : (
                <Zap className="w-5 h-5 text-blue-400" />
              )}
              <div>
                <p className="font-display font-bold text-foreground uppercase tracking-wide flex items-center gap-2">
                  Stripe Mode
                  <span className={`text-xs px-2 py-0.5 rounded-sm font-medium ${liveMode ? "bg-amber-500/20 text-amber-400" : "bg-blue-500/20 text-blue-400"}`}>
                    {liveMode === null ? <BusyLabel>Loading...</BusyLabel> : liveMode ? "LIVE" : "TEST"}
                  </span>
                </p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {liveMode
                    ? "Live mode active — real charges will be processed"
                    : "Test mode — no real charges, use Stripe test cards"}
                </p>
              </div>
            </div>
            <Button
              variant="outline"
              size="sm"
              className={`gap-2 ${liveMode ? "border-amber-500/50 text-amber-400 hover:bg-amber-500/10" : "border-blue-500/30 text-blue-400 hover:bg-blue-500/10"}`}
              onClick={toggleLiveMode}
              disabled={toggleLoading || liveMode === null}
            >
              {toggleLoading ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : liveMode ? (
                <ToggleRight className="w-4 h-4" />
              ) : (
                <ToggleLeft className="w-4 h-4" />
              )}
              Switch to {liveMode ? "Test" : "Live"} Mode
            </Button>
          </div>
          {isFakeStripe && (
            <div
              data-testid="stripe-fake-notice"
              className="mt-4 bg-blue-500/10 border border-blue-500/30 rounded-sm p-3 flex items-start gap-2 text-xs text-blue-300"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                <strong>Fake Stripe — no real account.</strong> This server runs the fake Stripe driver used for
                testing: the plans below are fixture data, nothing here reaches Stripe, and no payment can be taken.
              </span>
            </div>
          )}
          {liveMode && (
            <div className="mt-4 bg-amber-500/10 border border-amber-500/30 rounded-sm p-3 flex items-start gap-2 text-xs text-amber-400">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span><strong>Live mode is active.</strong> Customers using checkout will be charged with real payment methods. Make sure your products and prices are correctly configured before accepting live payments.</span>
            </div>
          )}
          {/* Keyed on the stored mode: a toggle makes every instance's
              verification state for the NEW mode unobserved, so the samples
              taken for the old one are dropped rather than carried over. */}
          <StripeVerificationStatus
            key={String(liveMode)}
            initial={summary?.verification ?? null}
            expectedMode={liveMode === null ? null : liveMode ? "live" : "test"}
            fetchStatus={fetchVerificationStatus}
            // Apply the observation, then refresh.
            //
            // The observed mode came from the guard's own authoritative read on
            // the summary endpoint. `fetchAll()` alone was not enough: its
            // /admin/config request can land on an instance still holding the
            // old 60-second config cache, leaving `liveMode` — and so this
            // panel's key and expectedMode — unchanged, while the one-shot
            // notification has already been spent. The page would then sit on
            // the wrong mode with its samples being rejected until an operator
            // reloaded it.
            //
            // Setting the mode from the observation first means the page is
            // right immediately; the refresh that follows reconciles everything
            // else and is allowed to be eventually-consistent.
            onStoredModeChanged={(observedMode) => {
              if (observedMode !== null) setLiveMode(observedMode === "live");
              void fetchAll();
            }}
          />
        </div>

        {/* Stripe Connection */}
        {/* The automatic check against Stripe — its newest run and what is waiting (launch Phase 10, increment 4) */}
        <StripeCheckPanel onChanged={bumpPaymentHistory} />

        {/* Missed Stripe events — what the payment alert counts, each replayable (Issue #1244) */}
        <MissedStripeEventsPanel onReplayed={bumpPaymentHistory} />

        {/* Every check, replay and repair from Stripe, newest first: these records belong to no fact (Issue #1275) */}
        <PaymentHistoryPanel reloadKey={paymentHistoryKey} />

        <CollapsibleSection
          title="Stripe Connection"
          icon={<CreditCard className="w-4 h-4 text-primary" />}
          description="Verify Stripe credentials are reachable and correctly configured."
          storageKey="admin_section_billing_connection"
        >
          <div className="flex items-center justify-between mb-2">
            <span />
            <Button variant="outline" size="sm" className="h-7 px-2 text-xs gap-1" onClick={fetchAll}>
              <RefreshCw className="w-3 h-3" />
              Refresh
            </Button>
          </div>
          {configLoading ? (
            <div className="animate-pulse h-8 bg-secondary rounded-sm" />
          ) : isConnected ? (
            <div className="flex items-center gap-3">
              <CheckCircle className="w-5 h-5 text-green-400 shrink-0" />
              <div>
                <p className="text-sm font-medium text-green-400">Connected to Stripe</p>
                {keyPrefix && (
                  <p className="text-xs text-muted-foreground font-mono mt-0.5">
                    {keyPrefix}
                    {keyIsLive && <span className="ml-2 text-amber-400">(live key)</span>}
                    {keyIsTest && <span className="ml-2 text-blue-400">(test key)</span>}
                  </p>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center gap-3">
                <XCircle className="w-5 h-5 text-destructive shrink-0" />
                <p className="text-sm font-medium text-destructive">Stripe not connected</p>
              </div>
              <div className="bg-muted/50 border border-border rounded-sm p-4 space-y-2 text-sm text-muted-foreground">
                <p className="font-medium text-foreground">To connect Stripe, set all six per-mode secrets in Replit Secrets:</p>
                <p>
                  Each mode reads from exactly one variable — no legacy or fallback values are accepted.
                  Once all six are set, flipping the Stripe mode toggle above is a one-click switch.
                </p>
                <ul className="list-disc list-inside ml-1 mt-1 space-y-0.5 text-xs">
                  <li>
                    <code className="bg-secondary px-1 rounded">STRIPE_SECRET_KEY_TEST</code>,{" "}
                    <code className="bg-secondary px-1 rounded">STRIPE_PUBLISHABLE_KEY_TEST</code>,{" "}
                    <code className="bg-secondary px-1 rounded">STRIPE_WEBHOOK_SECRET_TEST</code>
                  </li>
                  <li>
                    <code className="bg-secondary px-1 rounded">STRIPE_SECRET_KEY_LIVE</code>,{" "}
                    <code className="bg-secondary px-1 rounded">STRIPE_PUBLISHABLE_KEY_LIVE</code>,{" "}
                    <code className="bg-secondary px-1 rounded">STRIPE_WEBHOOK_SECRET_LIVE</code>
                  </li>
                </ul>
              </div>
            </div>
          )}
        </CollapsibleSection>

        {/* Subscriber Summary */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="bg-card border border-border rounded-lg p-5">
            <div className="flex items-center gap-2 mb-1">
              <Users className="w-4 h-4 text-primary" />
              <span className="text-xs text-muted-foreground uppercase tracking-wide">Active Subscribers</span>
            </div>
            {summaryLoading ? (
              <div className="animate-pulse h-8 bg-secondary rounded-sm mt-1" />
            ) : (
              <p className="text-3xl font-bold font-display text-foreground">{summary?.activeSubscribers ?? 0}</p>
            )}
          </div>
          <div className="bg-card border border-border rounded-lg p-5">
            <div className="flex items-center gap-2 mb-1">
              <Star className="w-4 h-4 text-primary" />
              <span className="text-xs text-muted-foreground uppercase tracking-wide">Registered</span>
            </div>
            {summaryLoading ? (
              <div className="animate-pulse h-8 bg-secondary rounded-sm mt-1" />
            ) : (
              <p className="text-3xl font-bold font-display text-foreground">{summary?.registeredMembers ?? 0}</p>
            )}
          </div>
        </div>

        {/* Plans */}
        <CollapsibleSection
          title="Plans from Stripe"
          icon={<Package className="w-4 h-4 text-primary" />}
          description="Membership products and prices fetched from Stripe."
          storageKey="admin_section_billing_plans"
        >
          <div className="flex items-center justify-between mb-3 flex-wrap gap-2" data-testid="plans-header">
            <div className="flex items-center gap-2 flex-wrap">
              <span
                data-testid="plans-mode-badge"
                className={`text-xs px-2 py-0.5 rounded-sm font-medium ${liveMode ? "bg-amber-500/20 text-amber-400" : "bg-blue-500/20 text-blue-400"}`}
              >
                {liveMode === null ? <Loader2 aria-label="Loading" className="inline h-3 w-3 animate-spin align-[-2px]" /> : liveMode ? "LIVE" : "TEST"}
              </span>
              <p className="text-xs text-muted-foreground" data-testid="plans-count">
                {plans.length > 0 ? `${plans.length} product${plans.length !== 1 ? "s" : ""} found` : "No products synced yet"}
              </p>
              {/* The stamp comes from per-resource lastSyncedAt, never from the
                  response's finishedAt — that is derived from the server's
                  in-process lock and is null after a restart. */}
              {syncSummary?.latestSyncedAt && (
                <span className="text-xs text-muted-foreground" data-testid="plans-last-synced">
                  · Last synced: {formatRelative(syncSummary.latestSyncedAt)}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 w-full sm:w-auto">
              <Button
                variant="outline"
                size="sm"
                className="min-h-[44px] sm:min-h-0 sm:h-8 px-3 text-xs gap-1.5 flex-1 sm:flex-none"
                onClick={() => void syncStripe()}
                disabled={syncing}
                title="Pull latest products, prices, and plans from Stripe"
              >
                {syncing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                {syncing ? "Syncing…" : "Sync Stripe data"}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="min-h-[44px] sm:min-h-0 sm:h-8 px-3 text-xs gap-1.5 text-muted-foreground hover:text-foreground flex-1 sm:flex-none"
                onClick={() => void fullSyncStripe()}
                disabled={syncing}
                title="Full backfill — syncs all resources including customers, subscriptions, and payment methods"
              >
                {syncing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                Full sync
              </Button>
            </div>
          </div>

          {/* Progress panel — rendered as soon as status has LOADED, not only
              while a run is in flight. The old gate was
              `syncing || syncFinalMessage || syncStatus?.inProgress`, and all
              three are false after a page reload — so a failed sync's
              persisted error was fetched into state and then thrown away
              unrendered, leaving "N products found · Last synced: 10m ago" on
              screen, which reads exactly like success. Note the gate is
              "loaded", not "has a non-idle resource": readSyncStatus defaults
              every absent row to `idle`, so all-idle IS the never-synced state
              and must render. */}
          {(syncing || syncFinalMessage || syncStatus) && (
            <div
              className="mb-4 border border-border rounded-sm p-3 bg-secondary/30 space-y-2"
              data-testid="sync-progress-panel"
            >
              {syncSummary && !syncFinalMessage && (
                <div
                  data-testid="sync-summary"
                  data-tone={syncSummary.tone}
                  className={`text-xs px-2 py-1.5 rounded-sm border flex items-start gap-2 ${
                    syncSummary.tone === "error"
                      ? "bg-destructive/10 border-destructive/30 text-destructive"
                      : syncSummary.tone === "never"
                        ? "bg-amber-500/10 border-amber-500/30 text-amber-400"
                        : syncSummary.tone === "running"
                          ? "bg-blue-500/10 border-blue-500/30 text-blue-400"
                          : "bg-green-500/10 border-green-500/30 text-green-400"
                  }`}
                >
                  {syncSummary.tone === "error" ? (
                    <XCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  ) : syncSummary.tone === "never" ? (
                    <Circle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  ) : syncSummary.tone === "running" ? (
                    <Loader2 className="w-3.5 h-3.5 shrink-0 mt-0.5 animate-spin" />
                  ) : (
                    <CheckCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  )}
                  <span>
                    {syncSummary.message}
                    {syncSummary.latestSyncedAt && syncSummary.tone !== "never" && (
                      <> Last synced {formatRelative(syncSummary.latestSyncedAt)}.</>
                    )}
                  </span>
                </div>
              )}
              {syncFinalMessage && (
                <div className={`text-xs px-2 py-1.5 rounded-sm border flex items-start gap-2 ${syncFinalMessage.ok ? "bg-green-500/10 border-green-500/30 text-green-400" : "bg-destructive/10 border-destructive/30 text-destructive"}`}>
                  {syncFinalMessage.ok ? <CheckCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" /> : <XCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />}
                  <span>{syncFinalMessage.message}</span>
                </div>
              )}
              <div className="space-y-1.5">
                {RESOURCE_DISPLAY_ORDER.map(resource => {
                  const row = syncStatus?.resources.find(r => r.resource === resource);
                  const status = row?.status ?? "idle";
                  // During a sequential run, resources that have not started
                  // yet are returned as idle because they have no persisted
                  // _sync_status row. They are pending for this run, not
                  // permanently "never synced".
                  const displayStatus = status === "idle" && syncStatus?.inProgress
                    ? "pending"
                    : status;
                  let icon;
                  if (displayStatus === "running") {
                    icon = <Loader2 className="w-3.5 h-3.5 text-blue-400 animate-spin" />;
                  } else if (displayStatus === "complete") {
                    icon = <CheckCircle className="w-3.5 h-3.5 text-green-400" />;
                  } else if (displayStatus === "error") {
                    icon = <XCircle className="w-3.5 h-3.5 text-destructive" />;
                  } else {
                    icon = <Circle className="w-3.5 h-3.5 text-muted-foreground" />;
                  }
                  return (
                    <div
                      key={resource}
                      className="flex items-center gap-2 text-xs flex-wrap"
                      data-testid={`sync-row-${resource}`}
                      data-status={displayStatus}
                    >
                      {icon}
                      <span className="font-medium text-foreground w-32">{RESOURCE_LABELS[resource]}</span>
                      <span className="text-muted-foreground" data-testid={`sync-row-${resource}-detail`}>
                        {displayStatus === "running"
                          ? "syncing…"
                          : displayStatus === "complete"
                            ? `${row?.syncedCount ?? 0} synced · ${formatRelative(row?.lastSyncedAt ?? null)}`
                            : displayStatus === "error"
                              ? `error · ${(row?.errorMessage ?? "unknown").slice(0, 80)}`
                              : displayStatus === "pending"
                                ? "pending"
                              : row?.lastSyncedAt
                                ? `pending · last synced ${formatRelative(row.lastSyncedAt)}`
                                : "never synced — use Full sync"}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {plansLoading ? (
            <div className="animate-pulse space-y-3">
              <div className="h-10 bg-secondary rounded-sm" />
              <div className="h-10 bg-secondary rounded-sm" />
            </div>
          ) : plans.length === 0 ? (
            <div className="text-sm text-muted-foreground flex items-center gap-2 py-2">
              <AlertTriangle className="w-4 h-4 text-amber-400" />
              No {liveMode === true ? "live-mode " : liveMode === false ? "test-mode " : ""}products found in Stripe. Create products in the Stripe dashboard and sync.
            </div>
          ) : (
            <div className="space-y-4">
              {plans.map(plan => (
                <div key={plan.id} className="border border-border rounded-sm p-4">
                  <p className="font-bold text-foreground flex items-center gap-2">
                    <Star className="w-4 h-4 text-primary" />
                    {plan.name}
                  </p>
                  {plan.description && <p className="text-xs text-muted-foreground mt-1">{plan.description}</p>}
                  {plan.prices.length > 0 && (
                    <div className="mt-3 space-y-1">
                      {plan.prices.map(price => {
                        const amt = `$${(price.unit_amount / 100).toFixed(2)}`;
                        const interval = price.recurring ? `/${price.recurring.interval}` : " one-time";
                        return (
                          <div key={price.id} className="flex items-center gap-3 text-sm">
                            <span className="font-medium text-foreground">{amt}{interval}</span>
                            <span className="text-xs text-muted-foreground font-mono">{price.id}</span>
                            {!price.recurring && <span className="text-xs bg-amber-500/20 text-amber-400 px-1.5 py-0.5 rounded-sm">legendary for life</span>}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </CollapsibleSection>

        {/* Setup Checklist */}
        <CollapsibleSection
          title="Setup Checklist"
          icon={<ShieldCheck className="w-4 h-4 text-primary" />}
          description="Live status of Stripe integration requirements."
          storageKey="admin_section_billing_checklist"
        >
          <div className="space-y-3 text-sm">
            <CheckRow done={isConnected} label="Stripe credentials reachable (publishable key found)" />
            <CheckRow done={hasProducts} label="Stripe products configured in dashboard" />
            <CheckRow
              done={!!(monthlyPrice || annualPrice || lifetimePrice)}
              label="Membership prices available (monthly, annual, or legendary for life)"
            />
            <CheckRow done={hasWebhookSecret} label="Webhook signing secret available (one of the per-mode env vars below)" />
          </div>

          {summary?.stripeEnv && (
            <div className="mt-5 pt-5 border-t border-border space-y-3">
              <p className="text-xs uppercase tracking-wide text-muted-foreground font-medium">
                Per-mode environment variables
              </p>
              {isFakeStripe ? (
                <p className="text-sm text-muted-foreground" data-testid="stripe-fake-env-note">
                  Not used — the fake Stripe driver needs no Stripe credentials, and refuses to start if any are set.
                </p>
              ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2 text-sm">
                <CheckRow done={summary.stripeEnv.secretKeyTest} label="STRIPE_SECRET_KEY_TEST" />
                <CheckRow done={summary.stripeEnv.secretKeyLive} label="STRIPE_SECRET_KEY_LIVE" />
                <CheckRow done={summary.stripeEnv.publishableKeyTest} label="STRIPE_PUBLISHABLE_KEY_TEST" />
                <CheckRow done={summary.stripeEnv.publishableKeyLive} label="STRIPE_PUBLISHABLE_KEY_LIVE" />
                <CheckRow done={summary.stripeEnv.webhookSecretTest} label="STRIPE_WEBHOOK_SECRET_TEST" />
                <CheckRow done={summary.stripeEnv.webhookSecretLive} label="STRIPE_WEBHOOK_SECRET_LIVE" />
                <CheckRow done={!!summary.stripeEnv.webhookEndpointTest} label="STRIPE_WEBHOOK_ENDPOINT_ID_TEST" />
                <CheckRow done={!!summary.stripeEnv.webhookEndpointLive} label="STRIPE_WEBHOOK_ENDPOINT_ID_LIVE" />
              </div>
              )}
            </div>
          )}
        </CollapsibleSection>

        {/* Webhook Endpoint URL */}
        <CollapsibleSection
          title="Webhook Endpoint URL"
          icon={<Link className="w-4 h-4 text-primary" />}
          description="The URL to register in Stripe's dashboard so it can deliver events to this app."
          storageKey="admin_section_billing_webhook_url"
        >
          {summaryLoading ? (
            <div className="animate-pulse h-10 bg-secondary rounded-sm" />
          ) : summary?.webhookUrl ? (
            <div className="space-y-4">
              <div className="flex items-center gap-2 flex-wrap">
                <code className="flex-1 min-w-0 text-xs font-mono bg-secondary border border-border rounded-sm px-3 py-2 text-foreground break-all">
                  {summary.webhookUrl}
                </code>
                <Button
                  variant="outline"
                  size="sm"
                  className="shrink-0 gap-2"
                  onClick={copyWebhookUrl}
                >
                  {copied ? <CheckCircle className="w-4 h-4 text-green-400" /> : <Copy className="w-4 h-4" />}
                  {copied ? "Copied!" : "Copy"}
                </Button>
              </div>
              <div className="bg-amber-500/10 border border-amber-500/30 rounded-sm p-3 text-xs text-amber-400 space-y-1.5">
                <p className="font-semibold flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  Action required: update your Stripe dashboard
                </p>
                <ol className="list-decimal list-inside space-y-1 ml-1">
                  <li>Go to <strong>Stripe Dashboard → Developers → Webhooks</strong></li>
                  <li>Find this environment's endpoint (or click <strong>Add endpoint</strong>). This app never creates, enables or replaces one: you own it.</li>
                  <li>Set the endpoint URL to the value above, and keep the endpoint <strong>enabled</strong></li>
                  <li>Select every event type the app processes (or all events). If one is missing, Stripe setup above names it.</li>
                  <li>
                    Save the endpoint's id (<code className="bg-black/20 px-1 rounded">we_…</code>) and its <strong>Signing secret</strong> as this environment's per-mode env vars:{" "}
                    <code className="bg-black/20 px-1 rounded">STRIPE_WEBHOOK_ENDPOINT_ID_TEST</code> and <code className="bg-black/20 px-1 rounded">STRIPE_WEBHOOK_SECRET_TEST</code> for test mode,{" "}
                    <code className="bg-black/20 px-1 rounded">STRIPE_WEBHOOK_ENDPOINT_ID_LIVE</code> and <code className="bg-black/20 px-1 rounded">STRIPE_WEBHOOK_SECRET_LIVE</code> for live mode. Without the secret every Stripe event is refused.
                  </li>
                  <li>Set them separately in each environment (not synced to production): the dev app and production use different endpoints and secrets.</li>
                </ol>
              </div>
            </div>
          ) : (
            <div className="text-sm text-muted-foreground flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
              Could not determine the canonical site URL, so we can't display the webhook URL here. The webhook is still wired up correctly in the running server.
            </div>
          )}
        </CollapsibleSection>

        {/* Test Event (test mode only). Not offered under the fake Stripe: the
            route creates a customer, which the fake refuses until the
            event-channel increment (#566). */}
        {liveMode === false && isFakeStripe && (
          <p data-testid="stripe-fake-test-event-note" className="text-xs text-muted-foreground">
            Send Test Webhook Event is not available on the fake Stripe: test events arrive with the
            event-channel increment.
          </p>
        )}
        {liveMode === false && !isFakeStripe && (
          <CollapsibleSection
            title="Send Test Webhook Event"
            icon={<Send className="w-4 h-4 text-blue-400" />}
            description="Simulate a checkout.session.completed event without a real Stripe checkout."
            storageKey="admin_section_billing_test_event"
          >
            <div className="flex items-center gap-2 mb-2">
              <span className="text-xs bg-blue-500/20 text-blue-400 px-2 py-0.5 rounded-sm">TEST MODE ONLY</span>
            </div>
            <p className="text-xs text-muted-foreground">
              Simulates a <code className="bg-secondary px-1 rounded">checkout.session.completed</code> event for a user to test the full webhook domain handler without a real Stripe checkout.
            </p>
            <div className="flex items-center gap-3 flex-wrap">
              <input
                type="text"
                value={testEventUserId}
                onChange={e => setTestEventUserId(e.target.value)}
                placeholder="User ID"
                className="flex-1 min-w-0 sm:min-w-48 min-h-[44px] sm:h-9 px-3 rounded-sm bg-secondary border border-border text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary"
              />
              <Button
                size="sm"
                onClick={sendTestEvent}
                disabled={testEventLoading || !testEventUserId.trim()}
                className="gap-2 min-h-[44px] sm:min-h-0"
              >
                {testEventLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                Send
              </Button>
            </div>
            {testEventResult && (
              <div className={`text-xs p-3 rounded-sm border flex items-start gap-2 ${testEventResult.ok ? "bg-green-500/10 border-green-500/30 text-green-400" : "bg-destructive/10 border-destructive/30 text-destructive"}`}>
                {testEventResult.ok ? <CheckCircle className="w-4 h-4 shrink-0" /> : <XCircle className="w-4 h-4 shrink-0" />}
                {testEventResult.message}
              </div>
            )}
          </CollapsibleSection>
        )}

        {/* fal.ai Active Endpoints */}
        <CollapsibleSection
          title="fal.ai Active Endpoint IDs"
          icon={<Cpu className="w-4 h-4 text-primary" />}
          description="JSON array of fal.ai endpoint IDs whose pricing is pre-cached at startup and refreshed hourly."
          storageKey="admin_section_billing_fal_endpoints"
        >
          <p className="text-xs text-muted-foreground mb-3">
            Enter a valid JSON array of endpoint ID strings, e.g.{" "}
            <code className="bg-secondary px-1 rounded">["fal-ai/flux-pro/v1.1", "fal-ai/nano-banana-2"]</code>
          </p>
          <textarea
            value={falEndpoints}
            onChange={e => { setFalEndpoints(e.target.value); setFalEndpointsError(null); setFalEndpointsSaved(false); }}
            rows={6}
            spellCheck={false}
            className="w-full bg-background border border-border rounded px-3 py-2 text-xs font-mono text-foreground focus:outline-none focus:ring-1 focus:ring-primary resize-y"
          />
          {falEndpointsError && (
            <p className="text-xs text-destructive flex items-center gap-1.5 mt-1">
              <XCircle className="w-3.5 h-3.5 shrink-0" />{falEndpointsError}
            </p>
          )}
          <div className="flex items-center gap-3 mt-2 flex-wrap">
            <button
              onClick={() => void saveFalEndpoints()}
              disabled={falEndpointsSaving || falEndpoints === falEndpointsOriginal}
              className="min-h-[44px] px-3 py-1.5 rounded text-sm font-medium bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-40 disabled:cursor-not-allowed transition-colors flex items-center gap-1.5"
            >
              {falEndpointsSaving ? (
                <><Loader2 className="w-3.5 h-3.5 animate-spin" /> Saving…</>
              ) : falEndpointsSaved ? (
                <><CheckCircle className="w-3.5 h-3.5" /> Saved</>
              ) : (
                "Save"
              )}
            </button>
            {falEndpoints !== falEndpointsOriginal && (
              <button
                onClick={() => { setFalEndpoints(falEndpointsOriginal); setFalEndpointsError(null); }}
                className="text-xs text-muted-foreground hover:text-foreground transition-colors"
              >
                Discard changes
              </button>
            )}
          </div>

          <div className="border-t border-border mt-5 pt-5">
            <p className="text-sm font-medium text-foreground mb-0.5">Pricing Cache Refresh Interval (ms)</p>
            <p className="text-xs text-muted-foreground mb-3">
              How often to re-fetch fal.ai pricing from the API. Default: 3600000 (1 hour).
            </p>
            <div className="flex items-center gap-3 flex-wrap">
              <input
                type="number"
                min={0}
                step={1000}
                value={pricingInterval}
                onChange={e => { setPricingInterval(e.target.value); setPricingIntervalError(null); setPricingIntervalSaved(false); }}
                className="w-full sm:w-48 min-h-[44px] bg-background border border-border rounded px-3 py-1.5 text-sm font-mono text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
              />
              <button
                onClick={() => void savePricingInterval()}
                disabled={pricingIntervalSaving || pricingInterval === pricingIntervalOriginal}
                className="min-h-[44px] px-3 py-1.5 rounded text-sm font-medium bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-40 disabled:cursor-not-allowed transition-colors flex items-center gap-1.5"
              >
                {pricingIntervalSaving ? (
                  <><Loader2 className="w-3.5 h-3.5 animate-spin" /> Saving…</>
                ) : pricingIntervalSaved ? (
                  <><CheckCircle className="w-3.5 h-3.5" /> Saved</>
                ) : (
                  "Save"
                )}
              </button>
              {pricingInterval !== pricingIntervalOriginal && (
                <button
                  onClick={() => { setPricingInterval(pricingIntervalOriginal); setPricingIntervalError(null); }}
                  className="text-xs text-muted-foreground hover:text-foreground transition-colors"
                >
                  Discard
                </button>
              )}
            </div>
            {pricingIntervalError && (
              <p className="text-xs text-destructive flex items-center gap-1.5 mt-1.5">
                <XCircle className="w-3.5 h-3.5 shrink-0" />{pricingIntervalError}
              </p>
            )}
          </div>
        </CollapsibleSection>

        {/* Price Reference */}
        {(monthlyPrice || annualPrice || lifetimePrice) && (
          <CollapsibleSection
            title="Active Price Mapping"
            icon={<Lock className="w-4 h-4 text-primary" />}
            description="Currently resolved monthly, annual, and legendary for life price IDs."
            storageKey="admin_section_billing_price_mapping"
          >
            <div className="space-y-3 text-sm">
              {monthlyPrice && (
                <div className="grid grid-cols-[auto_1fr_auto] sm:flex sm:items-center sm:justify-between gap-x-4 gap-y-1">
                  <span className="text-muted-foreground col-start-1">Monthly</span>
                  <span className="font-bold text-foreground col-start-3 text-right sm:order-last">${(monthlyPrice.unit_amount / 100).toFixed(2)}/mo</span>
                  <span className="font-mono text-xs text-foreground col-span-3 break-all sm:col-span-1 sm:flex-1 sm:text-center sm:break-normal sm:truncate">{monthlyPrice.id}</span>
                </div>
              )}
              {annualPrice && (
                <div className="grid grid-cols-[auto_1fr_auto] sm:flex sm:items-center sm:justify-between gap-x-4 gap-y-1">
                  <span className="text-muted-foreground col-start-1">Annual</span>
                  <span className="font-bold text-foreground col-start-3 text-right sm:order-last">${(annualPrice.unit_amount / 100).toFixed(2)}/yr</span>
                  <span className="font-mono text-xs text-foreground col-span-3 break-all sm:col-span-1 sm:flex-1 sm:text-center sm:break-normal sm:truncate">{annualPrice.id}</span>
                </div>
              )}
              {lifetimePrice && (
                <div className="grid grid-cols-[auto_1fr_auto] sm:flex sm:items-center sm:justify-between gap-x-4 gap-y-1">
                  <span className="text-muted-foreground col-start-1">Legendary for Life</span>
                  <span className="font-bold text-foreground col-start-3 text-right sm:order-last">${(lifetimePrice.unit_amount / 100).toFixed(2)} once</span>
                  <span className="font-mono text-xs text-foreground col-span-3 break-all sm:col-span-1 sm:flex-1 sm:text-center sm:break-normal sm:truncate">{lifetimePrice.id}</span>
                </div>
              )}
            </div>
          </CollapsibleSection>
        )}
      </div>
    </AdminLayout>
  );
}
