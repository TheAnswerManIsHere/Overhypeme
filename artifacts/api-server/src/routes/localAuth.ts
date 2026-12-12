/**
 * @purpose Local-account routes: register, email/password login, forgot and reset password, email verification and resend, email status, set-password, unlinking an OAuth provider, and dev-admin-login (404 unless isDevAdminLoginEnabled).
 * @subsystem accounts-auth
 */
import { retireMemberListTokensOnAddressChange } from "../lib/emailChoices";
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
import { queuePasswordResetEmail, sendVerificationEmail } from "../lib/accountEmails";
import { LOGIN_EMAIL_MAX, LOGIN_EMAIL_WINDOW_MS, signInAddressScope } from "../lib/signInThrottle";
import { ipFromRequest } from "../lib/transientRenderLog";
import { logger } from "../lib/logger";
import { admitBySeedInvite, clearInviteCookie, inviteTokenFrom, respondToInviteRefusal } from "../lib/seedInvites";
import { sanitizeAndValidatePersonalName, sanitizeAndValidatePronouns } from "../lib/validators/personalName";
import { effectiveTierForRow } from "../lib/membershipState";
import { SUSPENDED_MESSAGE } from "../lib/eligibility";
import { endUnprovenWaysIn } from "../lib/signInIdentities";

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
    res.status(400).json({ error: "Email and password are required", memberMessage: "Email and password are required" });
    return;
  }

  if (typeof email !== "string" || !email.includes("@")) {
    res.status(400).json({ error: "A valid email address is required", memberMessage: "A valid email address is required" });
    return;
  }

  if (typeof password !== "string" || password.length < 8) {
    res.status(400).json({ error: "Password must be at least 8 characters", memberMessage: "Password must be at least 8 characters" });
    return;
  }

  if (password.length > 128) {
    res.status(400).json({ error: "Password must be 128 characters or fewer", memberMessage: "Password must be 128 characters or fewer" });
    return;
  }

  const displayNameResult = await sanitizeAndValidatePersonalName(displayName);
  if (!displayNameResult.ok) {
    res.status(400).json({ error: displayNameResult.error, memberMessage: displayNameResult.error });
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
      res.status(409).json({ error: "Email is already in use", memberMessage: "Email is already in use" });
      return;
    }
  }

  const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);

  let sanitizedPronouns: string | null = null;
  if (pronouns && typeof pronouns === "string" && pronouns.trim()) {
    const pronounsResult = await sanitizeAndValidatePronouns(pronouns);
    if (!pronounsResult.ok) {
      res.status(400).json({ error: pronounsResult.error, memberMessage: pronounsResult.error });
      return;
    }
    sanitizedPronouns = pronounsResult.value;
  }

  if (typeof firstName !== "string" || firstName.trim() === "") {
    return res.status(400).json({ error: "First Name is required.", memberMessage: "First Name is required." });
  }
  if (typeof lastName !== "string" || lastName.trim() === "") {
    return res.status(400).json({ error: "Last Name is required.", memberMessage: "Last Name is required." });
  }
  const firstNameResult = await sanitizeAndValidatePersonalName(firstName);
  if (!firstNameResult.ok) {
    return res.status(400).json({ error: firstNameResult.error, memberMessage: firstNameResult.error });
  }
  const lastNameResult = await sanitizeAndValidatePersonalName(lastName);
  if (!lastNameResult.ok) {
    return res.status(400).json({ error: lastNameResult.error, memberMessage: lastNameResult.error });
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
    res.status(400).json({ error: "Email and password are required", memberMessage: "Email and password are required" });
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

  if (!user) {
    res.status(401).json({ error: "Invalid email or password", memberMessage: "Invalid email or password" });
    return;
  }

  if (!user.passwordHash) {
    const linkedNames: string[] = [];
    if (user.googleLinked) linkedNames.push("Google");
    if (user.appleLinked) linkedNames.push("Apple");
    if (linkedNames.length > 0) {
      const methods = linkedNames.map((n) => `"Continue with ${n}"`).join(" or ");
      const useProvider = `This account uses ${linkedNames.join(" and ")} sign-in. Please click ${methods} to log in.`;
      res.status(401).json({ error: useProvider, memberMessage: useProvider });
    } else {
      res.status(401).json({ error: "This account does not have a password set. Please use your social sign-in method.", memberMessage: "This account does not have a password set. Please use your social sign-in method." });
    }
    return;
  }

  const valid = await bcrypt.compare(password, user.passwordHash);
  if (!valid) {
    res.status(401).json({ error: "Invalid email or password", memberMessage: "Invalid email or password" });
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
      res.status(401).json({ error: "Invalid email or password", memberMessage: "Invalid email or password" });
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
  const { email } = req.body as { email?: string };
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

  await db.transaction((tx) => queuePasswordResetEmail(tx, user.id, user.email!));

  res.status(200).json({ message: GENERIC_RESET_MESSAGE });
});

router.post("/auth/reset-password", async (req: Request, res: Response) => {
  const { token, newPassword } = req.body as { token?: string; newPassword?: string };

  if (!token || typeof token !== "string") {
    res.status(400).json({ error: "Invalid or missing token" });
    return;
  }

  if (!newPassword || typeof newPassword !== "string") {
    res.status(400).json({ error: "New password is required", memberMessage: "New password is required" });
    return;
  }

  if (newPassword.length < 8) {
    res.status(400).json({ error: "Password must be at least 8 characters", memberMessage: "Password must be at least 8 characters" });
    return;
  }

  if (newPassword.length > 128) {
    res.status(400).json({ error: "Password must be 128 characters or fewer", memberMessage: "Password must be 128 characters or fewer" });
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
    res.status(400).json({ error, memberMessage: error });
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

  // One transaction: claim the token, write the hash, end every session. The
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
    return claimed.userId;
  });

  // Lost the race to a concurrent request, or the link lapsed in between.
  if (!claimedUserId) { refuse("used"); return; }

  res.status(200).json({ message: "Password reset successfully. You can now log in with your new password." });
});

/** The verification link's session, refused if a suspension landed while the link was being followed. */
async function mintVerifiedSession(
  data: SessionData,
  userId: string,
  res: Response,
  stillAuthorized?: (tx: DbTransaction) => Promise<boolean>,
): Promise<string | null> {
  try {
    const sid = await createSignInSession(data, userId, undefined, stillAuthorized);
    setSessionCookie(res, sid);
    return sid;
  } catch (err) {
    if (err instanceof StaleSignInCredentialError) {
      res.status(401).json({ error: "That password isn't right. Use the one you chose when you signed up.", memberMessage: "That password isn't right. Use the one you chose when you signed up.", code: "PASSWORD_TO_VERIFY", hasPassword: true });
      return null;
    }
    if (!(err instanceof SuspendedAccountError)) throw err;
    res.status(403).json({ error: SUSPENDED_MESSAGE, code: "ACCOUNT_SUSPENDED" });
    return null;
  }
}

router.get("/auth/verify-email", (req: Request, res: Response) =>
  verifyEmail(req, res, (req.query as { token?: unknown }).token, undefined));

// The verification link's page, followed where nobody is signed in to the
// account, sends the account's password with the token (Issue #1714, David
// Q2: 2): the inbox and the password together prove the person who made the
// account, in one step.
router.post("/auth/verify-email", (req: Request, res: Response) => {
  const body = (req.body ?? {}) as { token?: unknown; password?: unknown };
  if (typeof body.password !== "string" || body.password.length === 0 || body.password.length > 128) {
    res.status(400).json({ error: "Enter your password.", memberMessage: "Enter your password." });
    return;
  }
  return verifyEmail(req, res, body.token, body.password);
});

async function verifyEmail(req: Request, res: Response, token: unknown, password: string | undefined): Promise<void> {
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
    res.status(400).json({ error: "This verification link is invalid or has expired.", memberMessage: "This verification link is invalid or has expired." });
    return;
  }

  if (record.usedAt !== null) {
    res.status(200).json({ status: "already_verified", message: "Email already verified." });
    return;
  }

  if (record.expiresAt < new Date()) {
    res.status(400).json({ error: "This verification link has expired. Please request a new one.", memberMessage: "This verification link has expired. Please request a new one." });
    return;
  }

  // A suspended account's link verifies nothing and signs nobody in (plan,
  // transition table); the token stays unused for after an unsuspend.
  if (record.ownerSuspendedAt) {
    res.status(403).json({ error: SUSPENDED_MESSAGE, code: "ACCOUNT_SUSPENDED" });
    return;
  }

  let signupReturnTo: string | null = null;
  let viaPassword = false;
  let provenHash: string | null = null;
  if (record.pendingEmail) {
    // Email change verification — promote pendingEmail to email. An address
    // grants no admin standing (launch Phase 18, Q38: 1), so this path needs
    // no last-admin guard.
    const pendingEmail = record.pendingEmail;
    await db.transaction(async (tx) => {
      const [current] = await tx
        .select({ email: usersTable.email })
        .from(usersTable)
        .where(eq(usersTable.id, record.userId))
        .limit(1);

      await tx
        .update(usersTable)
        .set({ email: pendingEmail, pendingEmail: null, emailVerifiedAt: new Date() })
        .where(eq(usersTable.id, record.userId));
      // The old address's unsubscribe links end with it (launch Phase 12).
      await retireMemberListTokensOnAddressChange(tx, record.userId, current?.email, pendingEmail);
    });
  } else {
    // New account email verification. The page they signed up from is read
    // and cleared in the same transaction (Issue #1203): it is handed back
    // once, and an email change never reads it.
    //
    // Issue #1714: anyone can sign up with any address, so the link proves
    // only the inbox, not that its holder made the account's password. An
    // address not yet verified is verified only for the account's holder who
    // also holds the inbox: someone signed in to the account on this browser,
    // or someone who gives the account's password with the link (David, Q2: 2).
    // Anyone else verifies nothing and the link stays unused. The address's
    // owner who did not make the account gets in with Google or Apple, or by
    // resetting the password, which ends every session.
    const signedInHere = req.isAuthenticated() && req.user.id === record.userId;
    const [account] = await db
      .select({ email: usersTable.email, passwordHash: usersTable.passwordHash, emailVerifiedAt: usersTable.emailVerifiedAt })
      .from(usersTable)
      .where(eq(usersTable.id, record.userId))
      .limit(1);
    let comparedHash: string | null = null;
    if (!signedInHere && account && !account.emailVerifiedAt && password !== undefined) {
      // The password sign-in's own limits: per IP, and per address.
      const ipLimit = await checkSharedRateLimit(
        { endpoint: "auth.local-login", ip: ipFromRequest(req) },
        { limit: LOGIN_IP_MAX, windowMs: LOGIN_IP_WINDOW_MS },
      );
      const addressLimit = account.email
        ? await checkSharedRateLimit(signInAddressScope(account.email), { limit: LOGIN_EMAIL_MAX, windowMs: LOGIN_EMAIL_WINDOW_MS })
        : { allowed: true };
      if (!ipLimit.allowed || !addressLimit.allowed) {
        res.status(429).json({ error: GENERIC_THROTTLE_MESSAGE });
        return;
      }
      if (account.passwordHash && (await bcrypt.compare(password, account.passwordHash))) {
        comparedHash = account.passwordHash;
        // A right password is not a failed sign-in: its per-IP hit is given
        // back, as the password sign-in does (Q5, Issue #1043). The refund is
        // bookkeeping; if it cannot be saved, the hit simply counts.
        try {
          await refundSharedRateLimit({ endpoint: "auth.local-login", ip: ipFromRequest(req) }, ipLimit.resetAt);
        } catch (err) {
          logger.warn({ err }, "[localAuth] verification's per-IP refund could not be saved; continuing");
        }
      }
    }
    const verified = await db.transaction(async (tx) => {
      const [row] = await tx
        .select({ signupReturnTo: usersTable.signupReturnTo, emailVerifiedAt: usersTable.emailVerifiedAt, passwordHash: usersTable.passwordHash })
        .from(usersTable)
        .where(eq(usersTable.id, record.userId))
        .for("update");
      // The password was compared before this lock: it proves the holder only
      // while it is still the account's (PR #1722 round 1).
      const passwordProven = comparedHash !== null && row?.passwordHash === comparedHash;
      if (row && !row.emailVerifiedAt && !signedInHere && !passwordProven) return null;
      await tx
        .update(usersTable)
        .set({ emailVerifiedAt: row?.emailVerifiedAt ?? new Date(), signupReturnTo: null })
        .where(eq(usersTable.id, record.userId));
      return { returnTo: getSafeSignupReturnTo(row?.signupReturnTo), passwordProven };
    });
    if (!verified) {
      const hasPassword = !!account?.passwordHash;
      const why = password !== undefined
        ? "That password isn't right. Use the one you chose when you signed up."
        : hasPassword
          ? "Enter the password you chose when you signed up to finish verifying."
          : "Sign in to your account on this device, then open the link in your email again.";
      res.status(401).json({
        error: why,
        memberMessage: why,
        code: "PASSWORD_TO_VERIFY",
        hasPassword,
      });
      return;
    }
    signupReturnTo = verified.returnTo;
    viaPassword = verified.passwordProven;
    if (viaPassword) provenHash = comparedHash;
  }

  await db
    .update(emailVerificationTokensTable)
    .set({ usedAt: new Date() })
    .where(eq(emailVerificationTokensTable.id, record.id));

  // Fetch the updated user so we can establish a session
  const [verifiedUser] = await db
    .select()
    .from(usersTable)
    .where(eq(usersTable.id, record.userId))
    .limit(1);

  if (verifiedUser) {
    const sessionData: SessionData = {
      user: {
        id: verifiedUser.id,
        email: verifiedUser.email,
        profileImageUrl: verifiedUser.profileImageUrl,
        membershipTier: effectiveTierForRow(verifiedUser),
      },
      access_token: "",
      isAdmin: !!verifiedUser.isAdmin,
      // The password given with the link is a password sign-in (Issue #846's proof).
      ...(viaPassword ? { signInMethod: "password" as const } : {}),
    };

    if (record.pendingEmail) {
      // Email change: user is already logged in — just update their existing
      // session, the one that authenticated, not the raw selector (#799).
      const existingSid = req.authSessionId;
      if (existingSid) {
        await updateSession(existingSid, sessionData);
      } else {
        const sid = await mintVerifiedSession(sessionData, verifiedUser.id, res);
        if (!sid) return;
      }
    } else {
      // New account: create a fresh session so the user is immediately logged
      // in; one proven by its password only while that password still stands.
      const sid = await mintVerifiedSession(sessionData, verifiedUser.id, res, provenHash === null ? undefined : async (tx) => {
        const [current] = await tx.select({ passwordHash: usersTable.passwordHash }).from(usersTable).where(eq(usersTable.id, verifiedUser.id));
        return current?.passwordHash === provenHash;
      });
      if (!sid) return;
    }
  }

  res.status(200).json({ success: true, message: "Email verified successfully!", returnTo: signupReturnTo });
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
    email: user.email,
    verified: user.emailVerifiedAt !== null,
    verifiedAt: user.emailVerifiedAt,
  });
});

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
      res.status(429).json({ error: "Too many resend attempts. Try again later.", memberMessage: "Too many resend attempts. Try again later." });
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
      res.status(400).json({ error: "No email address on file.", memberMessage: "No email address on file." });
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
      res.status(429).json({ error: "Too many links sent. Try again later.", memberMessage: "Too many links sent. Try again later." });
      return;
    }
    try {
      await sendVerificationEmail(userId, user.email);
    } catch (err) {
      logger.error({ err }, "[auth] Failed to send verification email from the check-email screen");
      res.status(502).json({ error: "We couldn't send the link. Try again in a minute.", memberMessage: "We couldn't send the link. Try again in a minute." });
      return;
    }
    res.status(200).json({ status: "sent", message: "Verification email sent. Please check your inbox." });
    return;
  }

  // If there's a pending email change, resend the change verification email
  // Awaited: "sent" is said only once the email is queued (PR #871 round 1).
  if (user.pendingEmail) {
    try {
      await sendVerificationEmail(userId, user.pendingEmail, user.pendingEmail);
    } catch (err) {
      logger.error({ err }, "[auth] Failed to resend email change verification");
      res.status(502).json({ error: "We couldn't send the link. Try again in a minute.", memberMessage: "We couldn't send the link. Try again in a minute." });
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
    res.status(400).json({ error: "No email address on file.", memberMessage: "No email address on file." });
    return;
  }

  try {
    await sendVerificationEmail(userId, user.email);
  } catch (err) {
    logger.error({ err }, "[auth] Failed to resend verification email");
    res.status(502).json({ error: "We couldn't send the link. Try again in a minute.", memberMessage: "We couldn't send the link. Try again in a minute." });
    return;
  }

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
    res.status(400).json({ error: "New password is required", memberMessage: "New password is required" });
    return;
  }

  if (newPassword.length < 8) {
    res.status(400).json({ error: "Password must be at least 8 characters", memberMessage: "Password must be at least 8 characters" });
    return;
  }

  if (newPassword.length > 128) {
    res.status(400).json({ error: "Password must be 128 characters or fewer", memberMessage: "Password must be 128 characters or fewer" });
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
      res.status(400).json({ error: "Current password is required to set a new one", memberMessage: "Current password is required to set a new one" });
      return;
    }
    const valid = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!valid) {
      res.status(401).json({ error: "Current password is incorrect", memberMessage: "Current password is incorrect" });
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
  await db.transaction(async (tx) => {
    await tx.update(usersTable).set({ passwordHash: newHash }).where(eq(usersTable.id, userId));
    await revokeUserSessions(tx, userId, currentSid);
  });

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
