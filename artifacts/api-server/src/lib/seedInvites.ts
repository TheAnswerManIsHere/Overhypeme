/**
 * @purpose Seed invites (launch Phase 13, increment 4; plan docs/plans/PLAN_PHASE13_ADMIN_CONSOLE.md): an admin sends one emailed, single-use invite per address (Q8: 1); following the link records it opened and keeps its token in an HTTP-only cookie; the account creation that follows consumes it once, inside the same transaction as the account (Q11: 1, whoever holds the link); resend replaces the token, revoke ends it, and the retention-windows job expires stale invites and clears addresses.
 * @subsystem accounts-auth
 *
 * Since launch Phase 18 a sign-up without a working invite is refused:
 * `admitBySeedInvite` throws `InviteRequiredError` inside the account's
 * transaction, so the account rolls back with it and nothing is kept. An
 * account registered before the gate is let in by an admin's admission
 * (`admitExistingAccount`, issue #1828), never by a link.
 */
import { and, desc, eq, inArray, isNotNull, isNull, lt, lte, or, sql } from "drizzle-orm";
import { db, usersTable } from "@workspace/db";
import { pendingReviewsTable, seedInvitesTable, LIVE_SEED_INVITE_STATUSES, type SeedInviteStatus } from "@workspace/db/schema";
import { SEED_INVITE_ADDRESS_RETENTION_DAYS } from "@workspace/db/retention-schedule";
import type { DbTransaction } from "./auth";
import { buildSeedInviteEmail, sendEmail } from "./email";
import { inviteBlockUrl } from "./emailLinks";
import { newToken, normalizeAddress, suppressionBlock } from "./emailChoices";
import { randomToken, sha256Hex } from "./signInIdentities";
import { getSiteBaseUrl } from "./siteUrl";
import { isEmailShape } from "./validators/emailShape";
import { logger } from "./logger";
import { INVITE_ONLY_MESSAGE, INVITE_REQUIRED_CODE, invitedExpr } from "./seedParticipation";
import { userLeaving } from "./contentVisibility";
import { isRealAdminRow } from "./adminIdentity";
import { recordMemberAction } from "./memberAudit";
import { sanitizeAndValidatePersonalName } from "./validators/personalName";
import { withoutStatementText } from "./safeDbError";

type Executor = DbTransaction | typeof db;

/** An invite's link works for this long after its latest send. */
const SEED_INVITE_EXPIRY_DAYS = 30;
/** The most people one send takes (plan: "up to 50 at a time"); the Invites screen's parser holds the same bound. */
export { INVITEE_BATCH_MAX as SEED_INVITE_BATCH_MAX } from "@workspace/api-zod";
/** The HTTP-only cookie that carries a followed invite's token to the sign-up that consumes it. */
export const INVITE_COOKIE = "oh_invite";
/** Where an invite's link lands; the token rides in the fragment, so it is never in a request line, a Referer or a page view. */
const INVITE_PAGE_PATH = "/invite";

const DAY_MS = 24 * 60 * 60 * 1000;
const EXPIRY_MS = SEED_INVITE_EXPIRY_DAYS * DAY_MS;
const TOKEN_SHAPE = /^[0-9a-f]{64}$/;
/** The longest address an invite or an admission takes (the address column's width). */
export const ADDRESS_MAX = 320;

export function inviteUrl(token: string): string {
  return `${new URL(getSiteBaseUrl()).origin}${INVITE_PAGE_PATH}#t=${token}`;
}


type SendOutcome = "sent" | "already_member" | "already_invited" | "invalid" | "invalid_name" | "blocked";

/** One person an admin invites (#1600): names required on every send. */
export interface InviteeInput {
  firstName?: unknown;
  lastName?: unknown;
  email: string;
}

type ValidNames = { ok: true; firstName: string; lastName: string } | { ok: false; error: string };

/** Both names under the shared name rule, normalized as sign-up would store them, or the first refusal. */
async function validNames(firstName: unknown, lastName: unknown): Promise<ValidNames> {
  if (typeof firstName !== "string" || firstName.trim() === "") return { ok: false, error: "A first name is required." };
  if (typeof lastName !== "string" || lastName.trim() === "") return { ok: false, error: "A last name is required." };
  const first = await sanitizeAndValidatePersonalName(firstName);
  if (!first.ok) return { ok: false, error: `First name: ${first.error}` };
  const last = await sanitizeAndValidatePersonalName(lastName);
  if (!last.ok) return { ok: false, error: `Last name: ${last.error}` };
  return { ok: true, firstName: first.value, lastName: last.value };
}

/**
 * A send or resend runs one transaction over the invite's row (its names) and
 * the queued email (its link): a failure of either must not carry them into a
 * log or error monitoring (plan §6), so a database error leaves here without
 * its statement text.
 */
async function inviteTransaction<T>(stage: "send" | "resend", work: (tx: DbTransaction) => Promise<T>): Promise<T> {
  try {
    return await db.transaction(work);
  } catch (err) {
    throw withoutStatementText(`seed invite ${stage}`, err);
  }
}

export interface SendResult {
  address: string;
  outcome: SendOutcome;
  inviteId?: number;
  /** For `invalid_name`: what the name rule refused, safe to show the admin. */
  error?: string;
}

/** A live invite whose time ran out reads as expired from then on; this makes the row say so too. */
async function expireStale(tx: Executor, where?: ReturnType<typeof eq>): Promise<number> {
  const rows = await tx
    .update(seedInvitesTable)
    .set({ status: "expired" })
    .where(and(inArray(seedInvitesTable.status, [...LIVE_SEED_INVITE_STATUSES]), lte(seedInvitesTable.expiresAt, new Date()), where))
    .returning({ id: seedInvitesTable.id });
  return rows.length;
}

/** One send per address at a time, so two admins (or one pasted list naming it twice) cannot both pass the checks. */
async function lockAddress(tx: Executor, email: string): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`seed_invite:${email}`}))`);
}

/** The live invite to an address, if one is held. */
async function liveInviteFor(tx: Executor, email: string): Promise<{ id: number } | undefined> {
  const [live] = await tx
    .select({ id: seedInvitesTable.id })
    .from(seedInvitesTable)
    .where(and(eq(seedInvitesTable.email, email), inArray(seedInvitesTable.status, [...LIVE_SEED_INVITE_STATUSES])))
    .limit(1);
  return live;
}

/** A new link: its token, and the fields a send or a resend writes. */
function freshSend(adminId: string) {
  const token = randomToken();
  const sentAt = new Date();
  return { token, fields: { tokenHash: sha256Hex(token), status: "sent" as const, sentAt, expiresAt: new Date(sentAt.getTime() + EXPIRY_MS), sentBy: adminId } };
}

async function hasAccount(tx: Executor, email: string): Promise<boolean> {
  const [row] = await tx.select({ id: usersTable.id }).from(usersTable).where(sql`lower(${usersTable.email}) = ${email}`).limit(1);
  return !!row;
}

/**
 * The new token's link goes out in the same transaction that stores its hash,
 * so a failed queue leaves no invite and no email. Its "Don't send me these"
 * link carries the invite's own block credential, never the shared per-address
 * one, so no copy of the address outlives the invite's retention.
 */
async function queueInviteEmail(tx: DbTransaction, email: string, firstName: string, token: string, blockToken: string): Promise<void> {
  const blockUrl = inviteBlockUrl(getSiteBaseUrl(), blockToken);
  await sendEmail(
    { to: email, kind: "seed_invite", ...buildSeedInviteEmail(firstName, inviteUrl(token), SEED_INVITE_EXPIRY_DAYS, blockUrl) },
    tx,
    { insertUnderTestKey: false },
  );
}

/** Send one invite. Each person is their own transaction, so one person's failure leaves the rest of a list sent. */
export async function sendSeedInvite(adminId: string, invitee: InviteeInput): Promise<SendResult> {
  const rawAddress = invitee.email;
  const email = normalizeAddress(rawAddress);
  if (email.length > ADDRESS_MAX || !isEmailShape(email)) return { address: rawAddress, outcome: "invalid" };
  const names = await validNames(invitee.firstName, invitee.lastName);
  if (!names.ok) return { address: email, outcome: "invalid_name", error: names.error };
  return inviteTransaction("send", async (tx): Promise<SendResult> => {
    await lockAddress(tx, email);
    await expireStale(tx, eq(seedInvitesTable.email, email));
    if (await hasAccount(tx, email)) return { address: email, outcome: "already_member" };
    const live = await liveInviteFor(tx, email);
    if (live) return { address: email, outcome: "already_invited", inviteId: live.id };
    if (await suppressionBlock(tx, "invite", email)) return { address: email, outcome: "blocked" };
    const { token, fields } = freshSend(adminId);
    const [row] = await tx
      .insert(seedInvitesTable)
      .values({ email, firstName: names.firstName, lastName: names.lastName, blockToken: newToken(), ...fields })
      .returning({ id: seedInvitesTable.id, blockToken: seedInvitesTable.blockToken });
    await queueInviteEmail(tx, email, names.firstName, token, row!.blockToken);
    return { address: email, outcome: "sent", inviteId: row!.id };
  });
}

export type InviteActionResult =
  | { ok: true }
  | { ok: false; status: 400 | 404 | 409; code: string; error: string };

const NOT_FOUND = { ok: false, status: 404, code: "INVITE_NOT_FOUND", error: "That invite no longer exists." } as const;
const conflict = (code: string, error: string) => ({ ok: false, status: 409, code, error }) as const;
const JOINED = conflict("INVITE_JOINED", "This invite was already used to join.");

/**
 * Resend: a new token (the old link stops working at once), a new 30 days,
 * and the invite back to "sent". A joined or revoked invite cannot be resent;
 * an expired one can, while its address is kept and nobody else holds a live
 * invite or an account for it. Every invite email greets by name (#1600): an
 * invite sent before names existed is resent only with both names given,
 * which are then stored on it; names given for a named invite replace its own.
 */
export async function resendSeedInvite(
  adminId: string,
  id: number,
  givenNames?: { firstName?: unknown; lastName?: unknown },
): Promise<InviteActionResult> {
  let names: { firstName: string; lastName: string } | null = null;
  if (givenNames && (givenNames.firstName !== undefined || givenNames.lastName !== undefined)) {
    const checked = await validNames(givenNames.firstName, givenNames.lastName);
    if (!checked.ok) return { ok: false, status: 400, code: "INVALID_NAME", error: checked.error };
    names = { firstName: checked.firstName, lastName: checked.lastName };
  }
  return inviteTransaction("resend", async (tx): Promise<InviteActionResult> => {
    const [peek] = await tx.select({ email: seedInvitesTable.email }).from(seedInvitesTable).where(eq(seedInvitesTable.id, id));
    if (!peek) return NOT_FOUND;
    if (peek.email) await lockAddress(tx, peek.email);
    await expireStale(tx, eq(seedInvitesTable.id, id));
    const [row] = await tx.select().from(seedInvitesTable).where(eq(seedInvitesTable.id, id)).for("update");
    if (!row) return NOT_FOUND;
    if (row.status === "joined") return JOINED;
    if (row.status === "revoked") return conflict("INVITE_REVOKED", "This invite was revoked. Send a new one instead.");
    if (!row.email) return conflict("INVITE_ADDRESS_GONE", "This invite's address has been deleted. Send a new one instead.");
    const email = row.email;
    if (await hasAccount(tx, email)) return conflict("ALREADY_MEMBER", "This address already has an account.");
    if (row.status === "expired" && (await liveInviteFor(tx, email))) {
      return conflict("ALREADY_INVITED", "A newer invite to this address is still open.");
    }
    if (await suppressionBlock(tx, "invite", email)) return conflict("ADDRESS_BLOCKED", "This address asked not to receive invites.");
    const firstName = names?.firstName ?? row.firstName;
    const lastName = names?.lastName ?? row.lastName;
    if (!firstName || !lastName) {
      return conflict("NAMES_REQUIRED", "This invite was sent before invites had names. Give the person's first and last name to resend it.");
    }
    const { token, fields } = freshSend(adminId);
    await tx
      .update(seedInvitesTable)
      .set({ ...fields, firstName, lastName, openedAt: null })
      .where(eq(seedInvitesTable.id, id));
    await queueInviteEmail(tx, email, firstName, token, row.blockToken);
    return { ok: true };
  });
}

/** Revoke: the link stops working at once and explains itself when followed. A joined invite stays joined. */
export async function revokeSeedInvite(adminId: string, id: number): Promise<InviteActionResult> {
  const [row] = await db
    .update(seedInvitesTable)
    .set({ status: "revoked", revokedAt: new Date(), revokedBy: adminId })
    .where(and(eq(seedInvitesTable.id, id), inArray(seedInvitesTable.status, ["sent", "opened", "expired"])))
    .returning({ id: seedInvitesTable.id });
  if (row) return { ok: true };
  const [existing] = await db.select({ status: seedInvitesTable.status }).from(seedInvitesTable).where(eq(seedInvitesTable.id, id));
  if (!existing) return NOT_FOUND;
  if (existing.status === "joined") return JOINED;
  return { ok: true }; // already revoked: the state asked for holds
}

export type AdmitOutcome = "admitted" | "invalid" | "no_account" | "ambiguous" | "admin" | "already_in" | "leaving";

export interface AdmitResult {
  address: string;
  outcome: AdmitOutcome;
  inviteId?: number;
}

/**
 * Admit an account registered before the invite gate (issue #1828; plan
 * docs/plans/PLAN_SEED_ADMIT_EXISTING.md): one joined invite naming the
 * account, the row a real invited sign-up leaves, and one History row saying
 * it was an admission, in one transaction. Nothing is emailed, and the row's
 * token is random, never returned, and unusable (a joined invite is never
 * opened or consumed).
 *
 * The account is found and locked in one statement, then its standing is
 * re-read in a fresh statement: under READ COMMITTED a statement that waited
 * on the lock may have started before the change it waited for committed (an
 * email change, a deletion acceptance, another admission), and a later one
 * sees it. Whether it is already in is `invitedExpr` for the account, never
 * "is there an invite to this address". FOR NO KEY UPDATE, the rule for rows
 * others refer to (lib/reviewLocks.ts): it serialises two admissions, an
 * email change and the deletion engine's FOR UPDATE, and does not block a
 * foreign-key insert naming the account.
 */
export async function admitExistingAccount(adminId: string, rawAddress: string): Promise<AdmitResult> {
  const email = normalizeAddress(rawAddress);
  if (email.length > ADDRESS_MAX || !isEmailShape(email)) return { address: rawAddress, outcome: "invalid" };
  return db.transaction(async (tx): Promise<AdmitResult> => {
    const matches = await tx
      .select({ id: usersTable.id })
      .from(usersTable)
      .where(sql`lower(${usersTable.email}) = ${email}`)
      .limit(2)
      .for("no key update");
    if (matches.length === 0) return { address: email, outcome: "no_account" };
    if (matches.length > 1) {
      logger.warn({ adminId }, "[invites] admit: an address matches more than one account");
      return { address: email, outcome: "ambiguous" };
    }
    const userId = matches[0]!.id;
    const [now] = await tx
      .select({
        stillMatches: sql<boolean>`lower(${usersTable.email}) IS NOT DISTINCT FROM ${email}`,
        isAdmin: usersTable.isAdmin,
        leaving: userLeaving(),
        invited: invitedExpr(),
      })
      .from(usersTable)
      .where(eq(usersTable.id, userId));
    if (!now || !now.stillMatches) return { address: email, outcome: "no_account" };
    if (isRealAdminRow(now)) return { address: email, outcome: "admin" };
    if (now.leaving) return { address: email, outcome: "leaving" };
    if (now.invited) return { address: email, outcome: "already_in" };
    const at = new Date();
    const [row] = await tx
      .insert(seedInvitesTable)
      .values({
        email,
        tokenHash: sha256Hex(randomToken()),
        status: "joined",
        sentAt: at,
        joinedAt: at,
        expiresAt: at,
        joinedUserId: userId,
        sentBy: adminId,
        blockToken: newToken(),
      })
      .returning({ id: seedInvitesTable.id });
    await recordMemberAction(tx, { memberId: userId, actorId: adminId, action: "member_admitted", detail: { inviteId: row!.id } });
    return { address: email, outcome: "admitted", inviteId: row!.id };
  });
}

/** What a followed link shows. Never the invited address: only Create account's own read does (#1600, Q2: 1). */
type InviteLinkState = "valid" | "used" | "revoked" | "expired" | "unknown";

/**
 * The one evaluation of what a token is worth, shared by the landing page's
 * open, the held check and Create account's read: unknown, used, revoked or
 * expired, or valid with its row.
 */
async function inviteByToken(rawToken: unknown) {
  if (typeof rawToken !== "string" || !TOKEN_SHAPE.test(rawToken)) return { state: "unknown" as const, row: null };
  const [row] = await db
    .select({
      id: seedInvitesTable.id,
      status: seedInvitesTable.status,
      expiresAt: seedInvitesTable.expiresAt,
      email: seedInvitesTable.email,
      firstName: seedInvitesTable.firstName,
      lastName: seedInvitesTable.lastName,
    })
    .from(seedInvitesTable)
    .where(eq(seedInvitesTable.tokenHash, sha256Hex(rawToken)))
    .limit(1);
  const state: InviteLinkState = !row ? "unknown"
    : row.status === "joined" ? "used"
    : row.status === "revoked" ? "revoked"
    : row.status === "expired" || row.expiresAt.getTime() <= Date.now() ? "expired"
    : "valid";
  return { state, row: row ?? null };
}

/** What Create account fills in from a working invite: the names the admin gave (null when it had none) and the invited address. */
export interface InviteRegistration {
  held: boolean;
  invitee?: { firstName: string | null; lastName: string | null; email: string | null };
}

/**
 * Create account's one invite read (#1600): whether this browser's invite
 * works, and for a working one what the admin entered for it, so the form
 * opens filled in. Read-only (records no open). Admission is still decided
 * at sign-up, by `admitBySeedInvite`, never from this.
 */
export async function inviteForRegistration(rawToken: unknown): Promise<InviteRegistration> {
  const { state, row } = await inviteByToken(rawToken);
  if (state !== "valid" || !row) return { held: false };
  return { held: true, invitee: { firstName: row.firstName, lastName: row.lastName, email: row.email } };
}

/**
 * Following the link: records the first open since the latest send, and
 * nothing else. It never consumes the invite, so a mail scanner or a link
 * preview cannot use it up.
 */
export async function openSeedInvite(rawToken: unknown, opts: { record: boolean }): Promise<InviteLinkState> {
  const { state, row } = await inviteByToken(rawToken);
  if (state !== "valid" || !row) return state;
  if (opts.record && row.status === "sent") {
    await db
      .update(seedInvitesTable)
      .set({ status: "opened", openedAt: new Date() })
      .where(and(eq(seedInvitesTable.id, row.id), eq(seedInvitesTable.status, "sent")));
  }
  return "valid";
}

export type ConsumeResult = "consumed" | "none" | "invalid";

/**
 * Consume the invite a new account was made with: called by every journey
 * that creates an account (password sign-up and the Google and Apple path),
 * inside the account's own transaction, so a sign-up that fails leaves the
 * invite usable and an invite is never consumed without an account. The
 * UPDATE is the whole check, so two sign-ups racing on one token cannot both
 * consume it. `none` means no token was carried; `invalid` a token that is
 * unknown, used, revoked or expired. A sign-up goes through
 * `admitBySeedInvite`, which refuses both.
 */
export async function consumeSeedInvite(tx: DbTransaction, rawToken: unknown, userId: string): Promise<ConsumeResult> {
  if (rawToken == null || rawToken === "") return "none";
  if (typeof rawToken !== "string" || !TOKEN_SHAPE.test(rawToken)) return "invalid";
  const [row] = await tx
    .update(seedInvitesTable)
    .set({ status: "joined", joinedAt: sql`now()`, joinedUserId: userId })
    .where(and(
      eq(seedInvitesTable.tokenHash, sha256Hex(rawToken)),
      inArray(seedInvitesTable.status, [...LIVE_SEED_INVITE_STATUSES]),
      sql`${seedInvitesTable.expiresAt} > now()`,
    ))
    .returning({ id: seedInvitesTable.id });
  const result: ConsumeResult = row ? "consumed" : "invalid";
  logger.info({ userId, inviteId: row?.id ?? null, result }, "[invites] sign-up carried an invite");
  return result;
}

/** A sign-up carried no working invite (launch Phase 18): thrown inside the account's transaction so it rolls back. */
export class InviteRequiredError extends Error {
  constructor() {
    super("A sign-up needs a working invite");
    this.name = "InviteRequiredError";
  }
}

/**
 * The admission decision every account-creating journey makes, inside the
 * account's own transaction: the invite this browser followed is consumed for
 * the new account, or the sign-up is refused. Throwing aborts the
 * transaction, so the account, its session and the invite's state roll back
 * together, and the invite stays usable.
 */
export async function admitBySeedInvite(tx: DbTransaction, rawToken: unknown, userId: string): Promise<void> {
  if ((await consumeSeedInvite(tx, rawToken, userId)) !== "consumed") throw new InviteRequiredError();
}

/** Answers a sign-up refused for want of an invite, and says whether it did: the route returns when it did. */
export function respondToInviteRefusal(err: unknown, res: Pick<import("express").Response, "status">): boolean {
  if (!(err instanceof InviteRequiredError)) return false;
  res.status(403).json({ error: INVITE_ONLY_MESSAGE, code: INVITE_REQUIRED_CODE });
  return true;
}

interface InviteListRow {
  id: number;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  status: SeedInviteStatus;
  sentAt: string;
  openedAt: string | null;
  joinedAt: string | null;
  joinedEmail: string | null;
  joinedAccountDeleted: boolean;
  revokedAt: string | null;
  expiresAt: string;
}

/** The Invites screen's list, newest send first, with the joined account's address beside the invited one (a forwarded invite shows). */
export async function listSeedInvites(limit = 1000): Promise<InviteListRow[]> {
  const now = Date.now();
  const rows = await db
    .select({ invite: seedInvitesTable, joinedEmail: usersTable.email })
    .from(seedInvitesTable)
    .leftJoin(usersTable, eq(usersTable.id, seedInvitesTable.joinedUserId))
    .orderBy(desc(seedInvitesTable.sentAt), desc(seedInvitesTable.id))
    .limit(limit);
  return rows.map(({ invite: r, joinedEmail }) => ({
    id: r.id,
    email: r.email,
    firstName: r.firstName,
    lastName: r.lastName,
    // A live invite past its time reads as expired before the daily job writes it.
    status: (LIVE_SEED_INVITE_STATUSES as readonly string[]).includes(r.status) && r.expiresAt.getTime() <= now ? "expired" : r.status,
    sentAt: r.sentAt.toISOString(),
    openedAt: r.openedAt?.toISOString() ?? null,
    joinedAt: r.joinedAt?.toISOString() ?? null,
    joinedEmail: joinedEmail ?? null,
    joinedAccountDeleted: r.status === "joined" && r.joinedUserId == null,
    revokedAt: r.revokedAt?.toISOString() ?? null,
    expiresAt: r.expiresAt.toISOString(),
  }));
}

interface SeedInviteSummary {
  sent: number;
  joined: number;
  notYetOpened: number;
  joinedAndSubmitted: number;
}

/**
 * The dashboard's Seed tile. `sent` counts every invite not revoked;
 * `notYetOpened` the live ones nobody has followed; `joinedAndSubmitted` the
 * joined accounts that have submitted at least one fact.
 */
export async function seedInviteSummary(): Promise<SeedInviteSummary> {
  const [row] = await db
    .select({
      sent: sql<number>`count(*) FILTER (WHERE ${seedInvitesTable.status} <> 'revoked')::int`,
      joined: sql<number>`count(*) FILTER (WHERE ${seedInvitesTable.status} = 'joined')::int`,
      notYetOpened: sql<number>`count(*) FILTER (WHERE ${seedInvitesTable.status} = 'sent' AND ${seedInvitesTable.expiresAt} > now())::int`,
      joinedAndSubmitted: sql<number>`count(*) FILTER (WHERE ${seedInvitesTable.status} = 'joined' AND EXISTS (
        SELECT 1 FROM ${pendingReviewsTable} WHERE ${pendingReviewsTable.submittedById} = ${seedInvitesTable.joinedUserId}
      ))::int`,
    })
    .from(seedInvitesTable);
  return { sent: row?.sent ?? 0, joined: row?.joined ?? 0, notYetOpened: row?.notYetOpened ?? 0, joinedAndSubmitted: row?.joinedAndSubmitted ?? 0 };
}

interface InviteRetentionResult {
  invitesExpired: number;
  inviteAddressesCleared: number;
}

/**
 * The retention step (daily, with the other windows): live invites past their
 * time become expired; an address is cleared 30 days after its invite expired
 * or was revoked, and once the account that joined with it is deleted. The
 * row keeps its dates and state. Re-running changes nothing.
 */
export async function runSeedInviteRetention(now = new Date()): Promise<InviteRetentionResult> {
  const invitesExpired = await expireStale(db);
  const cutoff = new Date(now.getTime() - SEED_INVITE_ADDRESS_RETENTION_DAYS * DAY_MS);
  const windowOver = or(
    and(eq(seedInvitesTable.status, "expired"), lt(seedInvitesTable.expiresAt, cutoff)),
    and(eq(seedInvitesTable.status, "revoked"), lt(seedInvitesTable.revokedAt, cutoff)),
    and(eq(seedInvitesTable.status, "joined"), isNull(seedInvitesTable.joinedUserId)),
  );
  const cleared = await db
    .update(seedInvitesTable)
    .set({ email: null, firstName: null, lastName: null })
    .where(and(isNotNull(seedInvitesTable.email), windowOver))
    .returning({ id: seedInvitesTable.id });
  // The names follow the address (#1600): a row whose address is already gone
  // (cleared by a worker older than the names, or by hand) loses its names too.
  await db
    .update(seedInvitesTable)
    .set({ firstName: null, lastName: null })
    .where(and(
      isNull(seedInvitesTable.email),
      or(isNotNull(seedInvitesTable.firstName), isNotNull(seedInvitesTable.lastName)),
    ));
  return { invitesExpired, inviteAddressesCleared: cleared.length };
}

/**
 * The invite cookie's one shape, so a clear always matches its set. HTTP-only;
 * SameSite=None like the session cookie (the Replit preview pane is a
 * cross-site frame). It lives no longer than the invite.
 */
const INVITE_COOKIE_OPTIONS = { secure: true, sameSite: "none", path: "/", httpOnly: true } as const;

export function setInviteCookie(res: Pick<import("express").Response, "cookie">, token: string): void {
  res.cookie(INVITE_COOKIE, token, { ...INVITE_COOKIE_OPTIONS, maxAge: EXPIRY_MS });
}

/** After a sign-up commits: the invite cookie, used or not, has done its job. Clearing an absent one is harmless. */
export function clearInviteCookie(res: Pick<import("express").Response, "clearCookie">): void {
  res.clearCookie(INVITE_COOKIE, INVITE_COOKIE_OPTIONS);
}

/** The token a followed invite left in this browser, if any. */
export function inviteTokenFrom(req: { cookies?: Record<string, unknown> }): unknown {
  return req.cookies?.[INVITE_COOKIE];
}
