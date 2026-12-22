/**
 * @purpose The "Verify your email" link of a sign-up: redeeming it, which verifies the address and signs its holder in (Issue #2104), and ending an account's outstanding ones. Every step takes the account's row lock first and its links after, so redeeming, issuing (`accountEmails.ts`), suspending and changing the address happen one after the other, and a link only ever signs in for the address it was sent to.
 * @subsystem accounts-auth
 */
import { db, emailVerificationTokensTable, usersTable } from "@workspace/db";
import { and, eq, isNull } from "drizzle-orm";
import { createSignInSession, type DbTransaction as Tx } from "./auth";
import { effectiveTierForRow } from "./membershipState";
import { getSafeSignupReturnTo } from "./safeReturnTo";

/**
 * Ends every unused sign-up link the account has. The caller holds the
 * account's lock. They are marked used, not deleted: once the address is
 * verified each still answers "already verified", and while it is not, a used
 * link answers as an invalid one. Email-change links are untouched.
 */
export async function endSignupLinks(tx: Tx, userId: string, now = new Date()): Promise<void> {
  await tx.update(emailVerificationTokensTable).set({ usedAt: now }).where(and(
    eq(emailVerificationTokensTable.userId, userId),
    isNull(emailVerificationTokensTable.pendingEmail),
    isNull(emailVerificationTokensTable.usedAt),
  ));
}

export type SignupLinkOutcome =
  /** This link verified the address: `sid` is the session it made. */
  | { kind: "signed_in"; sid: string; returnTo: string | null }
  /** The address was verified before, by any route: no session is made. */
  | { kind: "already_verified"; returnTo: string | null }
  | { kind: "gone" | "expired" | "suspended" };

/**
 * Redeems a sign-up link in one transaction: the link and the account are read
 * again under the account's lock, and the address, the end of the account's
 * sign-up links and the session commit together or not at all. The page the
 * person signed up from is read and left on the account; finishing set-up
 * clears it, so a link opened again part-way through still finds it.
 */
export async function redeemSignupLink(link: { id: number; userId: string }): Promise<SignupLinkOutcome> {
  return db.transaction(async (tx): Promise<SignupLinkOutcome> => {
    const [account] = await tx.select().from(usersTable).where(eq(usersTable.id, link.userId)).for("update");
    const [current] = await tx
      .select({ usedAt: emailVerificationTokensTable.usedAt, expiresAt: emailVerificationTokensTable.expiresAt })
      .from(emailVerificationTokensTable)
      .where(eq(emailVerificationTokensTable.id, link.id));
    if (!account || !current) return { kind: "gone" };
    // Verifies nothing and signs nobody in; the link stays unused for after an unsuspend.
    if (account.suspendedAt) return { kind: "suspended" };
    const returnTo = getSafeSignupReturnTo(account.signupReturnTo);
    if (account.emailVerifiedAt) return { kind: "already_verified", returnTo };
    if (current.usedAt) return { kind: "gone" };
    const now = new Date();
    if (current.expiresAt < now) return { kind: "expired" };

    await tx.update(usersTable).set({ emailVerifiedAt: now }).where(eq(usersTable.id, account.id));
    await endSignupLinks(tx, account.id, now);
    const sid = await createSignInSession({
      user: {
        id: account.id,
        email: account.email,
        profileImageUrl: account.profileImageUrl,
        membershipTier: effectiveTierForRow(account),
      },
      access_token: "",
      isAdmin: !!account.isAdmin,
    }, account.id, tx);
    return { kind: "signed_in", sid, returnTo };
  });
}
