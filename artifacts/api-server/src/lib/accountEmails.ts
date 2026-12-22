/**
 * @purpose The two account emails a member can be sent, each with its link: verify an address (or a pending change of address) and reset a password. One sender each, shared by the member's own flows (routes/localAuth.ts) and the console's sends for a named member (plan PLAN_ADMIN_USERS_SUPPORT.md, increment 3, "Sign-in tools"), so an admin's send is the member flow's own email and the console never sees a link or token.
 * @subsystem accounts-auth
 */
import crypto from "crypto";
import { db, emailVerificationTokensTable, passwordResetTokensTable } from "@workspace/db";
import { buildEmailChangeVerificationEmail, buildEmailVerificationEmail, buildPasswordResetEmail, sendEmail } from "./email";
import { getSiteBaseUrl } from "./siteUrl";
import type { DbTransaction as Tx } from "./auth";

export const VERIFY_TTL_MS = 24 * 60 * 60 * 1000;
const RESET_TTL_MS = 60 * 60 * 1000;

export function newLinkToken(): { raw: string; hash: string } {
  const raw = crypto.randomBytes(32).toString("hex");
  return { raw, hash: crypto.createHash("sha256").update(raw).digest("hex") };
}

/**
 * Queue a verification email for `email` (with `pendingEmail`, the email that
 * confirms a change of address to it). The link is saved only with its email
 * queued, in one transaction — the caller's, when one is passed — so a failed
 * enqueue leaves no token for the check-email screen's "is a link out?" test
 * to mistake for a sent one (#868, PR #871 round 1).
 */
export async function sendVerificationEmail(userId: string, email: string, pendingEmail?: string, outerTx?: Tx): Promise<void> {
  const token = newLinkToken();
  const verifyUrl = `${getSiteBaseUrl()}/verify-email?token=${token.raw}`;
  const content = pendingEmail ? buildEmailChangeVerificationEmail(pendingEmail, verifyUrl) : buildEmailVerificationEmail(verifyUrl);
  const run = async (tx: Tx) => {
    await tx.insert(emailVerificationTokensTable).values({ userId, tokenHash: token.hash, expiresAt: new Date(Date.now() + VERIFY_TTL_MS), pendingEmail: pendingEmail ?? null });
    await sendEmail({ to: email, kind: "email_verification", ...content }, tx, { insertUnderTestKey: false });
  };
  if (outerTx) await run(outerTx);
  else await db.transaction(run);
}

/**
 * Queue a password-reset email to `email`, its link valid for an hour, in the
 * caller's transaction: the token and the queued email commit together.
 */
export async function queuePasswordResetEmail(tx: Tx, userId: string, email: string): Promise<void> {
  const token = newLinkToken();
  await tx.insert(passwordResetTokensTable).values({ userId, tokenHash: token.hash, expiresAt: new Date(Date.now() + RESET_TTL_MS) });
  await sendEmail({ to: email, kind: "password_reset", ...buildPasswordResetEmail(`${getSiteBaseUrl()}/reset-password?token=${token.raw}`) }, tx, { insertUnderTestKey: false });
}
