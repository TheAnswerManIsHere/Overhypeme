/**
 * @purpose Google and Apple identities connected to an account by the provider's permanent subject: resolving a provider sign-in to its account (subject first, then the first-time verified-email rule), the one atomic ownership transition every connection uses, disconnecting with the last-way-in rule under a row lock, the account's sign-in methods, and the proof a connection needs.
 * @subsystem accounts-auth
 *
 * Plan docs/plans/PLAN_LINKED_SIGN_IN.md (Issue #846). The invariants this file
 * holds, and where each is enforced:
 *   - One identity, one owner: the unique index on (provider, subject) arbitrates
 *     a first attach; `connectIdentity`'s conditional update arbitrates a
 *     reconnect of a disconnected row. Neither is a check followed by a write.
 *   - A disconnected identity is never reattached by email: resolution step 2.
 *   - `users.google_linked` / `apple_linked` are true exactly while the account
 *     has a connected identity of that provider or is unconverted for it (a flag
 *     with no connected row). Every writer here keeps that in the same
 *     transaction, so the flag readers (password-login guidance, deletion's
 *     re-authentication, Profile) read one derived list.
 */
import crypto from "crypto";
import { db, usersTable, userSignInIdentitiesTable } from "@workspace/db";
import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { FRESH_SIGN_IN_MS, revokeUserSessions, type DbTransaction, type SessionData } from "./auth";

export type OAuthProvider = "google" | "apple";

type UserRow = typeof usersTable.$inferSelect;
type Executor = DbTransaction | typeof db;

export function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

export function randomToken(): string {
  return crypto.randomBytes(32).toString("hex");
}

/** Google sends a boolean; Apple sends the string "true". Anything else is unverified. */
export function providerEmailVerified(claims: Record<string, unknown>): boolean {
  const v = claims.email_verified;
  return v === true || v === "true";
}

export function normalizedEmail(claims: Record<string, unknown>): string | null {
  const email = typeof claims.email === "string" ? claims.email.toLowerCase().trim() : "";
  return email || null;
}

function flagColumn(provider: OAuthProvider) {
  return provider === "google" ? "googleLinked" : "appleLinked";
}

/** Sets the provider's flag from the rows: connected identity → true; the caller decides the legacy case. */
async function setFlag(tx: Executor, userId: string, provider: OAuthProvider, value: boolean): Promise<void> {
  await tx.update(usersTable).set({ [flagColumn(provider)]: value, updatedAt: new Date() }).where(eq(usersTable.id, userId));
}

async function connectedCount(tx: Executor, userId: string, provider: OAuthProvider): Promise<number> {
  const [row] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(userSignInIdentitiesTable)
    .where(and(
      eq(userSignInIdentitiesTable.userId, userId),
      eq(userSignInIdentitiesTable.provider, provider),
      isNull(userSignInIdentitiesTable.disconnectedAt),
    ));
  return row?.n ?? 0;
}

export type ConnectOutcome = "connected" | "already_connected" | "connected_elsewhere";

/**
 * The one ownership transition, shared by every connection: the S7 first attach
 * at sign-in, Profile's Connect and Confirm, and a pending identity's
 * completion. A first attach is an insert the unique index arbitrates; a
 * reconnect of a disconnected row is an update that applies only while the row
 * is still disconnected. A loser sees the new owner and changes nothing.
 */
export async function connectIdentity(
  tx: DbTransaction,
  userId: string,
  provider: OAuthProvider,
  subject: string,
  email: string | null,
): Promise<ConnectOutcome> {
  const now = new Date();
  const inserted = await tx
    .insert(userSignInIdentitiesTable)
    .values({ userId, provider, subject, email, connectedAt: now, lastSignInAt: now })
    .onConflictDoNothing()
    .returning({ id: userSignInIdentitiesTable.id });
  if (inserted.length === 0) {
    const reconnected = await tx
      .update(userSignInIdentitiesTable)
      .set({ userId, email, connectedAt: now, disconnectedAt: null, lastSignInAt: now })
      .where(and(
        eq(userSignInIdentitiesTable.provider, provider),
        eq(userSignInIdentitiesTable.subject, subject),
        isNotNull(userSignInIdentitiesTable.disconnectedAt),
      ))
      .returning({ id: userSignInIdentitiesTable.id });
    if (reconnected.length === 0) {
      const [owner] = await tx
        .select({ userId: userSignInIdentitiesTable.userId })
        .from(userSignInIdentitiesTable)
        .where(and(eq(userSignInIdentitiesTable.provider, provider), eq(userSignInIdentitiesTable.subject, subject)))
        .limit(1);
      return owner?.userId === userId ? "already_connected" : "connected_elsewhere";
    }
  }
  await setFlag(tx, userId, provider, true);
  return "connected";
}

/**
 * Issue #1714: an account whose address was never verified was set up by
 * someone who never proved they own it, and anyone can sign up with any
 * address. When the address's owner proves it by another route than the
 * holder's own, every way in that holder made ends in the caller's transaction:
 * the password, each connected identity but the one the owner proved with
 * (marked disconnected, so the S7 email rule never reattaches it), the other
 * providers' flags, and every session. The owner then holds the only way in.
 */
export async function endUnprovenWaysIn(
  tx: DbTransaction,
  userId: string,
  proven?: { provider: OAuthProvider; subject: string },
): Promise<UserRow[]> {
  const now = new Date();
  const ours = and(eq(userSignInIdentitiesTable.userId, userId), isNull(userSignInIdentitiesTable.disconnectedAt));
  await tx.update(userSignInIdentitiesTable)
    .set({ disconnectedAt: now })
    .where(proven
      ? and(ours, sql`not (${userSignInIdentitiesTable.provider} = ${proven.provider} and ${userSignInIdentitiesTable.subject} is not distinct from ${proven.subject})`)
      : ours);
  await revokeUserSessions(tx, userId);
  return tx.update(usersTable)
    .set({
      passwordHash: null,
      googleLinked: proven?.provider === "google",
      appleLinked: proven?.provider === "apple",
      updatedAt: now,
    })
    .where(eq(usersTable.id, userId))
    .returning();
}

/**
 * Whether this provider identity is still connected to this account: the
 * provider door's re-check under the account's row lock, between resolution
 * and its session (Issue #1714). An identity disconnected in between, by an
 * unproven sign-up's clean-up or by Profile, signs nobody in.
 */
export async function identityStillConnected(tx: Executor, userId: string, provider: OAuthProvider, subject: string): Promise<boolean> {
  const [row] = await tx
    .select({ id: userSignInIdentitiesTable.id })
    .from(userSignInIdentitiesTable)
    .where(and(
      eq(userSignInIdentitiesTable.userId, userId),
      eq(userSignInIdentitiesTable.provider, provider),
      eq(userSignInIdentitiesTable.subject, subject),
      isNull(userSignInIdentitiesTable.disconnectedAt),
    ))
    .limit(1);
  return !!row;
}

/** An identity row, as resolution reads it. */
interface IdentityRow {
  id: number;
  userId: string;
  disconnectedAt: Date | null;
}

async function identityBySubject(tx: Executor, provider: OAuthProvider, subject: string): Promise<IdentityRow | null> {
  const [row] = await tx
    .select({ id: userSignInIdentitiesTable.id, userId: userSignInIdentitiesTable.userId, disconnectedAt: userSignInIdentitiesTable.disconnectedAt })
    .from(userSignInIdentitiesTable)
    .where(and(eq(userSignInIdentitiesTable.provider, provider), eq(userSignInIdentitiesTable.subject, subject)))
    .limit(1);
  return row ?? null;
}

async function legacyDisconnected(tx: Executor, userId: string, provider: OAuthProvider): Promise<boolean> {
  const [row] = await tx
    .select({ id: userSignInIdentitiesTable.id })
    .from(userSignInIdentitiesTable)
    .where(and(
      eq(userSignInIdentitiesTable.userId, userId),
      eq(userSignInIdentitiesTable.provider, provider),
      isNull(userSignInIdentitiesTable.subject),
    ))
    .limit(1);
  return !!row;
}

export type Resolution =
  | { kind: "account"; user: UserRow }
  | { kind: "unrecognised" }
  /** S20: an unseen identity claimed an existing account's email without the provider vouching for it. Nothing was written. */
  | { kind: "unverified_email" };

const UNRECOGNISED = { kind: "unrecognised" } as const;

export interface ProviderClaims {
  provider: OAuthProvider;
  subject: string;
  email: string | null;
  emailVerified: boolean;
  firstName: string | null;
  lastName: string | null;
}

/**
 * Resolves a validated provider sign-in to an account, in the plan's order, and
 * records what an ordinary sign-in records (a first attach, the last sign-in,
 * names the account lacks, the account's own address verified). Recording here
 * is part of signing in, not an action: it applies sign-in's refusals and not
 * the eligible-actor gate or read-only mode. Suspension is refused by the
 * caller's `createSignInSession`, under the share lock; an unverified claim
 * matching an existing account by email is answered `unverified_email` (S20).
 *
 *   1. A connected identity names its account, whatever the email, verified or not (C6).
 *   2. A disconnected identity is never reattached by email: unrecognised.
 *   3. An unseen identity whose email matches an account attaches to it when the
 *      claim is verified (S7), unless that account disconnected this provider
 *      while it was unconverted; an unverified claim is refused (S20). When
 *      that account's address was never verified, every other way in its
 *      holder made ends with the attach (`endUnprovenWaysIn`, Issue #1714).
 *   4. Anything else is unrecognised: the caller creates nothing.
 */
export async function resolveProviderSignIn(claims: ProviderClaims): Promise<Resolution> {
  const { provider, subject, email, emailVerified } = claims;
  return db.transaction(async (tx) => {
    const identity = await identityBySubject(tx, provider, subject);
    let user: UserRow | undefined;
    if (identity && !identity.disconnectedAt) {
      [user] = await tx.select().from(usersTable).where(eq(usersTable.id, identity.userId)).limit(1);
      if (!user) return UNRECOGNISED;
      await tx.update(userSignInIdentitiesTable)
        .set({ lastSignInAt: new Date(), ...(email ? { email } : {}) })
        .where(eq(userSignInIdentitiesTable.id, identity.id));
    } else if (identity) {
      return UNRECOGNISED;
    } else {
      if (!email) return UNRECOGNISED;
      // Locked, so the address cannot become verified between the read and
      // the decision below (the verification link takes the same row lock).
      [user] = await tx.select().from(usersTable).where(eq(usersTable.email, email)).limit(1).for("update");
      if (!user) return UNRECOGNISED;
      if (!emailVerified) return { kind: "unverified_email" };
      if (await legacyDisconnected(tx, user.id, provider)) return UNRECOGNISED;
      // A suspended account changes nothing at sign-in: not even its first attach.
      if (user.suspendedAt) return { kind: "account", user };
      const outcome = await connectIdentity(tx, user.id, provider, subject, email);
      // The address's owner proves it here for the first time: whoever set the
      // account up never did, so nothing they made survives (Issue #1714).
      if (outcome !== "connected_elsewhere" && !user.emailVerifiedAt) {
        [user] = await endUnprovenWaysIn(tx, user.id, { provider, subject });
      }
      if (outcome === "connected_elsewhere") {
        // Attached to another account between our read and the insert: that
        // account owns it now, and this sign-in reaches it (step 1).
        const owner = await identityBySubject(tx, provider, subject);
        if (!owner || owner.disconnectedAt) return UNRECOGNISED;
        [user] = await tx.select().from(usersTable).where(eq(usersTable.id, owner.userId)).limit(1);
        if (!user) return UNRECOGNISED;
      }
    }

    // What an ordinary sign-in fills in, as before: names the account lacks, and
    // the account's own address when the provider vouches for that address.
    // A verified claim for a different address never verifies the account (C6).
    const updates: Partial<UserRow> = {};
    if (!user.firstName && claims.firstName) updates.firstName = claims.firstName;
    if (!user.lastName && claims.lastName) updates.lastName = claims.lastName;
    if (emailVerified && email && user.email === email && !user.emailVerifiedAt) updates.emailVerifiedAt = new Date();
    if (Object.keys(updates).length > 0 && !user.suspendedAt) {
      [user] = await tx.update(usersTable).set({ ...updates, updatedAt: new Date() }).where(eq(usersTable.id, user.id)).returning();
    }
    return { kind: "account", user };
  });
}

/** One connected identity, as Profile lists it. */
export interface ConnectedIdentity {
  id: number;
  provider: OAuthProvider;
  email: string | null;
}

export interface SignInMethods {
  hasPassword: boolean;
  identities: ConnectedIdentity[];
  /** Providers linked before identities were recorded, not yet converted: Profile's "Confirm". */
  unconfirmedProviders: OAuthProvider[];
}

/** The account's ways in: its password, each connected identity, and each unconverted legacy provider. */
export async function signInMethodsOf(userId: string, tx: Executor = db): Promise<SignInMethods | null> {
  const [user] = await tx
    .select({ passwordHash: usersTable.passwordHash, googleLinked: usersTable.googleLinked, appleLinked: usersTable.appleLinked })
    .from(usersTable)
    .where(eq(usersTable.id, userId))
    .limit(1);
  if (!user) return null;
  const rows = await tx
    .select({ id: userSignInIdentitiesTable.id, provider: userSignInIdentitiesTable.provider, email: userSignInIdentitiesTable.email })
    .from(userSignInIdentitiesTable)
    .where(and(eq(userSignInIdentitiesTable.userId, userId), isNull(userSignInIdentitiesTable.disconnectedAt)))
    .orderBy(userSignInIdentitiesTable.id);
  const identities = rows.map((r) => ({ id: r.id, provider: r.provider as OAuthProvider, email: r.email }));
  const unconfirmedProviders: OAuthProvider[] = [];
  if (user.googleLinked && !identities.some((i) => i.provider === "google")) unconfirmedProviders.push("google");
  if (user.appleLinked && !identities.some((i) => i.provider === "apple")) unconfirmedProviders.push("apple");
  return { hasPassword: !!user.passwordHash, identities, unconfirmedProviders };
}

function waysIn(m: SignInMethods): number {
  return (m.hasPassword ? 1 : 0) + m.identities.length + m.unconfirmedProviders.length;
}

export type DisconnectOutcome =
  | { ok: true }
  | { ok: false; status: number; error: string; code: string };

/**
 * Disconnects one identity (by id), or an unconverted legacy provider (by
 * provider), keeping at least one way in. Decided and written in one
 * transaction holding the account's row FOR UPDATE, so two concurrent
 * disconnects cannot each count the other's method and leave none (C2). A
 * disconnected identity is marked, not deleted, so the email rule never
 * reattaches it; a legacy provider leaves a subject-less marker for the same reason.
 */
export async function disconnectSignInMethod(
  userId: string,
  target: { identityId?: number; provider?: OAuthProvider },
): Promise<DisconnectOutcome> {
  return db.transaction(async (tx) => {
    const [locked] = await tx.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.id, userId)).for("update");
    if (!locked) return { ok: false, status: 404, error: "User not found", code: "NOT_FOUND" };
    const methods = await signInMethodsOf(userId, tx);
    if (!methods) return { ok: false, status: 404, error: "User not found", code: "NOT_FOUND" };

    let identity: ConnectedIdentity | undefined;
    let legacy: OAuthProvider | undefined;
    if (target.identityId != null) {
      identity = methods.identities.find((i) => i.id === target.identityId);
    } else if (target.provider) {
      if (methods.unconfirmedProviders.includes(target.provider)) legacy = target.provider;
      else {
        // An older client names the provider: unambiguous only with one identity of it.
        const ofProvider = methods.identities.filter((i) => i.provider === target.provider);
        if (ofProvider.length > 1) return { ok: false, status: 400, error: "Choose which account to disconnect.", code: "IDENTITY_REQUIRED" };
        identity = ofProvider[0];
      }
    }
    if (!identity && !legacy) return { ok: false, status: 400, error: "No linked social account to remove", code: "NOT_CONNECTED" };

    if (waysIn(methods) <= 1) {
      return {
        ok: false,
        status: 400,
        error: "You must set a password or connect another sign-in method before disconnecting your only one.",
        code: "LAST_WAY_IN",
      };
    }

    const now = new Date();
    if (identity) {
      await tx.update(userSignInIdentitiesTable).set({ disconnectedAt: now }).where(eq(userSignInIdentitiesTable.id, identity.id));
      if ((await connectedCount(tx, userId, identity.provider)) === 0) await setFlag(tx, userId, identity.provider, false);
    } else if (legacy) {
      await tx.insert(userSignInIdentitiesTable).values({ userId, provider: legacy, subject: null, email: null, connectedAt: now, disconnectedAt: now });
      await setFlag(tx, userId, legacy, false);
    }
    return { ok: true };
  });
}

/**
 * The proof a connection needs (the agreed standard, the same as deletion's):
 * an account with a password needs a password confirmation on this session
 * within the window, which a password sign-in made within the window is; only
 * an account without a password may rely on its session's recent sign-in.
 */
export function hasConnectProof(session: SessionData | null | undefined, hasPassword: boolean, now: number = Date.now()): boolean {
  if (!session) return false;
  const fresh = (t: number | undefined) => typeof t === "number" && now - t <= FRESH_SIGN_IN_MS;
  if (hasPassword) {
    return fresh(session.passwordConfirmedAt) || (session.signInMethod === "password" && fresh(session.signedInAt));
  }
  return fresh(session.signedInAt);
}

export type ProvenConnectOutcome = ConnectOutcome | "suspended" | "reauth_required" | "user_not_found";

/**
 * Every explicit connection's write (Profile's Connect and Confirm at the
 * callback, and "Sign in and connect it"): under the account's row lock, the
 * account exists and is not suspended, the session still holds the proof, and
 * then the one ownership transition. The eligible-actor and read-only checks
 * are the callers' (the gate's middleware, or the link callback, which the
 * middleware lets through).
 */
export async function connectUnderProof(
  tx: DbTransaction,
  userId: string,
  session: SessionData | null | undefined,
  identity: { provider: OAuthProvider; subject: string; email: string | null },
): Promise<ProvenConnectOutcome> {
  const [target] = await tx
    .select({ suspendedAt: usersTable.suspendedAt, passwordHash: usersTable.passwordHash })
    .from(usersTable)
    .where(eq(usersTable.id, userId))
    .for("update");
  if (!target) return "user_not_found";
  if (target.suspendedAt) return "suspended";
  if (!hasConnectProof(session, !!target.passwordHash)) return "reauth_required";
  return connectIdentity(tx, userId, identity.provider, identity.subject, identity.email);
}
