/**
 * @purpose The member sheet's Billing tab (plan docs/plans/PLAN_ADMIN_USERS_SUPPORT.md, increment 2): every membership source with its status, period, grace, disputes and whether it gives access today; Legendary for Life granted or revoked with the reason asked; a re-check of this member against Stripe, with its status and its result in words; what the check against Stripe holds about them; their credit purchases with refunds and disputes; their payment history, paged; their Stripe customer; and their AI spend and limit. Refunds and cancellations stay in Stripe, one link away, in the right mode.
 * @subsystem payments
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { CreditCard, Infinity as InfinityIcon, Loader2, RefreshCw, Save } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/textarea";
import { SpendInline } from "@/components/ui/SpendHistory";
import { StripeLink } from "@/components/StripeLink";
import { eventLabel, formatAmount } from "@/components/subscriptionHelpers";
import { formatShortDate } from "@/lib/formatDate";
import { Field, Fields, InstantSwitch, runSave, SaveStatus, Section, type SaveState, type TabProps } from "./sheetParts";
import {
  loadBilling,
  loadCheckItemsPage,
  loadMember,
  loadPaymentHistory,
  loadPurchasesPage,
  loadStripeCheck,
  memberAction,
  patchMember,
  startStripeCheck,
  when,
  type AdminMember,
  type MemberBilling,
  type MemberCheckItem,
  type MemberCreditPurchase,
  type Page,
  type MemberBillingSource,
  type MemberStripeCheckStatus,
  type MemberStripeCheckSummary,
  type PaymentEvent,
} from "./memberSheetView";

/** How often a re-check in progress is read again. */
const RECHECK_POLL_MS = 2_000;
/** The longest a grant or revoke reason may be (the server keeps it on the membership record). */
const REASON_MAX = 500;

const day = (iso: string | null | undefined) => (iso ? formatShortDate(iso) : null);

const SOURCE_TYPE_WORDS: Record<string, string> = {
  stripe_subscription: "Subscription",
  stripe_lifetime_payment: "Legendary for Life purchase",
  admin_grant: "Legendary for Life, granted by an admin",
};

/** The membership policy's reason a source gives no access (lib/membershipState.ts, qualifySource), in words. */
const NOT_GIVING_WORDS: Record<string, string> = {
  not_membership_product: "not a membership product",
  access_hold: "held while a dispute is open",
  dispute_loss: "a chargeback was lost",
  lifecycle: "ended or not active",
  grace_expired: "its grace period ran out",
  other_mode: "recorded in the other Stripe mode (test or live)",
};

const words = (code: string) => code.replace(/_/g, " ");

/** One membership source, in full. */
function SourceCard({ source, liveMode }: { source: MemberBillingSource; liveMode: boolean }) {
  const mode = source.livemode ?? liveMode;
  return (
    <li className="border border-border rounded-sm p-3 space-y-2" data-testid={`member-billing-source-${source.id}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-bold text-foreground">
          {SOURCE_TYPE_WORDS[source.sourceType] ?? words(source.sourceType)}
          {source.plan && <span className="font-normal text-muted-foreground"> · {source.plan}</span>}
        </p>
        <span
          data-testid={`member-billing-source-${source.id}-access`}
          className={`px-2 py-0.5 text-xs font-semibold rounded-sm border ${source.givesAccess ? "border-green-600/40 bg-green-600/10 text-green-600 dark:text-green-400" : "border-border bg-muted text-muted-foreground"}`}
        >
          {source.givesAccess ? "Gives Legendary" : `No access: ${NOT_GIVING_WORDS[source.notGivingReason ?? ""] ?? words(source.notGivingReason ?? "not active")}`}
        </span>
      </div>
      <Fields>
        <Field label="Status">{words(source.lifecycleStatus)}</Field>
        <Field label="Started">{day(source.createdAt) ?? "—"}</Field>
        {source.sourceType === "stripe_subscription" && (
          <Field label={source.cancelAtPeriodEnd ? "Ends" : "Renews"}>{day(source.currentPeriodEnd) ?? "—"}</Field>
        )}
        {source.sourceType !== "admin_grant" && source.amount != null && source.currency && <Field label="Paid">{formatAmount(source.amount, source.currency)}</Field>}
        {source.sourceType !== "admin_grant" && <Field label="Mode">{mode ? "Live" : "Test"}</Field>}
        {source.graceStartedAt && (
          <Field label="Grace period">
            <span className="text-amber-600">Payment failed {day(source.graceStartedAt)}; access ends {day(source.graceExpiresAt) ?? "when Stripe gives up"}</span>
          </Field>
        )}
        {source.disputeLossRevokedAt && <Field label="Chargeback lost"><span className="text-destructive">{day(source.disputeLossRevokedAt)}</span></Field>}
      </Fields>
      {source.sourceType === "admin_grant" && (
        <div className="text-xs text-muted-foreground space-y-0.5">
          <p>Granted by {source.grantedByAdminLabel ?? "an admin"}{source.grantReason ? `: “${source.grantReason}”` : ""}</p>
          {source.revokedAt && (
            <p className="text-destructive">Revoked {day(source.revokedAt)} by {source.revokedByAdminLabel ?? "an admin"}{source.revokedReason ? `: “${source.revokedReason}”` : ""}</p>
          )}
        </div>
      )}
      {source.disputes.length > 0 && (
        <ul className="text-xs space-y-1" aria-label="Disputes">
          {source.disputes.map((d) => (
            <li key={d.stripeDisputeId} className={`flex flex-wrap items-center gap-x-2 ${d.isTerminal ? "text-muted-foreground" : "text-destructive font-semibold"}`}>
              <span>Dispute {words(d.status)}{d.isTerminal ? "" : " (open: access is held)"}, opened {day(d.firstSeenAt)}</span>
              <StripeLink entity="disputes" id={d.stripeDisputeId} liveMode={mode} label={d.stripeDisputeId} className="inline-flex items-center gap-1 font-mono text-muted-foreground hover:text-primary hover:underline" />
            </li>
          ))}
        </ul>
      )}
      {source.providerRef && (
        <StripeLink
          entity={source.sourceType === "stripe_subscription" ? "subscriptions" : "payment_intents"}
          id={source.providerRef}
          liveMode={mode}
          label={`Open in Stripe: ${source.providerRef}`}
          className="inline-flex items-center gap-1 text-xs font-mono text-muted-foreground hover:text-primary hover:underline break-all"
        />
      )}
    </li>
  );
}

/**
 * Legendary for Life: Grant, or Revoke an admin grant, each asking why. The
 * reason is kept on the membership record with the admin's name. A paid
 * lifetime purchase gets neither button: un-selling it is a refund, in Stripe.
 */
function LifetimeControl({ member, billing, onMember, onDirty, onChanged }: TabProps & { billing: MemberBilling; onChanged: () => void }) {
  const [asking, setAsking] = useState<"grant" | "revoke" | null>(null);
  const [reason, setReason] = useState("");
  const [state, setState] = useState<SaveState>({ kind: "idle" });
  const dirty = asking !== null && reason.trim() !== "";
  useEffect(() => { onDirty("the Legendary for Life reason", dirty); return () => onDirty("the Legendary for Life reason", false); }, [dirty, onDirty]);
  const kind = billing.hasActiveAdminGrant ? "revoke" : billing.isLifetime ? null : "grant";

  async function submit() {
    if (!asking || !reason.trim()) return;
    const doing = asking;
    const done = await runSave(setState, async () => {
      const body = await memberAction<{ user?: AdminMember }>(member.id, `${doing}-lifetime`, { reason: reason.trim() });
      if (body.user) onMember(body.user);
      return doing === "grant" ? "Legendary for Life granted." : "Legendary for Life revoked.";
    }, `${doing === "grant" ? "Grant" : "Revoke"} failed`);
    if (done) { setAsking(null); setReason(""); onChanged(); }
  }

  return (
    <div className="space-y-2">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2 text-sm">
          <InfinityIcon className={`w-4 h-4 mt-0.5 ${billing.isLifetime ? "text-amber-400" : "text-muted-foreground"}`} />
          <p>
            <span className="font-semibold text-foreground">Legendary for Life: </span>
            <span className="text-muted-foreground">{billing.hasActiveAdminGrant ? "granted by an admin" : billing.isLifetime ? "bought" : "no"}</span>
          </p>
        </div>
        {kind && asking === null && (
          <Button
            size="sm"
            variant="outline"
            className={kind === "grant" ? "text-amber-500 border-amber-500/40" : "text-destructive border-destructive/40"}
            onClick={() => { setAsking(kind); setState({ kind: "idle" }); }}
            data-testid={`member-lifetime-${kind}`}
          >
            {kind === "grant" ? "Grant" : "Revoke"}
          </Button>
        )}
      </div>
      {asking && (
        <div className="space-y-2" data-testid="member-lifetime-reason-form">
          <label htmlFor="member-lifetime-reason" className="block text-xs text-muted-foreground">
            {asking === "grant" ? "Why grant Legendary for Life?" : "Why revoke it?"} Kept on their membership record with your name.
          </label>
          <Textarea id="member-lifetime-reason" value={reason} onChange={(e) => { setReason(e.target.value); setState({ kind: "idle" }); }} rows={2} maxLength={REASON_MAX} data-testid="member-lifetime-reason" />
          <div className="flex gap-2">
            <Button
              size="sm"
              onClick={() => void submit()}
              disabled={!reason.trim() || state.kind === "saving"}
              isLoading={state.kind === "saving"}
              className={asking === "revoke" ? "bg-destructive hover:bg-destructive/90 text-destructive-foreground border-destructive" : undefined}
              data-testid="member-lifetime-confirm"
            >
              {asking === "grant" ? "Grant Legendary for Life" : "Revoke Legendary for Life"}
            </Button>
            <Button size="sm" variant="outline" onClick={() => { setAsking(null); setReason(""); }} disabled={state.kind === "saving"}>Cancel</Button>
          </div>
        </div>
      )}
      <SaveStatus state={state} testId="member-lifetime-status" />
    </div>
  );
}

/** The re-check against Stripe: its button, where it stands, and its result in words. */
function RecheckSection({ member, onFinished }: { member: AdminMember; onFinished: () => void }) {
  const [status, setStatus] = useState<MemberStripeCheckStatus | null>(null);
  const [error, setError] = useState("");
  const [starting, setStarting] = useState(false);
  /** A job this panel has seen queued or reading, whoever started it: its end refreshes billing and the member once. */
  const runningJob = useRef<number | null>(null);

  const read = useCallback(async (signal?: AbortSignal) => {
    try {
      const next = await loadStripeCheck(member.id, signal);
      if (next.state === "queued" || next.state === "reading") runningJob.current = next.jobId;
      setStatus(next);
      setError("");
    } catch (err) {
      if (!signal?.aborted) setError(err instanceof Error ? err.message : "Couldn't read the re-check.");
    }
  }, [member.id]);
  useEffect(() => { const ctrl = new AbortController(); void read(ctrl.signal); return () => ctrl.abort(); }, [read]);

  // While a re-check runs, its status is read on an interval, whatever each read returns: a failed read
  // keeps the last known state and the next one tries again (the async-status rule; GagFoldPanel's pattern).
  const running = status?.state === "queued" || status?.state === "reading";
  useEffect(() => {
    if (!running) return;
    const ctrl = new AbortController();
    const t = setInterval(() => { void read(ctrl.signal); }, RECHECK_POLL_MS);
    return () => { clearInterval(t); ctrl.abort(); };
  }, [running, read]);
  // A re-check seen running that then finishes may have changed the member: read them and their billing again, once.
  // One already finished when the tab first reads it was read fresh with the tab, so it refreshes nothing.
  useEffect(() => {
    if (status && (status.state === "done" || status.state === "failed") && runningJob.current === status.jobId) {
      runningJob.current = null;
      onFinished();
    }
  }, [status, onFinished]);

  async function start() {
    setStarting(true);
    setError("");
    try {
      const next = await startStripeCheck(member.id);
      if (next.state !== "none") runningJob.current = next.jobId;
      setStatus(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The re-check could not be started.");
    } finally {
      setStarting(false);
    }
  }

  return (
    <Section title="Re-check against Stripe" testId="member-stripe-recheck" aside={<RefreshCw className="w-3.5 h-3.5 text-primary" />}>
      <p className="text-xs text-muted-foreground">
        Reads this member&apos;s own Stripe records and ours, finds a payment we have no record of, and puts right what Stripe shows, under the same rules as the daily check.
      </p>
      <div className="flex items-center gap-3 flex-wrap">
        <Button variant="outline" onClick={() => void start()} disabled={running || starting} isLoading={starting} data-testid="member-stripe-recheck-start">
          <RefreshCw className="w-4 h-4" /> Re-check this member
        </Button>
        <span className="text-xs" data-testid="member-stripe-recheck-state" role="status"><RecheckState status={status} /></span>
      </div>
      {error && (
        <p className="text-xs text-destructive flex items-center gap-2" role="alert" data-testid="member-stripe-recheck-error">
          {running ? <span className="inline-flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin" /> {error} Trying again…</span> : error}
          {!running && <Button size="sm" variant="outline" onClick={() => void read()}>Retry</Button>}
        </p>
      )}
      {status?.state === "done" && <RecheckResult summary={status.summary} />}
    </Section>
  );
}

/** Where the re-check stands, in words. */
function RecheckState({ status }: { status: MemberStripeCheckStatus | null }) {
  if (status === null) return <Loader2 className="w-3.5 h-3.5 animate-spin" aria-label="Reading" />;
  switch (status.state) {
    case "none": return <span className="text-muted-foreground">Not re-checked yet.</span>;
    case "queued": return <span className="inline-flex items-center gap-1 text-muted-foreground"><Loader2 className="w-3 h-3 animate-spin" /> Waiting to start…</span>;
    case "reading": return <span className="inline-flex items-center gap-1 text-muted-foreground"><Loader2 className="w-3 h-3 animate-spin" /> Reading Stripe…</span>;
    case "failed": return <span className="text-destructive">Could not finish ({when(status.finishedAt)}): {status.error}</span>;
    case "done": return <span className="text-muted-foreground">Finished {when(status.finishedAt)}.</span>;
  }
}

function RecheckResult({ summary }: { summary: MemberStripeCheckSummary }) {
  const lines: Array<{ tone: "ok" | "warn" | "bad"; text: string }> = [];
  if (!summary.complete) {
    lines.push({ tone: "bad", text: `Not everything could be read, so nothing was put right: ${summary.incomplete.join("; ")}.` });
  }
  if (summary.noCustomer) lines.push({ tone: "warn", text: "No Stripe customer is linked to this member, so only our own records could be checked; a payment made elsewhere could not be looked for." });
  lines.push({ tone: "ok", text: `Read ${summary.examined} Stripe ${summary.examined === 1 ? "object" : "objects"} (${summary.mode} mode).` });
  if (summary.complete && summary.repaired.length === 0 && summary.remaining.length === 0 && summary.held.length === 0 && summary.notRepaired.length === 0) {
    lines.push({ tone: "ok", text: "Everything matched Stripe." });
  }
  for (const r of summary.repaired) lines.push({ tone: "ok", text: `Put right: ${r.sentence}${r.removed ? " (this removed access or credits)" : ""}` });
  for (const h of summary.held) lines.push({ tone: "warn", text: `Not applied, because it would remove access or credits beyond the limit set in Settings: ${h}` });
  for (const n of summary.notRepaired) lines.push({ tone: "bad", text: `Could not be put right (${n.reason}): ${n.sentence}` });
  const tried = new Set([...summary.held, ...summary.notRepaired.map((n) => n.sentence)]);
  for (const r of summary.remaining.filter((x) => !tried.has(x))) lines.push({ tone: "warn", text: `Needs a person, in Stripe's dashboard: ${r}` });
  for (const f of summary.foreign) lines.push({ tone: "warn", text: `${f} is on this member's Stripe customer but belongs to a different account. It was left alone.` });
  if (summary.resolved > 0) lines.push({ tone: "ok", text: `${summary.resolved} earlier ${summary.resolved === 1 ? "item is" : "items are"} now resolved.` });
  return (
    <ul className="text-xs space-y-1" data-testid="member-stripe-recheck-result">
      {lines.map((l, i) => (
        <li key={i} className={l.tone === "bad" ? "text-destructive" : l.tone === "warn" ? "text-amber-600" : "text-foreground"}>{l.text}</li>
      ))}
    </ul>
  );
}

/**
 * One of the tab's paged lists: its first page arrives with the billing read,
 * and Show more appends the next, so every record is reachable and appears
 * once. A failed page says so and can be tried again.
 */
function usePagedList<T>(first: Page<T> | undefined, fetchPage: (offset: number) => Promise<Page<T>>) {
  const [rows, setRows] = useState<T[]>(first?.rows ?? []);
  const [total, setTotal] = useState(first?.total ?? 0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { setRows(first?.rows ?? []); setTotal(first?.total ?? 0); setError(""); }, [first]);
  const more = async () => {
    setLoading(true);
    setError("");
    try {
      const page = await fetchPage(rows.length);
      setRows((prev) => [...prev, ...page.rows]);
      setTotal(page.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't load more.");
    } finally {
      setLoading(false);
    }
  };
  return { rows, total, loading, error, more };
}

/** "Showing N of M", Show more while any are left, and a failed page in words. */
function ListFooter({ shown, total, loading, error, onMore, testId }: { shown: number; total: number; loading: boolean; error: string; onMore: () => void; testId: string }) {
  if (total <= shown && !error) return total > 0 ? <p className="text-xs text-muted-foreground" data-testid={`${testId}-count`}>Showing all {total}</p> : null;
  return (
    <div className="space-y-1">
      <p className="text-xs text-muted-foreground" data-testid={`${testId}-count`}>Showing {shown} of {total}</p>
      {error && <p className="text-xs text-destructive" role="alert">{error}</p>}
      <Button size="sm" variant="outline" onClick={onMore} isLoading={loading} data-testid={`${testId}-more`}>{error ? "Try again" : "Show more"}</Button>
    </div>
  );
}

/** The member's payment history, newest first, 25 at a time. */
function PaymentHistory({ member, liveMode }: { member: AdminMember; liveMode: boolean }) {
  const [rows, setRows] = useState<PaymentEvent[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState("");
  const [more, setMore] = useState(false);
  const seq = useRef(0);
  const load = useCallback(async (offset: number) => {
    const mine = ++seq.current;
    setError("");
    if (offset > 0) setMore(true);
    try {
      const page = await loadPaymentHistory(member.id, offset);
      if (mine !== seq.current) return;
      setTotal(page.total);
      setRows((prev) => (offset === 0 ? page.rows : [...(prev ?? []), ...page.rows]));
    } catch (err) {
      if (mine === seq.current) setError(err instanceof Error ? err.message : "Couldn't load the payment history.");
    } finally {
      if (mine === seq.current) setMore(false);
    }
  }, [member.id]);
  useEffect(() => { setRows(null); void load(0); }, [load]);

  return (
    <Section title="Payment history" testId="member-billing-history">
      {error ? (
        <p className="text-sm text-destructive flex items-center gap-2" role="alert">{error} <Button size="sm" variant="outline" onClick={() => void load(rows?.length ?? 0)}>Retry</Button></p>
      ) : rows === null ? (
        <p className="text-sm text-muted-foreground flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Loading the payment history…</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No payments yet.</p>
      ) : (
        <>
          <p className="text-xs text-muted-foreground" data-testid="member-billing-history-count">Showing {rows.length} of {total}</p>
          <ul className="text-xs divide-y divide-border border border-border rounded-sm">
            {rows.map((r) => (
              <li key={r.id} className="px-2 py-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                <span className="text-muted-foreground font-mono">{formatShortDate(r.createdAt)}</span>
                <span className="font-semibold">{eventLabel(r.event)}</span>
                {r.plan && <span className="text-muted-foreground">{r.plan}</span>}
                {r.amount != null && r.currency && <span>{formatAmount(r.amount, r.currency)}</span>}
                {r.performedByAdminLabel && <span className="text-muted-foreground">by {r.performedByAdminLabel}</span>}
                {r.stripeInvoiceId && <StripeLink entity="invoices" id={r.stripeInvoiceId} liveMode={liveMode} />}
                {!r.stripeInvoiceId && r.stripePaymentIntentId && <StripeLink entity="payment_intents" id={r.stripePaymentIntentId} liveMode={liveMode} />}
                {r.stripeDisputeId && <StripeLink entity="disputes" id={r.stripeDisputeId} liveMode={liveMode} />}
              </li>
            ))}
          </ul>
          {rows.length < total && (
            <Button size="sm" variant="outline" onClick={() => void load(rows.length)} isLoading={more} data-testid="member-billing-history-more">Show more</Button>
          )}
        </>
      )}
    </Section>
  );
}

/** The monthly AI limit override: a typed form, saved by its own button. */
function AiLimit({ member, onMember, onDirty }: TabProps) {
  const stored = member.monthlyGenerationLimitOverrideUsd ?? "";
  const [limit, setLimit] = useState(stored);
  const [state, setState] = useState<SaveState>({ kind: "idle" });
  useEffect(() => { setLimit(stored); }, [stored]);
  const limitNumber = limit.trim() === "" ? null : Number(limit);
  const valid = limitNumber === null || (Number.isFinite(limitNumber) && limitNumber >= 0);
  const dirty = (limit.trim() === "" ? "" : String(Number(limit))) !== (stored === "" ? "" : String(Number(stored)));
  useEffect(() => { onDirty("the monthly AI limit", dirty); return () => onDirty("the monthly AI limit", false); }, [dirty, onDirty]);
  async function save() {
    await runSave(setState, async () => { onMember(await patchMember(member.id, { monthlyGenerationLimitOverrideUsd: limitNumber })); }, "Couldn't save.");
  }
  return (
    <div>
      <label htmlFor="member-limit" className="block text-xs font-bold uppercase tracking-wider text-muted-foreground mb-1">Monthly AI limit override (USD)</label>
      <div className="flex gap-2">
        <Input id="member-limit" type="number" min="0" step="0.01" value={limit} onChange={(e) => { setLimit(e.target.value); setState({ kind: "idle" }); }} placeholder="Blank uses the global default" className="flex-1" data-testid="member-limit-input" />
        <Button onClick={() => void save()} disabled={!dirty || !valid || state.kind === "saving"} isLoading={state.kind === "saving"} data-testid="member-limit-save">
          <Save className="w-4 h-4" /> Save
        </Button>
      </div>
      <p className="text-xs text-muted-foreground mt-1">
        {!valid ? <span className="text-destructive">Enter an amount of zero or more, or leave it blank.</span>
          : stored ? <span className="text-yellow-500 font-medium">Override active: ${Number(stored).toFixed(2)} a month.</span>
          : "Blank inherits the global Legendary budget (admin config)."}
      </p>
      <SaveStatus state={state} />
    </div>
  );
}

/** What the check against Stripe holds about the member, open first, paged. */
function CheckItems({ member, first }: { member: AdminMember; first: Page<MemberCheckItem> }) {
  const list = usePagedList(first, (offset) => loadCheckItemsPage(member.id, offset));
  return (
    <Section title="Check against Stripe" testId="member-billing-check-items">
      {list.rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">The check against Stripe has found nothing about this member.</p>
      ) : (
        <ul className="text-xs space-y-1.5">
          {list.rows.map((i) => (
            <li key={i.id} className={i.status === "open" ? "text-amber-600" : "text-muted-foreground"}>
              <span className="font-semibold">{i.status === "open" ? "Open" : `Resolved ${day(i.resolvedAt) ?? ""}`}</span>
              {" · "}found {day(i.firstSeenAt)}{i.livemode ? "" : " (test mode)"}: {i.sentence}
            </li>
          ))}
        </ul>
      )}
      <ListFooter shown={list.rows.length} total={list.total} loading={list.loading} error={list.error} onMore={() => void list.more()} testId="member-billing-check-items" />
    </Section>
  );
}

/** The member's credit packs and membership credits, newest first, paged, each with its refunds and disputes. */
function Purchases({ member, first }: { member: AdminMember; first: Page<MemberCreditPurchase> }) {
  const list = usePagedList(first, (offset) => loadPurchasesPage(member.id, offset));
  return (
    <Section title="Credit purchases" testId="member-billing-purchases">
      {list.rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No credit packs or membership credits bought.</p>
      ) : (
        <ul className="text-xs divide-y divide-border border border-border rounded-sm">
          {list.rows.map((p) => (
            <li key={p.id} className="px-2 py-1.5 space-y-0.5" data-testid={`member-billing-purchase-${p.id}`}>
              <div className="flex flex-wrap items-center gap-x-3">
                <span className="text-muted-foreground font-mono">{formatShortDate(p.createdAt)}</span>
                <span className="font-semibold">{p.kind === "pack" ? "Credit pack" : "Membership credits"}</span>
                <span>{formatAmount(p.amountCents, p.currency)}</span>
                <span>{p.creditsGranted} credits, {p.creditsUnspent} unspent</span>
                {!p.livemode && <span className="text-muted-foreground">test mode</span>}
                <StripeLink entity="payment_intents" id={p.stripePaymentIntentId} liveMode={p.livemode} />
              </div>
              {(p.refundedCents > 0 || p.disputedCents > 0 || p.disputeOpen) && (
                <p className={p.disputeOpen ? "text-destructive font-semibold" : "text-muted-foreground"}>
                  {p.refundedCents > 0 && `Refunded ${formatAmount(p.refundedCents, p.currency)}. `}
                  {p.disputedCents > 0 && `Disputed ${formatAmount(p.disputedCents, p.currency)}. `}
                  {p.disputeOpen && "A dispute is open."}
                </p>
              )}
              {p.suggestedRefundCents > 0 && (
                <p className="text-muted-foreground">A refund of the unspent credits would be {formatAmount(p.suggestedRefundCents, p.currency)}.</p>
              )}
            </li>
          ))}
        </ul>
      )}
      <ListFooter shown={list.rows.length} total={list.total} loading={list.loading} error={list.error} onMore={() => void list.more()} testId="member-billing-purchases" />
    </Section>
  );
}

export function BillingTab({ member, onMember, onDirty }: TabProps) {
  const [data, setData] = useState<MemberBilling | null>(null);
  const [loadError, setLoadError] = useState("");
  const [historyKey, setHistoryKey] = useState(0);
  const seq = useRef(0);
  const load = useCallback(() => {
    const mine = ++seq.current;
    setLoadError("");
    loadBilling(member.id)
      .then((body) => { if (mine === seq.current) setData(body); })
      .catch((err: unknown) => { if (mine === seq.current) setLoadError(err instanceof Error ? err.message : "Couldn't load billing."); });
  }, [member.id]);
  useEffect(() => { setData(null); load(); }, [load]);

  // After a grant, a revoke or a re-check: billing, its history and the member (tier and flags) are read again.
  const refreshAll = useCallback(() => {
    load();
    setHistoryKey((k) => k + 1);
    loadMember(member.id).then(onMember).catch(() => { /* the sheet's own read reports a failure */ });
  }, [load, member.id, onMember]);

  const liveMode = data?.liveMode ?? false;
  const tabProps = { member, onMember, onDirty };

  return (
    <div className="space-y-3">
      <Section title="Membership" testId="member-billing-membership" aside={<CreditCard className="w-3.5 h-3.5 text-primary" />}>
        {loadError ? (
          <p className="text-sm text-destructive flex items-center gap-2" role="alert">{loadError} <Button size="sm" variant="outline" onClick={load}>Retry</Button></p>
        ) : !data ? (
          <p className="text-sm text-muted-foreground flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Loading billing…</p>
        ) : (
          <>
            <LifetimeControl {...tabProps} billing={data} onChanged={refreshAll} />
            {data.sources.length === 0 ? (
              <p className="text-sm text-muted-foreground">No membership, bought or granted.</p>
            ) : (
              <ul className="space-y-2" data-testid="member-billing-sources">
                {data.sources.map((s) => <SourceCard key={s.id} source={s} liveMode={liveMode} />)}
              </ul>
            )}
            <p className="text-xs text-muted-foreground">Refunds and cancellations are made in Stripe: open the subscription or payment above.</p>
          </>
        )}
      </Section>

      <RecheckSection member={member} onFinished={refreshAll} />

      {data && <CheckItems member={member} first={data.checkItems} />}

      {data && <Purchases member={member} first={data.purchases} />}

      <PaymentHistory key={historyKey} member={member} liveMode={liveMode} />

      <Section title="Stripe">
        <Fields>
          <Field label="Customer">
            {member.stripeCustomerId ? (
              data ? <StripeLink entity="customers" id={member.stripeCustomerId} liveMode={liveMode} label={member.stripeCustomerId} className="text-sm font-mono text-primary hover:underline break-all" />
                : <span className="font-mono text-sm">{member.stripeCustomerId}</span>
            ) : "None yet"}
          </Field>
        </Fields>
        <InstantSwitch
          id="admin-user-may-test-purchase"
          label={<>May make test purchases{member.mayTestPurchaseIsDefault && <span className="ml-1 text-xs font-normal text-muted-foreground">(admin default)</span>}</>}
          note="Lets this account buy with Stripe's test card while payments are in test mode. Has no effect in live mode."
          checked={member.mayTestPurchase}
          save={async (next) => { onMember(await patchMember(member.id, { mayTestPurchase: next })); }}
          testId="admin-user-may-test-purchase"
        />
      </Section>

      <Section title="AI spend">
        <SpendInline userId={member.id} isAdmin />
        <AiLimit {...tabProps} />
      </Section>
    </div>
  );
}
