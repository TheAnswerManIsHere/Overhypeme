/**
 * @purpose Members' public handles (launch Phase 6, increment 5; plan docs/plans/PLAN_PHASE6_THE_LOOP.md §5): availability, assignment at onboarding, a member's change (two per rolling 14 days, the old handle redirecting and held 30 days), an admin's reassignment, the purge hold, and resolving `/@handle` to an account or a redirect. Every claim holds the handle exclusive across current handles and unexpired holds together, under one lock.
 * @subsystem accounts-auth
 */
import { and, desc, eq, gt, like, sql, type SQL } from "drizzle-orm";
import { db, usersTable } from "@workspace/db";
import { handleHistoryTable, type HandleReleaseKind } from "@workspace/db/schema";
import { HANDLE_SHAPE, checkHandle, handleBaseFromName, handleWithSuffix, normalizeHandle } from "@workspace/api-zod";
import { matchesNameDenylist } from "./validators/personalName";
import { publicPageShown } from "./contentVisibility";
import { memberRefusal } from "./memberRefusal";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Executor = typeof db | Tx;

/** How long a released handle is held: it redirects (a member's own change) and nobody can claim it. */
export const HANDLE_HOLD_DAYS = 30;
/** A member's changes, per rolling window. An admin's reassignment does not count. */
const HANDLE_CHANGES_PER_WINDOW = 2;
const HANDLE_CHANGE_WINDOW_DAYS = 14;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Why a handle cannot be had. "taken" covers a current handle and a held one alike, so a hold is never revealed. */
export type HandleRefusal = "format" | "reserved" | "denied" | "taken";

export type HandleVerdict = { ok: true; handle: string } | { ok: false; reason: HandleRefusal; message: string };

const MESSAGES: Record<Exclude<HandleRefusal, "format">, string> = {
  reserved: "That handle is reserved.",
  denied: "That handle isn't allowed. Try another.",
  taken: "That handle is taken.",
};

/**
 * Takes the transaction-scoped lock on each handle, in a fixed order so two
 * transactions locking the same pair cannot deadlock. Every write that gives
 * or takes a handle holds its lock, which is what makes "free across current
 * handles and unexpired holds" one decision: two unique indexes could not.
 */
async function lockHandles(tx: Tx, handles: string[]): Promise<void> {
  for (const h of [...new Set(handles)].sort()) {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${"handle:" + h}))`);
  }
}

/**
 * Whether a handle is in use: some account's current handle, or an
 * unexpired hold. `forUserId`'s own current handle does not count against
 * it. A held handle counts against everyone, its former owner included: for
 * 30 days it "cannot be claimed" (plan §5), and a change's history row stays
 * until its hold ends, so the two-in-14-days count can never lose one.
 */
async function inUse(ex: Executor, handle: string, forUserId: string | null, now: Date): Promise<boolean> {
  return (await takenAmong(ex, eq(usersTable.handle, handle), eq(handleHistoryTable.handle, handle), forUserId, now)).has(handle);
}

/**
 * The handles in use among those a pair of filters select: current handles
 * other than `forUserId`'s own, and every unexpired hold. One query each,
 * together.
 */
async function takenAmong(ex: Executor, current: SQL, held: SQL, forUserId: string | null, now: Date): Promise<Set<string>> {
  const [users, holds] = await Promise.all([
    ex.select({ id: usersTable.id, handle: usersTable.handle }).from(usersTable).where(current),
    ex.select({ handle: handleHistoryTable.handle })
      .from(handleHistoryTable).where(and(held, gt(handleHistoryTable.heldUntil, now))),
  ]);
  return new Set([
    ...users.filter((u) => u.id !== forUserId).map((u) => u.handle!),
    ...holds.map((h) => h.handle),
  ]);
}

/** The rule without availability: format, reserved words, the admin's name denylist. */
async function judgeHandleText(raw: unknown): Promise<HandleVerdict> {
  const checked = checkHandle(raw);
  if (!checked.ok) return { ok: false, reason: checked.reason, message: checked.message };
  if (await matchesNameDenylist(checked.handle)) return { ok: false, reason: "denied", message: MESSAGES.denied };
  return { ok: true, handle: checked.handle };
}

/** The whole rule, availability included, as the availability check answers it. */
export async function judgeHandle(raw: unknown, forUserId: string | null, now = new Date()): Promise<HandleVerdict> {
  const text = await judgeHandleText(raw);
  if (!text.ok) return text;
  if (await inUse(db, text.handle, forUserId, now)) return { ok: false, reason: "taken", message: MESSAGES.taken };
  return text;
}

/** A generated handle, `member` and six digits, for a name that yields nothing usable. */
function generatedHandle(): string {
  return "member" + String(Math.floor(Math.random() * 1_000_000)).padStart(6, "0");
}

/**
 * A free handle suggested for a display name: its base, then the base with
 * 2, 3, … until one is free; a generated one when the name yields nothing
 * usable or the base fails the denylist. Not a claim: the onboarding screen
 * shows it, and completion claims whatever the member leaves there.
 */
export async function suggestHandle(displayName: string | null | undefined, forUserId: string | null, now = new Date()): Promise<string> {
  const base = handleBaseFromName(displayName);
  if (base && !(await matchesNameDenylist(base))) {
    // Every candidate up to a four-digit suffix starts with the base's first
    // 16 characters, so one read of those finds the first free one.
    const prefix = `${base.slice(0, 16)}%`;
    const taken = await takenAmong(db, like(usersTable.handle, prefix), like(handleHistoryTable.handle, prefix), forUserId, now);
    for (let n = 1; n < 10_000; n++) {
      const candidate = n === 1 ? base : handleWithSuffix(base, n);
      if (!taken.has(candidate)) return candidate;
    }
  }
  for (;;) {
    const candidate = generatedHandle();
    if (!(await inUse(db, candidate, forUserId, now))) return candidate;
  }
}

export type ClaimResult =
  | { ok: true; handle: string; changed: boolean }
  | { ok: false; reason: HandleRefusal | "limit" | "no_handle"; message: string; nextChangeAt?: string };

/** What the profile shows: the changes left in the window and when the next one frees up. */
export interface HandleAllowance {
  changesLeft: number;
  /** When a used change leaves the window; null while changes are left. */
  nextChangeAt: string | null;
}

/** A member's recent changes, newest first (their own renames only). */
async function recentChanges(ex: Executor, userId: string, now: Date): Promise<Date[]> {
  const since = new Date(now.getTime() - HANDLE_CHANGE_WINDOW_DAYS * DAY_MS);
  const rows = await ex
    .select({ at: handleHistoryTable.releasedAt })
    .from(handleHistoryTable)
    .where(and(eq(handleHistoryTable.userId, userId), eq(handleHistoryTable.kind, "changed"), gt(handleHistoryTable.releasedAt, since)))
    .orderBy(desc(handleHistoryTable.releasedAt));
  return rows.map((r) => r.at);
}

function allowanceFrom(changes: Date[]): HandleAllowance {
  const changesLeft = Math.max(0, HANDLE_CHANGES_PER_WINDOW - changes.length);
  if (changesLeft > 0) return { changesLeft, nextChangeAt: null };
  // The oldest change still in the window is the one that frees up first.
  const oldest = changes[HANDLE_CHANGES_PER_WINDOW - 1]!;
  return { changesLeft, nextChangeAt: new Date(oldest.getTime() + HANDLE_CHANGE_WINDOW_DAYS * DAY_MS).toISOString() };
}

export async function handleAllowance(userId: string, now = new Date()): Promise<HandleAllowance> {
  return allowanceFrom(await recentChanges(db, userId, now));
}

/** Puts `old` on hold, as released by `kind`. */
async function release(tx: Tx, old: string, userId: string | null, kind: HandleReleaseKind, actorId: string | null, now: Date): Promise<void> {
  await tx.insert(handleHistoryTable).values({
    handle: old, userId, kind, actorId, releasedAt: now,
    heldUntil: new Date(now.getTime() + HANDLE_HOLD_DAYS * DAY_MS),
  });
}

/**
 * Gives an account a handle, in the caller's transaction or its own. Onboarding
 * assigns (`first`: the account has none, nothing is released or counted); a
 * member's change releases the old one as `changed` and counts against the
 * two per 14 days. Refuses a handle taken or held by anyone else, re-checked
 * under the lock.
 */
export async function claimHandle(
  userId: string,
  raw: unknown,
  opts: { mode: "first" | "change"; now?: Date; tx?: Tx },
): Promise<ClaimResult> {
  const now = opts.now ?? new Date();
  const text = await judgeHandleText(raw);
  if (!text.ok) return text;
  const run = async (tx: Tx): Promise<ClaimResult> => {
    const [me] = await tx.select({ handle: usersTable.handle }).from(usersTable).where(eq(usersTable.id, userId)).for("update");
    if (!me) return { ok: false, reason: "taken", message: MESSAGES.taken };
    if (me.handle === text.handle) return { ok: true, handle: text.handle, changed: false };
    if (opts.mode === "first" && me.handle) return { ok: true, handle: me.handle, changed: false };
    if (opts.mode === "change" && !me.handle) return { ok: false, reason: "no_handle", message: "Finish setting up your account first." };
    await lockHandles(tx, me.handle ? [text.handle, me.handle] : [text.handle]);
    if (opts.mode === "change") {
      const allowance = allowanceFrom(await recentChanges(tx, userId, now));
      if (allowance.changesLeft === 0) {
        return { ok: false, reason: "limit", message: "You've changed your handle twice in the last 14 days.", nextChangeAt: allowance.nextChangeAt ?? undefined };
      }
    }
    if (await inUse(tx, text.handle, userId, now)) return { ok: false, reason: "taken", message: MESSAGES.taken };
    if (me.handle) await release(tx, me.handle, userId, "changed", null, now);
    await tx.update(usersTable).set({ handle: text.handle }).where(eq(usersTable.id, userId));
    return { ok: true, handle: text.handle, changed: true };
  };
  return opts.tx ? run(opts.tx) : db.transaction(run);
}

/**
 * Assigns a handle at onboarding: the one the member left on the screen if it
 * can be had, else a suggestion from the display name. Never refuses
 * completion over a handle the member did not choose; a handle they did
 * choose that fails is the caller's to report (`claimHandle` directly).
 */
export async function assignFirstHandle(userId: string, displayName: string | null, tx: Tx, now = new Date()): Promise<string> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const result = await claimHandle(userId, await suggestHandle(displayName, userId, now), { mode: "first", tx, now });
    if (result.ok) return result.handle;
  }
  throw new Error("could not assign a handle");
}

/**
 * An admin's reassignment: the account gets a generated handle; the old one
 * is held 30 days redirecting nowhere (it was taken away), and the history
 * row, naming the admin, is the audit record. Does not count against the
 * member's two changes.
 */
export async function reassignHandle(userId: string, actorId: string, now = new Date()): Promise<{ outcome: "not_found" } | { outcome: "reassigned"; from: string | null; to: string }> {
  return db.transaction(async (tx) => {
    const [me] = await tx.select({ handle: usersTable.handle }).from(usersTable).where(eq(usersTable.id, userId)).for("update");
    if (!me) return { outcome: "not_found" as const };
    for (;;) {
      const candidate = generatedHandle();
      await lockHandles(tx, me.handle ? [candidate, me.handle] : [candidate]);
      if (await inUse(tx, candidate, null, now)) continue;
      if (me.handle) await release(tx, me.handle, userId, "admin", actorId, now);
      await tx.update(usersTable).set({ handle: candidate }).where(eq(usersTable.id, userId));
      return { outcome: "reassigned" as const, from: me.handle, to: candidate };
    }
  });
}

/**
 * At an account's purge, in its transaction, before the user row goes: its
 * handle is held 30 days with no one named, so it redirects nowhere. Its
 * other history rows lose their account with the row (ON DELETE SET NULL),
 * so none of them redirects either.
 */
export async function holdHandleAtPurge(tx: Tx, userId: string, now = new Date()): Promise<void> {
  const [me] = await tx.select({ handle: usersTable.handle }).from(usersTable).where(eq(usersTable.id, userId));
  if (!me?.handle) return;
  await lockHandles(tx, [me.handle]);
  await release(tx, me.handle, null, "purged", null, now);
}

/** What `/@handle` resolves to. */
export type HandleResolution =
  | { kind: "account"; userId: string; handle: string }
  | { kind: "redirect"; userId: string; handle: string }
  | { kind: "none" };

/**
 * A current handle resolves to its account, and an old one a member changed
 * away from, still in its hold, redirects to that account's current handle —
 * each only when the account's page is shown, so an old or current handle
 * never reveals a hidden account. An admin's or a purge's hold, an expired
 * one, an unknown handle and a hidden account resolve to nothing alike.
 */
export async function resolveHandle(raw: string, now = new Date()): Promise<HandleResolution> {
  const handle = normalizeHandle(raw);
  if (!HANDLE_SHAPE.test(handle)) return { kind: "none" };
  const [current] = await db.select({ id: usersTable.id, shown: publicPageShown() }).from(usersTable).where(eq(usersTable.handle, handle)).limit(1);
  if (current) return current.shown ? { kind: "account", userId: current.id, handle } : { kind: "none" };
  const [owner] = await db
    .select({ id: usersTable.id, handle: usersTable.handle })
    .from(handleHistoryTable)
    .innerJoin(usersTable, eq(usersTable.id, handleHistoryTable.userId))
    .where(and(eq(handleHistoryTable.handle, handle), eq(handleHistoryTable.kind, "changed"), gt(handleHistoryTable.heldUntil, now), publicPageShown()))
    .orderBy(desc(handleHistoryTable.releasedAt))
    .limit(1);
  return owner ? { kind: "redirect", userId: owner.id, handle: owner.handle! } : { kind: "none" };
}

/** A refused handle as the member reads it: the rule's sentence, and its reason as a `HANDLE_*` code (Phase 17, increment 1). */
export function handleRefusal(refused: { message: string; reason: string }, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return memberRefusal(refused.message, { code: `HANDLE_${refused.reason.toUpperCase()}`, field: "handle", ...extra });
}
