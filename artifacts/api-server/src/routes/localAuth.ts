/**
 * @purpose Local-account routes: register, email/password login, forgot and reset password, email verification and resend, email status, set-password, unlinking an OAuth provider, and dev-admin-login (404 unless isDevAdminLoginEnabled).
 * @subsystem accounts-auth
 */
import { Router, type IRouter, type Request, type Response } from "express";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import { db, usersTable, passwordResetTokensTable, emailVerificationTokensTable } from "@workspace/db";
import { eq, and, or, sql, isNull, gt, getTableColumns } from "drizzle-orm";
import { createSession, createSignInSession, SuspendedAccountError, StaleSignInCredentialError, DEV_ADMIN_EMAIL, updateSession, deleteSession, getSessionId, revokeUserSessions, type SessionData, type DbTransaction } from "../lib/auth";
import { isDevAdminLoginEnabled } from "../lib/devAdminLogin";
import { previewKeyAdmits, refuseDevPreview } from "../middlewares/devPreviewGate";
import { getSafeSignupReturnTo } from "../lib/safeReturnTo";
import { setLastSignInCookie } from "./auth";
import { checkSharedRateLimit, refundSharedRateLimit } from "../lib/sharedRateLimiter";
import { queuePasswordResetEmail, sendVerificationEmail, type VerificationSend } from "../lib/accountEmails";
import { redeemSignupLink } from "../lib/signupLink";
import { confirmEmailChange, endWaitingEmailChange, resendEmailChangeLink } from "../lib/emailChange";
import { LOGIN_EMAIL_MAX, LOGIN_EMAIL_WINDOW_MS, signInAddressScope } from "../lib/signInThrottle";
import { ipFromRequest } from "../lib/transientRenderLog";
import { logger } from "../lib/logger";
import { admitBySeedInvite, clearInviteCookie, inviteTokenFrom, respondToInviteRefusal } from "../lib/seedInvites";
import { sanitizeAndValidatePersonalName, sanitizeAndValidatePronouns } from "../lib/validators/personalName";
import { effectiveTierForRow } from "../lib/membershipState";
import { SUSPENDED_MESSAGE } from "../lib/eligibility";
import { endUnprovenWaysIn } from "../lib/signInIdentities";
import { memberRefusal } from "../lib/memberRefusal";

const router: IRouter = Router();

// bcrypt cost. Production uses 10 rounds (~70ms/hash). Tests can override
// with BCRYPT_SALT_ROUNDS to keep auth-test wall time low — 4 rounds runs
// in ~1ms while still exercising the same hash/compare code path. Clamped
// to bcrypt's supported range [4, 31].
const SALT_ROUNDS = (() => {
  const fromEnv = Number(process.env.BCRYPT_SALT_ROUNDS);
  if (Number.isInteger(fromEnv) && fromEnv >= 4 && fromEnv <= 31) {
    return fromEnv;
  }
  return 10;
})();

const IS_PRODUCTION = process.env.NODE_ENV === "production";

const FORGOT_PASSWORD_MAX = 5;
const FORGOT_PASSWORD_WINDOW_MS = 15 * 60 * 1000;

const RESEND_VERIFICATION_MAX = 3;
const RESEND_VERIFICATION_WINDOW_MS = 60 * 60 * 1000;

// App-level login/register throttles — defense-in-depth behind Cloudflare's edge
// rate limiting. Login is limited per-IP (single-source brute force) AND
// per-email (distributed credential stuffing / a targeted account); register is
// limited per-IP (signup spam). Thresholds are deliberately generous so a
// fumbling legitimate user is not locked out while automated abuse is bounded.
// The per-IP login limit counts only FAILED sign-ins (David, Q5, Issue #1043):
// every attempt is counted on arrival and a correct password gives its hit
// back, so many people on one shared address can all sign in, while wrong
// guesses from one address are still capped exactly. The per-email limit
// counts every attempt, as before.
const LOGIN_IP_MAX = 10;
const LOGIN_IP_WINDOW_MS = 15 * 60 * 1000;
const REGISTER_IP_MAX = 10;
const REGISTER_IP_WINDOW_MS = 60 * 60 * 1000;
// Generic throttle copy — never reveals whether an account exists.
const GENERIC_THROTTLE_MESSAGE = "Too many attempts. Please try again in a few minutes.";

// Every failed sign-in gets this one answer, whether the address has no
// account, the account has no password (Google or Apple only) or the password
// is wrong, so the answer never says which addresses have accounts or how they
// sign in (Issue #1717, part 2; David, Q12, 2026-12-17). The pointer to Google
// and Apple is said to everyone, so it reveals nothing.
const SIGN_IN_FAILED_MESSAGE = "Invalid email or password. If you signed up with Google or Apple, use that button instead.";

// A hash no password matches, compared when there is no account's hash to
// compare against, so every failed sign-in spends the same bcrypt work and a
// fast answer does not mark an address as unknown. Made at SALT_ROUNDS, the
// cost every stored hash is made at, once, on first use.
let noAccountHash: Promise<string> | null = null;
function hashToCompareWithoutAccount(): Promise<string> {
  noAccountHash ??= bcrypt.hash(crypto.randomBytes(32).toString("hex"), SALT_ROUNDS);
  return noAccountHash;
}

function setSessionCookie(res: Response, sid: string) {
  const SESSION_TTL = 7 * 24 * 60 * 60 * 1000;
  // SameSite=None; Secure is required for the Replit preview iframe context.
  res.cookie("sid", sid, {
    httpOnly: true,
    secure: true,
    sameSite: "none",
    path: "/",
    maxAge: SESSION_TTL,
  });
}

router.post("/auth/register", async (req: Request, res: Response) => {
  const registerIpLimit = await checkSharedRateLimit(
    { endpoint: "auth.register", ip: ipFromRequest(req)},
    { limit: REGISTER_IP_MAX, windowMs: REGISTER_IP_WINDOW_MS },
  );
  if (!registerIpLimit.allowed) {
    res.status(429).json({ error: GENERIC_THROTTLE_MESSAGE });
    return;
  }

  const { password, email, displayName, pronouns, firstName, lastName, returnTo } = req.body as {
    returnTo?: unknown;
    password?: string;
    email?: string;
    displayName?: string;
    pronouns?: string;
    firstName?: string;
    lastName?: string;
  };

  if (!email || !password) {
    res.status(400).json(memberRefusal("Email and password are required"));
    return;
  }

  if (typeof email !== "string" || !email.includes("@")) {
    res.status(400).json(memberRefusal("A valid email address is required"));
    return;
  }

  if (typeof password !== "string" || password.length < 8) {
    res.status(400).json(memberRefusal("Password must be at least 8 characters"));
    return;
  }

  if (password.length > 128) {
    res.status(400).json(memberRefusal("Password must be 128 characters or fewer"));
    return;
  }

  const displayNameResult = await sanitizeAndValidatePersonalName(displayName);
  if (!displayNameResult.ok) {
    res.status(400).json(memberRefusal(displayNameResult.error));
    return;
  }
  const displayNameTrimmed = displayNameResult.value;

  const emailNormalized = (email && typeof email === "string") ? email.trim().toLowerCase() : null;

  if (emailNormalized) {
    const [existingEmail] = await db
      .select({ id: usersTable.id })
      .from(usersTable)
      .where(eq(usersTable.email, emailNormalized))
      .limit(1);
    if (existingEmail) {
      res.status(409).json(memberRefusal("Email is already in use"));
      return;
    }
  }

  const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);

  let sanitizedPronouns: string | null = null;
  if (pronouns && typeof pronouns === "string" && pronouns.trim()) {
    const pronounsResult = await sanitizeAndValidatePronouns(pronouns);
    if (!pronounsResult.ok) {
      res.status(400).json(memberRefusal(pronounsResult.error));
      return;
    }
    sanitizedPronouns = pronounsResult.value;
  }

  if (typeof firstName !== "string" || firstName.trim() === "") {
    return res.status(400).json(memberRefusal("First Name is required."));
  }
  if (typeof lastName !== "string" || lastName.trim() === "") {
    return res.status(400).json(memberRefusal("Last Name is required."));
  }
  const firstNameResult = await sanitizeAndValidatePersonalName(firstName);
  if (!firstNameResult.ok) {
    return res.status(400).json(memberRefusal(firstNameResult.error));
  }
  const lastNameResult = await sanitizeAndValidatePersonalName(lastName);
  if (!lastNameResult.ok) {
    return res.status(400).json(memberRefusal(lastNameResult.error));
  }
  const firstNameTrimmed = firstNameResult.value;
  const lastNameTrimmed = lastNameResult.value;

  // The account and the consume of the invite this browser followed commit
  // together (launch Phase 13, increment 4): a sign-up that fails leaves the
  // invite usable. Since launch Phase 18 a sign-up without a working invite
  // is refused, and nothing it began is kept.
  let created;
  try {
    created = await db.transaction(async (tx) => {
      const [user] = await tx
        .insert(usersTable)
        .values({
          passwordHash,
          email: emailNormalized,
          displayName: displayNameTrimmed,
          firstName: firstNameTrimmed,
          lastName:  lastNameTrimmed,
          pronouns: sanitizedPronouns,
          isActive: true,
          // A self-registration: cleaned up if never onboarded (0118).
          registeredUnderOnboarding: true,
          // The page they signed up from (Issue #1203, Q6): any confirmation
          // link, first or resent, returns them here after set-up. Unsafe values,
          // the home page and sign-in-flow pages store nothing.
          signupReturnTo: getSafeSignupReturnTo(returnTo),
        })
        .returning();
      await admitBySeedInvite(tx, inviteTokenFrom(req), user!.id);
      // The session commits with the account (Issue #1714, PR #1722 round 4):
      // made after it, the account would already be visible to its address's
      // owner signing in with Google or Apple, whose clean-up could end the
      // sign-up's ways in before this session existed to be ended.
      const sessionData: SessionData = {
        user: {
          id: user!.id,
          email: user!.email,
          profileImageUrl: user!.profileImageUrl,
          membershipTier: effectiveTierForRow(user!),
        },
        access_token: "",
        isAdmin: !!user!.isAdmin,
      };
      const sid = await createSignInSession(sessionData, user!.id, tx);
      return { user: user!, sid };
    });
  } catch (err) {
    if (respondToInviteRefusal(err, res)) return;
    throw err;
  }
  clearInviteCookie(res);
  setSessionCookie(res, created.sid);
  const user = created.user;

  // Fire verification email asynchronously — don't block registration
  if (emailNormalized) {
    sendVerificationEmail(user.id, emailNormalized).catch((err) => {
      logger.error({ err }, "[auth] Failed to send verification email");
    });
  }

  res.status(201).json({
    user: {
      id: user.id,
      email: user.email,
      profileImageUrl: user.profileImageUrl,
      membershipTier: effectiveTierForRow(user),
    },
  });
  return;
});

router.post("/auth/local-login", async (req: Request, res: Response) => {
  const loginIpScope = { endpoint: "auth.local-login", ip: ipFromRequest(req) };
  const loginIpLimit = await checkSharedRateLimit(
    loginIpScope,
    { limit: LOGIN_IP_MAX, windowMs: LOGIN_IP_WINDOW_MS },
  );
  if (!loginIpLimit.allowed) {
    res.status(429).json({ error: GENERIC_THROTTLE_MESSAGE });
    return;
  }

  const { email, password } = req.body as {
    email?: string;
    password?: string;
  };

  if (!email || !password) {
    res.status(400).json(memberRefusal("Email and password are required"));
    return;
  }

  if (typeof email !== "string" || typeof password !== "string") {
    res.status(400).json({ error: "Invalid input types" });
    return;
  }

  const normalizedEmail = email.trim().toLowerCase();

  // Per-account throttle (distributed stuffing / a targeted account). Keyed by
  // email, so it is independent of the per-IP limit above.
  const loginEmailLimit = await checkSharedRateLimit(
    signInAddressScope(normalizedEmail),
    { limit: LOGIN_EMAIL_MAX, windowMs: LOGIN_EMAIL_WINDOW_MS },
  );
  if (!loginEmailLimit.allowed) {
    res.status(429).json({ error: GENERIC_THROTTLE_MESSAGE });
    return;
  }

  const [user] = await db
    .select()
    .from(usersTable)
    .where(and(eq(usersTable.email, normalizedEmail), eq(usersTable.isActive, true)))
    .limit(1);

  // No account, or an account with no password: the same comparison runs and
  // the same answer comes back as for a wrong password (Issue #1717, part 2).
  if (!user || !user.passwordHash) {
    await bcrypt.compare(password, await hashToCompareWithoutAccount());
    res.status(401).json(memberRefusal(SIGN_IN_FAILED_MESSAGE));
    return;
  }

  const valid = await bcrypt.compare(password, user.passwordHash);
  if (!valid) {
    res.status(401).json(memberRefusal(SIGN_IN_FAILED_MESSAGE));
    return;
  }
  // The password was right, so this was not a failed sign-in: give its
  // per-address hit back (Q5). A suspended account refused below knew the
  // password too, so it is refunded as well. The refund is bookkeeping: if it
  // cannot be saved, the sign-in still goes ahead and the hit simply counts.
  try {
    await refundSharedRateLimit(loginIpScope, loginIpLimit.resetAt);
  } catch (err) {
    logger.warn({ err }, "[localAuth] per-address sign-in refund could not be saved; continuing");
  }

  const sessionData: SessionData = {
    user: {
      id: user.id,
      email: user.email,
      profileImageUrl: user.profileImageUrl,
      membershipTier: effectiveTierForRow(user),
    },
    access_token: "",
    isAdmin: !!user.isAdmin,
    // A password sign-in is a password confirmation at signedInAt (Issue #846).
    signInMethod: "password",
  };

  // Refused before a session exists, decided under the row lock suspension
  // takes (plan, transition table); said only to someone who knew the password.
  // The sign-in's time is kept on the account with its session, in one
  // transaction, so the console's "last password sign-in" never names one that
  // did not happen (PLAN_ADMIN_USERS_SUPPORT.md, increment 3). updated_at is
  // left as it was: signing in is not an edit of the account. The write comes
  // first: it takes the row's write lock before createSignInSession takes its
  // share lock, so overlapping sign-ins queue rather than deadlock upgrading
  // two share locks (PR #1660 round 1). A suspension refused below rolls the
  // timestamp back with the session.
  let sid: string;
  try {
    // The hash compared above was read with no lock: under the row lock, it
    // must still be the account's, or a reset or an unproven sign-up's
    // clean-up landed in between and this password no longer signs in (#1714).
    const comparedHash = user.passwordHash;
    sid = await db.transaction(async (tx) => {
      await tx.update(usersTable).set({ lastPasswordSignInAt: new Date(), updatedAt: sql`${usersTable.updatedAt}` }).where(eq(usersTable.id, user.id));
      return createSignInSession(sessionData, user.id, tx, async (locked) => {
        const [current] = await locked.select({ passwordHash: usersTable.passwordHash }).from(usersTable).where(eq(usersTable.id, user.id));
        return current?.passwordHash === comparedHash;
      });
    });
  } catch (err) {
    if (err instanceof SuspendedAccountError) {
      res.status(403).json({ error: SUSPENDED_MESSAGE, code: "ACCOUNT_SUSPENDED" });
      return;
    }
    if (err instanceof StaleSignInCredentialError) {
      res.status(401).json(memberRefusal(SIGN_IN_FAILED_MESSAGE));
      return;
    }
    throw err;
  }
  setSessionCookie(res, sid);
  setLastSignInCookie(res, "password");

  res.json({
    user: {
      id: user.id,
      email: user.email,
      profileImageUrl: user.profileImageUrl,
      membershipTier: effectiveTierForRow(user),
    },
  });
});

const GENERIC_RESET_MESSAGE = "If an account with that email exists and has a local password, you will receive a reset link shortly.";

router.post("/auth/forgot-password", async (req: Request, res: Response) => {
  const { email, continue: continuation } = req.body as { email?: string; continue?: unknown };
  const ip = ipFromRequest(req);

  const forgotLimit = await checkSharedRateLimit(
    { endpoint: "auth.forgot-password", ip },
    { limit: FORGOT_PASSWORD_MAX, windowMs: FORGOT_PASSWORD_WINDOW_MS },
  );

  if (!forgotLimit.allowed) {
    res.status(429).json({ message: GENERIC_RESET_MESSAGE });
    return;
  }

  if (!email || typeof email !== "string") {
    res.status(200).json({ message: GENERIC_RESET_MESSAGE });
    return;
  }

  const [user] = await db
    .select()
    .from(usersTable)
    .where(eq(usersTable.email, email.toLowerCase().trim()))
    .limit(1);

  // Silently skip an unknown address, and a suspended one (the reply is the
  // same either way, so it tells nobody which accounts are suspended; plan,
  // transition table: recovery is closed while suspended). An
  // account with no password yet (made by Google or Apple sign-in) gets the
  // link too: following it proves the person controls the address, and sets
  // their first password. This is the way in the sign-in refusal for an
  // unconfirmed provider email points at (#800).
  if (!user || user.suspendedAt) {
    res.status(200).json({ message: GENERIC_RESET_MESSAGE });
    return;
  }

  await db.transaction((tx) => queuePasswordResetEmail(tx, user.id, user.email!, continuation));

  res.status(200).json({ message: GENERIC_RESET_MESSAGE });
});

router.post("/auth/reset-password", async (req: Request, res: Response) => {
  const { token, newPassword } = req.body as { token?: string; newPassword?: string };

  if (!token || typeof token !== "string") {
    res.status(400).json({ error: "Invalid or missing token" });
    return;
  }

  if (!newPassword || typeof newPassword !== "string") {
    res.status(400).json(memberRefusal("New password is required"));
    return;
  }

  if (newPassword.length < 8) {
    res.status(400).json(memberRefusal("Password must be at least 8 characters"));
    return;
  }

  if (newPassword.length > 128) {
    res.status(400).json(memberRefusal("Password must be 128 characters or fewer"));
    return;
  }

  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");

  // A cheap read first, so a bogus or spent token never costs a bcrypt hash.
  const [resetToken] = await db
    .select({ usedAt: passwordResetTokensTable.usedAt, expiresAt: passwordResetTokensTable.expiresAt, ownerSuspendedAt: usersTable.suspendedAt })
    .from(passwordResetTokensTable)
    .leftJoin(usersTable, eq(usersTable.id, passwordResetTokensTable.userId))
    .where(eq(passwordResetTokensTable.tokenHash, tokenHash))
    .limit(1);
  const refuse = (state: "invalid" | "used" | "expired") => {
    const error = {
      invalid: "This reset link is invalid or has expired. Please request a new one.",
      used: "This reset link has already been used. Please request a new one.",
      expired: "This reset link has expired. Please request a new one.",
    }[state];
    res.status(400).json(memberRefusal(error));
  };
  if (!resetToken) { refuse("invalid"); return; }
  if (resetToken.usedAt !== null) { refuse("used"); return; }
  if (resetToken.expiresAt < new Date()) { refuse("expired"); return; }
  // Recovery is closed while suspended; the link stays unused for after an
  // unsuspend, like the verification link. Said here, to the holder of a
  // link sent to the address, never at forgot-password.
  if (resetToken.ownerSuspendedAt) {
    res.status(403).json({ error: SUSPENDED_MESSAGE, code: "ACCOUNT_SUSPENDED" });
    return;
  }

  const passwordHash = await bcrypt.hash(newPassword, SALT_ROUNDS);

  // One transaction: claim the token, write the hash, end every session and any
  // waiting email change, which whoever had the old password may have asked for
  // and whose link signs its holder in (Issue #2088). The
  // claim is a conditional UPDATE, so of two concurrent requests that both
  // passed the read above exactly one gets a row back and the other changes
  // nothing (launch Phase 5, increment 2). A failure after the claim rolls the
  // claim back with the hash, so the link still works for a retry.
  const claimedUserId = await db.transaction(async (tx) => {
    const [claimed] = await tx
      .update(passwordResetTokensTable)
      .set({ usedAt: new Date() })
      .where(and(
        eq(passwordResetTokensTable.tokenHash, tokenHash),
        isNull(passwordResetTokensTable.usedAt),
        gt(passwordResetTokensTable.expiresAt, new Date()),
      ))
      .returning({ userId: passwordResetTokensTable.userId });
    if (!claimed) return null;
    // An address never verified: the reset link's holder proves the inbox, and
    // whoever set the account up never did, so an identity they connected ends
    // with their password and sessions (Issue #1714).
    const [owner] = await tx.select({ emailVerifiedAt: usersTable.emailVerifiedAt }).from(usersTable)
      .where(eq(usersTable.id, claimed.userId)).for("update");
    if (owner && !owner.emailVerifiedAt) await endUnprovenWaysIn(tx, claimed.userId);
    await tx.update(usersTable).set({ passwordHash }).where(eq(usersTable.id, claimed.userId));
    await revokeUserSessions(tx, claimed.userId);
    await endWaitingEmailChange(tx, claimed.userId);
    return claimed.userId;
  });

  // Lost the race to a concurrent request, or the link lapsed in between.
  if (!claimedUserId) { refuse("used"); return; }

  res.status(200).json({ message: "Password reset successfully. You can now log in with your new password." });
});

function refuseDeadLink(res: Response): void {
  res.status(400).json(memberRefusal("This verification link is invalid or has expired."));
}

function refuseExpiredLink(res: Response): void {
  res.status(400).json(memberRefusal("This verification link has expired. Please request a new one."));
}

function refuseSuspended(res: Response): void {
  res.status(403).json({ error: SUSPENDED_MESSAGE, code: "ACCOUNT_SUSPENDED" });
}

const ALREADY_VERIFIED = { status: "already_verified", message: "Email already verified." } as const;

/**
 * The emailed verification link, of either kind. A sign-up link verifies the
 * address and signs its holder in, on any browser: owning the inbox is owning
 * the account (David, Issue #2104). An email-change link moves the account to
 * its new address.
 */
router.get("/auth/verify-email", async (req: Request, res: Response) => {
  // Only our own page redeems a link. A GET carries no CSRF token, so without
  // this another site could load a link's address unseen and switch its visitor
  // into somebody else's account. Every current browser sends this header.
  const from = req.get("sec-fetch-site");
  if (from !== undefined && from !== "same-origin") {
    refuseDeadLink(res);
    return;
  }

  const { token } = req.query as { token?: unknown };
  if (!token || typeof token !== "string") {
    res.status(400).json({ error: "Invalid or missing token" });
    return;
  }

  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  const [record] = await db
    .select({ ...getTableColumns(emailVerificationTokensTable), ownerSuspendedAt: usersTable.suspendedAt })
    .from(emailVerificationTokensTable)
    .leftJoin(usersTable, eq(usersTable.id, emailVerificationTokensTable.userId))
    .where(eq(emailVerificationTokensTable.tokenHash, tokenHash))
    .limit(1);

  if (!record) {
    refuseDeadLink(res);
    return;
  }
  if (record.pendingEmail) await followEmailChangeLink(req, res, record);
  else await followSignupLink(req, res, record);
});

async function followSignupLink(req: Request, res: Response, link: { id: number; userId: string }): Promise<void> {
  const outcome = await redeemSignupLink(link);
  switch (outcome.kind) {
    case "signed_in":
      // After the commit, so a failure leaves this browser as it was.
      setSessionCookie(res, outcome.sid);
      res.status(200).json({ success: true, message: "Email verified successfully!", signedIn: true, returnTo: outcome.returnTo });
      return;
    case "already_verified": {
      // The page they signed up from is told only to someone signed in to the account.
      const signedInHere = req.isAuthenticated() && req.user.id === link.userId;
      res.status(200).json({ ...ALREADY_VERIFIED, signedInHere, ...(signedInHere ? { returnTo: outcome.returnTo } : {}) });
      return;
    }
    case "expired": refuseExpiredLink(res); return;
    case "suspended": refuseSuspended(res); return;
    case "gone": refuseDeadLink(res); return;
  }
}

async function followEmailChangeLink(
  req: Request,
  res: Response,
  record: { id: number; userId: string; usedAt: Date | null; expiresAt: Date; ownerSuspendedAt: Date | null },
): Promise<void> {
  if (record.usedAt !== null) {
    res.status(200).json(ALREADY_VERIFIED);
    return;
  }
  if (record.expiresAt < new Date()) {
    refuseExpiredLink(res);
    return;
  }
  // A suspended account's link verifies nothing and signs nobody in (plan,
  // transition table); the token stays unused for after an unsuspend.
  if (record.ownerSuspendedAt) {
    refuseSuspended(res);
    return;
  }

  // Promote pendingEmail to email. An address grants no admin standing (launch
  // Phase 18, Q38: 1), so this path needs no last-admin guard. The link is read
  // again under the account's lock: a cancellation may have ended it since the
  // read above (Issue #2083).
  const outcome = await confirmEmailChange(record);
  if (outcome === "gone") {
    refuseDeadLink(res);
    return;
  }
  if (outcome === "used") {
    res.status(200).json(ALREADY_VERIFIED);
    return;
  }

  const [user] = await db.select().from(usersTable).where(eq(usersTable.id, record.userId)).limit(1);
  if (user) {
    const sessionData: SessionData = {
      user: {
        id: user.id,
        email: user.email,
        profileImageUrl: user.profileImageUrl,
        membershipTier: effectiveTierForRow(user),
      },
      access_token: "",
      isAdmin: !!user.isAdmin,
    };
    // Someone already signed in keeps their session, updated: the one that
    // authenticated, not the raw selector (#799).
    if (req.authSessionId) {
      await updateSession(req.authSessionId, sessionData);
    } else {
      try {
        setSessionCookie(res, await createSignInSession(sessionData, user.id));
      } catch (err) {
        // A suspension landed while the link was being followed.
        if (!(err instanceof SuspendedAccountError)) throw err;
        refuseSuspended(res);
        return;
      }
    }
  }
  res.status(200).json({ success: true, message: "Email verified successfully!", returnTo: null });
}

router.get("/auth/email-status", async (req: Request, res: Response) => {
  if (!req.isAuthenticated()) {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }

  const [user] = await db
    .select({ email: usersTable.email, emailVerifiedAt: usersTable.emailVerifiedAt })
    .from(usersTable)
    .where(eq(usersTable.id, req.user.id))
    .limit(1);

  if (!user) {
    res.status(404).json({ error: "User not found" });
    return;
  }

  res.json({
    // Which account this is about: the "Check your email" window acts only on
    // the one it opened with (Issue #2104).
    userId: req.user.id,
    email: user.email,
    verified: user.emailVerifiedAt !== null,
    verifiedAt: user.emailVerifiedAt,
  });
});

/** The address was verified, or changed, between a resend's read and its send (Issue #2104). */
function answerNotSent(res: Response, outcome: Exclude<VerificationSend, "sent">): void {
  if (outcome === "verified") res.status(200).json({ status: "verified", message: "Your email is already verified." });
  else res.status(409).json(memberRefusal("Your email address just changed, so we didn't send a link. Refresh this page and try again."));
}

// `{ ifNoneOut: true }` is the "Check your email" screen's arrival call
// (#868): the screen says a link was sent, but only registration and an
// explicit resend ever sent one, so an unverified account that signed in some
// other way (made by Google sign-in, or from before Phase 5) reached it with
// nothing in its inbox. With the flag the route sends only when the account
// has no live, unused link for its address — a just-registered account is not
// sent a second — and only an actual send counts against the limit. It answers
// `status` ("sent" / "already-sent" / "verified") and awaits the send, since
// the screen claims a link only on that answer. It stays one route so the
// verified-actor gate's exception table is unchanged.
router.post("/auth/resend-verification", async (req: Request, res: Response) => {
  if (!req.isAuthenticated()) {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }

  const userId = req.user.id;
  const ifNoneOut = (req.body as { ifNoneOut?: unknown } | undefined)?.ifNoneOut === true;

  const checkLimit = () => checkSharedRateLimit(
    { endpoint: "auth.resend-verification", userId, recipientEmail: req.user!.email ?? null },
    { limit: RESEND_VERIFICATION_MAX, windowMs: RESEND_VERIFICATION_WINDOW_MS },
  );

  if (!ifNoneOut) {
    const resendLimit = await checkLimit();
    if (!resendLimit.allowed) {
      res.status(429).json(memberRefusal("Too many resend attempts. Try again later."));
      return;
    }
  }

  const [user] = await db
    .select({ email: usersTable.email, pendingEmail: usersTable.pendingEmail, emailVerifiedAt: usersTable.emailVerifiedAt })
    .from(usersTable)
    .where(eq(usersTable.id, userId))
    .limit(1);

  if (!user) {
    res.status(404).json({ error: "User not found" });
    return;
  }

  if (ifNoneOut) {
    if (user.emailVerifiedAt !== null) {
      res.status(200).json({ status: "verified", message: "Your email is already verified." });
      return;
    }
    if (!user.email) {
      res.status(400).json(memberRefusal("No email address on file."));
      return;
    }
    const [live] = await db
      .select({ id: emailVerificationTokensTable.id })
      .from(emailVerificationTokensTable)
      .where(and(
        eq(emailVerificationTokensTable.userId, userId),
        isNull(emailVerificationTokensTable.pendingEmail),
        isNull(emailVerificationTokensTable.usedAt),
        gt(emailVerificationTokensTable.expiresAt, new Date()),
      ))
      .limit(1);
    if (live) {
      res.status(200).json({ status: "already-sent", message: "A verification link is already on its way." });
      return;
    }
    const sendLimit = await checkLimit();
    if (!sendLimit.allowed) {
      res.status(429).json(memberRefusal("Too many links sent. Try again later."));
      return;
    }
    let outcome: VerificationSend;
    try {
      outcome = await sendVerificationEmail(userId, user.email);
    } catch (err) {
      logger.error({ err }, "[auth] Failed to send verification email from the check-email screen");
      res.status(502).json(memberRefusal("We couldn't send the link. Try again in a minute."));
      return;
    }
    if (outcome !== "sent") { answerNotSent(res, outcome); return; }
    res.status(200).json({ status: "sent", message: "Verification email sent. Please check your inbox." });
    return;
  }

  // If there's a pending email change, resend the change verification email
  // Awaited: "sent" is said only once the email is queued (PR #871 round 1).
  if (user.pendingEmail) {
    let sent: boolean;
    try {
      sent = await resendEmailChangeLink(userId);
    } catch (err) {
      logger.error({ err }, "[auth] Failed to resend email change verification");
      res.status(502).json(memberRefusal("We couldn't send the link. Try again in a minute."));
      return;
    }
    if (!sent) {
      // Cancelled or confirmed since the read above (Issue #2083).
      res.status(409).json(memberRefusal("That email change isn't waiting any more, so we didn't send a link."));
      return;
    }
    res.status(200).json({ message: "Verification email sent to your new address. Please check your inbox." });
    return;
  }

  if (user.emailVerifiedAt !== null) {
    res.status(200).json({ status: "verified", message: "Your email is already verified." });
    return;
  }

  if (!user.email) {
    res.status(400).json(memberRefusal("No email address on file."));
    return;
  }

  let outcome: VerificationSend;
  try {
    outcome = await sendVerificationEmail(userId, user.email);
  } catch (err) {
    logger.error({ err }, "[auth] Failed to resend verification email");
    res.status(502).json(memberRefusal("We couldn't send the link. Try again in a minute."));
    return;
  }
  if (outcome !== "sent") { answerNotSent(res, outcome); return; }

  res.status(200).json({ message: "Verification email sent. Please check your inbox." });
});

// ── Set / change password (authenticated) ────────────────────────────────────
// Works for both OAuth-only users (no current password required) and
// email/password users who want to change their password (current password required).
router.post("/auth/set-password", async (req: Request, res: Response) => {
  if (!req.isAuthenticated()) {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }

  const { currentPassword, newPassword } = req.body as {
    currentPassword?: string;
    newPassword?: string;
  };

  if (!newPassword || typeof newPassword !== "string") {
    res.status(400).json(memberRefusal("New password is required"));
    return;
  }

  if (newPassword.length < 8) {
    res.status(400).json(memberRefusal("Password must be at least 8 characters"));
    return;
  }

  if (newPassword.length > 128) {
    res.status(400).json(memberRefusal("Password must be 128 characters or fewer"));
    return;
  }

  const [user] = await db
    .select({ passwordHash: usersTable.passwordHash })
    .from(usersTable)
    .where(eq(usersTable.id, req.user.id))
    .limit(1);

  if (!user) {
    res.status(404).json({ error: "User not found" });
    return;
  }

  // If the user already has a password, require the current one for verification
  if (user.passwordHash) {
    if (!currentPassword || typeof currentPassword !== "string") {
      res.status(400).json(memberRefusal("Current password is required to set a new one"));
      return;
    }
    const valid = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!valid) {
      res.status(401).json(memberRefusal("Current password is incorrect"));
      return;
    }
  }

  const newHash = await bcrypt.hash(newPassword, SALT_ROUNDS);
  // A password change ends every OTHER session of this user, in the same
  // transaction as the write; the session making the change stays signed in
  // (launch Phase 5, increment 2). "The session making the change" is the
  // one the middleware authenticated, not the raw Bearer header: a stale
  // token in localStorage beside a valid cookie must not cost the caller
  // their own session.
  const userId = req.user.id;
  const currentSid = req.authSessionId;
  // It ends a waiting email change too, as a reset does: changing the password
  // is what the "your email is being changed" email tells a worried owner to do
  // (Issue #2121). The hash compared above was read with no lock: under the
  // lock it must still be the account's, or a reset landed in between and this
  // write would replace the reset's password.
  const changed = await db.transaction(async (tx) => {
    const [current] = await tx.select({ passwordHash: usersTable.passwordHash }).from(usersTable).where(eq(usersTable.id, userId)).for("update");
    if (!current || current.passwordHash !== user.passwordHash) return false;
    await tx.update(usersTable).set({ passwordHash: newHash }).where(eq(usersTable.id, userId));
    await revokeUserSessions(tx, userId, currentSid);
    await endWaitingEmailChange(tx, userId);
    return true;
  });
  if (!changed) {
    res.status(401).json(memberRefusal("Current password is incorrect"));
    return;
  }

  res.status(200).json({ message: "Password updated successfully." });
});

// Disconnecting a Google or Apple sign-in lives in routes/auth.ts with the
// rest of linked sign-in methods (Issue #846): DELETE /auth/unlink-provider.

// ── Secret admin login ────────────────────────────────────────────────────────
// Triple-tap the wordmark to switch into the admin account (development only).
//
// Launch Phase 15, increment 2: only a POST mints the session — no GET does, and
// no server-written page carries a session token. The SPA's wordmark gesture
// calls this POST through its own fetch, so the route is subject to the normal
// origin and CSRF checks (app.ts) like every other mutation; a page on another
// site cannot sign a browser in. Because the Replit canvas iframe drops the
// cookie, this gated development route — and only it — also returns the fresh
// session token in its JSON body; the SPA stores it in its existing Bearer slot
// (`auth_token`). Normal sign-in never returns a token.
async function handleDevAdminLogin(req: Request, res: Response) {
  // Fail-closed gate (C1). This route mints a bootstrap-admin session for any
  // caller, so it is inert unless explicitly enabled for a non-production
  // preview (ENABLE_DEV_ADMIN_LOGIN=true and NOT production). When disabled it
  // behaves like an unknown route — no session, no cookie, no disclosure that
  // the endpoint exists. See docs/ai-context/security-model.md.
  if (!isDevAdminLoginEnabled()) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  // The dev preview address is public, so through it the shortcut needs the
  // dev preview key (launch Phase 14, increment 3; David, Q21). Checked here,
  // on the handler, so every spelling Express routes to it is covered.
  if (!previewKeyAdmits(req)) {
    refuseDevPreview(res);
    return;
  }

  const [adminUser] = await db
    .select()
    .from(usersTable)
    .where(and(eq(usersTable.email, DEV_ADMIN_EMAIL), eq(usersTable.isActive, true)))
    .limit(1);

  if (!adminUser) {
    res.status(404).json({ error: "Admin user not found" });
    return;
  }

  const sessionData: SessionData = {
    user: {
      id: adminUser.id,
      email: adminUser.email,
      profileImageUrl: adminUser.profileImageUrl,
      membershipTier: effectiveTierForRow(adminUser),
    },
    access_token: "",
    isAdmin: !!adminUser.isAdmin,
    adminModeDisabled: false,
  };

  // Rotate the session: always mint a FRESH sid and delete the caller's old
  // one, rather than mutating the caller's sid in place. In-place mutation is a
  // session-fixation vector — an attacker-known/pre-set sid would become a live
  // admin session. Create the new session BEFORE deleting the old one so there
  // is never a window with no valid session.
  const oldSid = getSessionId(req);
  const effectiveSid = await createSession(sessionData, adminUser.id);
  setSessionCookie(res, effectiveSid);
  if (oldSid && oldSid !== effectiveSid) {
    await deleteSession(oldSid);
  }

  // `user` mirrors the shape the e2e admin-login flow asserts on
  // (`loginBody.user?.email`); `ok`/`email` kept for any existing caller.
  // `token` is the explicit, additive Bearer fallback for the canvas iframe.
  res.json({ ok: true, email: adminUser.email, user: { email: adminUser.email }, token: effectiveSid });
}

// POST only: see handleDevAdminLogin above.
router.post("/auth/dev-admin-login", handleDevAdminLogin);

export default router;
