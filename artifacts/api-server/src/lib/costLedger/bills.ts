/**
 * @purpose Read what fal and OpenAI actually billed: fal's charge for each recorded submission, and each provider's whole-account bill per UTC day
 * @subsystem cost-ledger
 *
 * Launch Phase 11, increment 2 (plan docs/plans/PLAN_PHASE11_SPEND_CONTROLS.md,
 * *Checking against the bill*; Issue #1448).
 *
 * - **fal, per submission.** Every detail row with a fal request id whose bill
 *   is not yet read is looked up in fal's Billing Events API (the render
 *   billing reader's windows and key). Three states stay distinct: looked up
 *   and no bill found yet (`none_yet`, looked up again later); the lookup
 *   failed (`read_failed`); billed (`billed`, zero included). Only a bill of
 *   zero is a zero. A final day is never touched: its detail is gone.
 * - **fal, per day.** The same events, summed by the UTC day of each event's
 *   request timestamp, over a trailing window, so a late bill corrects its day.
 * - **OpenAI, per day.** The organisation Costs API, read with an organisation
 *   admin key (`OPENAI_ADMIN_KEY`, David's Q4: 1), grouped by project, over a
 *   trailing window. OpenAI has no per-request bill: the page sets the day's
 *   bill beside our token-based figure. Without the key, nothing is read and
 *   the page labels OpenAI's line "unchecked".
 *
 * Every day in a window that was read is written, zero included, so a day
 * with no bill reads "billed nothing", never "not read".
 *
 * Each source's last try, success and failure is kept (`cost_source_reads`);
 * a configured source not read for two days rings once, until a read
 * succeeds (plan, *When the row is written*: "a vendor not read successfully
 * for two days").
 *
 * The keys are used only here, never logged, and named on the rotation
 * checklist (plan, *Security*).
 */
import { and, asc, eq, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { aiCostDaysTable, aiCostRecordsTable, costSourceReadsTable, providerDailyBillsTable, type AiCostProvider, type CostSource } from "@workspace/db/schema";
import { falBillingFetcher, falBillingKey, sumBilledByRequest, type BillingEvent, type BillingFetcher } from "../comparison/billedCost";
import { billingWindows } from "../renderBilling";
import { logger } from "../logger";
import { reportOperationalAlert } from "../operationalAlerts";
import { stripeDriver } from "../stripeDriver";
import { utcDay } from "./record";

const DAY_MS = 24 * 60 * 60_000;
/** Detail rows looked up in one run. */
const REQUEST_BATCH = 500;
/** How far back each run re-reads the daily bills, so a late bill corrects its day. */
export const DAILY_BILL_WINDOW_DAYS = 7;
/** A configured source unread this long rings once. */
export const UNREAD_ALERT_MS = 2 * DAY_MS;

// ── Source bookkeeping ───────────────────────────────────────────────

/** Note one read of `source`. A failure keeps a short reason, never a body or a key. */
export async function noteSourceRead(source: CostSource, ok: boolean, reason: string | null = null, now = new Date()): Promise<void> {
  const short = reason ? reason.slice(0, 200) : null;
  await db.insert(costSourceReadsTable)
    .values({ source, firstAttemptAt: now, lastAttemptAt: now, ...(ok ? { lastSuccessAt: now } : { lastFailureAt: now, lastError: short }) })
    .onConflictDoUpdate({
      target: costSourceReadsTable.source,
      set: ok
        ? { lastAttemptAt: now, lastSuccessAt: now, alertedAt: null }
        : { lastAttemptAt: now, lastFailureAt: now, lastError: short },
    });
}

/** Whether each source is configured: an unconfigured source is "not set up", never "failing". */
export function configuredSources(): Record<CostSource, boolean> {
  const fal = falBillingKey() != null;
  const driver = stripeDriver();
  const stripe = driver.configuredSecretKey(true) != null || driver.configuredSecretKey(false) != null;
  return { fal_requests: fal, fal_account: fal, openai_account: openAiAdminKey() != null, stripe };
}

/**
 * Ring once for each configured source not read for two days (since its last
 * success, or its first try when it never succeeded). A later success clears
 * the mark, so a new outage rings again. Returns the sources that rang.
 */
export async function alertUnreadSources(now = new Date(), configured = configuredSources()): Promise<CostSource[]> {
  const rows = await db.select().from(costSourceReadsTable);
  const rang: CostSource[] = [];
  for (const r of rows) {
    if (!configured[r.source] || r.alertedAt) continue;
    const since = r.lastSuccessAt ?? r.firstAttemptAt;
    if (!since || now.getTime() - since.getTime() < UNREAD_ALERT_MS) continue;
    const [marked] = await db.update(costSourceReadsTable).set({ alertedAt: now })
      .where(and(eq(costSourceReadsTable.source, r.source), isNull(costSourceReadsTable.alertedAt)))
      .returning({ source: costSourceReadsTable.source });
    if (!marked) continue; // another server rang it
    reportOperationalAlert("cost_source_unread", { source: r.source, lastSuccessAt: r.lastSuccessAt?.toISOString() ?? null, lastError: r.lastError });
    rang.push(r.source);
  }
  return rang;
}

// ── fal, per submission ──────────────────────────────────────────────

export interface RequestBillCounts {
  checked: number;
  billed: number;
  noneYet: number;
  readFailed: number;
}

/**
 * Fill fal's charge on recorded submissions. Never-checked rows first, then
 * the least recently checked. A window whose lookup fails marks its rows
 * `read_failed` and is retried by later runs.
 */
export async function fillFalRequestBills(opts: { fetchEvents?: BillingFetcher; now?: Date; batch?: number } = {}): Promise<RequestBillCounts> {
  const counts: RequestBillCounts = { checked: 0, billed: 0, noneYet: 0, readFailed: 0 };
  const key = falBillingKey();
  const fetchEvents = opts.fetchEvents ?? (key ? falBillingFetcher(key) : null);
  if (!fetchEvents) return counts;
  const now = opts.now ?? new Date();
  const t = aiCostRecordsTable;
  const rows = (await db.select({ id: t.id, providerRequestId: t.providerRequestId, occurredAt: t.occurredAt })
    .from(t)
    .leftJoin(aiCostDaysTable, eq(aiCostDaysTable.day, t.day))
    .where(and(eq(t.provider, "fal"), isNotNull(t.providerRequestId), ne(t.billState, "billed"), isNull(aiCostDaysTable.finalizedAt)))
    .orderBy(sql`${t.billCheckedAt} ASC NULLS FIRST`, asc(t.occurredAt))
    .limit(opts.batch ?? REQUEST_BATCH)).map((r) => ({ ...r, createdAt: r.occurredAt }));
  let failed = 0;
  for (const w of billingWindows(rows, now)) {
    const ids = w.rows.map((r) => r.id);
    let events: BillingEvent[];
    try {
      events = await fetchEvents(w.start.toISOString(), w.end.toISOString());
    } catch (err) {
      failed++;
      logger.warn({ err: (err as Error).message, start: w.start, end: w.end }, "[costLedger] fal's billing lookup failed; these submissions are marked unread");
      await db.update(t).set({ billState: "read_failed", billCheckedAt: now }).where(and(inArray(t.id, ids), ne(t.billState, "billed")));
      counts.readFailed += ids.length;
      counts.checked += ids.length;
      continue;
    }
    const costOf = sumBilledByRequest(events);
    const missing: number[] = [];
    for (const r of w.rows) {
      const cost = costOf.get(r.providerRequestId!);
      if (cost === undefined) {
        missing.push(r.id);
        continue;
      }
      await db.update(t).set({ billedUsd: cost.toFixed(6), billState: "billed", billCheckedAt: now })
        .where(and(eq(t.id, r.id), ne(t.billState, "billed"), eq(t.providerRequestId, r.providerRequestId!)));
      counts.billed++;
    }
    if (missing.length) await db.update(t).set({ billState: "none_yet", billCheckedAt: now }).where(and(inArray(t.id, missing), ne(t.billState, "billed")));
    counts.noneYet += missing.length;
    counts.checked += ids.length;
  }
  await noteSourceRead("fal_requests", failed === 0, failed ? `${failed} lookup(s) failed` : null, now);
  if (failed) throw new Error(`${failed} fal billing lookup(s) failed`);
  return counts;
}

// ── The daily bills ──────────────────────────────────────────────────

/** The UTC days from `DAILY_BILL_WINDOW_DAYS` ago through today, oldest first. */
export function trailingDays(now: Date, days = DAILY_BILL_WINDOW_DAYS): string[] {
  const out: string[] = [];
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  for (let i = days; i >= 0; i--) out.push(utcDay(new Date(today - i * DAY_MS)));
  return out;
}

/** Write a provider's bills for `days`, zero for a day with none, replacing what an earlier read said. */
async function storeDailyBills(provider: AiCostProvider, days: string[], byScopeDay: Map<string, Map<string, number>>, now: Date): Promise<void> {
  const values: Array<typeof providerDailyBillsTable.$inferInsert> = [];
  if (!byScopeDay.has("account")) byScopeDay.set("account", new Map());
  for (const [scope, byDay] of byScopeDay) {
    for (const day of days) values.push({ provider, day, scope, billedUsd: (byDay.get(day) ?? 0).toFixed(6), readAt: now });
  }
  await db.transaction(async (tx) => {
    await tx.delete(providerDailyBillsTable).where(and(eq(providerDailyBillsTable.provider, provider), inArray(providerDailyBillsTable.day, days)));
    if (values.length) await tx.insert(providerDailyBillsTable).values(values);
  });
}

/** fal's whole-account bill per UTC day, by each event's request timestamp. */
export async function readFalDailyBills(opts: { fetchEvents?: BillingFetcher; now?: Date } = {}): Promise<number> {
  const key = falBillingKey();
  const fetchEvents = opts.fetchEvents ?? (key ? falBillingFetcher(key) : null);
  if (!fetchEvents) return 0;
  const now = opts.now ?? new Date();
  const days = trailingDays(now);
  try {
    const events = await fetchEvents(`${days[0]}T00:00:00.000Z`, now.toISOString());
    const byDay = new Map<string, number>();
    for (const e of events) {
      const at = e.timestamp ? new Date(e.timestamp) : null;
      if (!at || Number.isNaN(at.getTime())) throw new Error("a fal billing event carries no readable timestamp");
      const day = utcDay(at);
      byDay.set(day, (byDay.get(day) ?? 0) + e.cost_total);
    }
    await storeDailyBills("fal", days, new Map([["account", byDay]]), now);
    await noteSourceRead("fal_account", true, null, now);
    return days.length;
  } catch (err) {
    await noteSourceRead("fal_account", false, (err as Error).message, now);
    throw err;
  }
}

/** The OpenAI organisation admin key, or null when David has not set it yet. */
export function openAiAdminKey(): string | null {
  return process.env.OPENAI_ADMIN_KEY?.trim() || null;
}

/** The project the live service's key belongs to, when David names one; its bill is then shown as the narrower scope. */
export function openAiServiceProject(): string | null {
  return process.env.OPENAI_BILLING_PROJECT_ID?.trim() || null;
}

const OPENAI_COSTS_API = "https://api.openai.com/v1/organization/costs";
const OPENAI_MAX_PAGES = 20;

/** One bucket of OpenAI's Costs API, as much of it as is read. */
export interface OpenAiCostBucket {
  start_time: number;
  results: Array<{ amount?: { value?: number; currency?: string }; project_id?: string | null }>;
}

export type OpenAiCostsFetcher = (startTime: number, endTime: number) => Promise<OpenAiCostBucket[]>;

/** Parse one page of the Costs API, refusing a shape it does not recognise. */
export function parseOpenAiCostsPage(raw: unknown): { buckets: OpenAiCostBucket[]; nextPage: string | null } {
  const body = raw as { data?: unknown; has_more?: unknown; next_page?: unknown };
  if (!body || !Array.isArray(body.data)) throw new Error("OpenAI's costs response has no data array");
  const buckets = body.data.map((b, i) => {
    const bucket = b as Partial<OpenAiCostBucket>;
    if (typeof bucket.start_time !== "number" || !Array.isArray(bucket.results)) throw new Error(`OpenAI cost bucket ${i} is malformed`);
    return { start_time: bucket.start_time, results: bucket.results };
  });
  const next = body.has_more === true && typeof body.next_page === "string" && body.next_page ? body.next_page : null;
  return { buckets, nextPage: next };
}

/** Reads the organisation's daily costs with the admin key, grouped by project. */
export function openAiCostsFetcher(adminKey: string): OpenAiCostsFetcher {
  return async (startTime, endTime) => {
    const all: OpenAiCostBucket[] = [];
    let page: string | null = null;
    for (let i = 0; i < OPENAI_MAX_PAGES; i++) {
      const url = new URL(OPENAI_COSTS_API);
      url.searchParams.set("start_time", String(startTime));
      url.searchParams.set("end_time", String(endTime));
      url.searchParams.set("bucket_width", "1d");
      url.searchParams.set("limit", "31");
      url.searchParams.append("group_by", "project_id");
      if (page) url.searchParams.set("page", page);
      const res = await fetch(url, { headers: { Authorization: `Bearer ${adminKey}` }, signal: AbortSignal.timeout(15_000) });
      if (!res.ok) throw new Error(`OpenAI's costs answered HTTP ${res.status}`);
      const { buckets, nextPage } = parseOpenAiCostsPage(await res.json());
      all.push(...buckets);
      if (!nextPage) return all;
      page = nextPage;
    }
    throw new Error("OpenAI's costs did not finish paging");
  };
}

/**
 * OpenAI's bill per UTC day: the account's total, and each project's as its
 * own scope (`project:<id>`). Only US dollars are summed; another currency is
 * refused rather than added as if it were dollars.
 */
export async function readOpenAiDailyBills(opts: { fetchCosts?: OpenAiCostsFetcher; now?: Date } = {}): Promise<number> {
  const key = openAiAdminKey();
  const fetchCosts = opts.fetchCosts ?? (key ? openAiCostsFetcher(key) : null);
  if (!fetchCosts) return 0;
  const now = opts.now ?? new Date();
  const days = trailingDays(now);
  try {
    const start = Math.floor(Date.parse(`${days[0]}T00:00:00.000Z`) / 1000);
    const buckets = await fetchCosts(start, Math.floor(now.getTime() / 1000));
    const byScope = new Map<string, Map<string, number>>([["account", new Map()]]);
    const add = (scope: string, day: string, usd: number) => {
      if (!byScope.has(scope)) byScope.set(scope, new Map());
      const m = byScope.get(scope)!;
      m.set(day, (m.get(day) ?? 0) + usd);
    };
    for (const b of buckets) {
      const day = utcDay(new Date(b.start_time * 1000));
      for (const r of b.results) {
        const value = r.amount?.value ?? 0;
        if (typeof value !== "number" || !Number.isFinite(value)) throw new Error("an OpenAI cost carries no readable amount");
        const currency = (r.amount?.currency ?? "usd").toLowerCase();
        if (currency !== "usd") throw new Error(`OpenAI billed in ${currency}, which the ledger does not convert`);
        add("account", day, value);
        if (r.project_id) add(`project:${r.project_id}`.slice(0, 64), day, value);
      }
    }
    await storeDailyBills("openai", days, byScope, now);
    await noteSourceRead("openai_account", true, null, now);
    return days.length;
  } catch (err) {
    await noteSourceRead("openai_account", false, (err as Error).message, now);
    throw err;
  }
}

/**
 * One hourly run: fal per submission, then both daily bills, then the unread
 * alert. A provider that cannot be read is noted against its source and logged,
 * never thrown: David is told only when a source stays unread for two days
 * (plan, *When the row is written*), not by the scheduler's overdue check an
 * hour into a provider's outage. A database failure still throws.
 */
export async function runBillReads(now = new Date()): Promise<void> {
  for (const [name, step] of [
    ["fal requests", () => fillFalRequestBills({ now })],
    ["fal daily", () => readFalDailyBills({ now })],
    ["openai daily", () => readOpenAiDailyBills({ now })],
  ] as const) {
    try {
      await step();
    } catch (err) {
      if (isDatabaseError(err)) throw err;
      logger.warn({ err: (err as Error).message, step: name }, "[costLedger] a bill could not be read this run");
    }
  }
  await alertUnreadSources(now);
}

/**
 * A failure of our own database, which the scheduler should see, as opposed to
 * a provider's. pg puts the SQLSTATE, or the socket's code, on the error
 * itself; fetch puts a socket's code on `cause`, so a provider's dropped
 * connection is not mistaken for ours.
 */
export function isDatabaseError(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === "string" && (/^[0-9A-Z]{5}$/.test(code) || code === "ECONNREFUSED" || code === "ECONNRESET");
}
