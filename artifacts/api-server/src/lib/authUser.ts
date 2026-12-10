/**
 * @purpose How `req.user` is built from an account row: the active-account read (effective tier, admin flag, eligibility inputs, a pending deletion, suspension, Terms acceptance, whether it came in by invite) and the user it becomes, admin by the stored tick (the one grant since launch Phase 18) with the view-as-user toggle applied to isAdmin only; or, for a support viewing (plan PLAN_ADMIN_USERS_SUPPORT.md, increment 5, rule 1), the member with no admin standing at all. Shared by the session path and the support path of the auth middleware.
 * @subsystem accounts-auth
 */
import { db } from "@workspace/db";
import { usersTable } from "@workspace/db/schema";
import { and, eq } from "drizzle-orm";
import { deriveUserRole } from "./userRole";
import { effectiveTierExpr } from "./membershipState";
import { identityFieldsOf } from "./eligibility";
import { legalAcceptedExpr } from "./legalAcceptance";
import { invitedExpr } from "./seedParticipation";
import { userLeaving } from "./contentVisibility";

/** The account row `req.user` is rebuilt from, for an active account; undefined when there is none. */
export async function loadRequestUserRow(userId: string) {
  const [dbUser] = await db
    .select({
      id: usersTable.id,
      email: usersTable.email,
      firstName: usersTable.firstName,
      lastName: usersTable.lastName,
      displayName: usersTable.displayName,
      pronouns: usersTable.pronouns,
      profileImageUrl: usersTable.profileImageUrl,
      // The EFFECTIVE tier, not the raw column. Grace expiry has no Stripe
      // event, so a deadline passing revokes nothing until the convergence
      // sweep runs — and a sweep is a job that can fail. Enforcing it here
      // makes revocation at the deadline independent of scheduler health.
      // This is the chokepoint every `req.user.membershipTier` reader inherits.
      membershipTier: effectiveTierExpr(),
      isAdmin: usersTable.isAdmin,
      emailVerifiedAt: usersTable.emailVerifiedAt,
      onboardingCompletedAt: usersTable.onboardingCompletedAt,
      dateOfBirth: usersTable.dateOfBirth,
      deletionPending: userLeaving(),
      suspendedAt: usersTable.suspendedAt,
      ageRefusedAt: usersTable.ageRefusedAt,
      legalAccepted: legalAcceptedExpr(),
      invited: invitedExpr(),
    })
    .from(usersTable)
    .where(and(eq(usersTable.id, userId), eq(usersTable.isActive, true)))
    .limit(1);
  return dbUser;
}

type AuthRow = NonNullable<Awaited<ReturnType<typeof loadRequestUserRow>>>;

/**
 * `req.user` from the account row. `asSupport` is a support viewing (plan
 * PLAN_ADMIN_USERS_SUPPORT.md, increment 5, rule 1): the member with no admin
 * standing of any kind, whatever the row says.
 */
export function requestUserOf(dbUser: AuthRow, opts: { adminModeDisabled?: boolean; asSupport?: boolean }): Express.User {
  const isRealAdmin = !opts.asSupport && !!dbUser.isAdmin;
  const isAdmin = isRealAdmin && !opts.adminModeDisabled;
  return {
    id: dbUser.id,
    email: dbUser.email,
    firstName: dbUser.firstName,
    lastName: dbUser.lastName,
    displayName: dbUser.displayName,
    pronouns: dbUser.pronouns,
    profileImageUrl: dbUser.profileImageUrl,
    membershipTier: dbUser.membershipTier,
    isAdmin,
    isRealAdmin,
    // Eligibility and age, derived from the row on every request, never
    // stored (launch Phase 5, plan S4, S19).
    ...identityFieldsOf(dbUser),
    userRole: deriveUserRole(dbUser.membershipTier, isAdmin),
    realUserRole: deriveUserRole(dbUser.membershipTier, isRealAdmin),
  };
}

