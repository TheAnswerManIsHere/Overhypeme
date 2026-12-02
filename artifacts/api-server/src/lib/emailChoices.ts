/**
 * @purpose A member's list-email choices and the unsubscribe credential (launch Phase 12, increment 1; plan *Choices and their history*, *Unsubscribing without signing in*, *The check is at delivery*): reading and changing a choice with its history row, the insert-if-absent backfill from the sign-up answer, issuing and resolving the stored random token an email's unsubscribe link carries, and the delivery gate's question — may this list email go to this member at this address now.
 * @subsystem accounts-auth
 */
import { randomBytes } from "node:crypto";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { db } from "@workspace/db";
import {
  asyncJobsTable,
  emailAddressTokensTable,
  emailListChoiceHistoryTable,
  emailListChoicesTable,
  usersTable,
  EMAIL_LIST_TOPICS,
  type EmailChoiceSource,
  type EmailListTopic,
} from "@workspace/db/schema";
import { logger } from "./logger";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Executor = typeof db | Tx;

export type ListChoices = Record<EmailListTopic, boolean>;

/** The one normal form an address is keyed by: the lower-cased form the gate and the token lookup compare with `lower(users.email)`. */
export function normalizeAddress(address: string): string {
  return address.trim().toLowerCase();
}

export function isListTopic(value: unknown): value is EmailListTopic {
  return typeof value === "string" && (EMAIL_LIST_TOPICS as readonly string[]).includes(value);
}

/**
 * Give every onboarded member who has none their two choice rows from the
 * sign-up answer, each with a `signup` history row; rows already present are
 * kept and get no history. The same statement as migration 0192's backfill,
 * optionally for one member. Returns how many rows it inserted.
 */
export async function backfillListChoices(executor: Executor = db, userId?: string): Promise<number> {
  const forUser = userId === undefined ? sql`` : sql`AND u.id = ${userId}`;
  const result = await executor.execute(sql`
    WITH inserted AS (
      INSERT INTO email_list_choices (user_id, topic, subscribed, source, changed_at)
      SELECT u.id, t.topic,
             COALESCE(u.marketing_consent_method IN ('default_checked', 'ticked'), false),
             'signup',
             COALESCE(u.marketing_consent_at, u.onboarding_completed_at)
        FROM users u
       CROSS JOIN (VALUES ('fact_of_the_day'), ('product_news')) AS t(topic)
       WHERE u.onboarding_completed_at IS NOT NULL ${forUser}
         -- Members who already have the row cost one anti-join probe, not an insert attempt.
         AND NOT EXISTS (SELECT 1 FROM email_list_choices c WHERE c.user_id = u.id AND c.topic = t.topic)
      ON CONFLICT (user_id, topic) DO NOTHING
      RETURNING user_id, topic, subscribed, changed_at
    ), history AS (
      INSERT INTO email_list_choice_history (user_id, topic, subscribed, source, wording_version, created_at)
      SELECT i.user_id, i.topic, i.subscribed, 'signup', u.marketing_consent_wording_version, i.changed_at
        FROM inserted i JOIN users u ON u.id = i.user_id
      RETURNING 1
    )
    SELECT count(*)::int AS n FROM history`);
  return (result.rows[0] as { n?: number } | undefined)?.n ?? 0;
}

/**
 * The sign-up answer as the member's two starting choices, written in the
 * onboarding-completion transaction beside the consent columns (which stay the
 * record of that one answer). Insert-if-absent, so a backfill that got there
 * first is left as it is.
 */
export async function writeSignupChoices(
  tx: Tx,
  userId: string,
  subscribed: boolean,
  at: Date,
  wordingVersion: string,
): Promise<void> {
  const inserted = await tx
    .insert(emailListChoicesTable)
    .values(EMAIL_LIST_TOPICS.map((topic) => ({ userId, topic, subscribed, source: "signup", changedAt: at })))
    .onConflictDoNothing()
    .returning({ topic: emailListChoicesTable.topic });
  if (inserted.length === 0) return;
  await tx.insert(emailListChoiceHistoryTable).values(
    inserted.map(({ topic }) => ({ userId, topic, subscribed, source: "signup", wordingVersion, createdAt: at })),
  );
}

/** A member's current choices; a topic with no row is off. */
export async function readChoices(executor: Executor, userId: string): Promise<ListChoices> {
  const rows = await executor
    .select({ topic: emailListChoicesTable.topic, subscribed: emailListChoicesTable.subscribed })
    .from(emailListChoicesTable)
    .where(eq(emailListChoicesTable.userId, userId));
  const choices = Object.fromEntries(EMAIL_LIST_TOPICS.map((t) => [t, false])) as ListChoices;
  for (const r of rows) if (isListTopic(r.topic)) choices[r.topic] = r.subscribed;
  return choices;
}

/**
 * A member's current choices, running their insert-if-absent backfill first
 * only when a row is missing (true once per member at most), so a read never
 * shows an "off" that is really a sign-up answer not yet copied.
 */
export async function readChoicesBackfilled(executor: Executor, userId: string): Promise<ListChoices> {
  const [{ n } = { n: 0 }] = await executor
    .select({ n: sql<number>`count(*)::int` })
    .from(emailListChoicesTable)
    .where(eq(emailListChoicesTable.userId, userId));
  if (n < EMAIL_LIST_TOPICS.length) await backfillListChoices(executor, userId);
  return readChoices(executor, userId);
}

/**
 * Set one choice, writing one history row when it actually changes. The
 * current row is locked FOR UPDATE, which waits on a delivery that holds it
 * FOR SHARE: a change committed first stops that send; one that waits lands
 * after it (plan, *The cutoff*).
 */
export async function setChoice(
  tx: Tx,
  userId: string,
  topic: EmailListTopic,
  subscribed: boolean,
  source: EmailChoiceSource,
): Promise<{ changed: boolean }> {
  const [current] = await tx
    .select({ subscribed: emailListChoicesTable.subscribed })
    .from(emailListChoicesTable)
    .where(and(eq(emailListChoicesTable.userId, userId), eq(emailListChoicesTable.topic, topic)))
    .for("update");
  // An absent row reads as off, but a change always leaves an explicit row:
  // otherwise a later sign-up backfill could turn on what the member turned off.
  if (current && current.subscribed === subscribed) return { changed: false };
  const now = new Date();
  await tx
    .insert(emailListChoicesTable)
    .values({ userId, topic, subscribed, source, changedAt: now })
    .onConflictDoUpdate({
      target: [emailListChoicesTable.userId, emailListChoicesTable.topic],
      set: { subscribed, source, changedAt: now },
    });
  await tx.insert(emailListChoiceHistoryTable).values({ userId, topic, subscribed, source, createdAt: now });
  return { changed: true };
}

/**
 * Set several choices in one transaction (the unsubscribe page's "Unsubscribe
 * from all" and its undo; plan PLAN_1471_UNSUBSCRIBE_PAGE.md). Every one of
 * the member's choice rows is locked FOR UPDATE in topic order before the
 * snapshot is read and held to commit, so `previous` is exactly the state the
 * change replaced: no other writer can commit a choice between the read and
 * the writes (an unlocked read would not do, under Read Committed). The fixed
 * order means two such requests cannot wait on each other in a cycle.
 */
export async function setChoices(
  tx: Tx,
  userId: string,
  assignment: Partial<ListChoices>,
  source: EmailChoiceSource,
): Promise<{ previous: ListChoices }> {
  const rows = await tx
    .select({ topic: emailListChoicesTable.topic, subscribed: emailListChoicesTable.subscribed })
    .from(emailListChoicesTable)
    .where(eq(emailListChoicesTable.userId, userId))
    .orderBy(asc(emailListChoicesTable.topic))
    .for("update");
  const previous = Object.fromEntries(EMAIL_LIST_TOPICS.map((t) => [t, false])) as ListChoices;
  for (const r of rows) if (isListTopic(r.topic)) previous[r.topic] = r.subscribed;
  for (const topic of EMAIL_LIST_TOPICS) {
    const subscribed = assignment[topic];
    if (typeof subscribed === "boolean") await setChoice(tx, userId, topic, subscribed, source);
  }
  return { previous };
}

// ── The unsubscribe credential ───────────────────────────────────────────────

/** 24 random bytes, URL-safe: 32 characters. */
function newToken(): string {
  return randomBytes(24).toString("base64url");
}

/**
 * The `member_list` token for (member, address), issued once and reused by
 * every list email to that association. A token held for the same address by
 * anyone else (an earlier account at it) is replaced, so its old links stop
 * working; the address's own normal form is the key.
 *
 * Null when `address` is not the member's address now: the member's row is
 * read FOR SHARE in the caller's transaction, so an address change cannot
 * commit between this check and the caller's commit, and a token is never
 * issued for an association that has already ended (PR #1453 round 1).
 */
export async function issueMemberListToken(executor: Executor, userId: string, address: string): Promise<string | null> {
  const addressNormalized = normalizeAddress(address);
  const [member] = await executor.select({ email: usersTable.email }).from(usersTable).where(eq(usersTable.id, userId)).for("share");
  if (!member?.email || normalizeAddress(member.email) !== addressNormalized) return null;
  const token = newToken();
  const [row] = await executor
    .insert(emailAddressTokensTable)
    .values({ token, kind: "member_list", addressNormalized, userId })
    .onConflictDoUpdate({
      target: [emailAddressTokensTable.kind, emailAddressTokensTable.addressNormalized],
      // Replaced only when it was someone else's; this member's own row is not
      // rewritten, so a daily batch writes nothing for members who have one.
      set: { token: sql`excluded.token`, userId: sql`excluded.user_id`, createdAt: sql`excluded.created_at` },
      setWhere: sql`${emailAddressTokensTable.userId} IS DISTINCT FROM excluded.user_id`,
    })
    .returning({ token: emailAddressTokensTable.token });
  if (row) return row.token;
  const [kept] = await executor
    .select({ token: emailAddressTokensTable.token })
    .from(emailAddressTokensTable)
    .where(and(eq(emailAddressTokensTable.kind, "member_list"), eq(emailAddressTokensTable.addressNormalized, addressNormalized)));
  return kept!.token;
}

/** Token shape: what `newToken` makes. Anything else is not looked up. */
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{32}$/;

/**
 * The member a `member_list` token still speaks for, with their current
 * address as stored (the page shows it, David 2026-12-02), or null. Its authority
 * ends with the association it was issued for: the member is gone, or the
 * address is no longer theirs (an address change also deletes the token,
 * `retireMemberListTokensOnAddressChange`, so a member who later returns to
 * the address does not revive it). An `invite` token never resolves here.
 *
 * `lock` reads the member's row FOR SHARE, so in the caller's transaction no
 * address change can commit between this answer and what the caller does
 * with it: a request already authorised finishes before the change, or the
 * change commits first and the token answers null.
 */
export async function resolveMemberListToken(executor: Executor, token: unknown, lock = false): Promise<{ userId: string; email: string } | null> {
  if (typeof token !== "string" || !TOKEN_SHAPE.test(token)) return null;
  const [issued] = await executor
    .select({ userId: emailAddressTokensTable.userId, addressNormalized: emailAddressTokensTable.addressNormalized })
    .from(emailAddressTokensTable)
    .where(and(eq(emailAddressTokensTable.token, token), eq(emailAddressTokensTable.kind, "member_list")))
    .limit(1);
  if (!issued?.userId) return null;
  const memberQ = executor.select({ email: usersTable.email }).from(usersTable).where(eq(usersTable.id, issued.userId));
  const [member] = lock ? await memberQ.for("share") : await memberQ;
  if (!member?.email || normalizeAddress(member.email) !== issued.addressNormalized) return null;
  // Read again under the lock: a retirement that committed before it was taken has deleted the row.
  if (lock) {
    const [still] = await executor
      .select({ id: emailAddressTokensTable.id })
      .from(emailAddressTokensTable)
      .where(and(eq(emailAddressTokensTable.token, token), eq(emailAddressTokensTable.userId, issued.userId)));
    if (!still) return null;
  }
  return { userId: issued.userId, email: member.email };
}

/**
 * End every unsubscribe link a member's list email carried, when their
 * address really changes (its normal form differs, a clearing included).
 * Called in the transaction that writes the new address — both writers:
 * confirming an email change (routes/localAuth.ts) and an admin's edit
 * (routes/admin.ts). A save that leaves the address as it was keeps the
 * links. Choices and their history are untouched: ending a credential
 * changes no one's choices. Returns how many were retired.
 */
export async function retireMemberListTokensOnAddressChange(
  executor: Executor,
  userId: string,
  previousEmail: string | null | undefined,
  nextEmail: string | null | undefined,
): Promise<number> {
  const before = previousEmail ? normalizeAddress(previousEmail) : null;
  const after = nextEmail ? normalizeAddress(nextEmail) : null;
  if (before === after) return 0;
  const retired = await executor
    .delete(emailAddressTokensTable)
    .where(and(eq(emailAddressTokensTable.userId, userId), eq(emailAddressTokensTable.kind, "member_list")))
    .returning({ id: emailAddressTokensTable.id });
  return retired.length;
}

// ── The delivery gate ────────────────────────────────────────────────────────

/** Why a list email was held back at delivery (Queue Health reads `skipped`). */
export const LIST_SKIP_REASONS = [
  "recipient_unsubscribed",
  "recipient_address_changed",
  "legacy_list_mail_retired",
] as const;
export type ListSkipReason = (typeof LIST_SKIP_REASONS)[number];

/**
 * Whether a list email written for `memberId` may go to `address` now: the
 * member's choice for `topic` is on and the address is still theirs. `lock`
 * reads both rows FOR SHARE, so a change of choice or address cannot commit
 * between this answer and the end of the transaction that asked it. A job with
 * no member binding was written by a release before this one, and is retired.
 */
export async function listDeliveryBlock(
  executor: Executor,
  memberId: string | null | undefined,
  topic: EmailListTopic,
  address: string,
  lock = false,
): Promise<ListSkipReason | null> {
  if (!memberId) return "legacy_list_mail_retired";
  const userQ = executor.select({ email: usersTable.email }).from(usersTable).where(eq(usersTable.id, memberId));
  const [user] = lock ? await userQ.for("share") : await userQ;
  if (!user?.email || normalizeAddress(user.email) !== normalizeAddress(address)) return "recipient_address_changed";
  const choiceQ = executor
    .select({ subscribed: emailListChoicesTable.subscribed })
    .from(emailListChoicesTable)
    .where(and(eq(emailListChoicesTable.userId, memberId), eq(emailListChoicesTable.topic, topic)));
  const [choice] = lock ? await choiceQ.for("share") : await choiceQ;
  return choice?.subscribed ? null : "recipient_unsubscribed";
}

// ── The cutover ──────────────────────────────────────────────────────────────

/**
 * Finish as skipped every Fact of the Day job an earlier release queued (no
 * member binding, so no unsubscribe content) that was never attempted. A job
 * that was attempted is left to the never-twice protocol, and the delivery
 * gate holds it back anyway. Account mail is untouched. Returns the count.
 */
export async function retireLegacyListMail(executor: Executor = db): Promise<number> {
  const retired = await executor
    .update(asyncJobsTable)
    .set({
      status: "done",
      result: { skipped: true, reason: "legacy_list_mail_retired" },
      updatedAt: new Date(),
    })
    .where(and(
      eq(asyncJobsTable.queue, "email"),
      eq(asyncJobsTable.status, "pending"),
      eq(asyncJobsTable.attempts, 0),
      sql`${asyncJobsTable.payload}->>'kind' = 'fact_of_the_day'`,
      sql`${asyncJobsTable.payload}->>'memberId' IS NULL`,
      sql`COALESCE(${asyncJobsTable.payload}->'delivery'->>'state', 'unsent') = 'unsent'`,
    ))
    .returning({ id: asyncJobsTable.id });
  return retired.length;
}

/**
 * At start, before the daily producer and the email worker: retire the
 * earlier release's queued list mail, then give every onboarded member their
 * choice rows. Neither failure stops the start — the delivery gate holds back
 * unbound list mail, and a member with no rows is off — but each is logged.
 */
export async function prepareListMailAtStart(): Promise<void> {
  try {
    const retired = await retireLegacyListMail();
    const backfilled = await backfillListChoices();
    logger.info({ retired, backfilled }, "[email] list-mail cutover: legacy list mail retired, choice rows backfilled");
  } catch (err) {
    logger.error({ err }, "[email] list-mail cutover failed; the delivery gate still holds back unbound list mail");
  }
}

/** Which of `userIds` have `topic` on. */
export async function membersWithChoiceOn(executor: Executor, topic: EmailListTopic, userIds: string[]): Promise<Set<string>> {
  if (userIds.length === 0) return new Set();
  const rows = await executor
    .select({ userId: emailListChoicesTable.userId })
    .from(emailListChoicesTable)
    .where(and(
      eq(emailListChoicesTable.topic, topic),
      eq(emailListChoicesTable.subscribed, true),
      inArray(emailListChoicesTable.userId, userIds),
    ));
  return new Set(rows.map((r) => r.userId));
}
