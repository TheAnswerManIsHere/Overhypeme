/**
 * @purpose Sign in as a member, look only, with their permission (plan PLAN_ADMIN_USERS_SUPPORT.md, increment 5): the grant an admin asks for and the member allows or stops by emailed link; the viewing and its support credential, separate from any session; going live only once a request carrying the credential is answered as the member, which parks the admin's authorising session out of `sessions`; the liveness of a viewing read from stored state on every request; Exit, the one transition that restores the operator; and the destruction of a parked restoration when the operator is signed out everywhere.
 * @subsystem accounts-auth
 *
 * The eight rules are the plan's ("Sign in as a member (increment 5)"); this
 * module holds the state, `supportGate.ts` the allow-list and the request
 * handling. A support credential is presented in the `X-Support-Viewing`
 * header; no other authentication code reads that header or these tables.
 */
import crypto from "crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db, sessionsTable, supportAccessGrantsTable as grants, supportViewingsTable as viewings, usersTable } from "@workspace/db";
import { createSession, destroyParkedSessions, isAdminById, isBootstrapAdmin, type DbTransaction as Tx, type SessionData } from "./auth";
import { userLeaving } from "./contentVisibility";
import { sendEmail } from "./email";
import { buildSupportAccessApprovedEmail, buildSupportAccessRequestEmail } from "./supportAccessEmails";
import { getSiteBaseUrl } from "./siteUrl";
import { sha256Hex } from "./signInIdentities";

export const SUPPORT_VIEWING_HEADER = "x-support-viewing";

/** A request stays open 7 days; an approval lasts 24 hours; a viewing 30 minutes (plan, decisions on Claude's recommendation). */
export const REQUEST_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const ACCESS_TTL_MS = 24 * 60 * 60 * 1000;
export const VIEWING_MS = 30 * 60 * 1000;
/** A started viewing must be confirmed by its own credential within this long, or it never goes live. */
export const CONFIRM_WINDOW_MS = 2 * 60 * 1000;

export type EndReason =
  | "exit" | "time" | "not_confirmed" | "member_stopped" | "access_expired"
  | "deletion" | "member_gone" | "member_admin" | "operator_not_admin" | "session_revoked";

/** A refusal said in words; nothing was changed. */
export class SupportRefusal extends Error {
  constructor(message: string, readonly status = 409, readonly code?: string) { super(message); }
}

export const hashToken = sha256Hex;

function newToken(): { raw: string; hash: string } {
  const raw = crypto.randomBytes(32).toString("base64url");
  return { raw, hash: hashToken(raw) };
}

/** An account's columns for the three-way administrator check and its state. */
const ACCOUNT_COLS = { id: usersTable.id, email: usersTable.email, emailVerifiedAt: usersTable.emailVerifiedAt, isAdmin: usersTable.isAdmin, isActive: usersTable.isActive };

/** The admin's name as a member reads it: their display name, else their first name. */
async function adminName(executor: Pick<typeof db, "select">, adminId: string | null): Promise<string | null> {
  if (!adminId) return null;
  const [row] = await executor.select({ name: sql<string | null>`coalesce(${usersTable.displayName}, ${usersTable.firstName})` })
    .from(usersTable).where(eq(usersTable.id, adminId));
  return row?.name ?? null;
}

/** An administrator by any of the three ways one is recognised (rule 5). */
export function isAdministrator(row: { id: string; email: string | null; emailVerifiedAt: Date | string | null; isAdmin: boolean | null }): boolean {
  return !!row.isAdmin || isAdminById(row.id) || isBootstrapAdmin(row.email, row.emailVerifiedAt);
}

/** The member row, locked FOR UPDATE: the lock suspension and deletion take (rule 4). */
async function lockMember(tx: Tx, memberId: string) {
  const [row] = await tx.select({ ...ACCOUNT_COLS, leaving: userLeaving() }).from(usersTable).where(eq(usersTable.id, memberId)).for("update");
  return row;
}

type MemberState = { id: string; email: string | null; emailVerifiedAt: Date | string | null; isAdmin: boolean | null; isActive: boolean | null; leaving: boolean } | undefined;

/** Why this member can't be viewed as them, or null when they can (rule 5, a deletion request, an absent account). The one statement of it. */
function notViewable(member: MemberState): EndReason | null {
  if (!member || !member.isActive) return "member_gone";
  if (isAdministrator(member)) return "member_admin";
  if (member.leaving) return "deletion";
  return null;
}

function assertViewable(member: MemberState): asserts member is NonNullable<MemberState> {
  const why = notViewable(member);
  if (why === "member_gone") throw new SupportRefusal("No member has this id.", 404);
  if (why === "member_admin") throw new SupportRefusal("An administrator's account can't be viewed as them.");
  if (why === "deletion") throw new SupportRefusal("This member has asked for their account to be deleted, so it can't be viewed as them.");
}

// ── The grant ────────────────────────────────────────────────────────────────

/**
 * An admin asks (rule 5 at ask): a grant open 7 days, the member emailed at
 * their account address. A newer request replaces an older unanswered one.
 */
export async function requestAccess(adminId: string, memberId: string): Promise<{ grantId: number; requestExpiresAt: Date }> {
  return db.transaction(async (tx) => {
    const member = await lockMember(tx, memberId);
    assertViewable(member);
    if (!member.email) throw new SupportRefusal("This member has no email address to ask.");
    const now = new Date();
    await tx.update(grants).set({ stoppedAt: now, stoppedBy: "replaced" }).where(and(
      eq(grants.memberId, memberId), isNull(grants.approvedAt), isNull(grants.stoppedAt), sql`${grants.requestExpiresAt} > now()`,
    ));
    const token = newToken();
    const requestExpiresAt = new Date(now.getTime() + REQUEST_TTL_MS);
    const [row] = await tx.insert(grants).values({ memberId, adminId, requestedAt: now, requestExpiresAt, allowTokenHash: token.hash })
      .returning({ id: grants.id });
    await sendEmail({
      to: member.email, kind: "support_access_request",
      ...buildSupportAccessRequestEmail(`${getSiteBaseUrl()}/support-access/allow#t=${token.raw}`, await adminName(tx, adminId), requestExpiresAt),
    }, tx, { insertUnderTestKey: false });
    return { grantId: row!.id, requestExpiresAt };
  });
}

/** What an Allow or Stop link's page shows; never whether an account exists. */
export type LinkState =
  | { state: "pending"; adminName: string | null; requestExpiresAt: string }
  | { state: "active"; accessExpiresAt: string }
  | { state: "used" }
  | { state: "unavailable" };

/** The grant an Allow or a Stop link's token names, if any. */
async function grantByToken(executor: Pick<typeof db, "select">, link: "allow" | "stop", raw: string) {
  const column = link === "allow" ? grants.allowTokenHash : grants.stopTokenHash;
  const [row] = await executor.select().from(grants).where(eq(column, hashToken(raw))).limit(1);
  return row;
}

/** The grant a token names, re-read FOR UPDATE under the member's lock (the lock order of suspension and deletion). */
async function lockGrantByToken(tx: Tx, link: "allow" | "stop", raw: string) {
  const found = await grantByToken(tx, link, raw);
  if (!found) return null;
  const member = await lockMember(tx, found.memberId);
  const [g] = await tx.select().from(grants).where(eq(grants.id, found.id)).for("update");
  return g ? { g, member } : null;
}

export async function readAllowLink(raw: string): Promise<LinkState> {
  const g = await grantByToken(db, "allow", raw);
  if (!g) return { state: "unavailable" };
  if (g.approvedAt) return { state: "used" };
  if (g.stoppedAt || g.requestExpiresAt <= new Date()) return { state: "unavailable" };
  return { state: "pending", adminName: await adminName(db, g.adminId), requestExpiresAt: g.requestExpiresAt.toISOString() };
}

export async function readStopLink(raw: string): Promise<LinkState> {
  const g = await grantByToken(db, "stop", raw);
  if (!g) return { state: "unavailable" };
  if (g.stoppedAt) return { state: "used" };
  if (!g.accessExpiresAt || g.accessExpiresAt <= new Date()) return { state: "unavailable" };
  return { state: "active", accessExpiresAt: g.accessExpiresAt.toISOString() };
}

/**
 * The member's Allow, submitted from the link's page (opening it approves
 * nothing): 24 hours of access, and a confirmation email with a Stop link.
 */
export async function allowAccess(raw: string): Promise<{ accessExpiresAt: Date } | null> {
  return db.transaction(async (tx) => {
    const locked = await lockGrantByToken(tx, "allow", raw);
    if (!locked) return null;
    const { g, member } = locked;
    if (g.approvedAt || g.stoppedAt || g.requestExpiresAt <= new Date()) return null;
    if (notViewable(member) || !member?.email) return null;
    const stop = newToken();
    const now = new Date();
    const accessExpiresAt = new Date(now.getTime() + ACCESS_TTL_MS);
    await tx.update(grants).set({ approvedAt: now, accessExpiresAt, stopTokenHash: stop.hash }).where(eq(grants.id, g.id));
    await sendEmail({
      to: member.email, kind: "support_access_approved",
      ...buildSupportAccessApprovedEmail(`${getSiteBaseUrl()}/support-access/stop#t=${stop.raw}`, accessExpiresAt),
    }, tx, { insertUnderTestKey: false });
    return { accessExpiresAt };
  });
}

/** The member's Stop: access ends now, and any live viewing under it with it. */
export async function stopAccess(raw: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    const locked = await lockGrantByToken(tx, "stop", raw);
    if (!locked) return false;
    const { g } = locked;
    if (g.stoppedAt || !g.accessExpiresAt || g.accessExpiresAt <= new Date()) return false;
    await tx.update(grants).set({ stoppedAt: new Date(), stoppedBy: "member" }).where(eq(grants.id, g.id));
    await tx.update(viewings).set({ endedAt: new Date(), endReason: "member_stopped" })
      .where(and(eq(viewings.grantId, g.id), isNull(viewings.endedAt)));
    return true;
  });
}

// ── The viewing ──────────────────────────────────────────────────────────────

/**
 * An admin starts a viewing under their own live approval (rules 4 and 5 at
 * start): a pending viewing and its support credential. It goes live only
 * when `confirmViewing` answers a request carrying the credential.
 */
export async function startViewing(adminId: string, adminSid: string, memberId: string): Promise<{ credential: string; viewingId: number }> {
  return db.transaction(async (tx) => {
    const member = await lockMember(tx, memberId);
    assertViewable(member);
    const [g] = await tx.select({ id: grants.id }).from(grants).where(and(
      eq(grants.memberId, memberId), eq(grants.adminId, adminId), isNull(grants.stoppedAt),
      sql`${grants.approvedAt} IS NOT NULL`, sql`${grants.accessExpiresAt} > now()`,
    )).orderBy(sql`${grants.approvedAt} DESC`).limit(1);
    if (!g) throw new SupportRefusal("This member hasn't allowed you to view their account, or their permission has ended.");
    const credential = newToken();
    const [v] = await tx.insert(viewings).values({
      grantId: g.id, memberId, operatorId: adminId, authorisingSessionHash: hashToken(adminSid), credentialHash: credential.hash,
    }).returning({ id: viewings.id });
    return { credential: credential.raw, viewingId: v!.id };
  });
}

export type ViewingRow = typeof viewings.$inferSelect;

export async function viewingByCredential(raw: string): Promise<ViewingRow | undefined> {
  const [row] = await db.select().from(viewings).where(eq(viewings.credentialHash, hashToken(raw))).limit(1);
  return row;
}

/**
 * Why a viewing's grant or accounts no longer allow it, from stored state, or
 * null: the grant stopped or expired, the member's deletion, absence or being
 * an administrator, and the operator no longer an active administrator.
 * Read in parallel; nothing here is cached.
 */
async function grantOrAccountProblem(v: ViewingRow, executor: Pick<typeof db, "select">): Promise<EndReason | null> {
  const now = new Date();
  const [[grant], [member], [operator]] = await Promise.all([
    executor.select({ stoppedAt: grants.stoppedAt, accessExpiresAt: grants.accessExpiresAt }).from(grants).where(eq(grants.id, v.grantId)),
    executor.select({ ...ACCOUNT_COLS, leaving: userLeaving() }).from(usersTable).where(eq(usersTable.id, v.memberId)),
    v.operatorId ? executor.select(ACCOUNT_COLS).from(usersTable).where(eq(usersTable.id, v.operatorId)) : Promise.resolve([]),
  ]);
  if (!grant) return "member_gone";
  if (grant.stoppedAt) return "member_stopped";
  if (!grant.accessExpiresAt || grant.accessExpiresAt <= now) return "access_expired";
  const memberWhy = notViewable(member);
  if (memberWhy) return memberWhy;
  if (!operator || !operator.isActive || !isAdministrator(operator)) return "operator_not_admin";
  return null;
}

/**
 * Why a viewing is not live now, read from stored state (rule 4), or null when
 * it is: an end already written, never confirmed, its 30 minutes, the parked
 * session gone or expired, and every grant or account condition.
 */
export async function whyNotLive(v: ViewingRow, executor: Pick<typeof db, "select"> = db): Promise<EndReason | null> {
  if (v.endedAt) return (v.endReason as EndReason | null) ?? "exit";
  if (!v.startedAt || !v.hardEndAt) return "not_confirmed";
  const now = new Date();
  if (v.hardEndAt <= now) return deadlineReason(v, executor);
  if (!v.parkedSession || !v.parkedExpire || v.parkedExpire <= now) return "session_revoked";
  return grantOrAccountProblem(v, executor);
}

/**
 * Which deadline a viewing's stored end is: the grant's 24 hours when they
 * ran out first, else its own 30 minutes. A viewing's end is set at
 * confirmation to the earlier of the two, so History and the bar both read
 * one stored moment (PR #1671 round 1).
 */
async function deadlineReason(v: ViewingRow, executor: Pick<typeof db, "select">): Promise<EndReason> {
  const [g] = await executor.select({ accessExpiresAt: grants.accessExpiresAt }).from(grants).where(eq(grants.id, v.grantId));
  return g?.accessExpiresAt && v.hardEndAt && g.accessExpiresAt <= v.hardEndAt ? "access_expired" : "time";
}

/**
 * Writes the end a request found, once; an end already written stands. An
 * end by a deadline is written at that deadline, however late it is
 * observed, so a later request changes neither its time nor its cause. An
 * operator found no longer an administrator loses every parked restoration
 * there and then, so a later re-promotion revives none (PR #1671 round 1).
 */
export async function recordEnd(v: ViewingRow, reason: EndReason): Promise<void> {
  const at = (reason === "time" || reason === "access_expired") && v.hardEndAt ? v.hardEndAt : new Date();
  await db.update(viewings).set({ endedAt: at, endReason: reason })
    .where(and(eq(viewings.id, v.id), isNull(viewings.endedAt)));
  if (reason === "operator_not_admin" && v.operatorId) await destroyParkedSessions(db, v.operatorId, "operator_not_admin");
}

/**
 * The first request carrying the credential (rule "Confirmed before
 * entering"): under the member's lock, re-checks the grant and the member,
 * moves the operator's authorising session out of `sessions` into the
 * viewing, and starts the 30 minutes. Both forms of that session, cookie and
 * Bearer, are one row, so both are parked together. Refuses, leaving the
 * operator signed in as themselves, when anything has changed.
 */
export async function confirmViewing(raw: string): Promise<{ hardEndAt: Date; memberId: string }> {
  // A refusal that ends the viewing is returned from the transaction and
  // thrown after it commits, so its end is written, not rolled back with it.
  const out = await db.transaction(async (tx): Promise<{ hardEndAt: Date; memberId: string } | SupportRefusal> => {
    const [found] = await tx.select().from(viewings).where(eq(viewings.credentialHash, hashToken(raw))).limit(1);
    if (!found) throw new SupportRefusal("This viewing isn't valid.", 401, "SUPPORT_VIEWING_INVALID");
    await lockMember(tx, found.memberId);
    const [v] = await tx.select().from(viewings).where(eq(viewings.id, found.id)).for("update");
    if (!v || v.startedAt || v.endedAt) throw new SupportRefusal("This viewing has already started or ended.", 409, "SUPPORT_VIEWING_USED");
    const end = async (reason: EndReason, message: string) => {
      await tx.update(viewings).set({ endedAt: new Date(), endReason: reason }).where(eq(viewings.id, v.id));
      return new SupportRefusal(message, 409, "SUPPORT_VIEWING_NOT_STARTED");
    };
    if (v.createdAt.getTime() + CONFIRM_WINDOW_MS <= Date.now()) return end("not_confirmed", "The viewing took too long to start. Try again.");
    const why = await grantOrAccountProblem(v, tx);
    if (why) return end(why, "The member's permission or account changed, so the viewing didn't start.");
    const parked = await tx.execute<{ sess: SessionData; expire: Date }>(sql`
      DELETE FROM ${sessionsTable}
       WHERE ${sessionsTable.userId} = ${v.operatorId}
         AND encode(sha256(convert_to(${sessionsTable.sid}, 'UTF8')), 'hex') = ${v.authorisingSessionHash}
         AND ${sessionsTable.expire} > now()
   RETURNING sess, expire`);
    const session = parked.rows[0];
    if (!session) return end("session_revoked", "Your own sign-in ended, so the viewing didn't start. Sign in again.");
    const startedAt = new Date();
    // The viewing ends at its 30 minutes or the grant's end, whichever comes first.
    const [g] = await tx.select({ accessExpiresAt: grants.accessExpiresAt }).from(grants).where(eq(grants.id, v.grantId));
    const thirty = new Date(startedAt.getTime() + VIEWING_MS);
    const hardEndAt = g?.accessExpiresAt && g.accessExpiresAt < thirty ? g.accessExpiresAt : thirty;
    await tx.update(viewings).set({ startedAt, hardEndAt, parkedSession: session.sess as unknown as Record<string, unknown>, parkedExpire: new Date(session.expire) })
      .where(eq(viewings.id, v.id));
    return { hardEndAt, memberId: v.memberId };
  });
  if (out instanceof SupportRefusal) throw out;
  return out;
}

/**
 * Exit (rule "Restored only by Exit"): ends the viewing if it is still going,
 * and restores the operator's parked session as a fresh one when its
 * restoration still exists, the operator is still an active administrator,
 * and the parked session had not expired. A restoration is used once.
 */
export async function exitViewing(raw: string): Promise<{ sid: string | null }> {
  return db.transaction(async (tx) => {
    const [v] = await tx.select().from(viewings).where(eq(viewings.credentialHash, hashToken(raw))).for("update");
    if (!v) throw new SupportRefusal("This viewing isn't valid.", 401, "SUPPORT_VIEWING_INVALID");
    const now = new Date();
    const ended = v.endedAt ? {} : { endedAt: now, endReason: (v.startedAt ? "exit" : "not_confirmed") as EndReason };
    let sid: string | null = null;
    if (v.parkedSession && v.parkedExpire && v.parkedExpire > now && !v.restoredAt && v.operatorId) {
      const [operator] = await tx.select(ACCOUNT_COLS)
        .from(usersTable).where(eq(usersTable.id, v.operatorId)).for("share");
      if (operator?.isActive && isAdministrator(operator)) {
        sid = await createSession(v.parkedSession as unknown as SessionData, v.operatorId, tx);
        // createSession sets a fresh 7-day expiry; keep the parked one, so a restoration never outlives its session.
        await tx.update(sessionsTable).set({ expire: v.parkedExpire }).where(eq(sessionsTable.sid, sid));
      }
    }
    await tx.update(viewings).set({ ...ended, parkedSession: null, parkedExpire: null, restoredAt: sid ? now : v.restoredAt })
      .where(eq(viewings.id, v.id));
    return { sid };
  });
}

/** The purge's obligation (plan, Data Model): no grant or viewing of the member is left. Idempotent. */
export async function removeSupportAccessAtPurge(tx: Pick<typeof db, "delete">, memberId: string): Promise<void> {
  await tx.delete(viewings).where(eq(viewings.memberId, memberId));
  await tx.delete(grants).where(eq(grants.memberId, memberId));
}
