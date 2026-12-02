/**
 * @purpose Assemble the Costs page: AI spending by kind of work and by provider against the providers' bills, revenue and Stripe's fees, the cost of a member picture beside a credit's price, and how far each figure can be trusted
 * @subsystem cost-ledger
 *
 * Launch Phase 11, increment 2 (plan docs/plans/PLAN_PHASE11_SPEND_CONTROLS.md,
 * *Checking against the bill*, *Hidden AI costs*, *Revenue and the unit
 * figure*, *Admin/User UX Impact*; Issue #1448).
 *
 * Reads only the identifier-free daily totals (and today's open detail through
 * them), the stored daily bills and revenue, and the source states. Nothing
 * here can name a person.
 *
 * - **AI's top line is what the providers billed** where a day's bill was
 *   read, and our recorded figure where it was not, said so per provider.
 * - **fal:** recorded against billed for matched submissions (a drifted price
 *   shows as its own number), and the whole account's bill against the part
 *   matched to this service: the rest is "outside the live service, or
 *   unrecorded" (development, tests and agent runs share the account).
 * - **OpenAI:** no per-request bill exists, so our token figure sits beside the
 *   day's bill for the same scope; the difference is not a matched remainder.
 * - **Kinds of work** are ordered by share of the period's recorded AI spend,
 *   with any unlabelled kind and any kind with no spend in the previous period
 *   listed first, flagged, whatever their size (plan item 12).
 * - **Cost per delivered member picture:** the spending of the kinds that make
 *   up a member picture (`MEMBER_PICTURE_KINDS`, declared with the kinds) over
 *   the member pictures delivered in the period.
 * - **Every other cost** (increment 3, Issue #1460): the vendor inventory
 *   folded once per vendor and day by `ledger.ts` (the bill where read, else
 *   what was entered; shares and allocations divide, never add), with each
 *   hole marked missing. The net is revenue less that whole ledger.
 */
import { sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { COST_SOURCES, type CostSource } from "@workspace/db/schema";
import { configuredSources, openAiServiceProject } from "./bills";
import { DAY_MS, utcDay, utcDaysBetween } from "./record";
import { MEMBER_PICTURE_KINDS } from "./context";
import { VENDORS } from "./inventory";
import { foldLedger, type CategoryAmounts, type LedgerEntry, type LedgerShare, type VendorLedgerLine } from "./ledger";

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
/** The longest period one request may cover. */
export const MAX_PERIOD_DAYS = 400;

export interface Period {
  from: string;
  to: string;
}

/** Parse a period, inclusive of both days; the default is this month to today. */
export function parsePeriod(from: unknown, to: unknown, now = new Date()): Period | { error: string } {
  const today = utcDay(now);
  const f = typeof from === "string" && from ? from : `${today.slice(0, 8)}01`;
  const t = typeof to === "string" && to ? to : today;
  if (!ISO_DAY.test(f) || !ISO_DAY.test(t) || Number.isNaN(Date.parse(f)) || Number.isNaN(Date.parse(t))) return { error: "Dates must be YYYY-MM-DD." };
  if (t < f) return { error: "The period ends before it starts." };
  if (daysIn({ from: f, to: t }) > MAX_PERIOD_DAYS) return { error: `A period is at most ${MAX_PERIOD_DAYS} days.` };
  return { from: f, to: t };
}

export function daysIn(p: Period): number {
  return Math.round((Date.parse(p.to) - Date.parse(p.from)) / DAY_MS) + 1;
}

/** The period of the same length just before `p`. */
export function previousPeriod(p: Period): Period {
  const n = daysIn(p);
  const to = new Date(Date.parse(p.from) - DAY_MS);
  return { from: utcDay(new Date(to.getTime() - (n - 1) * DAY_MS)), to: utcDay(to) };
}

export interface KindLine {
  kind: string;
  recordedUsd: number;
  /** Share of the period's recorded AI spend, 0..1. */
  share: number;
  previousUsd: number;
  /** "unlabelled": no code named it; "new": no spend in the previous period. Listed first. */
  flag: "unlabelled" | "new" | null;
}

/** Order kinds: flagged first (unlabelled, then new), each group by share, largest first. Exported for tests. */
export function orderKinds(current: Map<string, number>, previous: Map<string, number>): KindLine[] {
  const total = [...current.values()].reduce((a, b) => a + b, 0);
  const lines: KindLine[] = [...current.entries()].map(([kind, usd]) => ({
    kind,
    recordedUsd: usd,
    share: total > 0 ? usd / total : 0,
    previousUsd: previous.get(kind) ?? 0,
    flag: kind === "unlabelled" ? "unlabelled" : (previous.get(kind) ?? 0) <= 0 && usd > 0 ? "new" : null,
  }));
  const rank = (l: KindLine) => (l.flag === "unlabelled" ? 0 : l.flag === "new" ? 1 : 2);
  return lines.sort((a, b) => rank(a) - rank(b) || b.recordedUsd - a.recordedUsd || a.kind.localeCompare(b.kind));
}

export interface ProviderLine {
  provider: "fal" | "openai";
  /** What this service recorded. */
  recordedUsd: number;
  /** fal only: recorded and billed for the submissions a bill was matched to. */
  matchedRecordedUsd: number | null;
  matchedBilledUsd: number | null;
  /** Recorded cost no bill was matched to (fal), or all of it (OpenAI). */
  unmatchedRecordedUsd: number;
  /** The whole account's bill over the days it was read; null when no day was. */
  accountBilledUsd: number | null;
  /** OpenAI: the live service's project's bill, when David named the project. */
  scopeBilledUsd: number | null;
  scopeLabel: string | null;
  /** fal: the account's bill less the matched part, over the read days. */
  outsideServiceUsd: number | null;
  /** Days of the period whose bill was read, of `days`. */
  billedDays: number;
  days: number;
  /** The figure the totals use: the bill where read, recorded elsewhere. */
  topLineUsd: number;
}

export interface SourceLine {
  source: CostSource;
  state: "not_set_up" | "not_read_yet" | "read" | "failing";
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  lastError: string | null;
}

export interface RevenueLine {
  currency: string;
  charges: number;
  grossMinor: number;
  refundsMinor: number;
  disputesMinor: number;
  netMinor: number;
  appFeesMinor: number;
  accountFeesMinor: number;
}

export interface DayLine {
  day: string;
  aiRecordedUsd: number;
  aiTopLineUsd: number;
  /** Every vendor's counted cost that day, AI included. */
  costUsd: number;
  revenueNetMinor: number;
  feesMinor: number;
  coverage: "covered" | "unknown" | "open";
  final: boolean;
}

export interface PackPrice {
  name: string;
  credits: number;
  unitAmountMinor: number;
  currency: string;
  perCreditMinor: number;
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
    packs: PackPrice[];
  };
  /** Every cost of the platform, folded once per vendor (`ledger.ts`). */
  ledger: {
    vendors: VendorLedgerLine[];
    byCategory: CategoryAmounts;
    totalUsd: number;
  };
  /** The entered costs (not removed) and every share ever set, for the page's editors. */
  entries: Array<LedgerEntry & { createdAt: string; updatedAt: string }>;
  shares: Array<LedgerShare & { setAt: string }>;
  /** In US dollars: USD revenue net, less the whole ledger. Null when revenue is not in USD. */
  netUsd: number | null;
  days: DayLine[];
  sources: SourceLine[];
  unknownDays: number;
}

async function kindTotals(p: Period): Promise<Map<string, number>> {
  const rows = (await db.execute(sql`
    SELECT kind, sum(recorded_usd)::float8 AS usd FROM ai_cost_daily_totals
    WHERE day BETWEEN ${p.from}::date AND ${p.to}::date GROUP BY kind
  `)).rows as Array<{ kind: string; usd: number }>;
  return new Map(rows.map((r) => [r.kind, r.usd]));
}

/** Pack prices from the synced Stripe catalogue; never throws (the page shows none). */
async function packPrices(liveMode: boolean): Promise<PackPrice[]> {
  try {
    const { stripeStorage } = await import("../stripeStorage");
    const { packCreditsOf } = await import("../credits/pack");
    const products = await stripeStorage.listProductsWithPrices(liveMode);
    const out: PackPrice[] = [];
    for (const p of products) {
      for (const price of p.prices) {
        if (price.recurring || !price.unit_amount) continue;
        const credits = packCreditsOf({ metadata: p.metadata }, { isMembership: false });
        if (!credits) continue;
        out.push({ name: p.name, credits, unitAmountMinor: price.unit_amount, currency: price.currency, perCreditMinor: price.unit_amount / credits });
      }
    }
    return out.sort((a, b) => a.perCreditMinor - b.perCreditMinor);
  } catch {
    return [];
  }
}

async function stripeLiveMode(): Promise<boolean> {
  try {
    const { isLiveMode } = await import("../stripeClient");
    return await isLiveMode();
  } catch {
    return false;
  }
}

type Provider = "fal" | "openai";
const PROVIDERS: Provider[] = ["fal", "openai"];

/**
 * One provider's figures for one day, and the one rule the page's totals use:
 * the account's bill where that day's was read, our recorded figure where not.
 */
interface ProviderDay {
  recorded: number;
  /** Bills read for submissions matched to them (fal). */
  matchedBilled: number;
  unmatched: number;
  unpaid: number;
  accountBill: number | undefined;
  scopeBill: number | undefined;
  topLine: number;
}

/** Member pictures delivered on each open day of `days`, counted live; a final day's count is frozen in `ai_cost_days`. */
async function deliveredOnOpenDays(openDays: string[]): Promise<Map<string, number>> {
  if (openDays.length === 0) return new Map();
  const list = sql`ARRAY[${sql.join(openDays.map((d) => sql`${d}`), sql`, `)}]::date[]`;
  const rows = (await db.execute(sql`
    SELECT d::text AS day, (SELECT count(*)::int FROM image_prompt_attempts a
      WHERE a.member_delivered_at >= d::timestamp AT TIME ZONE 'UTC' AND a.member_delivered_at < (d + 1)::timestamp AT TIME ZONE 'UTC') AS n
    FROM unnest(${list}) AS d
  `)).rows as Array<{ day: string; n: number }>;
  return new Map(rows.map((r) => [r.day, r.n]));
}

/** Build the page's report for `period`. */
export async function buildCostsReport(period: Period, now = new Date()): Promise<CostsReport> {
  const prev = previousPeriod(period);
  const days = utcDaysBetween(period.from, period.to);
  const inPeriod = sql`day BETWEEN ${period.from}::date AND ${period.to}::date`;
  const rowsOf = async <T>(q: ReturnType<typeof sql>) => (await db.execute(q)).rows as T[];
  const project = openAiServiceProject();
  const configured = configuredSources();

  // Every read is independent but the revenue, which needs the Stripe mode.
  const liveModeP = stripeLiveMode();
  const [kindsNow, kindsPrev, perDay, bills, initiators, revRows, dayMeta, [{ first } = { first: null }], srcRows, packs, entryRows, shareRows] = await Promise.all([
    kindTotals(period),
    kindTotals(prev),
    rowsOf<{ day: string; provider: Provider; recorded: number; billed: number; unmatched: number; unpaid: number | null }>(sql`
      SELECT day::text AS day, provider,
             sum(recorded_usd)::float8 AS recorded, sum(billed_usd)::float8 AS billed,
             sum(unmatched_recorded_usd)::float8 AS unmatched,
             coalesce(sum(recorded_usd) FILTER (WHERE funding = 'unpaid'), 0)::float8 AS unpaid
      FROM ai_cost_daily_totals WHERE ${inPeriod} GROUP BY day, provider`),
    rowsOf<{ provider: Provider; day: string; scope: string; usd: number }>(sql`
      SELECT provider, day::text AS day, scope, billed_usd::float8 AS usd FROM provider_daily_bills WHERE ${inPeriod}`),
    rowsOf<{ initiator: string; usd: number }>(sql`
      SELECT initiator, sum(recorded_usd)::float8 AS usd FROM ai_cost_daily_totals WHERE ${inPeriod} GROUP BY initiator ORDER BY 2 DESC`),
    liveModeP.then((live) => rowsOf<{ day: string; currency: string; charges: number; gross: number; refunds: number; disputes: number; app_fees: number; account_fees: number }>(sql`
      SELECT day::text AS day, currency, charges, gross_minor::float8 AS gross, refunds_minor::float8 AS refunds, disputes_minor::float8 AS disputes,
             app_fees_minor::float8 AS app_fees, account_fees_minor::float8 AS account_fees
      FROM revenue_daily_totals WHERE livemode = ${live} AND ${inPeriod}`)),
    rowsOf<{ day: string; final: boolean; coverage: string | null; pictures_delivered: number | null }>(sql`
      SELECT day::text AS day, finalized_at IS NOT NULL AS final, coverage, pictures_delivered FROM ai_cost_days WHERE ${inPeriod}`),
    rowsOf<{ first: string | null }>(sql`SELECT min(day)::text AS first FROM ai_cost_days`),
    rowsOf<{ source: CostSource; last_success_at: Date | null; last_failure_at: Date | null; last_error: string | null }>(sql`
      SELECT source, last_success_at, last_failure_at, last_error FROM cost_source_reads`),
    liveModeP.then(packPrices),
    rowsOf<{ id: number; vendor: string; entry_type: LedgerEntry["entryType"]; category: LedgerEntry["category"]; label: string; amount_usd: number; period: LedgerEntry["period"]; start_day: string; end_day: string | null; created_at: Date | string; updated_at: Date | string }>(sql`
      SELECT id::int AS id, vendor, entry_type, category, label, amount_usd::float8 AS amount_usd, period, start_day::text AS start_day, end_day::text AS end_day, created_at, updated_at
      FROM vendor_cost_entries WHERE removed_at IS NULL ORDER BY vendor, start_day, id`),
    rowsOf<{ vendor: string; from_day: string; percent: number; set_at: Date | string }>(sql`
      SELECT vendor, from_day::text AS from_day, percent::float8 AS percent, set_at FROM vendor_cost_shares ORDER BY vendor, from_day`),
  ]);
  const liveMode = await liveModeP;

  // One record per provider and day; every total below folds over it.
  const meta = new Map(dayMeta.map((d) => [d.day, d]));
  const recordedBy = new Map(perDay.map((r) => [`${r.provider}|${r.day}`, r]));
  const billBy = new Map<string, number>();
  for (const b of bills) {
    if (b.scope === "account") billBy.set(`${b.provider}|${b.day}|account`, b.usd);
    else if (b.provider === "openai" && project && b.scope === `project:${project}`) billBy.set(`openai|${b.day}|scope`, b.usd);
  }
  const grid = new Map<string, ProviderDay>();
  for (const provider of PROVIDERS) {
    for (const day of days) {
      const r = recordedBy.get(`${provider}|${day}`);
      const accountBill = billBy.get(`${provider}|${day}|account`);
      const recorded = r?.recorded ?? 0;
      grid.set(`${provider}|${day}`, {
        recorded,
        matchedBilled: r?.billed ?? 0,
        unmatched: r?.unmatched ?? 0,
        unpaid: r?.unpaid ?? 0,
        accountBill,
        scopeBill: billBy.get(`${provider}|${day}|scope`),
        topLine: accountBill ?? recorded,
      });
    }
  }

  const providers: ProviderLine[] = PROVIDERS.map((provider) => {
    const cells = days.map((day) => grid.get(`${provider}|${day}`)!);
    const sum = (f: (c: ProviderDay) => number) => cells.reduce((a, c) => a + f(c), 0);
    const billed = cells.filter((c) => c.accountBill !== undefined);
    const scoped = cells.filter((c) => c.scopeBill !== undefined);
    const recorded = sum((c) => c.recorded);
    const unmatched = sum((c) => c.unmatched);
    const isFal = provider === "fal";
    return {
      provider,
      recordedUsd: recorded,
      matchedRecordedUsd: isFal ? recorded - unmatched : null,
      matchedBilledUsd: isFal ? sum((c) => c.matchedBilled) : null,
      unmatchedRecordedUsd: isFal ? unmatched : recorded,
      accountBilledUsd: billed.length ? billed.reduce((a, c) => a + c.accountBill!, 0) : null,
      scopeBilledUsd: !isFal && scoped.length ? scoped.reduce((a, c) => a + c.scopeBill!, 0) : null,
      scopeLabel: !isFal && project ? `project ${project}` : null,
      // The account's bill less the part matched to this service, over the same days.
      outsideServiceUsd: isFal && billed.length ? billed.reduce((a, c) => a + c.accountBill! - c.matchedBilled, 0) : null,
      billedDays: billed.length,
      days: days.length,
      topLineUsd: sum((c) => c.topLine),
    };
  });

  const net = (r: { gross: number; refunds: number; disputes: number }) => r.gross - r.refunds - r.disputes;
  const revenueBy = new Map<string, RevenueLine>();
  const usdByDay = new Map<string, { net: number; fees: number }>();
  for (const r of revRows) {
    let line = revenueBy.get(r.currency);
    if (!line) revenueBy.set(r.currency, (line = { currency: r.currency, charges: 0, grossMinor: 0, refundsMinor: 0, disputesMinor: 0, netMinor: 0, appFeesMinor: 0, accountFeesMinor: 0 }));
    line.charges += r.charges;
    line.grossMinor += r.gross;
    line.refundsMinor += r.refunds;
    line.disputesMinor += r.disputes;
    line.netMinor += net(r);
    line.appFeesMinor += r.app_fees;
    line.accountFeesMinor += r.account_fees;
    if (r.currency === "usd") usdByDay.set(r.day, { net: net(r), fees: r.app_fees });
  }
  const stripeByDay = new Map<string, { appUsd: number; accountUsd: number }>();
  for (const r of revRows) if (r.currency === "usd") stripeByDay.set(r.day, { appUsd: r.app_fees / 100, accountUsd: r.account_fees / 100 });
  const revenue = [...revenueBy.values()].sort((a, b) => (a.currency === "usd" ? -1 : b.currency === "usd" ? 1 : a.currency.localeCompare(b.currency)));

  // Pictures delivered: a final day's frozen count; an open day's live count, never below what was frozen.
  const live = await deliveredOnOpenDays(days.filter((d) => !meta.get(d)?.final));
  const pictures = days.reduce((a, d) => a + (meta.get(d)?.final ? meta.get(d)!.pictures_delivered ?? 0 : Math.max(live.get(d) ?? 0, meta.get(d)?.pictures_delivered ?? 0)), 0);
  const memberPictureUsd = MEMBER_PICTURE_KINDS.reduce((a, k) => a + (kindsNow.get(k) ?? 0), 0);

  const today = utcDay(now);
  const entries: LedgerEntry[] = entryRows.map((e) => ({ id: e.id, vendor: e.vendor, entryType: e.entry_type, category: e.category, label: e.label, amountUsd: e.amount_usd, period: e.period, startDay: e.start_day, endDay: e.end_day }));
  const shares: LedgerShare[] = shareRows.map((s) => ({ vendor: s.vendor, fromDay: s.from_day, percent: s.percent }));
  const ai = new Map<string, { usd: number; billed: boolean }>();
  for (const [key, c] of grid) if (recordedBy.has(key) || c.accountBill !== undefined) ai.set(key, { usd: c.topLine, billed: c.accountBill !== undefined });
  const ledger = foldLedger({ days, today, vendors: VENDORS, entries, shares, ai, stripe: stripeByDay });

  const dayLines: DayLine[] = days.filter((d) => d <= today).map((day): DayLine => {
    const m = meta.get(day);
    const cells = PROVIDERS.map((p) => grid.get(`${p}|${day}`)!);
    return {
      day,
      aiRecordedUsd: cells.reduce((a, c) => a + c.recorded, 0),
      aiTopLineUsd: cells.reduce((a, c) => a + c.topLine, 0),
      costUsd: ledger.perDay.get(day) ?? 0,
      revenueNetMinor: usdByDay.get(day)?.net ?? 0,
      feesMinor: usdByDay.get(day)?.fees ?? 0,
      coverage: m?.final ? (m.coverage === "covered" ? "covered" : "unknown") : "open",
      final: !!m?.final,
    };
  });

  const topLine = providers.reduce((a, p) => a + p.topLineUsd, 0);
  const recordedAll = providers.reduce((a, p) => a + p.recordedUsd, 0);
  const unpaid = [...grid.values()].reduce((a, c) => a + c.unpaid, 0);
  const usd = revenueBy.get("usd");

  const sources: SourceLine[] = COST_SOURCES.map((source) => {
    const r = srcRows.find((x) => x.source === source);
    const success = r?.last_success_at ?? null;
    const failure = r?.last_failure_at ?? null;
    const state: SourceLine["state"] = !configured[source] ? "not_set_up" : !success && !failure ? "not_read_yet" : failure && (!success || failure > success) ? "failing" : "read";
    return { source, state, lastSuccessAt: success?.toISOString() ?? null, lastFailureAt: failure?.toISOString() ?? null, lastError: state === "failing" ? r?.last_error ?? null : null };
  });

  return {
    period,
    previous: prev,
    stripeMode: liveMode ? "live" : "test",
    firstRecordedDay: first,
    ai: {
      recordedUsd: recordedAll,
      topLineUsd: topLine,
      unpaidUsd: unpaid,
      paidUsd: recordedAll - unpaid,
      providers,
      kinds: orderKinds(kindsNow, kindsPrev),
      initiators: initiators.map((r) => ({ initiator: r.initiator, recordedUsd: r.usd })),
    },
    revenue,
    unit: {
      memberPictureUsd,
      picturesDelivered: pictures,
      costPerPictureUsd: pictures > 0 ? memberPictureUsd / pictures : null,
      packs,
    },
    ledger: { vendors: ledger.vendors, byCategory: ledger.byCategory, totalUsd: ledger.totalUsd },
    entries: entryRows.map((e, i) => ({ ...entries[i]!, createdAt: new Date(e.created_at).toISOString(), updatedAt: new Date(e.updated_at).toISOString() })),
    shares: shareRows.map((s, i) => ({ ...shares[i]!, setAt: new Date(s.set_at).toISOString() })),
    netUsd: revenue.length > 0 && !usd ? null : (usd?.netMinor ?? 0) / 100 - ledger.totalUsd,
    days: dayLines,
    sources,
    unknownDays: dayLines.filter((d) => d.coverage === "unknown").length,
  };
}
