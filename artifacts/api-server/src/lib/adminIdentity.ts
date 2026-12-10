/**
 * The canonical answer to "is this account really an admin?"
 * ────────────────────────────────────────────────────────────────────────────
 * One grant mechanism: the stored `users.is_admin` tick. Until launch Phase 18
 * there were three (the tick, an `ADMIN_USER_IDS` env allowlist and a
 * hardcoded bootstrap address); David's Q38: 1 kept the tick only, so a
 * server setting or an address can no longer make an account an admin.
 *
 * `authMiddleware` computes the per-request answer (`authUser.ts`); this module
 * holds the SQL-side and row-side answers for population queries and batch
 * projections, so every place that asks the question asks it the same way.
 *
 * NOTE: this is the PRIVILEGE rail, not the entitlement rail. Operational
 * privilege never honours the "view as user" toggle — view-as-user changes what
 * an admin can do, never who gets paged or who counts as an admin. Feature
 * entitlements are `featureAccess.ts`'s job and deliberately DO honour it.
 *
 * @purpose SQL, row and request predicates for really-an-admin (the stored is_admin tick, the one grant since launch Phase 18), plus an active-only SQL variant for admin counts and paging; none honours the view-as-user toggle.
 * @subsystem accounts-auth
 */

import { type Request } from "express";
import { usersTable } from "@workspace/db/schema";
import { and, eq, isNull, sql, type SQL } from "drizzle-orm";
import { userLeaving } from "./contentVisibility";

/** A SQL predicate matching every account that is really an admin: the stored tick. Mirrors `isRealAdminRow` and `authMiddleware`. */
export function isRealAdminSql(): SQL {
  return eq(usersTable.isAdmin, true);
}

/**
 * The predicate for admins who can actually reach the console right now.
 *
 * `authMiddleware` only resolves users with `is_active = true`, so an inactive
 * account is not a reachable admin no matter how it was granted. Any count used
 * to decide "is there still an admin left" must filter the same way, or it will
 * happily approve deactivating the last one.
 */
export function isReachableAdminSql(): SQL {
  // An account being deleted cannot reach the console for long: its sessions
  // are gone and its purge is scheduled (launch Phase 5, plan S14).
  // A suspended administrator cannot sign in, so cannot reach the console either.
  return and(isRealAdminSql(), eq(usersTable.isActive, true), isNull(usersTable.suspendedAt), sql`NOT ${userLeaving()}`)!;
}

/**
 * The row-level answer, for batch projections that have already fetched the
 * user rows and must not issue a query per subject.
 */
export function isRealAdminRow(row: { isAdmin: boolean | null }): boolean {
  return !!row.isAdmin;
}

/**
 * The per-request answer. Prefer this over reading `req.user.isAdmin`, which is
 * toggle-aware and therefore wrong for operational privilege, and over
 * re-selecting `users.is_admin` in a route of its own.
 */
export function isRealAdminRequest(req: Request): boolean {
  return req.isAuthenticated() && !!req.user.isRealAdmin;
}
