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
 * The readers here throw a `ProviderReadError` for anything the provider did
 * (refused, timed out, answered in a shape we cannot read); our own database's
 * failure propagates as itself. `readSource` notes each source's last try,
 * success and failure (`cost_source_reads`), swallowing only the provider's
 * failure, so the scheduler still sees a database outage. A configured source
 * not read for two days rings once, until a read succeeds (plan, *When the row
 * is written*: "a vendor not read successfully for two days").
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
import { DAY_MS, utcDay, utcDaysBetween } from "./record";

/** Detail rows looked up in one run. */
const REQUEST_BATCH = 500;
/** How far back each run re-reads the daily bills, so a late bill corrects its day. */
export const DAILY_BILL_WINDOW_DAYS = 7;
/** A configured source unread this long rings once. */
export const UNREAD_ALERT_MS = 2 * DAY_MS;

// ── Source bookkeeping ───────────────────────────────────────────────

/** A provider could not be read: refused, unreachable, or answered in a shape we cannot use. */
export class ProviderReadError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "ProviderReadError";
  }
}

/** Run a call to a provider; whatever it throws is the provider's failure. */
export async function fromProvider<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    throw err instanceof ProviderReadError ? err : new ProviderReadError((err as Error).message, { cause: err });
  }
}

/**
 * Read one source and note the outcome. The provider's failure is noted and
 * logged, never thrown: David hears of it only when the source stays unread
 * for two days, not from the scheduler's overdue check an hour into a
 * provider's outage. Any other failure (our database) throws. True when read.
 */
export async function readSource(source: CostSource, now: Date, read: () => Promise<unknown>): Promise<boolean> {
  try {
    await read();
  } catch (err) {
    if (!(err instanceof ProviderReadError)) throw err;
    logger.warn({ err: err.message, source }, "[costLedger] a bill or revenue source could not be read this run");
    await noteSourceRead(source, false, err.message, now);
    return false;
  }
  await noteSourceRead(source, true, null, now);
  return true;
}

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
  const rows = await db.select({ id: t.id, providerRequestId: t.providerRequestId, createdAt: t.occurredAt })
    .from(t)
    .leftJoin(aiCostDaysTable, eq(aiCostDaysTable.day, t.day))
    .where(and(eq(t.provider, "fal"), isNotNull(t.providerRequestId), ne(t.billState, "billed"), isNull(aiCostDaysTable.finalizedAt)))
    .orderBy(sql`${t.billCheckedAt} ASC NULLS FIRST`, asc(t.occurredAt))
    .limit(opts.batch ?? REQUEST_BATCH);
  let failed = 0;
  for (const w of billingWindows(rows, now)) {
    const ids = w.rows.map((r) => r.id);
    counts.checked += ids.length;
    let events: BillingEvent[];
    try {
      events = await fromProvider(() => fetchEvents(w.start.toISOString(), w.end.toISOString()));
    } catch (err) {
      if (!(err instanceof ProviderReadError)) throw err;
      failed++;
      await db.update(t).set({ billState: "read_failed", billCheckedAt: now }).where(and(inArray(t.id, ids), ne(t.billState, "billed")));
      counts.readFailed += ids.length;
      continue;
    }
    const costOf = sumBilledByRequest(events);
    const billed = w.rows.filter((r) => costOf.has(r.providerRequestId!));
    const missing = w.rows.filter((r) => !costOf.has(r.providerRequestId!)).map((r) => r.id);
    if (billed.length) {
      // One statement for the window's bills; a row billed meanwhile is left as it is.
      const bids = sql`ARRAY[${sql.join(billed.map((r) => sql`${r.id}`), sql`, `)}]::bigint[]`;
      const usds = sql`ARRAY[${sql.join(billed.map((r) => sql`${costOf.get(r.providerRequestId!)!.toFixed(6)}`), sql`, `)}]::numeric[]`;
      await db.execute(sql`
        UPDATE ai_cost_records r SET billed_usd = b.usd, bill_state = 'billed', bill_checked_at = ${now}
        FROM unnest(${bids}, ${usds}) AS b(id, usd)
        WHERE r.id = b.id AND r.bill_state <> 'billed'
      `);
    }
    if (missing.length) await db.update(t).set({ billState: "none_yet", billCheckedAt: now }).where(and(inArray(t.id, missing), ne(t.billState, "billed")));
    counts.billed += billed.length;
    counts.noneYet += missing.length;
  }
  if (failed) throw new ProviderReadError(`${failed} fal billing lookup(s) failed`);
  return counts;
}

// ── The daily bills ──────────────────────────────────────────────────

/** The UTC days from `days` ago through today, oldest first. */
export function trailingDays(now: Date, days = DAILY_BILL_WINDOW_DAYS): string[] {
  return utcDaysBetween(utcDay(new Date(now.getTime() - days * DAY_MS)), utcDay(now));
}

/** One provider bill amount: a scope ("account", or "project:<id>"), a day and dollars. */
interface BillAmount {
  scope: string;
  day: string;
  usd: number;
}

/**
 * Replace a provider's bills for `days`. Every scope seen, and always the
 * account, gets a row for every day, zero included, so a day with no bill
 * reads "billed nothing", never "not read".
 */
async function storeDailyBills(provider: AiCostProvider, days: string[], amounts: BillAmount[], now: Date): Promise<void> {
  const total = new Map<string, number>();
  for (const a of amounts) total.set(`${a.scope}|${a.day}`, (total.get(`${a.scope}|${a.day}`) ?? 0) + a.usd);
  const scopes = new Set(["account", ...amounts.map((a) => a.scope)]);
  const values = [...scopes].flatMap((scope) => days.map((day) => ({ provider, day, scope, billedUsd: (total.get(`${scope}|${day}`) ?? 0).toFixed(6), readAt: now })));
  await db.transaction(async (tx) => {
    await tx.delete(providerDailyBillsTable).where(and(eq(providerDailyBillsTable.provider, provider), inArray(providerDailyBillsTable.day, days)));
    await tx.insert(providerDailyBillsTable).values(values);
  });
}

/** fal's whole-account bill per UTC day, by each event's request timestamp. */
export async function readFalDailyBills(opts: { fetchEvents?: BillingFetcher; now?: Date } = {}): Promise<number> {
  const key = falBillingKey();
  const fetchEvents = opts.fetchEvents ?? (key ? falBillingFetcher(key) : null);
  if (!fetchEvents) return 0;
  const now = opts.now ?? new Date();
  const days = trailingDays(now);
  const amounts = await fromProvider(async () => (await fetchEvents(`${days[0]}T00:00:00.000Z`, now.toISOString())).map((e) => {
    const at = e.timestamp ? new Date(e.timestamp) : null;
    if (!at || Number.isNaN(at.getTime())) throw new Error("a fal billing event carries no readable timestamp");
    return { scope: "account", day: utcDay(at), usd: e.cost_total };
  }));
  await storeDailyBills("fal", days, amounts, now);
  return days.length;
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
  const start = Math.floor(Date.parse(`${days[0]}T00:00:00.000Z`) / 1000);
  const amounts = await fromProvider(async () => (await fetchCosts(start, Math.floor(now.getTime() / 1000))).flatMap((b) => {
    const day = utcDay(new Date(b.start_time * 1000));
    return b.results.flatMap((r) => {
      const usd = r.amount?.value ?? 0;
      if (typeof usd !== "number" || !Number.isFinite(usd)) throw new Error("an OpenAI cost carries no readable amount");
      const currency = (r.amount?.currency ?? "usd").toLowerCase();
      if (currency !== "usd") throw new Error(`OpenAI billed in ${currency}, which the ledger does not convert`);
      return [{ scope: "account", day, usd }, ...(r.project_id ? [{ scope: `project:${r.project_id}`.slice(0, 64), day, usd }] : [])];
    });
  }));
  await storeDailyBills("openai", days, amounts, now);
  return days.length;
}
