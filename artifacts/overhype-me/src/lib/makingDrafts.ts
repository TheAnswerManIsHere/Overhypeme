/**
 * @purpose Unfinished work on the two making pages (docs/plans/PLAN_UPGRADE_RETURN.md): kept on this device for a day, per account and fact, each piece of work as its own draft, so two tabs on one fact never overwrite each other. A tab remembers which draft is its own; a tab with none of its own opens the newest, which stays another tab's until this one keeps some of its own. Finishing one removes only that one, for good. Signing out removes them all.
 * @subsystem studio
 */
import { keepingStopped } from "@/lib/keeping";

export type MakingKind = "ai-image" | "overhype";

/** How long unfinished work is kept after its last change: the time the server holds a friend's new photo. */
export const DRAFT_MS = 24 * 60 * 60 * 1000;
/** A change of shape discards older drafts. */
const VERSION = 2;

const DRAFTS = "overhype.making.draft.";
const OURS = "overhype.making.ours.";

/** `mark`: a new one at every save, so that a page can tell whether a draft is still as it last saw it. */
interface Stored { version: number; savedAt: number; mark: string; data: unknown }
/** `own`: this tab wrote it, or came back from a purchase made from it; otherwise it is the newest, and may still be open elsewhere, however often this tab has opened it. */
export interface OpenDraft<T> { id: string; data: T; own: boolean }

/** The mark each draft carried when this page last read or wrote it. */
const seen = new Map<string, string>();
/** Finished here: a late change must not bring one back. */
const finished = new Set<string>();

function newId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

const place = (kind: MakingKind, userId: string, factId: string) => `${kind}.${userId}.${factId}.`;
const draftKey = (kind: MakingKind, userId: string, factId: string, id: string) => DRAFTS + place(kind, userId, factId) + id;
const oursKey = (kind: MakingKind, userId: string, factId: string) => OURS + place(kind, userId, factId);

function readStored(key: string): Stored | null {
  try {
    const s = JSON.parse(window.localStorage.getItem(key) ?? "null") as Partial<Stored> | null;
    if (!s || s.version !== VERSION || typeof s.savedAt !== "number" || typeof s.mark !== "string") return null;
    return Date.now() - s.savedAt < DRAFT_MS ? (s as Stored) : null;
  } catch {
    return null;
  }
}

function keysOf(store: () => Storage, prefix: string): string[] {
  try {
    return Object.keys(store()).filter((k) => k.startsWith(prefix));
  } catch {
    return [];
  }
}

function drop(store: () => Storage, key: string): void {
  try { store().removeItem(key); } catch { /* nothing was kept */ }
}

const local = () => window.localStorage;
const tab = () => window.sessionStorage;

/** Before the id of work this tab opened and has not made its own. */
const BORROWED = "~";
/** The draft this tab is on, and whether it is its own. */
function ours(kind: MakingKind, userId: string, factId: string): { id: string; own: boolean } | null {
  try {
    const mark = tab().getItem(oursKey(kind, userId, factId));
    if (!mark) return null;
    return mark.startsWith(BORROWED) ? { id: mark.slice(BORROWED.length), own: false } : { id: mark, own: true };
  } catch {
    return null;
  }
}

function write(key: string, data: unknown, savedAt = Date.now()): boolean {
  if (keepingStopped()) return true;
  const mark = newId();
  try {
    local().setItem(key, JSON.stringify({ version: VERSION, savedAt, mark, data } satisfies Stored));
  } catch {
    return false;
  }
  seen.set(key, mark);
  return true;
}

function setOurs(kind: MakingKind, userId: string, factId: string, id: string, own: boolean): void {
  try { tab().setItem(oursKey(kind, userId, factId), own ? id : BORROWED + id); } catch { /* the newest is opened instead */ }
}

/** This account's drafts on this fact that `wanted` answers for, newest first. */
function draftsOf<T>(kind: MakingKind, userId: string, factId: string, wanted: (data: T) => boolean) {
  const prefix = DRAFTS + place(kind, userId, factId);
  return keysOf(local, prefix).map((key) => ({ key, id: key.slice(prefix.length), stored: readStored(key)! }))
    .filter((d) => d.stored && wanted(d.stored.data as T)).sort((a, b) => b.stored.savedAt - a.stored.savedAt);
}

/** The newest draft `wanted` answers for, read without opening it. */
export function newestDraft<T>(kind: MakingKind, userId: string, factId: string, wanted: (data: T) => boolean): { id: string; data: T } | null {
  const [found] = draftsOf(kind, userId, factId, wanted);
  return found ? { id: found.id, data: found.stored.data as T } : null;
}

/** Of these drafts, the one a page opens: this tab's own, else the newest. */
function opens<T>(kind: MakingKind, userId: string, factId: string, wanted: (data: T) => boolean) {
  const mark = ours(kind, userId, factId);
  const all = draftsOf(kind, userId, factId, wanted);
  return { mark, found: all.find((d) => d.id === mark?.id) ?? all[0] };
}

/** The draft `openDraft` would open, read without opening it. */
export function draftToOpen<T>(kind: MakingKind, userId: string, factId: string, wanted: (data: T) => boolean): { id: string; data: T } | null {
  const { found } = opens(kind, userId, factId, wanted);
  return found ? { id: found.id, data: found.stored.data as T } : null;
}

/** The work to open: this tab's own, else the newest of this account's on this fact, of what `wanted` answers for. Null when there is none. */
export function openDraft<T>(kind: MakingKind, userId: string, factId: string, wanted: (data: T) => boolean = () => true): OpenDraft<T> | null {
  // What has lapsed goes, whoever's it was.
  for (const key of keysOf(local, DRAFTS)) if (!readStored(key)) drop(local, key);
  const { mark, found } = opens(kind, userId, factId, wanted);
  if (!found) return null;
  seen.set(found.key, found.stored.mark);
  const own = mark !== null && mark.own && mark.id === found.id;
  setOurs(kind, userId, factId, found.id, own);
  return { id: found.id, data: found.stored.data as T, own };
}

/** A draft as it stands now, whichever tab last wrote it; null once it is finished. */
export function readDraft<T>(kind: MakingKind, userId: string, factId: string, id: string): T | null {
  return (readStored(draftKey(kind, userId, factId, id))?.data as T | undefined) ?? null;
}

/** Every draft of this account's on this fact. */
export function draftIds(kind: MakingKind, userId: string, factId: string): string[] {
  const prefix = DRAFTS + place(kind, userId, factId);
  return keysOf(local, prefix).map((key) => key.slice(prefix.length));
}

/**
 * Keep the work as it stands, as this tab's own. Answers the draft's id, which
 * is a new one when the one given is no longer as this page last saw it; null
 * when the browser refused to keep it. A finished draft is not brought back.
 * Another tab's work is never saved to: a change to it is saved under no id.
 */
export function saveDraft(kind: MakingKind, userId: string, factId: string, id: string | null, data: unknown): string | null {
  if (id && finished.has(id)) return id;
  let use = id ?? newId();
  if (id) {
    const key = draftKey(kind, userId, factId, id);
    const there = readStored(key);
    if (there && there.mark !== seen.get(key)) use = newId();
  }
  if (!write(draftKey(kind, userId, factId, use), data)) return null;
  if (keepingStopped()) return use;
  setOurs(kind, userId, factId, use, true);
  return use;
}

/** The work is made, or let go of: only its own draft goes, and only as `made` answers for it, or as this page last saw it. */
export function finishDraft<T>(kind: MakingKind, userId: string, factId: string, id: string | null, made?: (data: T) => boolean): void {
  if (!id) return;
  const key = draftKey(kind, userId, factId, id);
  // Changed since: that work is not finished, and stays.
  const there = readStored(key);
  if (there && !(made ? made(there.data as T) : there.mark === seen.get(key))) return;
  finished.add(id);
  drop(local, key);
  if (ours(kind, userId, factId)?.id === id) drop(tab, oursKey(kind, userId, factId));
}

/** Changes a draft where it is, whoever's it is: its own page may go on from it only if it is this one. */
export function amendDraft<T>(kind: MakingKind, userId: string, factId: string, id: string, change: (data: T) => T): void {
  const key = draftKey(kind, userId, factId, id);
  const there = readStored(key);
  if (there) write(key, change(there.data as T), there.savedAt);
}

/** Which draft is whose in this tab, for a purchase that may finish in another one. */
export function draftsOfThisTab(): Record<string, string> {
  try {
    return Object.fromEntries(keysOf(tab, OURS).map((k) => [k, tab().getItem(k)!]));
  } catch {
    return {};
  }
}

/** A tab the purchase came back in opens the work the purchase was for; one with work of its own keeps it. */
export function adoptDrafts(drafts: unknown): void {
  if (!drafts || typeof drafts !== "object") return;
  for (const [key, id] of Object.entries(drafts)) {
    if (!key.startsWith(OURS) || typeof id !== "string") continue;
    try { if (tab().getItem(key)?.startsWith(BORROWED) ?? true) tab().setItem(key, id); } catch { /* the newest is opened instead */ }
  }
}

/** Part of forgetting this browser: which work this tab was on. */
export function forgetWhoseDrafts(): void {
  for (const key of keysOf(tab, OURS)) drop(tab, key);
}

/** Part of forgetting this browser. */
export function clearMakingDrafts(): void {
  for (const key of keysOf(local, DRAFTS)) drop(local, key);
  for (const key of keysOf(tab, OURS)) drop(tab, key);
}
