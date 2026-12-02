/**
 * @purpose Fold every vendor's cost into the ledger once: the bill where one is read, otherwise what was entered, with shares and allocations dividing a cost and never adding to it, and every hole marked missing
 * @subsystem cost-ledger
 *
 * Launch Phase 11, increment 3 (plan docs/plans/PLAN_PHASE11_SPEND_CONTROLS.md,
 * *Every other cost of the platform*, *Each expense counts once*; Issue #1460).
 * Pure: the report reads the rows and hands them here, so the rules below are
 * tested without a database.
 *
 * Per vendor and UTC day, one authoritative amount:
 *  - **fal and OpenAI** (`ai_record`): the AI top line the report already
 *    folds, the day's bill where read and our record where not. An entry on
 *    them can only be an allocation.
 *  - **Stripe**: this app's own fees, plus Overhype.me's share of the
 *    account's own charges (the account serves other business). US dollars
 *    only; other currencies stay shown apart, unconverted.
 *  - **Entered vendors**: bills covering the day, spread over the days they
 *    cover; on a day no bill covers, the recurring entries, spread over their
 *    month or year. So an estimate entered before a bill arrives is replaced
 *    by it, day by day, and never added to it.
 * Then:
 *  - **A share** in effect that day (the latest from-day at or before it)
 *    keeps that part. A vendor known to serve other work counts nothing until
 *    a share is set, and shows as missing one. A share never rewrites an
 *    earlier day: each day uses the share in effect on it.
 *  - **Allocations** move part of what is counted into their category (fal's
 *    development runs into building; Replit's Agent out of its hosting bill),
 *    capped at the amount, so the vendor's total is unchanged.
 * A day up to today with no amount for an entered vendor, or with an amount
 * and no share for a shared one, is missing; the page lists it.
 */
import type { CostCategory, VendorCostEntryType, VendorCostPeriod } from "@workspace/db/schema";
import { COST_CATEGORIES } from "@workspace/db/schema";
import type { Vendor } from "./inventory";
import { spanDays } from "./record";

export interface LedgerEntry {
  id: number;
  vendor: string;
  entryType: VendorCostEntryType;
  category: CostCategory;
  label: string;
  amountUsd: number;
  period: VendorCostPeriod | null;
  startDay: string;
  endDay: string | null;
}

export interface LedgerShare {
  vendor: string;
  fromDay: string;
  percent: number;
}

export interface LedgerInput {
  days: string[];
  today: string;
  vendors: readonly Vendor[];
  entries: LedgerEntry[];
  shares: LedgerShare[];
  /** fal's and OpenAI's top line per day, keyed `${vendor}|${day}`, with whether the bill was read. */
  ai: Map<string, { usd: number; billed: boolean }>;
  /** Stripe's fees per day in US dollars: this app's, and the account's own. */
  stripe: Map<string, { appUsd: number; accountUsd: number }>;
}

export type DayBasis = "bill" | "record" | "entered" | "none";
export type CategoryAmounts = Record<CostCategory, number>;

export interface VendorLedgerLine {
  id: string;
  name: string;
  billsFor: string;
  /** The inventory's own category: where a new entry for it goes unless the admin says otherwise. */
  category: CostCategory;
  source: Vendor["source"];
  shared: boolean;
  unused: string | null;
  /** The share in effect on the period's last day (or today, if sooner); null when none is set. */
  sharePercent: number | null;
  totalUsd: number;
  byCategory: CategoryAmounts;
  /** How many of the period's days (up to today) each basis covered. */
  basisDays: Record<DayBasis, number>;
  /** Days up to today with no amount, or an amount and no share; null when none. */
  missing: { reason: "no_entry" | "ended" | "gap" | "no_share"; days: number; since: string } | null;
}

export interface LedgerResult {
  vendors: VendorLedgerLine[];
  byCategory: CategoryAmounts;
  totalUsd: number;
  /** Every vendor's counted cost per day. */
  perDay: Map<string, number>;
}

const zero = (): CategoryAmounts => ({ running_variable: 0, running_fixed: 0, building: 0 });

function daysInMonth(day: string): number {
  const [y, m] = day.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

function daysInYear(day: string): number {
  const y = Number(day.slice(0, 4));
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 366 : 365;
}

/** Whether an entry covers `day`. */
export function covers(e: Pick<LedgerEntry, "startDay" | "endDay">, day: string): boolean {
  return e.startDay <= day && (e.endDay == null || day <= e.endDay);
}

/** An entry's amount on one day it covers: a bill spread over its days, a recurring amount over its month or year. */
export function dailyAmount(e: LedgerEntry, day: string): number {
  if (e.entryType === "bill") return e.amountUsd / spanDays(e.startDay, e.endDay!);
  return e.amountUsd / (e.period === "year" ? daysInYear(day) : daysInMonth(day));
}

/** The share in effect on `day`: the latest from-day at or before it. */
export function shareOn(shares: LedgerShare[], day: string): number | null {
  let best: LedgerShare | null = null;
  for (const s of shares) if (s.fromDay <= day && (!best || s.fromDay > best.fromDay)) best = s;
  return best ? best.percent : null;
}

/** Move `amount` out of `from` (the vendor's own category first) into `to`, never below zero. */
function allocate(cats: CategoryAmounts, own: CostCategory, to: CostCategory, amount: number): void {
  let left = amount;
  for (const c of [own, ...COST_CATEGORIES.filter((x) => x !== own)]) {
    if (left <= 0) break;
    if (c === to) continue;
    const take = Math.min(cats[c], left);
    cats[c] -= take;
    cats[to] += take;
    left -= take;
  }
}

/** One vendor's day from its source: what is wholly Overhype.me's, and what a share divides. */
interface SourceDay {
  own: CategoryAmounts;
  shareable: CategoryAmounts;
  basis: DayBasis;
}

/** What each kind of source contributes on one day; the share and allocations are applied after, the same for all. */
function sourceDay(v: Vendor, day: string, input: LedgerInput, bills: LedgerEntry[], recurring: LedgerEntry[]): SourceDay {
  const own = zero();
  const shareable = zero();
  if (v.source === "ai_record") {
    const a = input.ai.get(`${v.id}|${day}`);
    if (!a) return { own, shareable, basis: "none" };
    shareable[v.category] = a.usd;
    return { own, shareable, basis: a.billed ? "bill" : "record" };
  }
  if (v.source === "stripe") {
    const s = input.stripe.get(day);
    if (!s) return { own, shareable, basis: "none" };
    own[v.category] = s.appUsd; // this app's own fees are wholly ours
    shareable[v.category] = s.accountUsd;
    return { own, shareable, basis: "bill" };
  }
  const onDay = bills.filter((e) => covers(e, day));
  const source = onDay.length ? onDay : recurring.filter((e) => covers(e, day));
  for (const e of source) shareable[e.category] += dailyAmount(e, day);
  return { own, shareable, basis: onDay.length ? "bill" : source.length ? "entered" : "none" };
}

export const sumCategories = (c: CategoryAmounts): number => COST_CATEGORIES.reduce((a, k) => a + c[k], 0);

export function foldLedger(input: LedgerInput): LedgerResult {
  const perDay = new Map<string, number>(input.days.map((d) => [d, 0]));
  const byCategory = zero();
  const shown = input.days.filter((d) => d <= input.today);
  // Periods are never empty (parsePeriod), so there is always a last day.
  const lastShown = shown[shown.length - 1] ?? input.days[input.days.length - 1]!;

  const vendors = input.vendors.map((v): VendorLedgerLine => {
    const entries = input.entries.filter((e) => e.vendor === v.id);
    const shares = input.shares.filter((s) => s.vendor === v.id);
    const allocations = entries.filter((e) => e.entryType === "allocation");
    const bills = entries.filter((e) => e.entryType === "bill");
    const recurring = entries.filter((e) => e.entryType === "recurring");
    const cats = zero();
    const basisDays: Record<DayBasis, number> = { bill: 0, record: 0, entered: 0, none: 0 };
    const missingDays: string[] = [];
    const noShareDays: string[] = [];

    // Actual spending only: a day after today has not happened, so it adds nothing, while each
    // day's amount still divides by its whole month, year or bill (PR #1463 round 1, 4774375942).
    for (const day of shown) {
      const { own, shareable, basis } = sourceDay(v, day, input, bills, recurring);
      // A share divides what serves other work too; a vendor known to serve other work counts none of it until one is set.
      const share = shareOn(shares, day);
      const kept = share != null ? share / 100 : v.shared ? 0 : 1;
      const dayCats = zero();
      for (const c of COST_CATEGORIES) dayCats[c] = own[c] + shareable[c] * kept;
      for (const a of allocations.filter((e) => covers(e, day))) allocate(dayCats, v.category, a.category, dailyAmount(a, day));

      basisDays[basis]++;
      if (basis === "none" && v.source === "entered" && !v.unused) missingDays.push(day);
      if (share == null && v.shared && sumCategories(shareable) !== 0) noShareDays.push(day);
      perDay.set(day, (perDay.get(day) ?? 0) + sumCategories(dayCats));
      for (const c of COST_CATEGORIES) cats[c] += dayCats[c];
    }

    for (const c of COST_CATEGORIES) byCategory[c] += cats[c];
    let missing: VendorLedgerLine["missing"] = null;
    if (missingDays.length) {
      const amounts = entries.filter((e) => e.entryType !== "allocation");
      const lastEnd = amounts.reduce<string | null>((a, e) => (e.endDay && (!a || e.endDay > a) ? e.endDay : a), null);
      const reason = amounts.length === 0 ? "no_entry" : lastEnd && missingDays[0]! > lastEnd && amounts.every((e) => e.endDay != null) ? "ended" : "gap";
      missing = { reason, days: missingDays.length, since: missingDays[0]! };
    } else if (noShareDays.length) {
      missing = { reason: "no_share", days: noShareDays.length, since: noShareDays[0]! };
    }

    return {
      id: v.id,
      name: v.name,
      billsFor: v.billsFor,
      category: v.category,
      source: v.source,
      shared: v.shared,
      unused: v.unused ?? null,
      sharePercent: shareOn(shares, lastShown),
      totalUsd: sumCategories(cats),
      byCategory: cats,
      basisDays,
      missing,
    };
  });

  return { vendors, byCategory, totalUsd: sumCategories(byCategory), perDay };
}
