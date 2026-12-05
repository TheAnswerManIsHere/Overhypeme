/**
 * @purpose The one projection of a member the admin console may receive (plan PLAN_ADMIN_USERS_SUPPORT.md, "The response boundary"): every admin route that returns a member, mutation responses and the data export included, serializes through adminMemberView, which drops the password hash and the set-up draft and adds what the console derives from them (whether a password is set), the effective test-purchase switch and the shared profile-picture rule. adminMemberColumns and loadAdminMember are the one read of a member those routes share. A test walks every /admin/ response for the forbidden keys.
 * @subsystem accounts-auth
 */
import { eq, getTableColumns, sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { creditPurchasesTable, entitlementSourceDisputesTable, membershipEntitlementsTable, stripeCheckItemsTable, usersTable, type User } from "@workspace/db/schema";
import { profilePictureUrl } from "./profilePicture";
import { testPurchaseView, type TestPurchaseSubject } from "./testPurchasePermission";
import { effectiveTierExpr } from "./membershipState";
import { userLeaving } from "./contentVisibility";
import type { Executor } from "./visualConceptOwner";

/**
 * The billing problems the Overview raises (plan, the coverage map's
 * Overview row), each read from the record that owns it: a membership in its
 * grace period after a failed payment, a dispute still open on a membership
 * payment or a credit purchase, and an item the check against Stripe holds
 * open about the member.
 */
function billingFlagColumns(asOf: Date) {
  const at = asOf.toISOString();
  // The outer row is named in full: inside a subquery Drizzle renders a column
  // of the selected table unqualified, which would bind to the inner table's id.
  return {
    inGrace: sql<boolean>`EXISTS (SELECT 1 FROM ${membershipEntitlementsTable} me
      WHERE me.user_id = "users"."id" AND me.grace_started_at IS NOT NULL AND me.grace_expires_at > ${at}::timestamptz)`.as("in_grace"),
    disputeOpen: sql<boolean>`(EXISTS (SELECT 1 FROM ${entitlementSourceDisputesTable} d JOIN ${membershipEntitlementsTable} me ON me.id = d.source_id
        WHERE me.user_id = "users"."id" AND NOT d.is_terminal)
      OR EXISTS (SELECT 1 FROM ${creditPurchasesTable} cp WHERE cp.user_id = "users"."id" AND cp.dispute_open))`.as("dispute_open"),
    stripeCheckOpen: sql<boolean>`EXISTS (SELECT 1 FROM ${stripeCheckItemsTable} sci
      WHERE sci.user_id = "users"."id" AND sci.status = 'open')`.as("stripe_check_open"),
  };
}

/**
 * The columns every admin read of a member selects: the stored row, with the
 * EFFECTIVE tier in place of the stored one (authorization may already have
 * demoted a lapsed member the convergence sweep has not reached), whether a
 * deletion is pending, and the billing flags. One instant per read, so a page
 * cannot disagree with itself.
 */
export function adminMemberColumns(asOf: Date = new Date()) {
  return { ...getTableColumns(usersTable), membershipTier: effectiveTierExpr(asOf), deletionPending: userLeaving(), ...billingFlagColumns(asOf) };
}

/**
 * One member as the console sees it, read the one way: the member search, the
 * single read and every change's answer all carry the same shape, so a switch
 * that replaces the sheet's member from its answer never loses the effective
 * tier or the deletion flag. Undefined when no such member exists.
 */
export async function loadAdminMember(id: string, executor: Executor = db) {
  const [row] = await executor.select(adminMemberColumns()).from(usersTable).where(eq(usersTable.id, id)).limit(1);
  return row ? adminMemberView(row) : undefined;
}

type MemberRow = Partial<User> & TestPurchaseSubject & { id: string };

/** A member as the console sees it. */
export function adminMemberView<T extends MemberRow>(row: T) {
  const { passwordHash, onboardingDraft: _draft, ...rest } = row;
  return {
    ...rest,
    ...testPurchaseView(row),
    profileImageUrl: profilePictureUrl(row.profileImageUrl),
    /** Whether the member can sign in with a password; never the password or its hash. */
    hasPassword: passwordHash != null && passwordHash !== "",
  };
}

export type AdminMemberView = ReturnType<typeof adminMemberView>;
