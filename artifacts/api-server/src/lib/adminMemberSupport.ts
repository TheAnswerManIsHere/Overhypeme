/**
 * @purpose What a member's Account, Sign-in, and Email and support tabs show, and their History (plan PLAN_ADMIN_USERS_SUPPORT.md, increment 3): handle history, legal acceptances and the invite that brought them; sign-in methods, live sign-ins (never a credential), outstanding links by date only, and the sign-in throttle; email choices and their history, address blocks and contact requests; and every admin change to the member, newest first, merged from the domain histories and the audit trail. Every list pages with a total; reads only.
 * @subsystem accounts-auth
 *
 * History's rule (plan, "History recording"): a domain history that durably
 * names the operation, the actor, the time and the change is read as it is —
 * membership_history's admin events (chosen by event, since the purge of the
 * admin who made one clears its actor), credit_ledger rows with an actor (one
 * entry per adjustment, however many lots it touched), handle_history's admin
 * reassignments — and everything else is the member audit trail
 * (admin_actions.subject_member_id). Nothing is fabricated for earlier events.
 */
import { and, count, desc, eq, gt, isNull, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  adminActionsTable,
  db,
  emailVerificationTokensTable,
  passwordResetTokensTable,
  sessionsTable,
  usersTable,
} from "@workspace/db";
import {
  EMAIL_LIST_TOPICS,
  emailListChoiceHistoryTable,
  emailListChoicesTable,
  emailSuppressionsTable,
  handleHistoryTable,
  legalAcceptancesTable,
  seedInvitesTable,
  supportRequestsTable,
  userSignInIdentitiesTable,
} from "@workspace/db/schema";
import { sessionBelongsToUser } from "./auth";
import type { Page } from "./adminMemberBilling";
import { normalizeAddress } from "./emailChoices";
import { readSignInThrottle, type SignInThrottle } from "./signInThrottle";
import { CONTENT_LISTS } from "./adminMemberContent";

/** Each list's page; Show more reads the next. */
export const MEMBER_LIST_PAGE = 25;

type Reader<T> = (userId: string, offset: number, limit: number) => Promise<Page<T>>;

function page<T>(rows: T[], total: number | undefined, offset: number, limit: number): Page<T> {
  return { rows, total: total ?? 0, offset, limit };
}

/** One page of a list and its whole total, read together. */
async function paged<T>(rows: Promise<T[]>, total: Promise<Array<{ total: number }>>, offset: number, limit: number): Promise<Page<T>> {
  const [r, [t]] = await Promise.all([rows, total]);
  return page(r, t?.total, offset, limit);
}

// ── Account ──────────────────────────────────────────────────────────────────

/** Handles the member gave up or had replaced, newest first. */
const handles: Reader<{ id: number; handle: string; kind: string; actorName: string | null; releasedAt: Date; heldUntil: Date }> = async (userId, offset, limit) => {
  const actor = alias(usersTable, "handle_actor");
  const where = eq(handleHistoryTable.userId, userId);
  return paged(
    db.select({
      id: handleHistoryTable.id, handle: handleHistoryTable.handle, kind: handleHistoryTable.kind,
      actorName: sql<string | null>`COALESCE(${actor.displayName}, ${actor.email})`,
      releasedAt: handleHistoryTable.releasedAt, heldUntil: handleHistoryTable.heldUntil,
    }).from(handleHistoryTable).leftJoin(actor, eq(actor.id, handleHistoryTable.actorId)).where(where)
      .orderBy(desc(handleHistoryTable.releasedAt), desc(handleHistoryTable.id)).limit(limit).offset(offset),
    db.select({ total: count() }).from(handleHistoryTable).where(where),
    offset, limit,
  );
};

/**
 * Terms, Privacy and photo confirmations, by version and date, newest first.
 * A photo confirmation names no picture here: the Content and safety tab owns
 * pictures, and its upload path is not a support fact.
 */
const legal: Reader<{ id: number; document: string; version: string; acceptedAt: Date; forUpload: boolean }> = async (userId, offset, limit) => {
  const where = eq(legalAcceptancesTable.userId, userId);
  return paged(
    db.select({
      id: legalAcceptancesTable.id, document: legalAcceptancesTable.document, version: legalAcceptancesTable.version,
      acceptedAt: legalAcceptancesTable.acceptedAt, forUpload: sql<boolean>`${legalAcceptancesTable.uploadObjectPath} IS NOT NULL`,
    }).from(legalAcceptancesTable).where(where)
      .orderBy(desc(legalAcceptancesTable.acceptedAt), desc(legalAcceptancesTable.id)).limit(limit).offset(offset),
    db.select({ total: count() }).from(legalAcceptancesTable).where(where),
    offset, limit,
  );
};

interface MemberInvite {
  id: number;
  sentAt: Date;
  sentByName: string | null;
  openedAt: Date | null;
  joinedAt: Date | null;
  /** An admin admitted the account from Admin → Invites (issue #1828): read from its History row, since the invite row alone looks like a sign-up's. */
  admitted: boolean;
}

/** The invite that brought them, if one did: a sign-up's, or an admin's admission. */
async function inviteFor(userId: string): Promise<MemberInvite | null> {
  const sender = alias(usersTable, "invite_sender");
  const [row] = await db.select({
    id: seedInvitesTable.id,
    sentAt: seedInvitesTable.sentAt, sentByName: sql<string | null>`COALESCE(${sender.displayName}, ${sender.email})`,
    openedAt: seedInvitesTable.openedAt, joinedAt: seedInvitesTable.joinedAt,
    admitted: sql<boolean>`EXISTS (SELECT 1 FROM ${adminActionsTable} aa WHERE aa.action = 'member_admitted'
      AND aa.subject_member_id = ${userId} AND aa.detail->>'inviteId' = ${seedInvitesTable.id}::text)`,
  }).from(seedInvitesTable).leftJoin(sender, eq(sender.id, seedInvitesTable.sentBy))
    .where(eq(seedInvitesTable.joinedUserId, userId)).orderBy(desc(seedInvitesTable.joinedAt)).limit(1);
  return row ?? null;
}

/**
 * What they answered about each email list at set-up: its one `signup` row per
 * list (Issue #1535; migration 0216 filed earlier single answers per list). The
 * account's old marketing-consent columns are frozen and no longer written.
 */
async function signupAnswers(userId: string) {
  return db.select({
    topic: emailListChoiceHistoryTable.topic, subscribed: emailListChoiceHistoryTable.subscribed,
    method: emailListChoiceHistoryTable.signupMethod, wordingVersion: emailListChoiceHistoryTable.wordingVersion, at: emailListChoiceHistoryTable.createdAt,
  }).from(emailListChoiceHistoryTable)
    .where(and(eq(emailListChoiceHistoryTable.userId, userId), eq(emailListChoiceHistoryTable.source, "signup")))
    .orderBy(emailListChoiceHistoryTable.topic);
}

export async function readMemberAccount(userId: string) {
  const [handlePage, legalPage, invite, answers] = await Promise.all([
    handles(userId, 0, MEMBER_LIST_PAGE), legal(userId, 0, MEMBER_LIST_PAGE), inviteFor(userId), signupAnswers(userId),
  ]);
  return { handles: handlePage, legal: legalPage, invite, signupAnswers: answers };
}

// ── Sign-in ──────────────────────────────────────────────────────────────────

/** Google and Apple connections, connected ones first; disconnected rows are kept by the identity rule. */
const identities: Reader<{ id: number; provider: string; email: string | null; connectedAt: Date; disconnectedAt: Date | null; lastSignInAt: Date | null }> = async (userId, offset, limit) => {
  const where = eq(userSignInIdentitiesTable.userId, userId);
  return paged(
    db.select({
      id: userSignInIdentitiesTable.id, provider: userSignInIdentitiesTable.provider, email: userSignInIdentitiesTable.email,
      connectedAt: userSignInIdentitiesTable.connectedAt, disconnectedAt: userSignInIdentitiesTable.disconnectedAt, lastSignInAt: userSignInIdentitiesTable.lastSignInAt,
    }).from(userSignInIdentitiesTable).where(where)
      .orderBy(sql`${userSignInIdentitiesTable.disconnectedAt} IS NOT NULL`, desc(userSignInIdentitiesTable.connectedAt), desc(userSignInIdentitiesTable.id)).limit(limit).offset(offset),
    db.select({ total: count() }).from(userSignInIdentitiesTable).where(where),
    offset, limit,
  );
};

/**
 * The member's live sign-ins, newest first: when, how and until when. Never
 * the session id or its contents — only the two facts read out of it.
 */
const sessions: Reader<{ signedInAt: string | null; method: string | null; expiresAt: Date }> = async (userId, offset, limit) => {
  const where = and(sessionBelongsToUser(userId), gt(sessionsTable.expire, new Date()));
  const signedIn = sql<string | null>`CASE WHEN jsonb_typeof(${sessionsTable.sess} -> 'signedInAt') = 'number'
    THEN to_char(to_timestamp((${sessionsTable.sess} ->> 'signedInAt')::double precision / 1000) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') END`;
  return paged(
    db.select({ signedInAt: signedIn, method: sql<string | null>`${sessionsTable.sess} ->> 'signInMethod'`, expiresAt: sessionsTable.expire })
      .from(sessionsTable).where(where)
      .orderBy(desc(sessionsTable.expire), desc(sessionsTable.sid)).limit(limit).offset(offset),
    db.select({ total: count() }).from(sessionsTable).where(where),
    offset, limit,
  );
};

/** When the newest live, unused link of a kind was sent; never the link. */
async function outstanding(userId: string) {
  const now = new Date();
  const [[verify], [reset]] = await Promise.all([
    db.select({ sentAt: emailVerificationTokensTable.createdAt, toPending: sql<boolean>`${emailVerificationTokensTable.pendingEmail} IS NOT NULL` })
      .from(emailVerificationTokensTable)
      .where(and(eq(emailVerificationTokensTable.userId, userId), isNull(emailVerificationTokensTable.usedAt), gt(emailVerificationTokensTable.expiresAt, now)))
      .orderBy(desc(emailVerificationTokensTable.createdAt)).limit(1),
    db.select({ sentAt: passwordResetTokensTable.createdAt })
      .from(passwordResetTokensTable)
      .where(and(eq(passwordResetTokensTable.userId, userId), isNull(passwordResetTokensTable.usedAt), gt(passwordResetTokensTable.expiresAt, now)))
      .orderBy(desc(passwordResetTokensTable.createdAt)).limit(1),
  ]);
  return { verification: verify ?? null, reset: reset ?? null };
}

/**
 * Providers still connected by the account's pre-0183 flag alone: the flag is
 * set and no connected identity row of that provider exists (an unconverted
 * legacy link, lib/signInIdentities.ts). Such a link signs in but has no dates.
 */
async function legacyProviders(userId: string): Promise<Array<"google" | "apple">> {
  const [row] = await db.select({
    // The outer row is named in full: inside the subquery an unqualified "id" would bind to the identity's own id.
    google: sql<boolean>`"users"."google_linked" AND NOT EXISTS (SELECT 1 FROM ${userSignInIdentitiesTable} i WHERE i.user_id = "users"."id" AND i.provider = 'google' AND i.disconnected_at IS NULL)`,
    apple: sql<boolean>`"users"."apple_linked" AND NOT EXISTS (SELECT 1 FROM ${userSignInIdentitiesTable} i WHERE i.user_id = "users"."id" AND i.provider = 'apple' AND i.disconnected_at IS NULL)`,
  }).from(usersTable).where(eq(usersTable.id, userId));
  return (["google", "apple"] as const).filter((p) => row?.[p]);
}

/**
 * Sign in as a member's standing permissions (increment 5): every request
 * still open and every approval still running, newest first, each with the
 * admin it is bound to. The console offers Start only on the viewer's own.
 */
async function supportAccess(userId: string) {
  const rows = await db.execute<{ id: number; admin_id: string | null; admin_name: string | null; requested_at: Date | string; request_expires_at: Date | string; approved_at: Date | string | null; access_expires_at: Date | string | null }>(sql`
    SELECT g.id, g.admin_id, COALESCE(u.display_name, u.email) AS admin_name, g.requested_at, g.request_expires_at, g.approved_at, g.access_expires_at
      FROM support_access_grants g LEFT JOIN users u ON u.id = g.admin_id
     WHERE g.member_id = ${userId} AND g.stopped_at IS NULL
       AND ((g.approved_at IS NULL AND g.request_expires_at > now()) OR (g.approved_at IS NOT NULL AND g.access_expires_at > now()))
     ORDER BY g.requested_at DESC LIMIT 10`);
  const iso = (d: Date | string | null) => (d === null ? null : new Date(d).toISOString());
  return rows.rows.map((r) => ({
    id: Number(r.id), adminId: r.admin_id, adminName: r.admin_name,
    state: r.approved_at ? ("allowed" as const) : ("asked" as const),
    requestedAt: iso(r.requested_at)!, requestExpiresAt: iso(r.request_expires_at)!, accessExpiresAt: iso(r.access_expires_at),
  }));
}

export async function readMemberSignIn(userId: string, email: string | null): Promise<{
  identities: Awaited<ReturnType<typeof identities>>;
  legacyProviders: Array<"google" | "apple">;
  sessions: Awaited<ReturnType<typeof sessions>>;
  outstanding: Awaited<ReturnType<typeof outstanding>>;
  throttle: SignInThrottle | null;
  supportAccess: Awaited<ReturnType<typeof supportAccess>>;
}> {
  const [identityPage, legacy, sessionPage, links, throttle, support] = await Promise.all([
    identities(userId, 0, MEMBER_LIST_PAGE), legacyProviders(userId), sessions(userId, 0, MEMBER_LIST_PAGE), outstanding(userId), readSignInThrottle(email), supportAccess(userId),
  ]);
  return { identities: identityPage, legacyProviders: legacy, sessions: sessionPage, outstanding: links, throttle, supportAccess: support };
}

// ── Email and support ────────────────────────────────────────────────────────

const choiceHistory: Reader<{ id: number; topic: string; subscribed: boolean; source: string; signupMethod: string | null; createdAt: Date }> = async (userId, offset, limit) => {
  const where = eq(emailListChoiceHistoryTable.userId, userId);
  return paged(
    db.select({
      id: emailListChoiceHistoryTable.id, topic: emailListChoiceHistoryTable.topic, subscribed: emailListChoiceHistoryTable.subscribed,
      source: emailListChoiceHistoryTable.source, signupMethod: emailListChoiceHistoryTable.signupMethod, createdAt: emailListChoiceHistoryTable.createdAt,
    }).from(emailListChoiceHistoryTable).where(where)
      .orderBy(desc(emailListChoiceHistoryTable.createdAt), desc(emailListChoiceHistoryTable.id)).limit(limit).offset(offset),
    db.select({ total: count() }).from(emailListChoiceHistoryTable).where(where),
    offset, limit,
  );
};

/**
 * Contact requests by the account, and those sent signed out from the
 * account's current address (`sameAddress`), newest first.
 */
const contactRequests: Reader<{ id: number; category: string; message: string; email: string; accountState: string | null; inboxDelivery: string; createdAt: Date; sameAddress: boolean }> = async (userId, offset, limit) => {
  const [member] = await db.select({ email: usersTable.email }).from(usersTable).where(eq(usersTable.id, userId)).limit(1);
  const address = member?.email ? normalizeAddress(member.email) : null;
  const where = address
    ? or(eq(supportRequestsTable.userId, userId), and(isNull(supportRequestsTable.userId), sql`lower(trim(${supportRequestsTable.email})) = ${address}`))
    : eq(supportRequestsTable.userId, userId);
  return paged(
    db.select({
      id: supportRequestsTable.id, category: supportRequestsTable.category, message: supportRequestsTable.message, email: supportRequestsTable.email,
      accountState: supportRequestsTable.accountState, inboxDelivery: supportRequestsTable.inboxDelivery, createdAt: supportRequestsTable.createdAt,
      sameAddress: sql<boolean>`${supportRequestsTable.userId} IS NULL`,
    }).from(supportRequestsTable).where(where)
      .orderBy(desc(supportRequestsTable.createdAt), desc(supportRequestsTable.id)).limit(limit).offset(offset),
    db.select({ total: count() }).from(supportRequestsTable).where(where),
    offset, limit,
  );
};

export async function readMemberEmail(userId: string, email: string | null) {
  const [choiceRows, history, blocks, requests] = await Promise.all([
    db.select({ topic: emailListChoicesTable.topic, subscribed: emailListChoicesTable.subscribed, source: emailListChoicesTable.source, changedAt: emailListChoicesTable.changedAt })
      .from(emailListChoicesTable).where(eq(emailListChoicesTable.userId, userId)),
    choiceHistory(userId, 0, MEMBER_LIST_PAGE),
    email
      ? db.select({ reason: emailSuppressionsTable.reason, createdAt: emailSuppressionsTable.createdAt }).from(emailSuppressionsTable)
        .where(eq(emailSuppressionsTable.addressNormalized, normalizeAddress(email))).orderBy(emailSuppressionsTable.id)
      : Promise.resolve([]),
    contactRequests(userId, 0, MEMBER_LIST_PAGE),
  ]);
  // Every list, in a fixed order; a list with no row of its own reads as off (lib/emailChoices.ts, readChoices).
  const choices = EMAIL_LIST_TOPICS.map((topic) => {
    const row = choiceRows.find((r) => r.topic === topic);
    return { topic, subscribed: row?.subscribed ?? false, source: row?.source ?? null, changedAt: row?.changedAt ?? null };
  });
  return { choices, history, blocks, contactRequests: requests };
}

// ── History ──────────────────────────────────────────────────────────────────

interface MemberHistoryEntry {
  /** Which record it is read from: the audit trail or one of the domain histories. */
  source: "audit" | "membership" | "credits" | "handle" | "support";
  /** Unique within the member's history. */
  id: string;
  /** The audit action, the membership event, the ledger kind, or `handle_reassigned`. */
  action: string;
  detail: Record<string, unknown>;
  actorName: string | null;
  createdAt: string;
}

function historySql(userId: string) {
  return sql`
    SELECT 'audit' AS source, 'audit:' || a.id AS id, a.action, a.detail, a.actor_id, NULL::text AS actor_label, a.created_at
      FROM admin_actions a WHERE a.subject_member_id = ${userId}
    UNION ALL
    SELECT 'membership', 'membership:' || m.id, m.event, jsonb_strip_nulls(jsonb_build_object('plan', m.plan)), m.performed_by_admin_id, NULL, m.created_at
      FROM membership_history m WHERE m.user_id = ${userId} AND m.event IN ('admin_grant', 'admin_revoke')
    UNION ALL
    SELECT 'credits', 'credits:' || min(c.id), c.kind, jsonb_strip_nulls(jsonb_build_object('credits', sum(c.credits), 'note', max(c.note))), max(c.actor_id), max(c.actor_label), min(c.created_at)
      FROM credit_ledger c WHERE c.user_id = ${userId} AND c.actor_id IS NOT NULL GROUP BY c.kind, c.ref
    UNION ALL
    SELECT 'handle', 'handle:' || hh.id, 'handle_reassigned', jsonb_build_object('handle', hh.handle), hh.actor_id, NULL, hh.released_at
      FROM handle_history hh WHERE hh.user_id = ${userId} AND hh.kind = 'admin'
    UNION ALL
    -- Sign in as a member (increment 5): the grant and viewing rows are the
    -- record, each event with the admin who asked. An end nobody wrote (the
    -- 30 minutes or the 24 hours passing) is read from the stored end, so
    -- History is complete even if the browser never called again.
    SELECT 'support', 'support:asked:' || g.id, 'support_access_asked', '{}'::jsonb, g.admin_id, NULL, g.requested_at
      FROM support_access_grants g WHERE g.member_id = ${userId}
    UNION ALL
    SELECT 'support', 'support:allowed:' || g.id, 'support_access_allowed', jsonb_build_object('until', g.access_expires_at), g.admin_id, NULL, g.approved_at
      FROM support_access_grants g WHERE g.member_id = ${userId} AND g.approved_at IS NOT NULL
    UNION ALL
    SELECT 'support', 'support:stopped:' || g.id, 'support_access_stopped', '{}'::jsonb, g.admin_id, NULL, g.stopped_at
      FROM support_access_grants g WHERE g.member_id = ${userId} AND g.stopped_by = 'member'
    UNION ALL
    SELECT 'support', 'support:request-expired:' || g.id, 'support_access_request_expired', '{}'::jsonb, g.admin_id, NULL, g.request_expires_at
      FROM support_access_grants g WHERE g.member_id = ${userId} AND g.approved_at IS NULL AND g.stopped_at IS NULL AND g.request_expires_at <= now()
    UNION ALL
    SELECT 'support', 'support:expired:' || g.id, 'support_access_expired', '{}'::jsonb, g.admin_id, NULL, g.access_expires_at
      FROM support_access_grants g WHERE g.member_id = ${userId} AND g.access_expires_at <= now()
       AND (g.stopped_at IS NULL OR g.stopped_at > g.access_expires_at)
    UNION ALL
    SELECT 'support', 'support:started:' || v.id, 'support_viewing_started', jsonb_build_object('until', v.hard_end_at), v.operator_id, NULL, v.started_at
      FROM support_viewings v WHERE v.member_id = ${userId} AND v.started_at IS NOT NULL
    UNION ALL
    -- A viewing's stored end is the earlier of its 30 minutes and the grant's
    -- 24 hours; an end nobody wrote is read from it, with the deadline's cause.
    SELECT 'support', 'support:ended:' || v.id, 'support_viewing_ended',
           jsonb_build_object('how', coalesce(v.end_reason, CASE WHEN g.access_expires_at <= v.hard_end_at THEN 'access_expired' ELSE 'time' END)),
           v.operator_id, NULL, coalesce(least(v.ended_at, v.hard_end_at), v.hard_end_at)
      FROM support_viewings v LEFT JOIN support_access_grants g ON g.id = v.grant_id
     WHERE v.member_id = ${userId} AND v.started_at IS NOT NULL AND (v.ended_at IS NOT NULL OR v.hard_end_at <= now())`;
}

/** Every admin change to the member, newest first, one entry per operator operation. */
const history: Reader<MemberHistoryEntry> = async (userId, offset, limit) => {
  const [rows, totals] = await Promise.all([
    db.execute<{ source: MemberHistoryEntry["source"]; id: string; action: string; detail: Record<string, unknown>; actor_name: string | null; created_at: Date | string }>(sql`
      WITH h AS (${historySql(userId)})
      SELECT h.source, h.id, h.action, h.detail, COALESCE(u.display_name, u.email, h.actor_label) AS actor_name, h.created_at
        FROM h LEFT JOIN users u ON u.id = h.actor_id
       ORDER BY h.created_at DESC, h.id DESC
       LIMIT ${limit} OFFSET ${offset}`),
    db.execute<{ total: number }>(sql`WITH h AS (${historySql(userId)}) SELECT count(*)::int AS total FROM h`),
  ]);
  const entries = rows.rows.map((r) => ({
    source: r.source, id: r.id, action: r.action, detail: r.detail ?? {}, actorName: r.actor_name,
    createdAt: new Date(r.created_at).toISOString(),
  }));
  return page(entries, totals.rows[0]?.total, offset, limit);
};

// ── The lists, paged by name ─────────────────────────────────────────────────

/** Every paged list of the member's tabs and History, by the name its route takes; Content and safety's are lib/adminMemberContent.ts's. */
export const MEMBER_LISTS: Record<string, Reader<unknown>> = {
  handles, legal, identities, sessions, "choice-history": choiceHistory, "contact-requests": contactRequests, history,
  ...CONTENT_LISTS,
};
