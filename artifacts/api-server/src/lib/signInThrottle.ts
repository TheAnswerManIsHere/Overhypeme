/**
 * @purpose The per-address password sign-in throttle, defined once (plan PLAN_ADMIN_USERS_SUPPORT.md, increment 3, "Sign-in tools"): the limit and window the sign-in route counts against, the counter key it counts under, whether an address is throttled now (as a read and as a column for the console's member read), and clearing it. Clearing removes only the counter keyed to the member's address; the per-network-address limits are never touched.
 * @subsystem security
 */
import crypto from "crypto";
import { and, eq, gt, sql, type SQL } from "drizzle-orm";
import { db, rateLimitCountersTable } from "@workspace/db";
import { normalizeRateLimitKey } from "./sharedRateLimiter";
import type { Executor } from "./visualConceptOwner";

/** Sign-in attempts per address per window (routes/localAuth.ts counts every attempt against it). */
export const LOGIN_EMAIL_MAX = 30;
export const LOGIN_EMAIL_WINDOW_MS = 15 * 60 * 1000;
export const LOGIN_ENDPOINT = "auth.local-login";

/** The scope the sign-in route counts an address under. */
export function signInAddressScope(address: string) {
  return { endpoint: LOGIN_ENDPOINT, recipientEmail: address.trim().toLowerCase() };
}

function keyHash(address: string): string {
  return crypto.createHash("sha256").update(normalizeRateLimitKey(signInAddressScope(address))).digest("hex");
}

/**
 * The same key, built in SQL from an address expression, for the console's
 * member read (lib/adminMemberView.ts). Kept identical to the scope above; a
 * test compares the two.
 */
export function signInKeyHashSql(address: SQL): SQL {
  return sql`encode(sha256(convert_to('rl|' || ${LOGIN_ENDPOINT} || '|ip:unknown|uid:anonymous|to:' || lower(trim(${address})), 'UTF8')), 'hex')`;
}

/**
 * Whether the address's sign-in counter is at its limit in a live window, so
 * the next attempt is refused. `at` is the instant of the read.
 */
export function signInThrottledSql(address: SQL, at: Date): SQL<boolean> {
  return sql<boolean>`(${address} IS NOT NULL AND EXISTS (SELECT 1 FROM ${rateLimitCountersTable} rlc
    WHERE rlc.key_hash = ${signInKeyHashSql(address)} AND rlc.expires_at > ${at.toISOString()}::timestamptz AND rlc.count >= ${LOGIN_EMAIL_MAX}))`;
}

export interface SignInThrottle {
  /** Attempts counted in the live window. */
  attempts: number;
  limit: number;
  /** The next attempt is refused until `resetsAt`. */
  throttled: boolean;
  resetsAt: string;
}

/** The address's live sign-in counter, or null when none is counting. */
export async function readSignInThrottle(address: string | null, executor: Executor = db, at = new Date()): Promise<SignInThrottle | null> {
  if (!address) return null;
  const [row] = await executor
    .select({ count: rateLimitCountersTable.count, expiresAt: rateLimitCountersTable.expiresAt })
    .from(rateLimitCountersTable)
    .where(and(eq(rateLimitCountersTable.keyHash, keyHash(address)), gt(rateLimitCountersTable.expiresAt, at)));
  if (!row) return null;
  return { attempts: row.count, limit: LOGIN_EMAIL_MAX, throttled: row.count >= LOGIN_EMAIL_MAX, resetsAt: row.expiresAt.toISOString() };
}

/** Remove the address's sign-in counter; answers how many attempts it held (0 when none). */
export async function clearSignInThrottle(executor: Executor, address: string): Promise<number> {
  const rows = await executor
    .delete(rateLimitCountersTable)
    .where(eq(rateLimitCountersTable.keyHash, keyHash(address)))
    .returning({ count: rateLimitCountersTable.count, expiresAt: rateLimitCountersTable.expiresAt });
  const live = rows.filter((r) => r.expiresAt > new Date());
  return live.reduce((n, r) => n + r.count, 0);
}
