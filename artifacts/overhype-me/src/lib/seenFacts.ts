/**
 * @purpose The seen list on the browser side (Issue #1616, increment 3; Q10: 2): which facts were shown in a public fact card, recorded on the account for an eligible member and in this browser for everyone else; the browser's history joins the account's at sign-in; and the previous visit's time, captured once per session before the session records anything, for the returning-visitor strip.
 * @subsystem public-site
 *
 * Plan: docs/plans/PLAN_FACTS_PAGE_FOUR_TABS.md, "Increment 3", Known-seen.
 *
 * Until the account question is answered (signed out, or a member who keeps
 * no seen list, or one who does) displays are queued, never dropped and never
 * sent to the wrong place. The browser's own history keeps the newest
 * MAX_BROWSER_SEEN ids; the old random-fact key (`overhype_hero_seen`, a JSON
 * array of ids) is read into it once.
 */
import { getFactViewsLastVisit, recordFactViews } from "@workspace/api-client-react";

const SEEN_KEY = "overhype_seen_facts";
const LAST_DISPLAY_KEY = "overhype_last_display_at";
const LEGACY_HERO_KEY = "overhype_hero_seen";
const JOINED_KEY_PREFIX = "overhype_seen_joined:";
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

/** The browser's seen ids, oldest first; the random-fact history is read in on first use. */
export function browserSeen(): number[] {
  const store = local();
  const seen = readIds(store, SEEN_KEY);
  if (seen) return seen;
  const legacy = (readIds(store, LEGACY_HERO_KEY) ?? []).slice(-MAX_BROWSER_SEEN);
  try { store?.setItem(SEEN_KEY, JSON.stringify(legacy)); } catch { /* storage full or blocked: seen is best-effort */ }
  return legacy;
}

function addBrowserSeen(ids: readonly number[], now: number) {
  if (ids.length === 0) return;
  const kept = browserSeen().filter((id) => !ids.includes(id));
  const next = [...kept, ...new Set(ids)].slice(-MAX_BROWSER_SEEN);
  try {
    local()?.setItem(SEEN_KEY, JSON.stringify(next));
    local()?.setItem(LAST_DISPLAY_KEY, String(now));
  } catch { /* best-effort */ }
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
  for (let i = 0; i < ids.length; i += VIEW_BATCH) {
    try {
      await recordFactViews({ factIds: ids.slice(i, i + VIEW_BATCH) });
    } catch {
      // Best-effort: a failure costs a "seen" mark, never the page.
    }
  }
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
 * else the browser's. The account's last visit is read first, then the
 * browser's history joins the account's (once per member in this browser),
 * then the displays queued meanwhile are sent.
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
  const joinedKey = JOINED_KEY_PREFIX + userId;
  if (local()?.getItem(joinedKey) == null) {
    queue.unshift(...browserSeen().filter((id) => !queue.includes(id)));
    try { local()?.setItem(joinedKey, "1"); } catch { /* best-effort */ }
  }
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
