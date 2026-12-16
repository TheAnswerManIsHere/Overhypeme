/**
 * @purpose The Activity feed's recurring pass (Phase 17 plan 1, increment 6c; Amendment 1, D): the families whose events happen inside payment or rendering transactions are read from the permanent record after commit and written as one entry per occurrence, so no money or picture transaction ever gains an Activity write. Credits arrived and taken back (the credit ledger through the member statement, a removed Overhype's returned credit included), an Overhype finished or failed with its credit returned and "made from your fact" for a public Overhype (the settlement record), and membership started, renewed, set to end, ending undone and ended (membership history; a renewal is a paid invoice after the subscription's first).
 * @subsystem community
 *
 * How it stays complete and quiet (two running-state rows in `admin_config`, after `renderApprovalAudit.ts`; the
 * plan adds no table for increment 6):
 * - **The cutoff** (`ACTIVITY_PASS_SINCE_KEY`) is set once, at this release's first run, and never moved. No span
 *   ever starts before it, so nothing that happened before 6c shipped is reported ("no backfill").
 * - **The watermark** (`ACTIVITY_PASS_SCANNED_TO_KEY`) is how far a complete run has read. Each run reads from the
 *   later of the cutoff and the watermark less an overlap, up to its own start. The overlap catches a row whose
 *   transaction committed after an earlier run read past its time.
 * - Every entry has its occurrence identity, so a span read twice writes nothing twice.
 * - The watermark moves only after the whole span is written: an interrupted run's entries are written by the
 *   next one.
 *
 * Activity decides nothing: this pass only reads the records, and no caller reads an entry to gate payment,
 * credit, membership or rendering.
 */
import { sql, type SQL } from "drizzle-orm";
import { db } from "@workspace/db";
import type { MemberCreditLine } from "@workspace/api-zod";
import { recordActivity, type ActivityKind } from "./activityRecord";
import { recordMadeFromFact } from "./activity";
import { memberCreditStatement } from "./credits/statement";
import { resolveCreditMode, visibleInMode } from "./credits/mode";
import { attemptIdOfRef } from "./credits/pictures";
import { itemHref, publiclyAvailable } from "./itemStatus";
import { MEMBER_PICTURE_IMAGE_TYPE } from "./memberPictures/settlement";
// The running-state rows in admin_config, registered in settingsRegistry.ts and refused by the generic setting route.
import { ACTIVITY_PASS_SCANNED_TO_KEY, ACTIVITY_PASS_SINCE_KEY, creditEventKey } from "./activityPassKeys";

export { ACTIVITY_PASS_SCANNED_TO_KEY, ACTIVITY_PASS_SINCE_KEY };

/** How far before the watermark each run starts reading: longer than any transaction that writes these records. */
export const ACTIVITY_PASS_OVERLAP_MS = 60 * 60 * 1000;



/** Membership history events, by the Activity family each one is. A renewal is decided per row (`renewalSql`). */
const MEMBERSHIP_EVENTS: Record<string, ActivityKind> = {
  subscription_activated: "membership_started",
  lifetime_purchase: "membership_started",
  admin_grant: "membership_started",
  subscription_set_to_end: "membership_set_to_end",
  subscription_end_undone: "membership_ending_undone",
  subscription_cancelled: "membership_ended",
  admin_revoke: "membership_ended",
  // Not `refund`: a subscription invoice's refund is written as one too, for the record, and ends nothing.
};

/**
 * One span of the record. `users`, when given, reads only those members' rows: for tests, which run beside other
 * suites in one database and must not write entries for members they do not own. The recurring run never sets it.
 */
interface Span { from: Date; to: Date; users?: readonly string[] }

export interface ActivityPassCounts {
  credits: number;
  overhypesFinished: number;
  overhypesFailed: number;
  madeFromFact: number;
  membership: number;
}

/**
 * One run: read the span, write what it holds, then move the watermark. Throws when any family could not be
 * read or written, leaving the watermark where it was. Returns how many entries were written now.
 */
export async function runActivityPass(opts: { users?: readonly string[] } = {}): Promise<ActivityPassCounts> {
  // The run's end, read to the millisecond: a row stamped later within that millisecond falls past it and is
  // read by the next run, inside its overlap.
  const { rows: [clock] } = await db.execute<{ now: string }>(sql`SELECT now() AS now`);
  const to = new Date(clock!.now);
  // The first run of this release sets the cutoff and the watermark to its own start; a later run leaves them.
  await setStateOnce(ACTIVITY_PASS_SINCE_KEY, to, "Activity pass reports events since",
    "Set once by the first run of the Activity feed's recurring pass (Phase 17 plan 1, increment 6c): nothing earlier is reported. Not edited.");
  await setStateOnce(ACTIVITY_PASS_SCANNED_TO_KEY, to, "Activity pass has read up to",
    "How far the Activity feed's recurring pass has read the permanent record (Phase 17 plan 1, increment 6c). Moved by the pass only. Not edited.");
  const since = await readState(ACTIVITY_PASS_SINCE_KEY);
  const scannedTo = await readState(ACTIVITY_PASS_SCANNED_TO_KEY);
  const from = new Date(Math.max(since.getTime(), scannedTo.getTime() - ACTIVITY_PASS_OVERLAP_MS));
  const counts = await recordSpan({ from, to, users: opts.users });
  // Forward only: a slower run that started earlier never moves it back.
  await db.execute(sql`
    UPDATE admin_config SET value = ${to.toISOString()}, updated_at = now()
    WHERE key = ${ACTIVITY_PASS_SCANNED_TO_KEY} AND value::timestamptz < ${to.toISOString()}::timestamptz`);
  return counts;
}

async function setStateOnce(key: string, at: Date, label: string, description: string): Promise<void> {
  await db.execute(sql`
    INSERT INTO admin_config (key, value, data_type, label, description)
    VALUES (${key}, ${at.toISOString()}, 'text', ${label}, ${description})
    ON CONFLICT (key) DO NOTHING`);
}

async function readState(key: string): Promise<Date> {
  const { rows: [row] } = await db.execute<{ value: string }>(sql`SELECT value FROM admin_config WHERE key = ${key}`);
  const at = new Date(row?.value ?? "");
  if (Number.isNaN(at.getTime())) throw new Error(`[activity] running state ${key} is not a time: ${row?.value ?? "missing"}`);
  return at;
}

/** Every family's entries for one span. Exported for tests, which choose the span. */
export async function recordSpan(span: Span): Promise<ActivityPassCounts> {
  const delivered = await deliveries(span);
  return {
    credits: await recordCreditLines(span),
    overhypesFinished: await recordOverhypesFinished(delivered),
    overhypesFailed: await recordOverhypesFailed(span),
    madeFromFact: await recordOverhypesMadeFromFact(delivered),
    membership: await recordMembershipEvents(span),
  };
}

const inSpan = (column: SQL, s: Span) =>
  sql`${column} >= ${s.from.toISOString()}::timestamptz AND ${column} < ${s.to.toISOString()}::timestamptz`;
const forUsers = (column: SQL, s: Span) =>
  s.users ? sql`${column} IN (${sql.join(s.users.map((u) => sql`${u}`), sql`, `)})` : sql`TRUE`;

/**
 * Credits arrived and taken back, and a removed Overhype's returned credit: the statement's own lines, so the
 * same grouping, the same Stripe mode visibility and the same cover lines a member reads in their history.
 * An Overhype's spend-and-return line is the Overhype family's, not this one.
 */
async function recordCreditLines(span: Span): Promise<number> {
  // Every line dated in the span is among the member's newest, and there is at most one per ledger row written
  // since the span began: that count is the statement's page.
  const { rows: members } = await db.execute<{ user_id: string; n: number }>(sql`
    SELECT user_id, count(*)::int AS n FROM credit_ledger c WHERE c.created_at >= ${span.from.toISOString()}::timestamptz AND ${forUsers(sql`c.user_id`, span)} GROUP BY user_id`);
  let written = 0;
  for (const m of members) {
    const statement = await memberCreditStatement(m.user_id, m.n, db);
    for (const line of statement.lines) {
      const at = new Date(line.createdAt);
      if (at < span.from || at >= span.to) continue;
      if (await recordCreditLine(m.user_id, line, at)) written++;
    }
  }
  return written;
}

async function recordCreditLine(userId: string, line: MemberCreditLine, at: Date): Promise<boolean> {
  if (line.kind === "picture" || line.credits === 0) return false;
  const data: Record<string, unknown> = { lineKind: line.kind, credits: Math.abs(line.credits) };
  if (line.kind === "picture_removed_return") {
    // The picture it was for, kept so the entry still names it after the purge: the line's own ledger row.
    const { rows: [r] } = await db.execute<{ ref: string }>(sql`SELECT ref FROM credit_ledger WHERE id = ${line.id}`);
    data["attemptId"] = r ? attemptIdOfRef(r.ref) : null;
  }
  return recordActivity(db, {
    userId,
    kind: line.credits > 0 ? "credits_arrived" : "credits_taken_back",
    key: creditEventKey(line.kind, line.id),
    data,
    at,
  });
}

type Delivery = { attempt_id: number; user_id: string; fact_id: number; delivered_at: string; public: boolean | null; arrival_report_id: string | null; image_id: number | null; slug: string | null };

/** The member pictures delivered in the span: the settlement record, with the member's Overhype row when it still has one. */
async function deliveries(span: Span): Promise<Delivery[]> {
  const { rows } = await db.execute<Delivery>(sql`
    SELECT a.id AS attempt_id, a.user_id, a.fact_id, a.member_delivered_at AS delivered_at,
           a.member_delivered_public AS public, a.member_arrival_report_id AS arrival_report_id,
           u.id AS image_id, u.permalink_slug AS slug
    FROM image_prompt_attempts a
    LEFT JOIN user_ai_images u ON u.attempt_id = a.id AND u.image_type = ${MEMBER_PICTURE_IMAGE_TYPE}
    WHERE a.user_id IS NOT NULL AND ${inSpan(sql`a.member_delivered_at`, span)} AND ${forUsers(sql`a.user_id`, span)}
    ORDER BY a.id`);
  return rows;
}

/**
 * Your Overhype finished: told to its owner at delivery. One that arrived removed under a decided report is
 * not announced as finished: what happened to it is its returned credit, told by the credit family.
 */
async function recordOverhypesFinished(delivered: Delivery[]): Promise<number> {
  let written = 0;
  for (const d of delivered) {
    if (d.arrival_report_id !== null) continue;
    if (await recordActivity(db, {
      userId: d.user_id, kind: "overhype_finished", key: `overhype:finished:${d.attempt_id}`,
      data: { attemptId: d.attempt_id, factId: d.fact_id, href: d.slug ? itemHref("overhype", d.slug) : null },
      at: new Date(d.delivered_at),
    })) written++;
  }
  return written;
}

/**
 * Made from your fact, for an Overhype: only a delivery the settlement record says was genuinely public, and
 * that is still public now, so no entry ever points at a private or removed picture. The fact's submitter,
 * when someone else made it, once per Overhype.
 */
async function recordOverhypesMadeFromFact(delivered: Delivery[]): Promise<number> {
  let written = 0;
  for (const d of delivered) {
    if (d.public !== true || d.image_id === null || !d.slug) continue;
    if (!(await publiclyAvailable(db as never, "overhype", d.image_id))) continue;
    if (await recordMadeFromFact(db, {
      factId: d.fact_id, makerId: d.user_id,
      item: { kind: "overhype", id: d.image_id, href: itemHref("overhype", d.slug) }, at: new Date(d.delivered_at),
    })) written++;
  }
  return written;
}

/**
 * Your Overhype failed, with its credit returned: the settlement's return row (`picture_return`, one per
 * spent lot, so one entry per picture), in the Stripe mode the member's statement shows.
 */
async function recordOverhypesFailed(span: Span): Promise<number> {
  const live = await resolveCreditMode(undefined, db);
  const { rows } = await db.execute<{ attempt_id: number; user_id: string; fact_id: number; at: string }>(sql`
    SELECT a.id AS attempt_id, c.user_id, a.fact_id, min(c.created_at) AS at
    FROM credit_ledger c
    JOIN image_prompt_attempts a ON c.ref = 'picture:' || a.id::text AND a.user_id = c.user_id
    WHERE c.kind = 'picture_return' AND ${inSpan(sql`c.created_at`, span)} AND ${forUsers(sql`c.user_id`, span)} AND ${visibleInMode(live, "c")}
    GROUP BY a.id, c.user_id, a.fact_id
    ORDER BY a.id`);
  let written = 0;
  for (const r of rows) {
    if (await recordActivity(db, {
      userId: r.user_id, kind: "overhype_failed", key: `overhype:failed:${r.attempt_id}`,
      data: { attemptId: r.attempt_id, factId: r.fact_id }, at: new Date(r.at),
    })) written++;
  }
  return written;
}

/**
 * Membership started, renewed, set to end, ending undone and ended: membership history, one entry per row.
 * A paid invoice is a renewal when the same subscription has an earlier paid invoice; its first is the start,
 * which `subscription_activated` already tells.
 */
async function recordMembershipEvents(span: Span): Promise<number> {
  const events = [...Object.keys(MEMBERSHIP_EVENTS), "invoice_paid"];
  const { rows } = await db.execute<{ id: number; user_id: string; event: string; plan: string | null; at: string; renewal: boolean }>(sql`
    SELECT h.id, h.user_id, h.event, h.plan, h.created_at AS at,
           (h.event = 'invoice_paid' AND h.stripe_subscription_id IS NOT NULL AND EXISTS (
             SELECT 1 FROM membership_history p
             WHERE p.event = 'invoice_paid' AND p.stripe_subscription_id = h.stripe_subscription_id AND p.id < h.id)) AS renewal
    FROM membership_history h
    WHERE h.event IN (${sql.join(events.map((e) => sql`${e}`), sql`, `)}) AND ${inSpan(sql`h.created_at`, span)} AND ${forUsers(sql`h.user_id`, span)}
    ORDER BY h.id`);
  let written = 0;
  for (const r of rows) {
    const kind = r.event === "invoice_paid" ? (r.renewal ? "membership_renewed" : null) : MEMBERSHIP_EVENTS[r.event];
    if (!kind) continue;
    if (await recordActivity(db, {
      userId: r.user_id, kind, key: `membership:${r.id}`,
      data: { event: r.event, plan: r.plan }, at: new Date(r.at),
    })) written++;
  }
  return written;
}
