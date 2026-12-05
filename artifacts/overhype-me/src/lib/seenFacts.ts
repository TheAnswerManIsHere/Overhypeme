/**
 * @purpose The seen list on the browser side (Issue #1616, increment 3; Q10: 2): which facts were shown in a public fact card, recorded on the account for an eligible member and in this browser for everyone else; what the browser recorded joins the account's whenever an eligible member is signed in, until it has landed; and the previous visit's time, captured once per session before the session records anything, for the returning-visitor strip.
 * @subsystem public-site
 *
 * Plan: docs/plans/PLAN_FACTS_PAGE_FOUR_TABS.md, "Increment 3", Known-seen.
 *
 * Until the account question is answered (signed out, or a member who keeps
 * no seen list, or one who does) displays are queued, never dropped and never
 * sent to the wrong place. The browser's own history keeps the newest
 * MAX_BROWSER_SEEN ids; the old random-fact key (`overhype_hero_seen`, a JSON
 * array of ids) is read into it once.
 *
 * What the browser records also waits in an "unsent" list until a batch
 * carrying it lands on an account, so history kept signed out joins the
 * account at every later sign-in, not only the first (PR #1652, round 1).
 * A member's displays date this browser's last visit too (the time only, no
 * ids), so a lapsed session does not make a daily member look a week away.
 */
import { getFactViewsLastVisit, recordFactViews } from "@workspace/api-client-react";

const SEEN_KEY = "overhype_seen_facts";
const LAST_DISPLAY_KEY = "overhype_last_display_at";
const LEGACY_HERO_KEY = "overhype_hero_seen";
const UNSENT_KEY = "overhype_seen_unsent";
/** Per session (sessionStorage): the captured previous visit, per scope. */
const VISIT_KEY_PREFIX = "overhype_visit:";
/** Per session (sessionStorage): the strip was shown, opened or dismissed. */
const STRIP_DONE_KEY = "overhype_strip_done";

/** The browser keeps this many of the newest seen ids: the most the strip's pick accepts as exclusions. */
export const MAX_BROWSER_SEEN = 1000;
/** Ids one recording carries (the server's bound). */
const VIEW_BATCH = 100;
/** How long displays gather before a member's batch is sent. */
const FLUSH_DELAY_MS = 2000;

function local(): Storage | null {
  try { return window.localStorage; } catch { return null; }
}
function session(): Storage | null {
  try { return window.sessionStorage; } catch { return null; }
}
function readIds(store: Storage | null, key: string): number[] | null {
  try {
    const raw = store?.getItem(key);
    if (raw == null) return null;
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v): v is number => Number.isSafeInteger(v) && v > 0) : [];
  } catch { return []; }
}

/**
 * The old random-fact key read into both lists, the first time either is
 * read: every reader of either list goes through here, so the join at
 * sign-in carries it whatever ran first (PR #1652, round 3).
 */
function ensureImported() {
  const store = local();
  if (readIds(store, SEEN_KEY) != null) return;
  const legacy = (readIds(store, LEGACY_HERO_KEY) ?? []).slice(-MAX_BROWSER_SEEN);
  const held = readIds(store, UNSENT_KEY) ?? [];
  try {
    store?.setItem(SEEN_KEY, JSON.stringify(legacy));
    store?.setItem(UNSENT_KEY, JSON.stringify([...held, ...legacy.filter((id) => !held.includes(id))].slice(-MAX_BROWSER_SEEN)));
  } catch { /* storage full or blocked: seen is best-effort */ }
}

/** The browser's seen ids, oldest first. */
export function browserSeen(): number[] {
  ensureImported();
  return readIds(local(), SEEN_KEY) ?? [];
}

/** What this browser recorded that has not yet landed on an account. */
function unsent(): number[] {
  ensureImported();
  return readIds(local(), UNSENT_KEY) ?? [];
}
function writeUnsent(ids: readonly number[]) {
  try { local()?.setItem(UNSENT_KEY, JSON.stringify(ids.slice(-MAX_BROWSER_SEEN))); } catch { /* best-effort */ }
}
function dateBrowserVisit(now: number) {
  try { local()?.setItem(LAST_DISPLAY_KEY, String(now)); } catch { /* best-effort */ }
}

function addBrowserSeen(ids: readonly number[], now: number) {
  if (ids.length === 0) return;
  const fresh = [...new Set(ids)];
  const next = [...browserSeen().filter((id) => !fresh.includes(id)), ...fresh].slice(-MAX_BROWSER_SEEN);
  try { local()?.setItem(SEEN_KEY, JSON.stringify(next)); } catch { /* best-effort */ }
  writeUnsent([...unsent().filter((id) => !fresh.includes(id)), ...fresh]);
  dateBrowserVisit(now);
}

function browserLastDisplay(): number | null {
  const raw = local()?.getItem(LAST_DISPLAY_KEY);
  const n = raw == null ? NaN : Number(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Where displays go: not yet known, this browser, or the account. */
type Mode = { kind: "pending" } | { kind: "browser" } | { kind: "account"; userId: string };

/** The previous visit as this session captured it, and whose it is. */
export interface VisitContext {
  ready: boolean;
  /** Time of the latest display recorded before this session's first, or null when none was ever recorded. */
  prevVisitAt: number | null;
}

let mode: Mode = { kind: "pending" };
let queue: number[] = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let visit: VisitContext = { ready: false, prevVisitAt: null };
const listeners = new Set<() => void>();
/** Facts already recorded in this page load, so a card scrolled past twice is sent once. */
const recordedThisLoad = new Set<number>();

function setVisit(next: VisitContext) {
  visit = next;
  listeners.forEach((l) => l());
}

export function subscribeVisit(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function getVisit(): VisitContext {
  return visit;
}

/**
 * The previous visit for a scope, captured the first time this session asks
 * and kept for the rest of it, so a display recorded later in the session can
 * never move it (plan: "The previous visit is read before this visit is recorded").
 */
function captureOnce(scope: string, current: number | null): number | null {
  const store = session();
  const key = VISIT_KEY_PREFIX + scope;
  try {
    const held = store?.getItem(key);
    if (held != null) return held === "" ? null : Number(held);
    store?.setItem(key, current == null ? "" : String(current));
  } catch { /* no session storage: this load's capture stands alone */ }
  return current;
}

function scheduleFlush() {
  if (flushTimer) return;
  flushTimer = setTimeout(() => { flushTimer = null; void flush(); }, FLUSH_DELAY_MS);
}

async function flush() {
  if (mode.kind === "pending" || queue.length === 0) return;
  const ids = queue;
  queue = [];
  if (mode.kind === "browser") { addBrowserSeen(ids, Date.now()); return; }
  dateBrowserVisit(Date.now());
  for (let i = 0; i < ids.length; i += VIEW_BATCH) {
    const batch = ids.slice(i, i + VIEW_BATCH);
    try {
      await recordFactViews({ factIds: batch });
      // Landed: what the browser held for an account is now on one.
      writeUnsent(unsent().filter((id) => !batch.includes(id)));
    } catch {
      // Best-effort: a failure costs a "seen" mark, never the page; the
      // browser's unsent ids stay and go with the next sign-in.
    }
  }
}

/** Every fact displayed in this page load, recorded anywhere or not yet sent: what the strip must never offer as unseen. */
export function displayedThisLoad(): number[] {
  return [...recordedThisLoad];
}

/** A fact's text was shown in a public fact card. */
export function recordDisplay(factId: number) {
  if (recordedThisLoad.has(factId)) return;
  recordedThisLoad.add(factId);
  queue.push(factId);
  if (mode.kind === "browser") void flush();
  else if (mode.kind === "account") scheduleFlush();
}

/** Bumped by every switch, so an account answer that arrives after a later switch is ignored. */
let generation = 0;

/** Signed out, or a member who keeps no seen list: this browser's history. */
export function recordToBrowser() {
  generation += 1;
  if (mode.kind === "browser") return;
  mode = { kind: "browser" };
  setVisit({ ready: true, prevVisitAt: captureOnce("browser", browserLastDisplay()) });
  void flush();
}

/**
 * A signed-in member: their account's history when the account keeps one,
 * else the browser's. The account's last visit is read first, then what the
 * browser recorded and has not yet sent joins the account's, then the
 * displays queued meanwhile are sent.
 */
export async function recordToAccount(userId: string): Promise<void> {
  if (mode.kind === "account" && mode.userId === userId) return;
  const mine = ++generation;
  mode = { kind: "pending" };
  setVisit({ ready: false, prevVisitAt: null });
  let recording = false;
  let lastVisitAt: string | null = null;
  try {
    const res = await getFactViewsLastVisit();
    recording = res.recording;
    lastVisitAt = res.lastVisitAt ? String(res.lastVisitAt) : null;
  } catch {
    recording = false;
  }
  if (mine !== generation) return;
  if (!recording) { recordToBrowser(); return; }
  const last = lastVisitAt ? Date.parse(lastVisitAt) : NaN;
  const prev = captureOnce(`account:${userId}`, Number.isFinite(last) ? last : null);
  mode = { kind: "account", userId };
  queue.unshift(...unsent().filter((id) => !queue.includes(id)));
  setVisit({ ready: true, prevVisitAt: prev });
  await flush();
}

/** Whether the strip already had its turn in this session. */
export function stripDone(): boolean {
  try { return session()?.getItem(STRIP_DONE_KEY) === "1"; } catch { return false; }
}
export function markStripDone() {
  try { session()?.setItem(STRIP_DONE_KEY, "1"); } catch { /* best-effort */ }
}

/** Test seam: forget this load's state. */
export function resetSeenFactsForTest() {
  mode = { kind: "pending" };
  generation += 1;
  queue = [];
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = null;
  visit = { ready: false, prevVisitAt: null };
  recordedThisLoad.clear();
}
