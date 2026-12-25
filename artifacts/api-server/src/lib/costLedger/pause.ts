/**
 * @purpose The pause on new paid AI work: one stored state with a reason (the stop, by hand; the tripwire, on a day's unpaid spending), read through its own short cache, enforced at the provider seams
 * @subsystem cost-ledger
 *
 * Launch Phase 11, increment 4 (plan docs/plans/PLAN_PHASE11_SPEND_CONTROLS.md,
 * *The pause (stop and tripwire) is one state with a reason*, *What the
 * tripwire counts*, *What a pause does to each kind of caller*).
 *
 * - **One state, two `admin_config` values**: `ai_pause` (whether new paid AI
 *   work is refused, why, since when, and the day's re-armed level) and
 *   `ai_uncovered_pause_daily_usd` (the tripwire's level, $100 to start).
 * - **Its own cache**, never the 60-second general one: a server that can read
 *   the state honours a change within about half a minute. Unlike read-only
 *   mode, which keeps its last confirmed value when a refresh fails, a server
 *   that has not confirmed the state for five minutes refuses new paid
 *   submissions until it has.
 * - **The refusal** is `AiPausedError`, thrown at the seams before anything is
 *   sent. The SDKs wrap what a fetch throws (OpenAI's `APIConnectionError`
 *   keeps it as `cause`), so callers ask `isAiPaused(err)`, which walks the
 *   cause chain.
 * - **The witness**: helpers on the way up may catch the refusal and carry on,
 *   so the job queue and the scheduler cannot rely on seeing it thrown. Each
 *   refusal also marks the nearest `watchForPause` scope, and the queue reads
 *   that mark to put the job back to wait instead of spending an attempt.
 * - **The tripwire** counts only uncovered spending (Q3, David 2026-12-02;
 *   Issue #2071): what no purchase paid for on the UTC day, a failed picture on
 *   a purchased credit included (`uncovered.ts`). It is rough by
 *   intent and not a bound: it runs once a minute, so submissions can start in
 *   the minute and a half it can take to act, and those in flight finish.
 *   Resuming a tripwire pause re-arms it at the day's total at that moment
 *   plus one level, so it does not re-trip on the same total and does trip
 *   again if the spending continues; the next UTC day starts from the level.
 *   Changing the level moves a re-armed day's figure with it, so the level
 *   typed applies at once (#1572).
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { AI_ACCOUNT_OFF_CODE, AI_ACCOUNT_OFF_MESSAGE, AI_ACCOUNT_STOPPED_CODE, AI_ACCOUNT_STOPPED_MESSAGE, type AiAccountRefusalCode } from "@workspace/api-zod";
import { eq, sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { adminConfigTable, aiSpendAlertsTable, costLedgerChangesTable, type AiSpendAlertKind } from "@workspace/db/schema";
import { logger } from "../logger";
import { reportOperationalAlert } from "../operationalAlerts";
import { DAY_MS, utcDay } from "./record";
import { cents } from "./entries";
import { siteUncoveredOn } from "./uncovered";

export const AI_PAUSE_CONFIG_KEY = "ai_pause";
export const AI_PAUSE_LEVEL_CONFIG_KEY = "ai_uncovered_pause_daily_usd";
/**
 * The tripwire's figure before Issue #2071, $25 unless changed. Read for one
 * thing only: a day re-armed under it is converted to the new figure
 * (`parsePauseState`). Its row is never written or read as today's figure.
 */
export const RETIRED_LEVEL_CONFIG_KEY = "ai_unpaid_daily_level_usd";
const RETIRED_DEFAULT_LEVEL_USD = 25;

/**
 * What a day's uncovered spending must pass to pause AI for everyone (David,
 * 2026-12-21, Issue #2071): a disaster stop, not a budget. $25 until then.
 */
export const DEFAULT_UNPAID_LEVEL_USD = 100;
/** What it must pass to ring David's phone, once a day, with AI still running. Fixed. */
export const SITE_WARNING_USD = 25;
/** The level's bounds: a cent (to exercise the tripwire) to far above any real day. */
export const MIN_UNPAID_LEVEL_USD = 0.01;
export const MAX_UNPAID_LEVEL_USD = 100_000;

/** How long a confirmed state is trusted before this server reads it again ("about half a minute"). */
export const PAUSE_REFRESH_MS = 30_000;
/** A state unconfirmed this long is no state: new paid submissions are refused until it is read. */
export const PAUSE_UNCONFIRMED_LIMIT_MS = 5 * 60_000;
/** After a failed read, the next waits this long, so an outage is not met with a read per call. */
const PAUSE_FAILURE_BACKOFF_MS = 5_000;

/** The code every refusal carries; the web app recognises it. */
export const AI_PAUSED_CODE = "AI_PAUSED";
/**
 * The code a member's picture ends with when the pause refused it: it ends
 * and returns its credit rather than wait a pause of unknown length. The job
 * queue keeps such a terminal failure terminal; any other job that met the
 * pause waits for the resume.
 */
export const AI_PAUSED_ERROR_CODE = "ai_paused";
/** What a member reads wherever a paid action is refused (plan, Summary item 2). */
export const AI_PAUSED_MEMBER_MESSAGE = "AI pictures are paused for a moment. Nothing was taken from your Hypium. Please try again later.";

/** Why new paid AI work is refused: the stop, the tripwire, or this server could not confirm the state. */
export type AiPauseReason = "stop" | "tripwire" | "unconfirmed";

/**
 * Why one paid submission is refused: the site's pause, or its own account's
 * daily stop ("account") or an account turned off by hand ("account_off")
 * (Issue #2071, `accountStop.ts`). One refusal type, so everything that
 * already ends, withholds or waits on a pause does the same for a stop.
 */
export type AiRefusalReason = AiPauseReason | "account" | "account_off";

/** Whether the refusal is about one account, not the site. */
export function isAccountReason(reason: AiRefusalReason | null | undefined): reason is "account" | "account_off" {
  return reason === "account" || reason === "account_off";
}

/** The code a refused picture or "Max it" command answers with for `reason`. */
export function commandRefusalCode(reason: AiRefusalReason): AiAccountRefusalCode | typeof AI_PAUSED_ERROR_CODE {
  if (reason === "account") return AI_ACCOUNT_STOPPED_CODE;
  return reason === "account_off" ? AI_ACCOUNT_OFF_CODE : AI_PAUSED_ERROR_CODE;
}

/** What a member's refusal says for `reason`: the code the web app reads and the words. */
export function memberRefusalFor(reason: AiRefusalReason | null): { code: typeof AI_PAUSED_CODE | AiAccountRefusalCode; message: string } {
  if (reason === "account") return { code: AI_ACCOUNT_STOPPED_CODE, message: AI_ACCOUNT_STOPPED_MESSAGE };
  if (reason === "account_off") return { code: AI_ACCOUNT_OFF_CODE, message: AI_ACCOUNT_OFF_MESSAGE };
  return { code: AI_PAUSED_CODE, message: AI_PAUSED_MEMBER_MESSAGE };
}

/** The code a member's picture ends with for `reason`, when it was admitted and then refused. */
export function pictureEndCode(reason: AiRefusalReason): string {
  return isAccountReason(reason) ? AI_ACCOUNT_STOPPED_CODE : AI_PAUSED_ERROR_CODE;
}

/** "Max it"'s own codes for a run ended by a pause or a stop (`enlargements/settlement.ts`). */
export const ENLARGEMENT_PAUSED_CODE = "enlargement_ai_paused";
export const ENLARGEMENT_ACCOUNT_STOPPED_CODE = "enlargement_account_stopped";

/** What an admin reads: the reason, and what to do about it. */
export function adminPauseMessage(reason: AiRefusalReason): string {
  if (isAccountReason(reason)) return "This account's AI work is stopped. Its daily stop is on its member sheet, under Billing.";
  if (reason === "unconfirmed") return "Paid AI work is refused for now: this server could not read whether AI is paused. Try again in a minute.";
  const by = reason === "tripwire" ? "the daily limit (the day's uncovered AI spending passed its figure)" : "the stop";
  return `Paid AI work is paused by ${by}. Resume it on the Costs page.`;
}

/** A new paid AI submission refused before anything was sent. */
export class AiPausedError extends Error {
  readonly code = AI_PAUSED_CODE;
  constructor(readonly reason: AiRefusalReason) {
    super(adminPauseMessage(reason));
    this.name = "AiPausedError";
  }
}

/** The pause's refusal in `err` or its cause chain (an SDK wraps a thrown fetch error), or null. */
function findAiPaused(err: unknown): AiPausedError | null {
  let e: unknown = err;
  for (let depth = 0; depth < 8 && e && typeof e === "object"; depth++) {
    if (e instanceof AiPausedError) return e;
    e = (e as { cause?: unknown }).cause;
  }
  return null;
}

/** Whether `err`, or anything in its cause chain, is the pause's refusal. */
export function isAiPaused(err: unknown): boolean {
  return findAiPaused(err) != null;
}

/** The reason carried by a pause refusal in `err`'s cause chain, or null. */
export function aiPauseReasonOf(err: unknown): AiRefusalReason | null {
  return findAiPaused(err)?.reason ?? null;
}

/** Every code a job ends itself with because of a pause or a stop: a picture returning its credit, a "Max it" its place. */
const SETTLED_BY_PAUSE = new Set([AI_PAUSED_ERROR_CODE, AI_ACCOUNT_STOPPED_CODE, ENLARGEMENT_PAUSED_CODE, ENLARGEMENT_ACCOUNT_STOPPED_CODE]);

/** Whether a job's result is a job ending itself because of a pause or a stop: it stays ended, and rings nothing. */
export function endedByPause(result: { ok: boolean; retryable?: boolean; code?: string }): boolean {
  return !result.ok && result.retryable === false && result.code != null && SETTLED_BY_PAUSE.has(result.code);
}

// ── The stored state ─────────────────────────────────────────────────

export interface AiPauseState {
  paused: boolean;
  /** Set while paused. */
  reason: "stop" | "tripwire" | null;
  /** When the pause began (ISO), while paused. */
  since: string | null;
  /** The UTC day a resume re-armed the tripwire for, and the total it trips past. Kept in step for a rollback only: an older release reads it, this one reads `rearmBaseUsd`. */
  rearmDay: string | null;
  rearmUsd: number | null;
  /** What had been spent when that resume re-armed the day: the figure is this plus today's level. Absent on a state saved before Issue #2071. */
  rearmBaseUsd?: number | null;
  /**
   * While paused by the tripwire: the UTC day it tripped on, and the unpaid
   * total and the figure it passed, as they stood when it tripped. The Costs
   * page names these, never today's figures, which after midnight UTC belong
   * to a different day (#1567). Absent on a pause saved before it existed.
   */
  trip?: TripFigures | null;
}

/** What the tripwire saw when it tripped. */
export interface TripFigures {
  day: string;
  unpaidUsd: number;
  thresholdUsd: number;
}

const RUNNING: AiPauseState = { paused: false, reason: null, since: null, rearmDay: null, rearmUsd: null, rearmBaseUsd: null, trip: null };

function parseTrip(v: unknown): TripFigures | null {
  const t = v as Partial<TripFigures> | null | undefined;
  if (!t || typeof t !== "object" || typeof t.day !== "string") return null;
  if (typeof t.unpaidUsd !== "number" || !Number.isFinite(t.unpaidUsd)) return null;
  if (typeof t.thresholdUsd !== "number" || !Number.isFinite(t.thresholdUsd)) return null;
  return { day: t.day, unpaidUsd: t.unpaidUsd, thresholdUsd: t.thresholdUsd };
}

/**
 * The stored value, read leniently: a value that cannot be read is "paused by
 * the stop", so a corruption errs towards refusing AI. `retiredLevelUsd` is
 * the level a day re-armed before Issue #2071 had in its figure; it is taken
 * out, leaving what had been spent, so the day carries on at the new level
 * (#1572: a changed level moves a re-armed day with it).
 */
export function parsePauseState(value: string | null | undefined, retiredLevelUsd = RETIRED_DEFAULT_LEVEL_USD): AiPauseState {
  if (value == null) return RUNNING;
  try {
    const v = JSON.parse(value) as Partial<AiPauseState>;
    const paused = v.paused === true;
    const reason = paused ? (v.reason === "tripwire" ? "tripwire" : "stop") : null;
    return {
      paused,
      reason,
      since: paused && typeof v.since === "string" ? v.since : null,
      rearmDay: typeof v.rearmDay === "string" ? v.rearmDay : null,
      rearmUsd: typeof v.rearmUsd === "number" && Number.isFinite(v.rearmUsd) ? v.rearmUsd : null,
      rearmBaseUsd: typeof v.rearmBaseUsd === "number" && Number.isFinite(v.rearmBaseUsd)
        ? v.rearmBaseUsd
        : typeof v.rearmUsd === "number" && Number.isFinite(v.rearmUsd) ? Math.max(0, cents(v.rearmUsd - retiredLevelUsd)) : null,
      trip: reason === "tripwire" ? parseTrip(v.trip) : null,
    };
  } catch {
    return { ...RUNNING, paused: true, reason: "stop" };
  }
}

export function parseLevel(value: string | null | undefined): number {
  const n = value == null ? NaN : Number(value);
  return Number.isFinite(n) && n >= MIN_UNPAID_LEVEL_USD && n <= MAX_UNPAID_LEVEL_USD ? n : DEFAULT_UNPAID_LEVEL_USD;
}

/** The retired level a stored row held, for a day re-armed under it. */
function parseRetiredLevel(value: string | null | undefined): number {
  const n = value == null ? NaN : Number(value);
  return Number.isFinite(n) && n > 0 ? n : RETIRED_DEFAULT_LEVEL_USD;
}

/** Whether the stored value can be read at all: one that cannot refuses AI, but says nothing about the site (`isAiStoredPaused`). */
function isReadable(value: string | null | undefined): boolean {
  if (value == null) return true;
  try {
    const v = JSON.parse(value) as { paused?: unknown } | null;
    return !!v && typeof v === "object" && typeof v.paused === "boolean";
  } catch {
    return false;
  }
}

/** The uncovered total that trips the pause on `day`: what had been spent at the resume plus the level on the day a resume re-armed, else the level. */
export function thresholdFor(state: AiPauseState, levelUsd: number, day: string): number {
  return state.rearmDay === day && state.rearmBaseUsd != null ? cents(state.rearmBaseUsd + levelUsd) : levelUsd;
}

// ── This server's copy ───────────────────────────────────────────────

type Confirmed = { state: AiPauseState; updatedAt: number; confirmedAt: number; readable?: boolean };

let confirmed: Confirmed | null = null;
let lastFailureAt: number | null = null;
let inFlight: Promise<void> | null = null;

function accept(next: Confirmed): void {
  if (confirmed && next.updatedAt < confirmed.updatedAt) {
    // An older read never undoes a newer save; it still proves the store answers.
    confirmed = { ...confirmed, confirmedAt: Math.max(confirmed.confirmedAt, next.confirmedAt) };
    return;
  }
  confirmed = next;
}

async function readFromStore(): Promise<Confirmed> {
  const startedAt = Date.now();
  const [row] = await db
    .select({ value: adminConfigTable.value, updatedAt: adminConfigTable.updatedAt })
    .from(adminConfigTable)
    .where(eq(adminConfigTable.key, AI_PAUSE_CONFIG_KEY))
    .limit(1);
  return { state: parsePauseState(row?.value), updatedAt: row ? row.updatedAt.getTime() : 0, confirmedAt: startedAt, readable: isReadable(row?.value) };
}

let reader: () => Promise<Confirmed> = readFromStore;

function refresh(): Promise<void> {
  if (inFlight) return inFlight;
  inFlight = reader()
    .then((next) => {
      accept(next);
      lastFailureAt = null;
    })
    .catch((err: unknown) => {
      lastFailureAt = Date.now();
      logger.warn({ err }, "[aiPause] the pause state could not be read");
    })
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

/** Why a new paid submission is refused right now, or null when it may go. */
export async function currentPauseRefusal(): Promise<AiPauseReason | null> {
  const now = Date.now();
  const stale = !confirmed || now - confirmed.confirmedAt >= PAUSE_REFRESH_MS;
  const backingOff = lastFailureAt != null && now - lastFailureAt < PAUSE_FAILURE_BACKOFF_MS;
  if (stale && !backingOff) await refresh();
  if (!confirmed || Date.now() - confirmed.confirmedAt >= PAUSE_UNCONFIRMED_LIMIT_MS) return "unconfirmed";
  return confirmed.state.paused ? (confirmed.state.reason ?? "stop") : null;
}

/**
 * Whether AI is stored as paused for everyone, by the stop or the tripwire:
 * the site is in read-only mode while it is (David, 2026-12-21, Issue #2071;
 * `readOnlyMode.ts`). Not the same question as `currentPauseRefusal`: a server
 * that cannot read the state, or reads one that makes no sense, refuses AI but
 * does not close the site to changes over it. A pause confirmed before a read
 * failed stays in force.
 */
export async function isAiStoredPaused(): Promise<boolean> {
  await currentPauseRefusal(); // refreshes the copy when it is due
  return confirmed !== null && confirmed.readable !== false && confirmed.state.paused;
}

/**
 * Refuse a new paid submission while AI is paused. Called by the seams
 * before anything is sent; collecting a request already sent never calls it.
 */
export async function assertAiNotPaused(): Promise<void> {
  const reason = await currentPauseRefusal();
  if (!reason) return;
  notePauseMet(reason);
  throw new AiPausedError(reason);
}

/** What this server enforces, for the Costs page. */
export function pauseEnforcement(): { enforcing: "paused" | "running" | "unconfirmed"; confirmedAt: string | null } {
  if (!confirmed || Date.now() - confirmed.confirmedAt >= PAUSE_UNCONFIRMED_LIMIT_MS) {
    return { enforcing: "unconfirmed", confirmedAt: confirmed ? new Date(confirmed.confirmedAt).toISOString() : null };
  }
  return { enforcing: confirmed.state.paused ? "paused" : "running", confirmedAt: new Date(confirmed.confirmedAt).toISOString() };
}

// ── The witness ──────────────────────────────────────────────────────

interface Witness {
  met: boolean;
  reason: AiRefusalReason | null;
  parent: Witness | undefined;
}
const witnesses = new AsyncLocalStorage<Witness>();

/** Mark every enclosing witness: a paid submission was refused, and why. */
export function notePauseMet(reason: AiRefusalReason): void {
  for (let w = witnesses.getStore(); w; w = w.parent) {
    w.met = true;
    w.reason ??= reason;
  }
}

/**
 * Run `fn` (an HTTP request's handling) under a witness, and return it: the
 * response layer reads it when the request answers, to say the pause was the
 * reason (`pauseResponses.ts`).
 */
export function runWithPauseWitness(fn: () => void): { readonly met: boolean; readonly reason: AiRefusalReason | null } {
  const witness: Witness = { met: false, reason: null, parent: witnesses.getStore() };
  witnesses.run(witness, fn);
  return witness;
}

/**
 * Run `fn` and report whether it met the pause anywhere inside, whether or
 * not the refusal reached it: the job queue and the scheduler use this to put
 * work back to wait. Never changes what `fn` returns or throws.
 */
export async function watchForPause<T>(fn: () => Promise<T>): Promise<{ outcome: PromiseSettledResult<T>; metPause: boolean; reason: AiRefusalReason | null }> {
  const witness: Witness = { met: false, reason: null, parent: witnesses.getStore() };
  let outcome: PromiseSettledResult<T>;
  try {
    outcome = { status: "fulfilled", value: await witnesses.run(witness, fn) };
  } catch (reason) {
    outcome = { status: "rejected", reason };
  }
  const thrown = outcome.status === "rejected" ? findAiPaused(outcome.reason) : null;
  return { outcome, metPause: witness.met || thrown != null, reason: witness.reason ?? thrown?.reason ?? null };
}

/**
 * Run an optional extra whose own refusal is nobody else's (plan
 * PLAN_ONE_BUILDER.md, increment 7): a pause or an account stop met inside
 * `fn` marks no witness outside it, so finished work beside it is neither put
 * back to wait nor ended. Only for work the caller finishes without: the
 * refusal itself, the account and the cost record are unchanged.
 */
export function withOwnPauseWitness<T>(fn: () => Promise<T>): Promise<T> {
  return witnesses.run({ met: false, reason: null, parent: undefined }, fn);
}

// ── Reading and writing the state ────────────────────────────────────

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Lock the pause row for this transaction, creating it as "running" if it does not exist yet. */
async function lockState(tx: Tx): Promise<{ state: AiPauseState; levelUsd: number }> {
  await tx.insert(adminConfigTable).values({
    key: AI_PAUSE_CONFIG_KEY,
    value: JSON.stringify(RUNNING),
    dataType: "json",
    label: "AI pause",
    description: "Whether new paid AI work is refused, and why (the stop, or the tripwire on unpaid spending). Set on the Costs page; an incident lever.",
    isPublic: false,
  }).onConflictDoNothing({ target: adminConfigTable.key });
  await tx.select({ key: adminConfigTable.key }).from(adminConfigTable)
    .where(eq(adminConfigTable.key, AI_PAUSE_CONFIG_KEY)).for("update");
  return readConfigRows(tx);
}

/** Save the state inside `tx`; this server enforces it at once when the transaction commits. */
async function saveState(tx: Tx, state: AiPauseState, actorId: string | null): Promise<number> {
  const [row] = await tx.update(adminConfigTable)
    .set({ value: JSON.stringify(state), updatedAt: sql`now()`, updatedById: actorId })
    .where(eq(adminConfigTable.key, AI_PAUSE_CONFIG_KEY))
    .returning({ updatedAt: adminConfigTable.updatedAt });
  return row!.updatedAt.getTime();
}

async function logChange(tx: Tx, actorId: string | null, action: string, before: unknown, after: unknown, at: Date): Promise<void> {
  await tx.insert(costLedgerChangesTable).values({ at, actorId, action, vendor: "ai", entryId: null, before: before as object, after: after as object });
}

/** Run a state change; this server takes the saved state as confirmed once it commits. */
async function change<T extends { state: AiPauseState }>(fn: (tx: Tx) => Promise<T & { updatedAt: number }>): Promise<T> {
  const result = await db.transaction(fn);
  accept({ state: result.state, updatedAt: result.updatedAt, confirmedAt: Date.now() });
  lastFailureAt = null;
  return result;
}

export interface PauseStatus {
  state: AiPauseState;
  levelUsd: number;
  /** What a day must pass to ring David's phone, with AI still running. */
  warningUsd: number;
  /** Today's (UTC) uncovered AI spending and the total that trips the pause today. */
  day: string;
  unpaidTodayUsd: number;
  thresholdTodayUsd: number;
  /** What the server that answered enforces right now. */
  enforcement: ReturnType<typeof pauseEnforcement>;
}

/** The stored pause and level values. */
async function readConfigRows(executor: Pick<typeof db, "select"> = db): Promise<{ state: AiPauseState; levelUsd: number }> {
  const rows = await executor.select({ key: adminConfigTable.key, value: adminConfigTable.value }).from(adminConfigTable)
    .where(sql`${adminConfigTable.key} IN (${AI_PAUSE_CONFIG_KEY}, ${AI_PAUSE_LEVEL_CONFIG_KEY}, ${RETIRED_LEVEL_CONFIG_KEY})`);
  const of = (key: string) => rows.find((r) => r.key === key)?.value;
  return { state: parsePauseState(of(AI_PAUSE_CONFIG_KEY), parseRetiredLevel(of(RETIRED_LEVEL_CONFIG_KEY))), levelUsd: parseLevel(of(AI_PAUSE_LEVEL_CONFIG_KEY)) };
}

/** The pause as the Costs page shows it, read fresh from the store. */
export async function readPauseStatus(now = new Date()): Promise<PauseStatus> {
  const day = utcDay(now);
  // The answering server's own read runs too, so its enforcement is current.
  const [{ state, levelUsd }, unpaidTodayUsd] = await Promise.all([readConfigRows(), siteUncoveredOn(day), currentPauseRefusal()]);
  return { state, levelUsd, warningUsd: SITE_WARNING_USD, day, unpaidTodayUsd, thresholdTodayUsd: thresholdFor(state, levelUsd, day), enforcement: pauseEnforcement() };
}

/** The stop: pause every new paid AI call, by hand (teardown). A pause already on keeps its reason. */
export async function stopAi(actorId: string | null, now = new Date()): Promise<AiPauseState> {
  const { state } = await change(async (tx) => {
    const { state: before } = await lockState(tx);
    if (before.paused) return { state: before, updatedAt: 0 };
    const after: AiPauseState = { ...before, paused: true, reason: "stop", since: now.toISOString(), trip: null };
    const updatedAt = await saveState(tx, after, actorId);
    await logChange(tx, actorId, "ai_stopped", before, after, now);
    return { state: after, updatedAt };
  });
  return state;
}

/**
 * Resume new paid AI work. A tripwire pause re-arms the tripwire for today at
 * the day's unpaid total now plus one level; a stop's resume keeps today's
 * figure unless the total has already passed it, which would trip at once.
 */
export async function resumeAi(actorId: string | null, now = new Date()): Promise<AiPauseState> {
  const { state } = await change(async (tx) => {
    const { state: before, levelUsd } = await lockState(tx);
    if (!before.paused) return { state: before, updatedAt: 0 };
    const day = utcDay(now);
    const total = await siteUncoveredOn(day, tx);
    const current = thresholdFor(before, levelUsd, day);
    const rearm = before.reason === "tripwire" || total >= current
      ? { rearmDay: day, rearmUsd: cents(total + levelUsd), rearmBaseUsd: cents(total) }
      : { rearmDay: before.rearmDay, rearmUsd: before.rearmUsd, rearmBaseUsd: before.rearmBaseUsd };
    const after: AiPauseState = { paused: false, reason: null, since: null, ...rearm, trip: null };
    const updatedAt = await saveState(tx, after, actorId);
    await logChange(tx, actorId, "ai_resumed", before, { ...after, unpaidTodayUsd: total }, now);
    return { state: after, updatedAt };
  });
  return state;
}

/**
 * Set the tripwire's level. A day a resume re-armed moves with it: its figure
 * stays the unpaid total at the resume plus one level, now the new one, so a
 * raise or a cut takes effect at once (#1572, David 2026-12-04, Q1: 1). A
 * cut below what is already spent trips within the minute.
 */
export async function setUnpaidLevel(levelUsd: number, actorId: string | null, now = new Date()): Promise<number> {
  if (!Number.isFinite(levelUsd) || levelUsd < MIN_UNPAID_LEVEL_USD || levelUsd > MAX_UNPAID_LEVEL_USD) {
    throw new RangeError(`The level must be between $${MIN_UNPAID_LEVEL_USD} and $${MAX_UNPAID_LEVEL_USD.toLocaleString("en-US")}.`);
  }
  const value = String(cents(levelUsd));
  await db.transaction(async (tx) => {
    // The pause row first, as a resume and the tripwire take it, so the
    // re-armed figure and the level change together.
    const { state, levelUsd: before } = await lockState(tx);
    const day = utcDay(now);
    if (state.rearmDay === day && state.rearmBaseUsd != null) {
      const rearmUsd = cents(state.rearmBaseUsd + Number(value));
      await saveState(tx, { ...state, rearmUsd }, actorId);
      await logChange(tx, actorId, "ai_rearm_moved", { rearmDay: day, rearmUsd: state.rearmUsd }, { rearmDay: day, rearmUsd }, now);
    }
    await tx.insert(adminConfigTable).values({
      key: AI_PAUSE_LEVEL_CONFIG_KEY,
      value,
      dataType: "decimal",
      label: "AI pause figure (USD a day)",
      description: "AI pauses for everyone when a UTC day's recorded AI spending that no purchase paid for passes this. Set on the Costs page.",
      isPublic: false,
      updatedById: actorId,
    }).onConflictDoUpdate({ target: adminConfigTable.key, set: { value, updatedAt: sql`now()`, updatedById: actorId } });
    await logChange(tx, actorId, "ai_level_set", { levelUsd: before }, { levelUsd: Number(value) }, now);
  });
  return Number(value);
}

/**
 * Claim one alert for one day: true for the one caller whose row this is, on
 * whichever server. `userId` is null for the whole site.
 */
export async function claimSpendAlert(day: string, kind: AiSpendAlertKind, userId: string | null): Promise<boolean> {
  const rows = await db.insert(aiSpendAlertsTable).values({ day, kind, userId }).onConflictDoNothing().returning({ id: aiSpendAlertsTable.id });
  return rows.length > 0;
}

/**
 * Ring David's phone once for a UTC day whose uncovered spending passed the
 * warning figure, whatever the pause is doing. The day before is looked at
 * too: a cost is dated when it was sent and recorded when it was answered, a
 * failed picture's credit can come back after midnight, and a lost receipt is
 * repaired an hour later, so a day can pass its figure after its last check.
 */
export async function runSiteWarning(now = new Date(), todayUsd?: number): Promise<string[]> {
  const rang: string[] = [];
  for (const day of [utcDay(new Date(now.getTime() - DAY_MS)), utcDay(now)]) {
    const uncoveredUsd = (day === utcDay(now) ? todayUsd : undefined) ?? (await siteUncoveredOn(day));
    if (uncoveredUsd <= SITE_WARNING_USD || !(await claimSpendAlert(day, "site_warning", null))) continue;
    logger.warn({ day, uncoveredUsd }, "[aiPause] the day's uncovered AI spending passed the warning figure");
    reportOperationalAlert("ai_spend_site_warning", { day, uncoveredUsd: cents(uncoveredUsd), warningUsd: SITE_WARNING_USD });
    rang.push(day);
  }
  return rang;
}

/** Wait for every one, whatever became of the others, then throw the first failure if there was one. */
export async function settleAll(work: Promise<unknown>[]): Promise<void> {
  const failed = (await Promise.allSettled(work)).find((r) => r.status === "rejected");
  if (failed) throw failed.reason;
}

/** The minute check: the warning and the tripwire, each whatever became of the other. */
export async function runSpendCheck(now = new Date()): Promise<void> {
  const todayUsd = await siteUncoveredOn(utcDay(now));
  await settleAll([runSiteWarning(now, todayUsd), runTripwire(now, todayUsd)]);
}

/**
 * The tripwire, once a minute: when today's uncovered AI spending passes today's
 * figure and nothing is paused, pause with reason "tripwire" and ring David's
 * phone. Trips once per crossing; a pause already on is left as it is.
 */
export async function runTripwire(now = new Date(), todayUsd?: number): Promise<{ tripped: boolean; unpaidUsd: number; thresholdUsd: number }> {
  const day = utcDay(now);
  // Most minutes nothing trips: read without a lock, and take the locking
  // transaction (which re-checks) only when this read says it would trip.
  const [{ state: seen, levelUsd: seenLevel }, unpaidNow] = await Promise.all([readConfigRows(), todayUsd ?? siteUncoveredOn(day)]);
  const seenThreshold = thresholdFor(seen, seenLevel, day);
  if (seen.paused || unpaidNow <= seenThreshold) return { tripped: false, unpaidUsd: unpaidNow, thresholdUsd: seenThreshold };
  const result = await change(async (tx) => {
    const { state: before, levelUsd } = await lockState(tx);
    const thresholdUsd = thresholdFor(before, levelUsd, day);
    const unpaidUsd = await siteUncoveredOn(day, tx);
    if (before.paused || unpaidUsd <= thresholdUsd) return { state: before, updatedAt: 0, tripped: false, unpaidUsd, thresholdUsd, levelUsd };
    const after: AiPauseState = {
      ...before, paused: true, reason: "tripwire", since: now.toISOString(),
      trip: { day, unpaidUsd: cents(unpaidUsd), thresholdUsd },
    };
    const updatedAt = await saveState(tx, after, null);
    await logChange(tx, null, "ai_tripwire_tripped", before, { ...after, unpaidTodayUsd: unpaidUsd, thresholdUsd }, now);
    return { state: after, updatedAt, tripped: true, unpaidUsd, thresholdUsd, levelUsd };
  });
  if (result.tripped) {
    logger.warn({ unpaidUsd: result.unpaidUsd, thresholdUsd: result.thresholdUsd }, "[aiPause] the tripwire paused new paid AI work");
    reportOperationalAlert("ai_tripwire", { day, unpaidUsd: cents(result.unpaidUsd), thresholdUsd: result.thresholdUsd, levelUsd: result.levelUsd });
  }
  return { tripped: result.tripped, unpaidUsd: result.unpaidUsd, thresholdUsd: result.thresholdUsd };
}

// ── Test seams ───────────────────────────────────────────────────────

/** Replace the store read (null restores it) and forget this server's copy. */
export function __setPauseReaderForTest(fn: (() => Promise<{ state: AiPauseState; updatedAt?: number }>) | null): void {
  reader = fn
    ? async () => {
      const r = await fn();
      return { state: r.state, updatedAt: r.updatedAt ?? Date.now(), confirmedAt: Date.now() };
    }
    : readFromStore;
  __resetPauseCacheForTest();
}

export function __resetPauseCacheForTest(): void {
  confirmed = null;
  lastFailureAt = null;
  inFlight = null;
}

/** Age this server's copy, as if it was last confirmed `ms` ago. */
export function __agePauseCacheForTest(ms: number): void {
  if (confirmed) confirmed = { ...confirmed, confirmedAt: confirmed.confirmedAt - ms };
}
