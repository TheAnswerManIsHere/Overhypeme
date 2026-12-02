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
 * - **Cost per delivered member picture:** all member-picture and photo-check
 *   spending in the period over the member pictures delivered in it.
 */
import { sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { COST_SOURCES, type CostSource } from "@workspace/db/schema";
import { configuredSources, openAiServiceProject } from "./bills";
import { utcDay } from "./record";

const DAY_MS = 24 * 60 * 60_000;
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
  /** In US dollars: USD revenue net, less AI's top line and this app's USD Stripe fees. Null when revenue is not in USD. */
  netUsd: number | null;
  days: DayLine[];
  sources: SourceLine[];
  unknownDays: number;
}

const num = (v: unknown): number => (v == null ? 0 : Number(v));

async function kindTotals(p: Period): Promise<Map<string, number>> {
  const rows = (await db.execute(sql`
    SELECT kind, sum(recorded_usd)::float8 AS usd FROM ai_cost_daily_totals
    WHERE day BETWEEN ${p.from}::date AND ${p.to}::date GROUP BY kind
  `)).rows as Array<{ kind: string; usd: number }>;
  return new Map(rows.map((r) => [r.kind, num(r.usd)]));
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

/** Build the page's report for `period`. */
export async function buildCostsReport(period: Period, now = new Date()): Promise<CostsReport> {
  const prev = previousPeriod(period);
  const liveMode = await stripeLiveMode();
  const days: string[] = [];
  for (let t = Date.parse(period.from); t <= Date.parse(period.to); t += DAY_MS) days.push(utcDay(new Date(t)));

  const [kindsNow, kindsPrev] = await Promise.all([kindTotals(period), kindTotals(prev)]);

  // Per provider and day: recorded, matched and billed, from the totals.
  const perDay = (await db.execute(sql`
    SELECT day::text AS day, provider,
           sum(recorded_usd)::float8 AS recorded,
           sum(billed_usd)::float8 AS billed,
           sum(unmatched_recorded_usd)::float8 AS unmatched,
           sum(recorded_usd) FILTER (WHERE funding = 'unpaid')::float8 AS unpaid
    FROM ai_cost_daily_totals WHERE day BETWEEN ${period.from}::date AND ${period.to}::date
    GROUP BY day, provider
  `)).rows as Array<{ day: string; provider: "fal" | "openai"; recorded: number; billed: number; unmatched: number; unpaid: number | null }>;

  const bills = (await db.execute(sql`
    SELECT provider, day::text AS day, scope, billed_usd::float8 AS usd FROM provider_daily_bills
    WHERE day BETWEEN ${period.from}::date AND ${period.to}::date
  `)).rows as Array<{ provider: "fal" | "openai"; day: string; scope: string; usd: number }>;
  const accountBill = new Map<string, number>(); // provider|day
  const scopeBill = new Map<string, number>(); // day, for OpenAI's named project
  const project = openAiServiceProject();
  for (const b of bills) {
    if (b.scope === "account") accountBill.set(`${b.provider}|${b.day}`, num(b.usd));
    else if (b.provider === "openai" && project && b.scope === `project:${project}`) scopeBill.set(b.day, num(b.usd));
  }

  const providers: ProviderLine[] = (["fal", "openai"] as const).map((provider) => {
    let recorded = 0, billedMatched = 0, unmatched = 0, account = 0, scope = 0, billedDays = 0, top = 0, scopeDays = 0;
    for (const day of days) {
      const r = perDay.find((x) => x.day === day && x.provider === provider);
      const rec = num(r?.recorded);
      recorded += rec;
      billedMatched += num(r?.billed);
      unmatched += num(r?.unmatched);
      const bill = accountBill.get(`${provider}|${day}`);
      if (bill !== undefined) {
        billedDays++;
        account += bill;
        top += bill;
      } else {
        top += rec;
      }
      const sb = scopeBill.get(day);
      if (sb !== undefined) {
        scopeDays++;
        scope += sb;
      }
    }
    const isFal = provider === "fal";
    return {
      provider,
      recordedUsd: recorded,
      matchedRecordedUsd: isFal ? recorded - unmatched : null,
      matchedBilledUsd: isFal ? billedMatched : null,
      unmatchedRecordedUsd: isFal ? unmatched : recorded,
      accountBilledUsd: billedDays > 0 ? account : null,
      scopeBilledUsd: !isFal && scopeDays > 0 ? scope : null,
      scopeLabel: !isFal && project ? `project ${project}` : null,
      outsideServiceUsd: isFal && billedDays > 0 ? account - billedMatchedOnBilledDays(perDay, accountBill, days) : null,
      billedDays,
      days: days.length,
      topLineUsd: top,
    };
  });

  const initiators = ((await db.execute(sql`
    SELECT initiator, sum(recorded_usd)::float8 AS usd FROM ai_cost_daily_totals
    WHERE day BETWEEN ${period.from}::date AND ${period.to}::date GROUP BY initiator ORDER BY 2 DESC
  `)).rows as Array<{ initiator: string; usd: number }>).map((r) => ({ initiator: r.initiator, recordedUsd: num(r.usd) }));

  const revRows = (await db.execute(sql`
    SELECT day::text AS day, currency, charges, gross_minor, refunds_minor, disputes_minor, app_fees_minor, account_fees_minor
    FROM revenue_daily_totals WHERE livemode = ${liveMode} AND day BETWEEN ${period.from}::date AND ${period.to}::date
  `)).rows as Array<Record<string, unknown>>;
  const revenueBy = new Map<string, RevenueLine>();
  for (const r of revRows) {
    const c = String(r.currency);
    const line = revenueBy.get(c) ?? { currency: c, charges: 0, grossMinor: 0, refundsMinor: 0, disputesMinor: 0, netMinor: 0, appFeesMinor: 0, accountFeesMinor: 0 };
    line.charges += num(r.charges);
    line.grossMinor += num(r.gross_minor);
    line.refundsMinor += num(r.refunds_minor);
    line.disputesMinor += num(r.disputes_minor);
    line.appFeesMinor += num(r.app_fees_minor);
    line.accountFeesMinor += num(r.account_fees_minor);
    line.netMinor = line.grossMinor - line.refundsMinor - line.disputesMinor;
    revenueBy.set(c, line);
  }
  const revenue = [...revenueBy.values()].sort((a, b) => (a.currency === "usd" ? -1 : b.currency === "usd" ? 1 : a.currency.localeCompare(b.currency)));

  const dayMeta = (await db.execute(sql`
    SELECT day::text AS day, finalized_at IS NOT NULL AS final, coverage, pictures_delivered FROM ai_cost_days
    WHERE day BETWEEN ${period.from}::date AND ${period.to}::date
  `)).rows as Array<{ day: string; final: boolean; coverage: string | null; pictures_delivered: number | null }>;

  // Pictures delivered: the frozen count for a final day, the live count for an open one.
  const deliveredLive = (await db.execute(sql`
    SELECT (member_delivered_at AT TIME ZONE 'UTC')::date::text AS day, count(*)::int AS n FROM image_prompt_attempts
    WHERE member_delivered_at >= ${`${period.from}T00:00:00Z`}::timestamptz AND member_delivered_at < (${period.to}::date + 1)::timestamp AT TIME ZONE 'UTC'
    GROUP BY 1
  `)).rows as Array<{ day: string; n: number }>;
  const liveCount = new Map(deliveredLive.map((r) => [r.day, num(r.n)]));
  let pictures = 0;
  for (const day of days) {
    const meta = dayMeta.find((d) => d.day === day);
    pictures += meta?.final ? num(meta.pictures_delivered) : Math.max(liveCount.get(day) ?? 0, num(meta?.pictures_delivered));
  }
  const memberPictureUsd = (kindsNow.get("member_picture") ?? 0) + (kindsNow.get("photo_check") ?? 0);

  const [{ first } = { first: null }] = (await db.execute(sql`SELECT min(day)::text AS first FROM ai_cost_days`)).rows as Array<{ first: string | null }>;

  const revenueByDay = new Map<string, { net: number; fees: number }>();
  for (const r of revRows) {
    if (String(r.currency) !== "usd") continue;
    const d = String(r.day);
    const cur = revenueByDay.get(d) ?? { net: 0, fees: 0 };
    cur.net += num(r.gross_minor) - num(r.refunds_minor) - num(r.disputes_minor);
    cur.fees += num(r.app_fees_minor);
    revenueByDay.set(d, cur);
  }
  const todayStr = utcDay(now);
  const dayLines: DayLine[] = days.map((day): DayLine => {
    const meta = dayMeta.find((d) => d.day === day);
    let recorded = 0, top = 0;
    for (const provider of ["fal", "openai"] as const) {
      const rec = num(perDay.find((x) => x.day === day && x.provider === provider)?.recorded);
      recorded += rec;
      top += accountBill.get(`${provider}|${day}`) ?? rec;
    }
    const rv = revenueByDay.get(day);
    return {
      day,
      aiRecordedUsd: recorded,
      aiTopLineUsd: top,
      revenueNetMinor: rv?.net ?? 0,
      feesMinor: rv?.fees ?? 0,
      coverage: meta?.final ? (meta.coverage === "covered" ? "covered" : "unknown") : "open",
      final: !!meta?.final,
    };
  }).filter((d) => d.day <= todayStr);

  const topLine = providers.reduce((a, p) => a + p.topLineUsd, 0);
  const recordedAll = providers.reduce((a, p) => a + p.recordedUsd, 0);
  const unpaid = perDay.reduce((a, r) => a + num(r.unpaid), 0);
  const usd = revenue.find((r) => r.currency === "usd");

  const configured = configuredSources();
  const srcRows = (await db.execute(sql`SELECT source, last_success_at, last_failure_at, last_error FROM cost_source_reads`)).rows as Array<{ source: CostSource; last_success_at: Date | null; last_failure_at: Date | null; last_error: string | null }>;
  const sources: SourceLine[] = COST_SOURCES.map((source) => {
    const r = srcRows.find((x) => x.source === source);
    const success = r?.last_success_at ? new Date(r.last_success_at) : null;
    const failure = r?.last_failure_at ? new Date(r.last_failure_at) : null;
    const state: SourceLine["state"] = !configured[source] ? "not_set_up" : !r || (!success && !failure) ? "not_read_yet" : failure && (!success || failure > success) ? "failing" : "read";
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
      initiators,
    },
    revenue,
    unit: {
      memberPictureUsd,
      picturesDelivered: pictures,
      costPerPictureUsd: pictures > 0 ? memberPictureUsd / pictures : null,
      packs: await packPrices(liveMode),
    },
    netUsd: revenue.length > 0 && !usd ? null : ((usd?.netMinor ?? 0) - (usd?.appFeesMinor ?? 0)) / 100 - topLine,
    days: dayLines,
    sources,
    unknownDays: dayLines.filter((d) => d.coverage === "unknown").length,
  };
}

/** The bills matched to recorded submissions, over the days whose account bill was read, so the remainder compares like with like. */
function billedMatchedOnBilledDays(
  perDay: Array<{ day: string; provider: string; billed: number }>,
  accountBill: Map<string, number>,
  days: string[],
): number {
  let sum = 0;
  for (const day of days) {
    if (!accountBill.has(`fal|${day}`)) continue;
    sum += num(perDay.find((x) => x.day === day && x.provider === "fal")?.billed);
  }
  return sum;
}
