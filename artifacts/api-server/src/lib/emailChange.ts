/**
 * @purpose A member's pending change of email address: starting one, sending its link again, confirming it from the link, and ending it: by the member's cancel (Issue #2083), a password reset or an admin's change of address (Issue #2088), or a password change (Issue #2121). Every step takes the account's row lock first and its links after, so two steps on one account happen one after the other and a cancelled change can never be confirmed by a link that was already out.
 * @subsystem accounts-auth
 */
import { db, emailVerificationTokensTable, sessionsTable, usersTable } from "@workspace/db";
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { sendVerificationEmail } from "./accountEmails";
import type { DbTransaction as Tx } from "./auth";
import { endSignupLinks } from "./signupLink";
import { retireMemberListTokensOnAddressChange } from "./emailChoices";

async function lockAccount(tx: Tx, userId: string): Promise<{ email: string | null; pendingEmail: string | null } | null> {
  const [account] = await tx
    .select({ email: usersTable.email, pendingEmail: usersTable.pendingEmail })
    .from(usersTable)
    .where(eq(usersTable.id, userId))
    .for("update");
  return account ?? null;
}

/**
 * Ends every unused email-change link the account has, whichever address each
 * went to. The caller holds the account's lock. The links are deleted, not
 * marked used, since a used link answers "already verified". Sign-up links,
 * which name no new address, are untouched.
 */
async function endUnusedChangeLinks(tx: Tx, userId: string): Promise<void> {
  await tx.delete(emailVerificationTokensTable).where(and(
    eq(emailVerificationTokensTable.userId, userId),
    isNotNull(emailVerificationTokensTable.pendingEmail),
    isNull(emailVerificationTokensTable.usedAt),
  ));
}

/**
 * Ends the waiting change, in the caller's transaction: no link made before it
 * can move the account. The caller holds the account's lock. What a password
 * reset, a password change and an admin's change of address owe the account
 * (Issues #2088 and #2121).
 */
export async function endWaitingEmailChange(tx: Tx, userId: string): Promise<void> {
  await endUnusedChangeLinks(tx, userId);
  await tx.update(usersTable).set({ pendingEmail: null }).where(and(eq(usersTable.id, userId), isNotNull(usersTable.pendingEmail)));
}

/**
 * Saves the change and its link together, with the rest of the profile save,
 * and ends the links of every earlier request, so only the newest request can
 * change the address (Issue #2089).
 * Answers the address the account has at that moment, or null when the
 * account or the asking session is gone. The session is read again under the
 * lock: a password reset ends it and the waiting change together, so a request
 * let in before the reset cannot leave a new link after it (Issue #2088).
 */
export async function startEmailChange(
  userId: string,
  sid: string,
  link: { tokenHash: string; expiresAt: Date; newEmail: string },
  otherUpdates: Partial<typeof usersTable.$inferInsert>,
): Promise<{ currentEmail: string | null } | null> {
  return db.transaction(async (tx) => {
    const account = await lockAccount(tx, userId);
    if (!account) return null;
    const [session] = await tx.select({ sid: sessionsTable.sid }).from(sessionsTable).where(eq(sessionsTable.sid, sid));
    if (!session) return null;
    await endUnusedChangeLinks(tx, userId);
    await tx.insert(emailVerificationTokensTable).values({ userId, tokenHash: link.tokenHash, expiresAt: link.expiresAt, pendingEmail: link.newEmail });
    await tx.update(usersTable).set({ ...otherUpdates, pendingEmail: link.newEmail }).where(eq(usersTable.id, userId));
    return { currentEmail: account.email };
  });
}

/** Queues another link for the change that is waiting now; false when none is, and nothing was sent. */
export async function resendEmailChangeLink(userId: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    const account = await lockAccount(tx, userId);
    if (!account?.pendingEmail) return false;
    await sendVerificationEmail(userId, account.pendingEmail, account.pendingEmail, tx);
    return true;
  });
}

/**
 * Makes the link's address the account's and uses the link up, in one step.
 * The link is read again under the lock: one a cancellation removed since the
 * caller read it is `gone`, and one used meanwhile is `used`.
 */
export async function confirmEmailChange(link: { id: number; userId: string }): Promise<"changed" | "gone" | "used"> {
  return db.transaction(async (tx) => {
    const account = await lockAccount(tx, link.userId);
    const [current] = await tx
      .select({ usedAt: emailVerificationTokensTable.usedAt, pendingEmail: emailVerificationTokensTable.pendingEmail })
      .from(emailVerificationTokensTable)
      .where(eq(emailVerificationTokensTable.id, link.id))
      .for("update");
    if (!account || !current?.pendingEmail) return "gone";
    if (current.usedAt !== null) return "used";
    const now = new Date();
    await tx
      .update(usersTable)
      .set({ email: current.pendingEmail, pendingEmail: null, emailVerifiedAt: now })
      .where(eq(usersTable.id, link.userId));
    await tx.update(emailVerificationTokensTable).set({ usedAt: now }).where(eq(emailVerificationTokensTable.id, link.id));
    // Sign-up links went to the address this replaces (Issue #2104).
    await endSignupLinks(tx, link.userId, now);
    // The old address's unsubscribe links end with it (launch Phase 12).
    await retireMemberListTokensOnAddressChange(tx, link.userId, account.email, current.pendingEmail);
    return "changed";
  });
}

/**
 * Cancels the waiting change and ends every unused email-change link the
 * account has, resent ones included. Answers the account's address afterwards,
 * or null when the account is gone.
 */
export async function cancelEmailChange(userId: string): Promise<{ cancelled: boolean; email: string | null } | null> {
  return db.transaction(async (tx) => {
    const account = await lockAccount(tx, userId);
    if (!account) return null;
    await endWaitingEmailChange(tx, userId);
    return { cancelled: account.pendingEmail !== null, email: account.email };
  });
}
