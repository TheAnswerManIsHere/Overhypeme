/**
 * @purpose Whether an account came in by invite (launch Phase 18, increment 1): the SQL read every eligibility loader selects beside the row, true when a seed invite names the account as the one that joined with it, or when the account holds the admin tick, the input to the `uninvited` eligibility state; and the one refusal code and message an uninvited account and an invite-less sign-up are given.
 * @subsystem accounts-auth
 *
 * Derived at read time, never stored (plan, *Settled Decisions*): participation
 * follows the joined account (`seed_invites.joined_user_id`), never the invited
 * address, a cookie, a membership or a test-purchase allowance. The admin
 * exemption is `isRealAdminSql`, the canonical predicate, so viewing as a user
 * cannot turn it off. The invite table is small (one row per address David
 * invites), so the EXISTS needs no index of its own.
 */
import { sql, type AnyColumn, type SQL } from "drizzle-orm";
import { adminActionsTable, usersTable } from "@workspace/db";
import { seedInvitesTable } from "@workspace/db/schema";
import { isRealAdminSql } from "./adminIdentity";

export function invitedExpr(): SQL<boolean> {
  // Qualified by table: inside the subquery an unqualified "id" would be the
  // invite's own id.
  return sql<boolean>`(${isRealAdminSql()} OR EXISTS (SELECT 1 FROM ${seedInvitesTable} si WHERE si.joined_user_id = ${usersTable}.id))`;
}

/**
 * Whether the invite `inviteId` that `userId` joined with was an admin's
 * admission (issue #1828), not a sign-up: the invite row alone looks the same,
 * so its `member_admitted` History row is what says so. `inviteId` is an SQL
 * expression for the invite's id.
 */
export function admittedExpr(userId: string, inviteId: SQL | AnyColumn): SQL<boolean> {
  return sql<boolean>`EXISTS (SELECT 1 FROM ${adminActionsTable} aa WHERE aa.action = 'member_admitted'
    AND aa.subject_member_id = ${userId} AND aa.detail->>'inviteId' = ${inviteId}::text)`;
}

/** The code a refusal carries, at sign-up and at the verified-actor gate alike. */
export const INVITE_REQUIRED_CODE = "INVITE_REQUIRED";

/**
 * What an account that came in without an invite is told when it tries to
 * contribute, and what a sign-up without a working invite is told. It never
 * says the account did anything wrong.
 */
export const INVITE_ONLY_MESSAGE = "Overhype.me is invite-only for now. You can still look around, and ask us on the support page.";
