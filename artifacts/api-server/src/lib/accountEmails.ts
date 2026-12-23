/**
 * @purpose The two account emails a member can be sent, each with its link: verify an address (or a pending change of address) and reset a password. One sender each, shared by the member's own flows (routes/localAuth.ts) and the console's sends for a named member (plan PLAN_ADMIN_USERS_SUPPORT.md, increment 3, "Sign-in tools"), so an admin's send is the member flow's own email and the console never sees a link or token.
 * @subsystem accounts-auth
 */
import crypto from "crypto";
import { db, emailVerificationTokensTable, passwordResetTokensTable, usersTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { buildEmailChangeVerificationEmail, buildEmailVerificationEmail, buildPasswordResetEmail, sendEmail } from "./email";
import { getSiteBaseUrl } from "./siteUrl";
import type { DbTransaction as Tx } from "./auth";

export const VERIFY_TTL_MS = 24 * 60 * 60 * 1000;
const RESET_TTL_MS = 60 * 60 * 1000;

export function newLinkToken(): { raw: string; hash: string } {
  const raw = crypto.randomBytes(32).toString("hex");
  return { raw, hash: crypto.createHash("sha256").update(raw).digest("hex") };
}

export type VerificationSend = "sent" | "verified" | "changed";

/**
 * Queue a verification email for `email` (with `pendingEmail`, the email that
 * confirms a change of address to it). The link is saved only with its email
 * queued, in one transaction — the caller's, when one is passed — so a failed
 * enqueue leaves no token for the check-email screen's "is a link out?" test
 * to mistake for a sent one (#868, PR #871 round 1).
 *
 * A sign-up link signs its holder in (Issue #2104) and does not record its
 * address, so it is made only under the account's row lock and only while
 * `email` is still the account's unverified address. Otherwise nothing is made
 * or sent, and the answer says which: `verified`, or `changed`.
 */
export async function sendVerificationEmail(userId: string, email: string, pendingEmail?: string, outerTx?: Tx): Promise<VerificationSend> {
  const token = newLinkToken();
  const verifyUrl = `${getSiteBaseUrl()}/verify-email?token=${token.raw}`;
  const content = pendingEmail ? buildEmailChangeVerificationEmail(pendingEmail, verifyUrl) : buildEmailVerificationEmail(verifyUrl);
  const run = async (tx: Tx): Promise<VerificationSend> => {
    if (!pendingEmail) {
      const [account] = await tx.select({ email: usersTable.email, emailVerifiedAt: usersTable.emailVerifiedAt })
        .from(usersTable).where(eq(usersTable.id, userId)).for("update");
      if (account?.emailVerifiedAt) return "verified";
      if (account?.email !== email) return "changed";
    }
    await tx.insert(emailVerificationTokensTable).values({ userId, tokenHash: token.hash, expiresAt: new Date(Date.now() + VERIFY_TTL_MS), pendingEmail: pendingEmail ?? null });
    await sendEmail({ to: email, kind: "email_verification", ...content }, tx, { insertUnderTestKey: false });
    return "sent";
  };
  return outerTx ? run(outerTx) : db.transaction(run);
}

/** The reference a purchase's sign-in is kept under in the buyer's own browser: random, and meaningless anywhere else. */
const CONTINUATION = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * The address a reset email carries. A reset that interrupted a purchase adds
 * `continuation`, the reference its browser keeps that purchase under, never
 * where the purchase is going; anything not shaped like one is left out.
 */
export function passwordResetLink(token: string, continuation?: unknown): string {
  const carried = typeof continuation === "string" && CONTINUATION.test(continuation) ? `&continue=${continuation}` : "";
  return `${getSiteBaseUrl()}/reset-password?token=${token}${carried}`;
}

/**
 * Queue a password-reset email to `email`, its link valid for an hour, in the
 * caller's transaction: the token and the queued email commit together.
 */
export async function queuePasswordResetEmail(tx: Tx, userId: string, email: string, continuation?: unknown): Promise<void> {
  const token = newLinkToken();
  await tx.insert(passwordResetTokensTable).values({ userId, tokenHash: token.hash, expiresAt: new Date(Date.now() + RESET_TTL_MS) });
  await sendEmail({ to: email, kind: "password_reset", ...buildPasswordResetEmail(passwordResetLink(token.raw, continuation)) }, tx, { insertUnderTestKey: false });
}
