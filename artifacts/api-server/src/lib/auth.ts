/**
 * @purpose Session and OAuth primitives: the sid cookie and 7-day TTL, Postgres-backed session create, get (expired rows deleted), update and delete, the Bearer-then-cookie session id, Google and Apple OIDC configuration, and the ADMIN_USER_IDS and bootstrap-email admin checks.
 * @subsystem accounts-auth
 */
import * as client from "openid-client";
import crypto from "crypto";
import { type Request, type Response } from "express";
import { db, sessionsTable, supportViewingsTable, usersTable } from "@workspace/db";
import { and, eq, ne, or, sql } from "drizzle-orm";
import type { AuthUser } from "@workspace/api-zod";

export const SESSION_COOKIE = "sid";
export const SESSION_TTL = 7 * 24 * 60 * 60 * 1000;

/**
 * How recent a sign-in (or, for an account with a password, a password
 * confirmation) must be to prove the person holds the account: deleting it
 * (David's answer 2: "it should be HARD to do without really meaning to") and
 * connecting a Google or Apple sign-in to it (Issue #846, the same standard).
 */
export const FRESH_SIGN_IN_MS = 10 * 60 * 1000;

/** How a session began: the sign-in method the "Last used" badge and the connect proof read. */
export type SignInMethod = "password" | "google" | "apple";

export interface SessionData {
  user: AuthUser;
  access_token: string;
  isAdmin?: boolean;
  adminModeDisabled?: boolean;
  /**
   * When the person signed in to create this session (ms since epoch), set by
   * `createSession`. Deleting an account asks a provider-only member for a
   * sign-in this recent (launch Phase 5, `routes/accountDeletion.ts`).
   */
  signedInAt?: number;
  /**
   * The picture Google sent at this sign-in, kept here until the member
   * answers the offer to use it as their photo (launch Phase 14, increment 5,
   * Q28 → 1). Held server-side only: never stored on the account, never served,
   * and fetched only after the member confirms (`routes/users.ts`, the provider-picture offer).
   */
  providerPicture?: string;
  /** How this session was signed in (Issue #846): a password sign-in counts as a password confirmation at `signedInAt`. */
  signInMethod?: SignInMethod;
  /** When the account's password was last confirmed on this session to connect a sign-in method (Issue #846). */
  passwordConfirmedAt?: number;
  /**
   * The code emailed to the account's current address to confirm an email
   * change (Issue #1717): its SHA-256, when it stops working, and the wrong
   * tries so far. Held here only, never sent back.
   */
  emailChangeCode?: { hash: string; expiresAt: number; attempts: number };
  /** When that code was entered correctly on this session: confirms an email change for the window, nothing else. */
  emailCodeConfirmedAt?: number;
}

// The bootstrap admin email is always granted admin access regardless of the
// DB's is_admin flag. This ensures there is always at least one account that
// can log in and use the admin panel to grant access to other users.
export const BOOTSTRAP_ADMIN_EMAIL = "overhypeme+admin@gmail.com";

// Returns true when the given user id appears in the comma-separated
// ADMIN_USER_IDS env var. Lives here (rather than in a route module) so the
// auth middleware can import it without creating a route ↔ middleware cycle.
export function isAdminById(userId: string): boolean {
  const ids = process.env["ADMIN_USER_IDS"]?.split(",").map((s) => s.trim()) ?? [];
  return ids.includes(userId);
}

// Returns true when the given email matches the hardcoded bootstrap admin email.
// This is the fallback that guarantees at least one account always has admin
// access even if the DB is_admin flag has not been set yet.
export function isAdminByEmail(email: string | null | undefined): boolean {
  return !!email && email.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase();
}

/**
 * The bootstrap GRANT: the address, and only once it is verified. The address
 * is a fixed string anyone can read, and anyone can register an address they
 * do not own, so an unverified holder is not an admin (Issue #1711).
 * `isAdminByEmail` stays the bare address match, for the email-change boundary
 * guard, which asks whether an address crosses the line, not who holds it.
 */
export function isBootstrapAdmin(email: string | null | undefined, emailVerifiedAt: Date | string | null | undefined): boolean {
  return emailVerifiedAt != null && isAdminByEmail(email);
}

// ── Google ────────────────────────────────────────────────────────────────────

let googleConfig: client.Configuration | null = null;

export async function getGoogleConfig(): Promise<client.Configuration> {
  if (!googleConfig) {
    googleConfig = await _discoveryFn(
      new URL("https://accounts.google.com"),
      process.env.GOOGLE_CLIENT_ID!,
      process.env.GOOGLE_CLIENT_SECRET!,
    );
  }
  return googleConfig;
}

// ── Apple ─────────────────────────────────────────────────────────────────────
// Apple requires a short-lived (max 6 month) ES256 JWT used as the OAuth client
// secret. We mint it on first use and refresh it 1 day before expiry.

let appleConfig: client.Configuration | null = null;
let appleSecretExpiresAt = 0;

// ── Test seam: replaceable discovery function ─────────────────────────────────
// Allows tests to stub the OIDC discovery HTTP call while still executing the
// real generateAppleClientSecret() / createPrivateKey() path.  Convention
// mirrors lib/email.ts → _resetResendAuthDisabledForTests().
type DiscoveryFn = typeof client.discovery;
let _discoveryFn: DiscoveryFn = client.discovery;
export function _setClientDiscoveryForTest(fn: DiscoveryFn): void {
  _discoveryFn = fn;
}
export function _resetClientDiscoveryForTest(): void {
  _discoveryFn = client.discovery;
}
export function _resetAppleConfigCacheForTest(): void {
  appleConfig = null;
  appleSecretExpiresAt = 0;
}
export function _resetGoogleConfigCacheForTest(): void {
  googleConfig = null;
}

function normalizeApplePrivateKeyPem(input: string): string {
  let s = input.replace(/\\n/g, "\n").replace(/\r\n?/g, "\n").trim();
  if (s.includes("\n")) return s;
  const m = s.match(
    /^(-----BEGIN [A-Z0-9 ]+-----)\s+([A-Za-z0-9+/=\s]+?)\s+(-----END [A-Z0-9 ]+-----)$/,
  );
  if (!m) return s;
  const body = m[2].replace(/\s+/g, "");
  const lines = body.match(/.{1,64}/g) || [body];
  return [m[1], ...lines, m[3]].join("\n") + "\n";
}

export function generateAppleClientSecret(): string {
  const now = Math.floor(Date.now() / 1000);
  const exp = now + 15552000; // 180 days — Apple's max is 15,777,000 s; stay safely under

  const header = Buffer.from(
    JSON.stringify({ alg: "ES256", kid: process.env.APPLE_KEY_ID! }),
  ).toString("base64url");

  const payload = Buffer.from(
    JSON.stringify({
      iss: process.env.APPLE_TEAM_ID!,
      iat: now,
      exp,
      aud: "https://appleid.apple.com",
      sub: process.env.APPLE_CLIENT_ID!,
    }),
  ).toString("base64url");

  const signingInput = `${header}.${payload}`;
  const rawKey = normalizeApplePrivateKeyPem(process.env.APPLE_PRIVATE_KEY!);
  const privateKey = crypto.createPrivateKey({ key: rawKey, format: "pem" });

  const sig = crypto
    .sign("SHA256", Buffer.from(signingInput), { key: privateKey, dsaEncoding: "ieee-p1363" })
    .toString("base64url");

  appleSecretExpiresAt = exp;
  return `${signingInput}.${sig}`;
}

export async function getAppleConfig(): Promise<client.Configuration> {
  const now = Math.floor(Date.now() / 1000);
  if (!appleConfig || now >= appleSecretExpiresAt - 86400) {
    const clientSecret = generateAppleClientSecret();
    appleConfig = await _discoveryFn(
      new URL("https://appleid.apple.com"),
      process.env.APPLE_CLIENT_ID!,
      clientSecret,
    );
  }
  return appleConfig;
}

// ── Session helpers ───────────────────────────────────────────────────────────

export async function createSession(
  data: SessionData,
  userId?: string,
  executor: Pick<typeof db, "insert"> = db,
): Promise<string> {
  const sid = crypto.randomBytes(32).toString("hex");
  await executor.insert(sessionsTable).values({
    sid,
    sess: { ...data, signedInAt: data.signedInAt ?? Date.now() } as unknown as Record<string, unknown>,
    expire: new Date(Date.now() + SESSION_TTL),
    userId: userId ?? null,
  });
  return sid;
}

/** A suspended account changes nothing at sign-in and gets no session (launch Phase 5, plan transition table). */
export class SuspendedAccountError extends Error {
  constructor() {
    super("Account is suspended");
    this.name = "SuspendedAccountError";
  }
}

/**
 * The credential a sign-in accepted stopped being the account's before its
 * session could be made (Issue #1714): answered as a failed sign-in.
 */
export class StaleSignInCredentialError extends Error {
  constructor() {
    super("The sign-in's credential changed before its session was made");
    this.name = "StaleSignInCredentialError";
  }
}

/**
 * The session every sign-in door mints (password, Google/Apple, the
 * verification link): the account's suspension is read under a share lock on
 * its row and the session inserted in the same transaction. Suspension takes
 * that row FOR UPDATE and revokes every session before it commits, so the two
 * serialize: a suspension that commits first refuses this sign-in, and one
 * that commits after it revokes the session minted here. Throws
 * `SuspendedAccountError` when the account is suspended.
 *
 * `stillAuthorized`, when given, re-checks the credential the door accepted
 * before it took this lock, under it: the stored password hash it compared, or
 * the identity resolution named. A change that ends that credential (a
 * password reset, an unproven sign-up's ways in ending when the address's
 * owner proves it, Issue #1714) takes the row FOR UPDATE, so it serializes the
 * same way: committed first, this sign-in is refused with
 * `StaleSignInCredentialError`; committed after, it revokes the session.
 */
export async function createSignInSession(
  data: SessionData,
  userId: string,
  outerTx?: DbTransaction,
  stillAuthorized?: (tx: DbTransaction) => Promise<boolean>,
): Promise<string> {
  // Inside a caller's transaction (completing a pending Google or Apple
  // identity, Issue #846) the share lock is taken there, so the account write,
  // the identity and the session commit or roll back together, and a lock the
  // caller already holds on the row is not waited on.
  const run = async (tx: DbTransaction) => {
    const [row] = await tx.select({ suspendedAt: usersTable.suspendedAt })
      .from(usersTable).where(eq(usersTable.id, userId)).for("share");
    if (row?.suspendedAt) throw new SuspendedAccountError();
    if (stillAuthorized && !(await stillAuthorized(tx))) throw new StaleSignInCredentialError();
    return createSession(data, userId, tx);
  };
  return outerTx ? run(outerTx) : db.transaction(run);
}

/** A transaction handle, as `db.transaction` passes it. */
export type DbTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function getSession(sid: string): Promise<SessionData | null> {
  const [row] = await db
    .select()
    .from(sessionsTable)
    .where(eq(sessionsTable.sid, sid));

  if (!row || row.expire < new Date()) {
    if (row) await deleteSession(sid);
    return null;
  }

  return row.sess as unknown as SessionData;
}

export async function updateSession(
  sid: string,
  data: SessionData,
): Promise<void> {
  await db
    .update(sessionsTable)
    .set({
      sess: data as unknown as Record<string, unknown>,
      expire: new Date(Date.now() + SESSION_TTL),
    })
    .where(eq(sessionsTable.sid, sid));
}

/**
 * Removes the offered provider picture from a session and returns it, in one
 * statement: of two requests answering the same offer, only one gets it.
 */
export async function takeProviderPicture(sid: string): Promise<string | null> {
  const result = await db.execute(sql`
    UPDATE ${sessionsTable} AS s
       SET sess = s.sess - 'providerPicture'
      FROM (SELECT sid, sess ->> 'providerPicture' AS picture
              FROM ${sessionsTable} WHERE sid = ${sid} FOR UPDATE) AS old
     WHERE s.sid = old.sid AND old.picture IS NOT NULL
 RETURNING old.picture AS picture`);
  const row = (result.rows as Array<{ picture: string | null }>)[0];
  return row?.picture ?? null;
}

export async function deleteSession(sid: string): Promise<void> {
  await db.delete(sessionsTable).where(eq(sessionsTable.sid, sid));
}

type SessionExecutor = Pick<typeof db, "delete" | "update">;

/**
 * Ends every session of one user in a single statement, optionally keeping the
 * caller's own (launch Phase 5, increment 2: every password change ends the
 * user's other sessions). Matches the indexed `user_id` column and, for
 * defence in depth, legacy rows whose user id lives only in the jsonb
 * `sess.user.id`. Pass a transaction as `executor` so the revocation commits
 * or rolls back with the password write it belongs to.
 */
/**
 * A session that belongs to the member: by the indexed `user_id` column and,
 * for defence in depth, a legacy row whose user id lives only in the jsonb
 * `sess.user.id`. The one rule for "their sessions", shared by sign-out
 * everywhere and the console's list of their sign-ins.
 */
export function sessionBelongsToUser(userId: string) {
  return or(eq(sessionsTable.userId, userId), sql`${sessionsTable.sess} -> 'user' ->> 'id' = ${userId}`);
}

export async function revokeUserSessions(
  executor: SessionExecutor,
  userId: string,
  keepSid?: string,
): Promise<number> {
  const belongsToUser = sessionBelongsToUser(userId);
  const rows = await executor
    .delete(sessionsTable)
    .where(keepSid ? and(belongsToUser, ne(sessionsTable.sid, keepSid)) : belongsToUser)
    .returning({ sid: sessionsTable.sid });
  // A session of theirs parked in a support viewing is one of their sessions
  // too (plan PLAN_ADMIN_USERS_SUPPORT.md, increment 5, "Restored only by
  // Exit"): its restoration is destroyed, in the same transaction.
  await destroyParkedSessions(executor, userId, "session_revoked");
  return rows.length;
}

/**
 * Destroys every restoration of an administrator's session parked in a
 * support viewing, ended viewings' included, and ends any viewing still going
 * (plan PLAN_ADMIN_USERS_SUPPORT.md, increment 5: "Signing the operator out
 * everywhere, or the operator ceasing to be an administrator, destroys the
 * parked restoration"). In the caller's transaction, beside the change that
 * causes it; nothing can bring a destroyed restoration back.
 */
export async function destroyParkedSessions(
  executor: Pick<typeof db, "update">,
  operatorId: string,
  reason: "session_revoked" | "operator_not_admin",
): Promise<void> {
  await executor.update(supportViewingsTable).set({
    parkedSession: null, parkedExpire: null,
    endedAt: sql`coalesce(${supportViewingsTable.endedAt}, now())`,
    endReason: sql`coalesce(${supportViewingsTable.endReason}, ${reason})`,
  }).where(and(eq(supportViewingsTable.operatorId, operatorId), sql`${supportViewingsTable.parkedSession} IS NOT NULL`));
}

export async function clearSession(
  res: Response,
  sid?: string,
): Promise<void> {
  if (sid) await deleteSession(sid);
  res.clearCookie(SESSION_COOKIE, { path: "/", sameSite: "none", secure: true });
}

/**
 * The credential the raw headers name first: the Bearer header when one is
 * present, whether or not it authenticated, else the session cookie. Fit only
 * for keying (rate limits, share counters). A route that acts on "this
 * session" reads `req.authSessionId`, the session the auth middleware actually
 * authenticated: a dead Bearer beside a valid cookie names the dead one here
 * (#799).
 */
export function getSessionId(req: Request): string | undefined {
  const authHeader = req.headers["authorization"];
  if (authHeader?.startsWith("Bearer ")) {
    return authHeader.slice(7);
  }
  return req.cookies?.[SESSION_COOKIE];
}

/**
 * Every session credential this request presented — the Bearer token and the
 * session cookie, deduplicated — valid or not. Logout ends all of them, so a
 * dead Bearer beside a live cookie cannot leave the cookie's session alive
 * past the logout (#799).
 */
export function presentedSessionIds(req: Request): string[] {
  const ids = new Set<string>();
  const authHeader = req.headers["authorization"];
  if (authHeader?.startsWith("Bearer ")) {
    const bearer = authHeader.slice(7);
    if (bearer) ids.add(bearer);
  }
  const cookie = req.cookies?.[SESSION_COOKIE];
  if (typeof cookie === "string" && cookie) ids.add(cookie);
  return [...ids];
}
