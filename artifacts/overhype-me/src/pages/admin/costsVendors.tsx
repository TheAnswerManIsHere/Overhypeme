/**
 * @purpose The Costs page's every-other-cost section: each vendor in the inventory with its amount or a missing mark, and the forms that enter, change, end and remove a cost and set a vendor's share
 * @subsystem cost-ledger
 *
 * Launch Phase 11, increment 3 (plan docs/plans/PLAN_PHASE11_SPEND_CONTROLS.md,
 * *Every other cost of the platform*, *Admin/User UX Impact*; Issue #1460).
 * Every state is said in words: a vendor with no amount, an entry that ended,
 * a shared vendor with no share yet, a vendor not in use. A hole in the ledger
 * is listed first, in warning colour, so the total is never read as complete
 * when it is not.
 */
import { useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { AlertTriangle, Loader2 } from "lucide-react";
import { usd } from "./costsFormat";
import { Scroller } from "@/components/ui/Scroller";

export type CostCategory = "running_variable" | "running_fixed" | "building";
export type CategoryAmounts = Record<CostCategory, number>;

export interface VendorLedgerLine {
  id: string;
  name: string;
  billsFor: string;
  category: CostCategory;
  source: "ai_record" | "stripe" | "entered";
  shared: boolean;
  unused: string | null;
  sharePercent: number | null;
  totalUsd: number;
  byCategory: CategoryAmounts;
  basisDays: Record<"bill" | "record" | "entered" | "none", number>;
  missing: { reason: "no_entry" | "ended" | "gap" | "no_share"; days: number; since: string } | null;
}

export interface EntryView {
  id: number;
  vendor: string;
  entryType: "recurring" | "bill" | "allocation";
  category: CostCategory;
  label: string;
  amountUsd: number;
  period: "month" | "year" | null;
  startDay: string;
  endDay: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ShareView {
  vendor: string;
  fromDay: string;
  percent: number;
  setAt: string;
}

export interface LedgerReport {
  vendors: VendorLedgerLine[];
  byCategory: CategoryAmounts;
  totalUsd: number;
}

export const CATEGORY_LABELS: Record<CostCategory, string> = {
  running_variable: "Running, with use",
  running_fixed: "Running, fixed",
  building: "Building",
};

const TYPE_LABELS: Record<EntryView["entryType"], string> = {
  recurring: "Recurring amount",
  bill: "One bill",
  allocation: "Allocation (divides the bill)",
};

/** How a vendor's cost reached the ledger in the period, in words. */
function basisSentence(v: VendorLedgerLine): string {
  if (v.unused) return v.unused;
  if (v.source === "ai_record") return v.basisDays.bill > 0 ? `Read from ${v.name}'s bill${v.basisDays.record ? ", our record where no bill was read" : ""}.` : "Our own record of each call; no bill read for these days.";
  if (v.source === "stripe") return "Read from Stripe: this app's fees, and Overhype.me's share of the account's own charges.";
  if (v.basisDays.bill && v.basisDays.entered) return "Entered: bills where they cover the day, the recurring amount elsewhere.";
  if (v.basisDays.bill) return "Entered: the bills.";
  if (v.basisDays.entered) return "Entered: a recurring amount.";
  return "Nothing entered.";
}

/** Why a vendor's row is a hole in the ledger, in words. */
export function missingSentence(v: VendorLedgerLine): string | null {
  const m = v.missing;
  if (!m) return null;
  const days = `${m.days} day${m.days === 1 ? "" : "s"}`;
  switch (m.reason) {
    case "no_entry":
      return `${v.name}: no amount entered. Enter what it costs, or $0 if it is free.`;
    case "ended":
      return `${v.name}: its last cost ended; nothing is entered from ${m.since} (${days}).`;
    case "gap":
      return `${v.name}: nothing entered for ${days} of this period, from ${m.since}.`;
    case "no_share":
      return `${v.name} also serves other work, and Overhype.me's share is not set, so ${days} of its cost are not counted. Set the share.`;
  }
}

function thisMonth(): string {
  return new Date().toISOString().slice(0, 7);
}

async function send(method: string, url: string, body?: unknown): Promise<void> {
  const res = await fetch(url, {
    method,
    credentials: "include",
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    const b = await res.json().catch(() => ({}));
    throw new Error((b as { error?: string }).error ?? `HTTP ${res.status}`);
  }
}

const field = "bg-background border border-border rounded px-2 py-1.5 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-primary";

export function VendorLedger({ ledger, entries, shares, onChanged }: { ledger: LedgerReport; entries: EntryView[]; shares: ShareView[]; onChanged: () => Promise<void> }) {
  const [open, setOpen] = useState<string | null>(null);
  const missing = ledger.vendors.filter((v) => v.missing);
  // Holes first, in warning colour; then the rest by cost, largest first.
  const rows = [...ledger.vendors].sort((a, b) => Number(!!b.missing) - Number(!!a.missing) || b.totalUsd - a.totalUsd || a.name.localeCompare(b.name));

  return (
    <section className="flex flex-col gap-3" data-testid="costs-vendors">
      <h2 className="text-sm font-semibold">Every cost of the platform</h2>
      <p className="text-xs text-muted-foreground">
        Each vendor counts once: the bill where it is read, otherwise what is entered here. An allocation divides a vendor's cost into
        building and running, never adds to it; a bill entered for a period replaces the recurring estimate for those days; a share changed
        applies from its month on, never to an earlier one.
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs" data-testid="costs-categories">
        {(Object.keys(CATEGORY_LABELS) as CostCategory[]).map((c) => (
          <div key={c} className="p-3 rounded-lg border border-border bg-card flex flex-col">
            <span className="text-muted-foreground">{CATEGORY_LABELS[c]}</span>
            <span className="font-mono text-base">{usd(ledger.byCategory[c])}</span>
          </div>
        ))}
      </div>
      {missing.length > 0 && (
        <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs flex gap-2" role="status" data-testid="costs-missing">
          <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
          <div className="flex flex-col gap-1">
            <strong>
              {missing.length} vendor{missing.length === 1 ? " has" : "s have"} a hole in the ledger, so the costs above are short by whatever they cost.
            </strong>
            <ul className="flex flex-col gap-0.5">
              {missing.map((v) => <li key={v.id}>{missingSentence(v)}</li>)}
            </ul>
          </div>
        </div>
      )}
      <Scroller axis="x">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-muted-foreground border-b border-border">
              <th className="py-1 pr-3 font-medium">Vendor</th>
              <th className="py-1 pr-3 font-medium text-right">Running, with use</th>
              <th className="py-1 pr-3 font-medium text-right">Running, fixed</th>
              <th className="py-1 pr-3 font-medium text-right">Building</th>
              <th className="py-1 pr-3 font-medium text-right">Total</th>
              <th className="py-1 font-medium text-right">Share</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((v) => (
              <VendorRow key={v.id} v={v} open={open === v.id} onToggle={() => setOpen(open === v.id ? null : v.id)}
                entries={entries.filter((e) => e.vendor === v.id)} shares={shares.filter((s) => s.vendor === v.id)} onChanged={onChanged} />
            ))}
            <tr className="font-semibold">
              <td className="py-1 pr-3">All vendors</td>
              <td className="py-1 pr-3 text-right font-mono">{usd(ledger.byCategory.running_variable)}</td>
              <td className="py-1 pr-3 text-right font-mono">{usd(ledger.byCategory.running_fixed)}</td>
              <td className="py-1 pr-3 text-right font-mono">{usd(ledger.byCategory.building)}</td>
              <td className="py-1 pr-3 text-right font-mono" data-testid="costs-ledger-total">{usd(ledger.totalUsd)}</td>
              <td />
            </tr>
          </tbody>
        </table>
      </Scroller>
    </section>
  );
}

function VendorRow({ v, open, onToggle, entries, shares, onChanged }: {
  v: VendorLedgerLine; open: boolean; onToggle: () => void; entries: EntryView[]; shares: ShareView[]; onChanged: () => Promise<void>;
}) {
  const share = v.sharePercent == null ? (v.shared ? "not set" : "whole") : `${v.sharePercent}%`;
  return (
    <>
      <tr className={`border-b border-border/50 ${v.missing ? "text-amber-600" : v.unused ? "text-muted-foreground" : ""}`} data-testid={`vendor-${v.id}`}>
        <td className="py-1 pr-3">
          <button type="button" className="text-left underline-offset-2 hover:underline" onClick={onToggle} aria-expanded={open}>
            {v.name}
          </button>
          <span className="block text-xs text-muted-foreground">{v.billsFor}</span>
          {v.missing && <span className="block text-xs font-semibold">{v.missing.reason === "no_share" ? "Share not set" : "Missing"}</span>}
        </td>
        <td className="py-1 pr-3 text-right font-mono">{usd(v.byCategory.running_variable)}</td>
        <td className="py-1 pr-3 text-right font-mono">{usd(v.byCategory.running_fixed)}</td>
        <td className="py-1 pr-3 text-right font-mono">{usd(v.byCategory.building)}</td>
        <td className="py-1 pr-3 text-right font-mono">{usd(v.totalUsd)}</td>
        <td className="py-1 text-right text-xs">{share}</td>
      </tr>
      {open && (
        <tr className="border-b border-border/50">
          <td colSpan={6} className="py-2">
            <VendorEditor v={v} entries={entries} shares={shares} onChanged={onChanged} />
          </td>
        </tr>
      )}
    </>
  );
}

type Status = { state: "idle" | "saving" | "failed"; message?: string };

/**
 * Run one write, then reload the page's figures; a refusal is shown in place.
 * One write at a time: a second submit while one is in flight (a double-click)
 * is dropped, never sent, since an added cost is a new row each time (PR #1463
 * round 1, 4774375964). The ref closes the gap before the state re-renders.
 */
function useWrite(onChanged: () => Promise<void>) {
  const [status, setStatus] = useState<Status>({ state: "idle" });
  const pending = useRef(false);
  const run = async (fn: () => Promise<void>): Promise<boolean> => {
    if (pending.current) return false;
    pending.current = true;
    setStatus({ state: "saving" });
    try {
      await fn();
      await onChanged();
      setStatus({ state: "idle" });
      return true;
    } catch (e) {
      setStatus({ state: "failed", message: (e as Error).message });
      return false;
    } finally {
      pending.current = false;
    }
  };
  return { status, run, busy: status.state === "saving" };
}

function VendorEditor({ v, entries, shares, onChanged }: { v: VendorLedgerLine; entries: EntryView[]; shares: ShareView[]; onChanged: () => Promise<void> }) {
  const { status, run, busy } = useWrite(onChanged);
  if (v.unused) return <p className="text-xs text-muted-foreground">{v.unused}</p>;
  return (
    <div className="flex flex-col gap-3 text-xs pl-2 border-l-2 border-border" data-testid={`vendor-editor-${v.id}`}>
      <p className="text-muted-foreground">{basisSentence(v)}</p>
      {entries.length === 0 ? (
        <p className="text-muted-foreground">No cost entered for {v.name}.</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {entries.map((e) => <EntryRow key={e.id} e={e} run={run} busy={busy} />)}
        </ul>
      )}
      <AddEntry v={v} run={run} busy={busy} />
      <ShareForm v={v} shares={shares} run={run} busy={busy} />
      {status.state === "saving" && <p className="flex items-center gap-1 text-muted-foreground" role="status"><Loader2 className="w-3 h-3 animate-spin" /> Saving…</p>}
      {status.state === "failed" && <p className="text-destructive" role="alert">{status.message}</p>}
    </div>
  );
}

function describeEntry(e: EntryView): string {
  const amount = usd(e.amountUsd);
  const span = e.endDay ? `${e.startDay} to ${e.endDay}` : `from ${e.startDay}, ongoing`;
  if (e.entryType === "bill") return `${e.label}: a bill of ${amount} covering ${span}`;
  const per = e.period === "year" ? "a year" : "a month";
  if (e.entryType === "allocation") return `${e.label}: ${amount} ${per} of the bill counted as ${CATEGORY_LABELS[e.category].toLowerCase()}, ${span}`;
  return `${e.label}: ${amount} ${per}, ${CATEGORY_LABELS[e.category].toLowerCase()}, ${span}`;
}

type Run = (fn: () => Promise<void>) => Promise<boolean>;

function EntryRow({ e, run, busy }: { e: EntryView; run: Run; busy: boolean }) {
  const [mode, setMode] = useState<"view" | "change" | "end">("view");
  const [amount, setAmount] = useState(String(e.amountUsd));
  const [label, setLabel] = useState(e.label);
  const [endDay, setEndDay] = useState(e.endDay ?? new Date().toISOString().slice(0, 10));
  return (
    <li className="flex flex-col gap-1" data-testid={`entry-${e.id}`}>
      <span>{describeEntry(e)}</span>
      {mode === "view" && (
        <span className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => setMode("change")}>Correct</Button>
          {e.entryType !== "bill" && !e.endDay && <Button variant="outline" size="sm" onClick={() => setMode("end")}>End</Button>}
          <Button variant="outline" size="sm" disabled={busy} onClick={() => {
            if (window.confirm(`Remove "${e.label}"? It stops counting on every day. Use End instead if the cost was real and has stopped.`)) {
              void run(() => send("DELETE", `/api/admin/costs/entries/${e.id}`));
            }
          }}>Remove</Button>
        </span>
      )}
      {mode === "change" && (
        <form className="flex flex-wrap items-end gap-2" onSubmit={(ev) => {
          ev.preventDefault();
          void run(() => send("PATCH", `/api/admin/costs/entries/${e.id}`, { label, amountUsd: Number(amount) })).then((ok) => ok && setMode("view"));
        }}>
          <label className="flex flex-col">What it covers<input className={field} value={label} onChange={(x) => setLabel(x.target.value)} maxLength={120} /></label>
          <label className="flex flex-col">Amount, US dollars<input className={field} inputMode="decimal" value={amount} onChange={(x) => setAmount(x.target.value)} /></label>
          <Button size="sm" type="submit" disabled={busy}>Save the correction</Button>
          <Button size="sm" variant="outline" type="button" onClick={() => setMode("view")}>Cancel</Button>
          <span className="basis-full text-muted-foreground">A correction changes every day the entry covers. If the price changed, End this one and add the new amount instead.</span>
        </form>
      )}
      {mode === "end" && (
        <form className="flex flex-wrap items-end gap-2" onSubmit={(ev) => {
          ev.preventDefault();
          void run(() => send("POST", `/api/admin/costs/entries/${e.id}/end`, { endDay })).then((ok) => ok && setMode("view"));
        }}>
          <label className="flex flex-col">Last day it counts<input className={field} type="date" value={endDay} onChange={(x) => setEndDay(x.target.value)} /></label>
          <Button size="sm" type="submit" disabled={busy}>End it</Button>
          <Button size="sm" variant="outline" type="button" onClick={() => setMode("view")}>Cancel</Button>
        </form>
      )}
    </li>
  );
}

function AddEntry({ v, run, busy }: { v: VendorLedgerLine; run: Run; busy: boolean }) {
  const readBill = v.source !== "entered";
  const [entryType, setEntryType] = useState<EntryView["entryType"]>(readBill ? "allocation" : "recurring");
  // The inventory's own category, never one guessed from the period's totals (PR #1463 round 1, 4774375953); an allocation on a
  // read bill starts on building, since allocating into the bill's own category would move nothing.
  const [category, setCategory] = useState<CostCategory>(readBill ? "building" : v.category);
  const [label, setLabel] = useState("");
  const [amount, setAmount] = useState("");
  const [period, setPeriod] = useState<"month" | "year">("month");
  const [startDay, setStartDay] = useState(`${thisMonth()}-01`);
  const [endDay, setEndDay] = useState("");
  return (
    <form className="flex flex-wrap items-end gap-2" data-testid={`add-entry-${v.id}`} onSubmit={(ev) => {
      ev.preventDefault();
      void run(() => send("POST", "/api/admin/costs/entries", {
        vendor: v.id, entryType, category, label, amountUsd: Number(amount),
        period: entryType === "bill" ? null : period, startDay, endDay: endDay || null,
      })).then((ok) => ok && (setLabel(""), setAmount(""), setEndDay("")));
    }}>
      <span className="basis-full font-semibold">
        {readBill ? `Divide ${v.name}'s bill` : `Add a cost for ${v.name}`}
      </span>
      {readBill ? (
        <span className="basis-full text-muted-foreground">
          {v.name}'s bill is read, so an entry here only says how much of it is building (or another category); it never adds to the total.
        </span>
      ) : (
        <label className="flex flex-col">Kind
          <select className={field} value={entryType} onChange={(x) => setEntryType(x.target.value as EntryView["entryType"])}>
            {(["recurring", "bill", "allocation"] as const).map((t) => <option key={t} value={t}>{TYPE_LABELS[t]}</option>)}
          </select>
        </label>
      )}
      <label className="flex flex-col">What it covers<input className={field} value={label} onChange={(x) => setLabel(x.target.value)} maxLength={120} placeholder="Core plan" required /></label>
      <label className="flex flex-col">Amount, US dollars<input className={field} inputMode="decimal" value={amount} onChange={(x) => setAmount(x.target.value)} placeholder="25.00" required /></label>
      {entryType !== "bill" && (
        <label className="flex flex-col">Every
          <select className={field} value={period} onChange={(x) => setPeriod(x.target.value as "month" | "year")}>
            <option value="month">month</option>
            <option value="year">year</option>
          </select>
        </label>
      )}
      <label className="flex flex-col">Counts as
        <select className={field} value={category} onChange={(x) => setCategory(x.target.value as CostCategory)}>
          {(Object.keys(CATEGORY_LABELS) as CostCategory[]).map((c) => <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>)}
        </select>
      </label>
      <label className="flex flex-col">{entryType === "bill" ? "First day it covers" : "From"}<input className={field} type="date" value={startDay} onChange={(x) => setStartDay(x.target.value)} required /></label>
      <label className="flex flex-col">{entryType === "bill" ? "Last day it covers" : "Until (optional)"}
        <input className={field} type="date" value={endDay} onChange={(x) => setEndDay(x.target.value)} required={entryType === "bill"} />
      </label>
      <Button size="sm" type="submit" disabled={busy}>{readBill ? "Save the allocation" : "Add the cost"}</Button>
    </form>
  );
}

function ShareForm({ v, shares, run, busy }: { v: VendorLedgerLine; shares: ShareView[]; run: Run; busy: boolean }) {
  const [percent, setPercent] = useState(v.sharePercent == null ? "" : String(v.sharePercent));
  const [fromMonth, setFromMonth] = useState(thisMonth());
  return (
    <form className="flex flex-wrap items-end gap-2" data-testid={`share-${v.id}`} onSubmit={(ev) => {
      ev.preventDefault();
      void run(() => send("PUT", "/api/admin/costs/shares", { vendor: v.id, percent: Number(percent), fromMonth }));
    }}>
      <span className="basis-full font-semibold">Overhype.me's share</span>
      <span className="basis-full text-muted-foreground">
        {v.shared
          ? `${v.name} also serves other work, so only Overhype.me's share of it counts${v.source === "stripe" ? " (of the account's own charges; this app's own fees count whole)" : ""}.`
          : `${v.name} counts whole unless a share is set.`}{" "}
        A share applies from the month you choose, this month or later, and never changes an earlier month.
        {shares.length > 0 && ` Set so far: ${shares.map((s) => `${s.percent}% from ${s.fromDay.slice(0, 7)}`).join("; ")}.`}
      </span>
      <label className="flex flex-col">Share, percent<input className={field} inputMode="decimal" value={percent} onChange={(x) => setPercent(x.target.value)} placeholder="50" required /></label>
      <label className="flex flex-col">From the month<input className={field} type="month" value={fromMonth} min={thisMonth()} onChange={(x) => setFromMonth(x.target.value)} required /></label>
      <Button size="sm" type="submit" disabled={busy}>Set the share</Button>
    </form>
  );
}
