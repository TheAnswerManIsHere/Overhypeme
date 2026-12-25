/**
 * @purpose The admin Costs page: what the platform spends on AI, checked against fal's and OpenAI's bills, beside revenue and Stripe's fees, with the cost of a member picture beside a credit's price
 * @subsystem cost-ledger
 *
 * Launch Phase 11, increment 2 (plan docs/plans/PLAN_PHASE11_SPEND_CONTROLS.md,
 * *Admin/User UX Impact*; Issue #1448). Every state is said in words: a bill
 * not read yet, a bill that could not be read (and since when), a source not
 * set up, test-mode revenue, a day whose record is unknown. Increment 3
 * (Issue #1460) adds every other vendor (`costsVendors.tsx`): the headline's
 * costs and net are the whole ledger, and a vendor with no amount is listed
 * as a hole rather than read as free.
 */
import { useCallback, useEffect, useState } from "react";
import { AdminLayout } from "@/components/admin/AdminLayout";
import { Button } from "@/components/ui/Button";
import { AlertTriangle, Loader2, RefreshCw } from "lucide-react";
import { formatAmount } from "@/components/subscriptionHelpers";
import { usd } from "./costsFormat";
import { CATEGORY_LABELS, VendorLedger, type EntryView, type LedgerReport, type ShareView } from "./costsVendors";
import { AiPausePanel } from "./costsPause";
import { AccountsTodayPanel } from "./costsAccounts";
import { Scroller } from "@/components/ui/Scroller";

type Period = { from: string; to: string };

interface ProviderLine {
  provider: "fal" | "openai";
  recordedUsd: number;
  matchedRecordedUsd: number | null;
  matchedBilledUsd: number | null;
  unmatchedRecordedUsd: number;
  accountBilledUsd: number | null;
  scopeBilledUsd: number | null;
  scopeLabel: string | null;
  outsideServiceUsd: number | null;
  billedDays: number;
  days: number;
  topLineUsd: number;
}

interface KindLine {
  kind: string;
  recordedUsd: number;
  share: number;
  previousUsd: number;
  flag: "unlabelled" | "new" | null;
}

interface RevenueLine {
  currency: string;
  charges: number;
  grossMinor: number;
  refundsMinor: number;
  disputesMinor: number;
  netMinor: number;
  appFeesMinor: number;
  accountFeesMinor: number;
}

interface SourceLine {
  source: "fal_requests" | "fal_account" | "openai_account" | "stripe";
  state: "not_set_up" | "not_read_yet" | "read" | "failing";
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  lastError: string | null;
}

interface DayLine {
  day: string;
  aiRecordedUsd: number;
  aiTopLineUsd: number;
  costUsd: number;
  revenueNetMinor: number;
  feesMinor: number;
  coverage: "covered" | "unknown" | "open";
  final: boolean;
}

export interface CostsReport {
  period: Period;
  previous: Period;
  stripeMode: "live" | "test";
  firstRecordedDay: string | null;
  ai: {
    recordedUsd: number;
    topLineUsd: number;
    unpaidUsd: number;
    paidUsd: number;
    providers: ProviderLine[];
    kinds: KindLine[];
    initiators: Array<{ initiator: string; recordedUsd: number }>;
  };
  revenue: RevenueLine[];
  unit: {
    memberPictureUsd: number;
    picturesDelivered: number;
    costPerPictureUsd: number | null;
    packs: Array<{ name: string; credits: number; unitAmountMinor: number; currency: string; perCreditMinor: number }>;
  };
  ledger: LedgerReport;
  entries: EntryView[];
  shares: ShareView[];
  netUsd: number | null;
  days: DayLine[];
  sources: SourceLine[];
  unknownDays: number;
}

const KIND_LABELS: Record<string, string> = {
  member_picture: "Member pictures",
  safety_check: "Upload safety checks",
  photo_check: "Photo checks",
  prompt_planning: "Picture prompt planning",
  review_render: "Review renders",
  engine_comparison: "Engine comparisons",
  gag_writing: "Gag writing",
  enrichment: "Enrichment",
  reading: "Analysis",
  visual_concepts: "Visual concepts",
  embeddings: "Duplicate fingerprints",
  reference_research: "Reference research",
  submission_helper: "Sign-up and submission helpers",
  comment_screening: "Comment screening",
  picture_enlargement: "Max it (enlarging AI Images)",
  reel_builder: "Reel test renders",
  admin_analysis: "Admin analysis",
  triage_suggestion: "Triage suggestions",
  unlabelled: "Unlabelled work",
};

const SOURCE_LABELS: Record<SourceLine["source"], string> = {
  fal_requests: "fal's bill for each recorded call",
  fal_account: "fal's daily bill",
  openai_account: "OpenAI's daily bill",
  stripe: "Stripe takings and fees",
};

const PROVIDER_LABELS = { fal: "fal", openai: "OpenAI" } as const;

export { usd };

/** Stripe's minor units: dollars through `usd` (sub-cent aware), any other currency as Stripe names it, unconverted. */
function money(minor: number, currency: string): string {
  return currency === "usd" ? usd(minor / 100) : formatAmount(minor, currency);
}

function when(iso: string | null): string {
  return iso ? new Date(iso).toLocaleString() : "never";
}

function monthOf(day: string): Period {
  const [y, m] = day.split("-").map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${day.slice(0, 7)}-01`, to: `${day.slice(0, 7)}-${String(last).padStart(2, "0")}` };
}

function shiftMonth(p: Period, by: number): Period {
  const [y, m] = p.from.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return monthOf(d.toISOString().slice(0, 10));
}

/** One sentence per source, in words: never a colour alone. */
export function sourceSentence(s: SourceLine): string {
  const label = SOURCE_LABELS[s.source];
  switch (s.state) {
    case "not_set_up":
      return s.source === "openai_account"
        ? `${label} is not set up: OpenAI's figure below is our own estimate from the tokens each answer reported, unchecked.`
        : `${label} is not set up.`;
    case "not_read_yet":
      return `${label} has not been read yet; it is read every hour.`;
    case "failing":
      return `${label} could not be read (${s.lastError ?? "no reason given"}) at ${when(s.lastFailureAt)}; last read ${when(s.lastSuccessAt)}.`;
    default:
      return `${label} was last read ${when(s.lastSuccessAt)}.`;
  }
}

export default function AdminCosts() {
  const [period, setPeriod] = useState<Period | null>(null);
  const [data, setData] = useState<CostsReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [reading, setReading] = useState<{ status: "idle" | "reading" | "done" | "failed"; message?: string }>({ status: "idle" });

  const load = useCallback(async (p: Period | null) => {
    setLoading(true);
    setError(null);
    try {
      const q = p ? `?from=${p.from}&to=${p.to}` : "";
      const res = await fetch(`/api/admin/costs${q}`, { credentials: "include" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      setData(body as CostsReport);
      if (!p) setPeriod(monthOf((body as CostsReport).period.from));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(null);
  }, [load]);

  const go = (p: Period) => {
    setPeriod(p);
    void load(p);
  };

  const readNow = async () => {
    setReading({ status: "reading" });
    try {
      const res = await fetch("/api/admin/costs/read-now", { method: "POST", credentials: "include" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
      setReading({ status: "done" });
      await load(period);
    } catch (e) {
      setReading({ status: "failed", message: (e as Error).message });
    }
  };

  if (!data) {
    return (
      <AdminLayout title="Costs">
        {error ? (
          <div className="p-6 rounded-lg bg-destructive/10 border border-destructive/30 flex flex-col gap-3" role="alert">
            <div className="flex items-center gap-2 text-destructive">
              <AlertTriangle className="w-5 h-5 shrink-0" />
              <span className="font-semibold text-sm">Could not load the costs</span>
            </div>
            <p className="text-xs text-muted-foreground">({error})</p>
            <Button onClick={() => void load(period)} variant="outline" size="sm" className="self-start">
              <RefreshCw className="w-4 h-4 mr-2" /> Retry
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-2" aria-busy="true">
            {[0, 1, 2, 3].map((i) => <div key={i} className="h-16 rounded-lg bg-muted animate-pulse" />)}
          </div>
        )}
      </AdminLayout>
    );
  }

  const usdRevenue = data.revenue.find((r) => r.currency === "usd");
  const otherRevenue = data.revenue.filter((r) => r.currency !== "usd");
  // Each currency's own fees, never summed across currencies (PR #1451 round 1, 4766184681).
  const accountFees = data.revenue.filter((r) => r.accountFeesMinor !== 0);
  const failing = data.sources.filter((s) => s.state === "failing");
  const holes = data.ledger.vendors.filter((v) => v.missing).length;
  const stripeShare = data.ledger.vendors.find((v) => v.id === "stripe")?.sharePercent ?? null;
  const beforeRecording = data.firstRecordedDay && data.period.from < data.firstRecordedDay;
  const noRecord = !data.firstRecordedDay || data.period.to < data.firstRecordedDay;

  return (
    <AdminLayout title="Costs">
      <div className="flex flex-col gap-6" data-testid="costs-page">
        {/* Period */}
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => period && go(shiftMonth(period, -1))} disabled={loading}>
            Previous month
          </Button>
          <span className="font-mono text-sm" data-testid="costs-period">
            {data.period.from} to {data.period.to}
          </span>
          <Button variant="outline" size="sm" onClick={() => period && go(shiftMonth(period, 1))} disabled={loading}>
            Next month
          </Button>
          {loading && <Loader2 className="w-4 h-4 animate-spin" aria-label="Loading" />}
          <div className="flex-1" />
          <Button variant="outline" size="sm" onClick={() => void readNow()} disabled={reading.status === "reading"}>
            {reading.status === "reading" ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <RefreshCw className="w-4 h-4 mr-2" />}
            Read the bills now
          </Button>
        </div>
        {reading.status === "done" && <p className="text-xs text-muted-foreground" role="status">The bills and takings were read just now.</p>}
        {reading.status === "failed" && <p className="text-xs text-destructive" role="alert">{reading.message}</p>}
        {error && <p className="text-xs text-destructive" role="alert">Could not load that period: {error}</p>}

        {noRecord && (
          <p className="text-sm" data-testid="costs-no-record">
            No AI spending was recorded in this period: recording began on {data.firstRecordedDay ?? "the release that added it, and nothing has been recorded yet"}.
          </p>
        )}
        {!noRecord && beforeRecording && (
          <p className="text-xs text-muted-foreground">Recording began on {data.firstRecordedDay}; days before it have no AI figure.</p>
        )}

        {/* The AI pause: the stop, the warning, the pause figure (increment 4) */}
        <AiPausePanel />
        <AccountsTodayPanel />

        {/* Headline */}
        <section className="grid grid-cols-1 sm:grid-cols-3 gap-3" data-testid="costs-headline">
          <Figure label="Revenue, net of refunds and disputes" value={usdRevenue ? money(usdRevenue.netMinor, "usd") : usd(0)}
            note={data.stripeMode === "test" ? "Test mode: these are test payments, not real money." : `${usdRevenue?.charges ?? 0} payments`} warn={data.stripeMode === "test"} />
          <Figure label="Costs of running and building" value={usd(data.ledger.totalUsd)}
            note={`${CATEGORY_LABELS.running_variable} ${usd(data.ledger.byCategory.running_variable)} · ${CATEGORY_LABELS.running_fixed.toLowerCase()} ${usd(data.ledger.byCategory.running_fixed)} · building ${usd(data.ledger.byCategory.building)}`} />
          <Figure label="Net" value={data.netUsd == null ? "—" : usd(data.netUsd)} warn={holes > 0}
            note={data.netUsd == null
              ? "Revenue was not in US dollars, which is not converted."
              : holes > 0
                ? `${holes} vendor${holes === 1 ? " has" : "s have"} no amount for some days (listed below), so the true net is lower.`
                : "Revenue less every cost of the platform."} />
        </section>
        {otherRevenue.length > 0 && (
          <p className="text-xs text-muted-foreground">
            Also taken, not converted: {otherRevenue.map((r) => money(r.netMinor, r.currency)).join(", ")}.
          </p>
        )}

        {/* Sources */}
        <section className="flex flex-col gap-1" data-testid="costs-sources">
          <h2 className="text-sm font-semibold">Where these figures come from</h2>
          {failing.length > 0 && (
            <p className="text-xs text-destructive font-semibold">
              {failing.length} source{failing.length === 1 ? " is" : "s are"} not being read; the figures it feeds may be out of date.
            </p>
          )}
          <ul className="text-xs text-muted-foreground flex flex-col gap-0.5">
            {data.sources.map((s) => (
              <li key={s.source} className={s.state === "failing" ? "text-destructive" : ""} data-testid={`source-${s.source}`}>
                {sourceSentence(s)}
              </li>
            ))}
          </ul>
        </section>

        {/* Kinds of AI work */}
        <section className="flex flex-col gap-2" data-testid="costs-kinds">
          <h2 className="text-sm font-semibold">AI spending by kind of work</h2>
          <p className="text-xs text-muted-foreground">
            What this service recorded, against the same days of the previous period ({data.previous.from} to {data.previous.to}). Work nobody
            labelled, and work new in this period, are listed first whatever their size.
          </p>
          {data.ai.kinds.length === 0 ? (
            <p className="text-xs text-muted-foreground">No AI spending recorded in this period.</p>
          ) : (
            <Scroller axis="x">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-muted-foreground border-b border-border">
                    <th className="py-1 pr-3 font-medium">Kind of work</th>
                    <th className="py-1 pr-3 font-medium text-right">Recorded</th>
                    <th className="py-1 pr-3 font-medium text-right">Share</th>
                    <th className="py-1 font-medium text-right">Previous period</th>
                  </tr>
                </thead>
                <tbody>
                  {data.ai.kinds.map((k) => (
                    <tr key={k.kind} className={`border-b border-border/50 ${k.flag ? "text-amber-600" : ""}`} data-testid={`kind-${k.kind}`}>
                      <td className="py-1 pr-3">
                        {KIND_LABELS[k.kind] ?? k.kind}
                        {k.flag === "unlabelled" && <span className="ml-2 text-xs font-semibold">Not labelled: no code named this work</span>}
                        {k.flag === "new" && <span className="ml-2 text-xs font-semibold">New this period</span>}
                      </td>
                      <td className="py-1 pr-3 text-right font-mono">{usd(k.recordedUsd)}</td>
                      <td className="py-1 pr-3 text-right font-mono">{Math.round(k.share * 100)}%</td>
                      <td className="py-1 text-right font-mono">{usd(k.previousUsd)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Scroller>
          )}
          <p className="text-xs text-muted-foreground">
            By how the work was funded when it was sent: no purchase funded {usd(data.ai.unpaidUsd)} (free Hypium, checks, Max its, the site's own jobs and admin work);
            purchased Hypium funded {usd(data.ai.paidUsd)}. A failed picture whose Hypium was returned stays in the second figure here, and counts as uncovered against the pause above.
          </p>
        </section>

        {/* Providers against their bills */}
        <section className="flex flex-col gap-3" data-testid="costs-providers">
          <h2 className="text-sm font-semibold">Against the providers' bills</h2>
          {data.ai.providers.map((p) => <ProviderBlock key={p.provider} p={p} />)}
        </section>

        <VendorLedger ledger={data.ledger} entries={data.entries} shares={data.shares} onChanged={() => load(period)} />

        {/* Unit figure */}
        <section className="flex flex-col gap-1" data-testid="costs-unit">
          <h2 className="text-sm font-semibold">What one member picture costs</h2>
          {data.unit.costPerPictureUsd == null ? (
            <p className="text-xs text-muted-foreground">No member picture was delivered in this period.</p>
          ) : (
            <p className="text-sm">
              <span className="font-mono">{usd(data.unit.costPerPictureUsd, 3)}</span> per delivered picture: all member-picture spending
              (every render, retries and failed ones included, the output checks and the photo checks) of {usd(data.unit.memberPictureUsd)}, over{" "}
              {data.unit.picturesDelivered} picture{data.unit.picturesDelivered === 1 ? "" : "s"} delivered. Recorded figures, before the bills.
            </p>
          )}
          {data.unit.packs.length > 0 ? (
            <ul className="text-xs text-muted-foreground">
              {data.unit.packs.map((pk) => (
                <li key={`${pk.name}-${pk.unitAmountMinor}`}>
                  {pk.name}: {money(pk.unitAmountMinor, pk.currency)} for {pk.credits} Hy, so {money(pk.perCreditMinor, pk.currency)} per Hy
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-muted-foreground">No Hypium pack is on sale in {data.stripeMode} mode, so there is no price per Hy to compare.</p>
          )}
        </section>

        {/* Revenue detail */}
        <section className="flex flex-col gap-1" data-testid="costs-revenue">
          <h2 className="text-sm font-semibold">Revenue and Stripe's fees {data.stripeMode === "test" && <span className="text-amber-600">(test mode)</span>}</h2>
          {data.revenue.length === 0 ? (
            <p className="text-xs text-muted-foreground">No payments in this period.</p>
          ) : (
            data.revenue.map((r) => (
              <p key={r.currency} className="text-xs">
                {r.charges} payment{r.charges === 1 ? "" : "s"} of {money(r.grossMinor, r.currency)}; refunds {money(r.refundsMinor, r.currency)}; disputes{" "}
                {money(r.disputesMinor, r.currency)}; Stripe's fees on them {money(r.appFeesMinor, r.currency)}.
              </p>
            ))
          )}
          {accountFees.length > 0 && (
            <p className="text-xs text-muted-foreground" data-testid="costs-account-fees">
              The Stripe account was also charged {accountFees.map((r) => money(r.accountFeesMinor, r.currency)).join(" and ")} in its own fees (Billing,
              Radar and the like). The account serves other business too, so only Overhype.me's share counts
              {stripeShare == null ? ", and that share is not set yet: set it under Stripe below." : ` (${stripeShare}% now; each month at the share set for it).`}
              {" "}Fees in another currency are shown, not converted or counted.
            </p>
          )}
        </section>

        {/* Days */}
        <section className="flex flex-col gap-2" data-testid="costs-days">
          <h2 className="text-sm font-semibold">By day</h2>
          {data.unknownDays > 0 && (
            <p className="text-xs text-amber-600">
              {data.unknownDays} day{data.unknownDays === 1 ? "'s" : "s'"} record is incomplete or cannot be shown complete: a publish, a restart or
              a gap in recording fell in {data.unknownDays === 1 ? "it" : "them"}. Calls cut off then appear only in the providers' bills.
            </p>
          )}
          <Scroller axis="x">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-muted-foreground border-b border-border">
                  <th className="py-1 pr-3 font-medium">Day</th>
                  <th className="py-1 pr-3 font-medium text-right">AI</th>
                  <th className="py-1 pr-3 font-medium text-right">All costs</th>
                  <th className="py-1 pr-3 font-medium text-right">Revenue</th>
                  <th className="py-1 font-medium">Record</th>
                </tr>
              </thead>
              <tbody>
                {[...data.days].reverse().map((d) => (
                  <tr key={d.day} className="border-b border-border/50">
                    <td className="py-1 pr-3 font-mono text-xs">{d.day}</td>
                    <td className="py-1 pr-3 text-right font-mono">{usd(d.aiTopLineUsd)}</td>
                    <td className="py-1 pr-3 text-right font-mono">{usd(d.costUsd)}</td>
                    <td className="py-1 pr-3 text-right font-mono">{money(d.revenueNetMinor, "usd")}</td>
                    <td className={`py-1 text-xs ${d.coverage === "unknown" ? "text-amber-600" : "text-muted-foreground"}`}>
                      {d.coverage === "covered" ? "Complete" : d.coverage === "unknown" ? "Not shown complete" : "Still open"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Scroller>
        </section>
      </div>
    </AdminLayout>
  );
}

function Figure({ label, value, note, warn }: { label: string; value: string; note: string; warn?: boolean }) {
  return (
    <div className="p-4 rounded-lg border border-border bg-card flex flex-col gap-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="font-display text-3xl tracking-tight">{value}</span>
      <span className={`text-xs ${warn ? "text-amber-600 font-semibold" : "text-muted-foreground"}`}>{note}</span>
    </div>
  );
}

function ProviderBlock({ p }: { p: ProviderLine }) {
  const name = PROVIDER_LABELS[p.provider];
  return (
    <div className="flex flex-col gap-1 text-xs" data-testid={`provider-${p.provider}`}>
      <p className="text-sm">
        <strong>{name}</strong>: <span className="font-mono">{usd(p.topLineUsd)}</span>{" "}
        {p.billedDays === p.days
          ? "billed"
          : p.billedDays === 0
            ? "recorded by this service (no bill read for these days)"
            : `billed for ${p.billedDays} of ${p.days} days, recorded for the rest`}
      </p>
      <p className="text-muted-foreground">This service recorded {usd(p.recordedUsd)}.</p>
      {p.provider === "fal" ? (
        <>
          {p.matchedBilledUsd != null && p.matchedRecordedUsd != null && p.matchedRecordedUsd > 0 && (
            <p className="text-muted-foreground">
              For the calls a bill was found for: we recorded {usd(p.matchedRecordedUsd)}, fal charged {usd(p.matchedBilledUsd)}
              {Math.abs(p.matchedBilledUsd - p.matchedRecordedUsd) >= 0.005 ? ` (a difference of ${usd(p.matchedBilledUsd - p.matchedRecordedUsd)}: a price has moved)` : ""}.
            </p>
          )}
          {p.unmatchedRecordedUsd > 0 && <p className="text-muted-foreground">{usd(p.unmatchedRecordedUsd)} recorded has no bill matched to it yet.</p>}
          {p.outsideServiceUsd != null && (
            <p className="text-muted-foreground">
              {usd(p.outsideServiceUsd)} of fal's bill is outside the live service, or unrecorded: development, tests and agent runs share the account.
            </p>
          )}
        </>
      ) : (
        <>
          {p.accountBilledUsd != null ? (
            <p className="text-muted-foreground">
              OpenAI billed the account {usd(p.accountBilledUsd)} over {p.billedDays} day{p.billedDays === 1 ? "" : "s"}
              {p.scopeBilledUsd != null && p.scopeLabel ? `, of which ${usd(p.scopeBilledUsd)} on the live service's ${p.scopeLabel}` : ""}. OpenAI bills by
              the day, not by the call, so the difference from our figure can be estimation, calls we did not record, or other use of the account.
            </p>
          ) : (
            <p className="text-muted-foreground">Our figure is an estimate from the tokens each answer reported, not checked against OpenAI's bill.</p>
          )}
        </>
      )}
    </div>
  );
}
