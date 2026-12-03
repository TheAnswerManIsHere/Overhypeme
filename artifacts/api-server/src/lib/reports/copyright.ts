/**
 * @purpose Copyright notices, counter-notices, scheduled restoration and strikes (launch Phase 9, increment 3). A notice is a copyright report plus its true receipt date; accepting it (the Reports page's uphold) removes the item, records a strike and mails the poster a single-purpose counter-notice link; an accepted counter-notice is sent to the complainant and schedules restoration 10 to 14 US federal business days after its receipt; "court action reported" cancels it; restoration lifts that notice's restriction and voids its strike; three active strikes in any twelve months are surfaced to David, never acted on automatically.
 * @subsystem community
 *
 * Plan docs/plans/PLAN_PHASE9_COMMUNITY_TAKEDOWN.md, *Copyright*, *Mail* and
 * *Security*. Nothing here destroys content: restoration lifts only the
 * restrictions the notice's report placed (never a child-safety one), and an
 * item its owner deleted meanwhile stays deleted, which the counter-notice
 * records. The restoration runs from a recurring task
 * (jobs/copyrightRestoration.ts), so it survives restarts.
 */
import { createHash, randomBytes } from "node:crypto";
import { and, eq, inArray, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { db } from "@workspace/db";
import {
  commentsTable,
  contentReportsTable,
  copyrightCounterNoticesTable,
  copyrightNoticesTable,
  copyrightStrikesTable,
  factsTable,
  memesTable,
  uploadImageMetadataTable,
  userAiImagesTable,
  usersTable,
  type ContentReport,
  type CopyrightChannel,
  type CopyrightCounterNotice,
  type CopyrightNotice,
} from "@workspace/db/schema";
import { sendEmail } from "../email";
import { liveContent } from "../contentVisibility";
import { logger } from "../logger";
import { reportOperationalAlert } from "../operationalAlerts";
import { getSiteBaseUrl } from "../siteUrl";
import { setCommentRestriction } from "../comments/lifecycle";
import { ReportActionError, record, type Tx } from "./common";
import { restorationWindow } from "./businessDays";
import {
  counterAcceptedMail,
  counterForwardMail,
  counterRejectedMail,
  courtActionMail,
  removalMail,
  restoredComplainantMail,
  restoredOwnerMail,
  type Mail,
  type RestoredState,
} from "./copyrightMail";
import { ownerEmailOf, referenceFor } from "./mail";
import { childSafetyHoldsTargetSql } from "./preservation";
import { isRestricted, liftRestrictions } from "./restrictions";
import { positiveInt } from "./targets";

/** The page the poster's removal mail links to; the token rides in the fragment, so no request line or log carries it. */
const COUNTER_NOTICE_PAGE_PATH = "/copyright/counter-notice";

/** An accepted counter-notice whose restoration is still to come: not restored, no court action reported. */
const SCHEDULED = and(
  eq(copyrightCounterNoticesTable.status, "accepted"),
  isNull(copyrightCounterNoticesTable.restoredAt),
  isNull(copyrightCounterNoticesTable.courtActionAt),
)!;

/** Three active strikes within any twelve months put "third strike" on the account (plan, *Copyright*; Q9). */
const STRIKE_LIMIT = 3;
const STRIKE_WINDOW_SQL = sql.raw(`interval '12 months'`);

export function hashCounterToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function counterUrl(token: string): string {
  return `${getSiteBaseUrl()}${COUNTER_NOTICE_PAGE_PATH}#t=${encodeURIComponent(token)}`;
}

type Executor = Pick<typeof db, "select" | "insert" | "update" | "execute">;

/** Record a copyright report as a notice: when it truly reached us, and how. Idempotent per report. */
export async function registerNotice(tx: Executor, reportId: number, opts: { receivedAt: Date; channel: CopyrightChannel; enteredBy: string | null }): Promise<void> {
  await tx.insert(copyrightNoticesTable)
    .values({ reportId, receivedAt: opts.receivedAt, channel: opts.channel, enteredBy: opts.enteredBy })
    .onConflictDoNothing();
}

/** The notice row of a copyright report, locked; made (as a form notice received with the report) if an older report has none. */
async function lockedNotice(tx: Tx, report: ContentReport): Promise<CopyrightNotice> {
  await registerNotice(tx, report.id, { receivedAt: report.createdAt, channel: "form", enteredBy: null });
  const [n] = await tx.select().from(copyrightNoticesTable).where(eq(copyrightNoticesTable.reportId, report.id)).for("update");
  return n!;
}

async function liveUser(tx: Executor, id: unknown): Promise<string | null> {
  if (typeof id !== "string" || !id) return null;
  const [u] = await tx.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.id, id)).limit(1);
  return u?.id ?? null;
}

/**
 * The enqueue the removal mail goes through, inside the accepting
 * transaction. A seam only so a test can make the queue refuse.
 */
export const removalMailer = {
  enqueue: (tx: Tx, payload: Parameters<typeof sendEmail>[0]) => sendEmail(payload, tx, { insertUnderTestKey: false }),
};

/**
 * Accepting a notice, inside the uphold's decision (lib/reports/actions.ts):
 * the strike against the poster (once per notice), a fresh counter-notice
 * token, and the poster's removal mail carrying it, queued in the same
 * transaction. The mail is the only place the token exists, so the decision
 * and its mail commit together or not at all (Codex, PR #1556 round 1; the
 * rule verification links already keep, routes/localAuth.ts). The removal
 * itself is the uphold's restriction.
 */
export async function acceptNoticeIn(tx: Tx, report: ContentReport): Promise<{ struck: boolean }> {
  const notice = await lockedNotice(tx, report);
  const token = randomBytes(32).toString("base64url");
  await tx.update(copyrightNoticesTable).set({ counterTokenHash: hashCounterToken(token) }).where(eq(copyrightNoticesTable.id, notice.id));
  const owner = await liveUser(tx, report.targetSnapshot.ownerId);
  const struck = owner
    ? (await tx.insert(copyrightStrikesTable).values({ noticeId: notice.id, userId: owner }).onConflictDoNothing().returning({ id: copyrightStrikesTable.id })).length > 0
    : false;
  const [u] = owner ? await tx.select({ email: usersTable.email }).from(usersTable).where(eq(usersTable.id, owner)).limit(1) : [];
  if (u?.email) {
    const work = typeof report.form.work === "string" ? report.form.work : null;
    try {
      await removalMailer.enqueue(tx, { to: u.email, kind: "report_owner_notice", ...removalMail(report.targetKind, referenceFor(report.id), work, counterUrl(token), struck) });
    } catch (err) {
      logger.error({ err, reportId: report.id }, "[copyright] removal mail could not be queued; the acceptance is rolled back");
      throw new ReportActionError(503, "The poster's email could not be queued, so nothing was changed. Try again.");
    }
    await tx.update(contentReportsTable).set({ ownerNotifiedAt: new Date() }).where(eq(contentReportsTable.id, report.id));
  }
  return { struck };
}

async function send(to: string | null | undefined, kind: "report_owner_notice" | "report_outcome", mail: Mail, context: Record<string, unknown>): Promise<boolean> {
  if (!to) return false;
  try {
    await sendEmail({ to, kind, ...mail });
    return true;
  } catch (err) {
    logger.warn({ err, ...context }, "[copyright] mail not queued");
    return false;
  }
}

/** Where a counter-notice's outcome goes: the address its sender gave, else the poster's account. */
async function counterRecipient(c: CopyrightCounterNotice, report: ContentReport): Promise<string | null> {
  return c.email ?? (await ownerEmailOf(report));
}


// ─── Counter-notices ────────────────────────────────────────────────────────

/** What a counter-notice page may show about the notice its link is bound to: enough to identify the material, nothing of the complainant's. */
export interface CounterNoticeContext {
  reference: string;
  kind: ContentReport["targetKind"];
  removedOn: string | null;
  what: string | null;
  work: string | null;
  open: boolean;
}

async function noticeWithReport(where: ReturnType<typeof eq>): Promise<{ notice: CopyrightNotice; report: ContentReport } | null> {
  const [row] = await db.select({ notice: copyrightNoticesTable, report: contentReportsTable })
    .from(copyrightNoticesTable)
    .innerJoin(contentReportsTable, eq(contentReportsTable.id, copyrightNoticesTable.reportId))
    .where(where).limit(1);
  return row ?? null;
}

/** Whether a counter-notice can still change anything: the notice was accepted and its material is not yet restored. */
async function counterOpen(notice: CopyrightNotice, report: ContentReport, executor: Executor = db): Promise<boolean> {
  if (report.resolution !== "upheld") return false;
  const [restored] = await executor.select({ id: copyrightCounterNoticesTable.id }).from(copyrightCounterNoticesTable)
    .where(and(eq(copyrightCounterNoticesTable.noticeId, notice.id), isNotNull(copyrightCounterNoticesTable.restoredAt))).limit(1);
  return !restored;
}

function describe(report: ContentReport): string | null {
  const s = report.targetSnapshot;
  if (typeof s.slug === "string") return `${getSiteBaseUrl()}/${report.targetKind === "overhype" ? "o" : "m"}/${s.slug}`;
  if (typeof s.text === "string") return s.text.slice(0, 280);
  return null;
}

/** The notice a counter-notice link names, or null for a link that names none. */
export async function counterNoticeContext(token: string): Promise<{ noticeId: number; context: CounterNoticeContext } | null> {
  if (!token || token.length > 200) return null;
  const found = await noticeWithReport(eq(copyrightNoticesTable.counterTokenHash, hashCounterToken(token)));
  if (!found) return null;
  const { notice, report } = found;
  // The link shows nothing of an item a minor report holds or child safety
  // governs, as the Reports page and the Copyright list don't.
  const held = await db.execute<{ held: boolean }>(
    sql`SELECT ${childSafetyHoldsTargetSql(sql`${report.targetKind}`, sql`${report.targetKey}`)} AS held`,
  );
  return {
    noticeId: notice.id,
    context: {
      reference: referenceFor(report.id),
      kind: report.targetKind,
      removedOn: report.closedAt?.toISOString() ?? null,
      what: held.rows[0]?.held ? null : describe(report),
      work: typeof report.form.work === "string" ? report.form.work : null,
      open: await counterOpen(notice, report),
    },
  };
}

export interface CounterSubmission {
  name: string;
  email: string | null;
  address: string;
  phone: string;
  signature: string;
  material: string;
  receivedAt: Date;
  channel: CopyrightChannel;
  enteredBy: string | null;
}

/** Record a counter-notice against an accepted notice whose material is not restored. */
export async function submitCounterNotice(noticeId: number, input: CounterSubmission): Promise<number> {
  return db.transaction(async (tx) => {
    const [n] = await tx.select().from(copyrightNoticesTable).where(eq(copyrightNoticesTable.id, noticeId)).for("update");
    if (!n) throw new ReportActionError(404, "No such notice.");
    const [report] = await tx.select().from(contentReportsTable).where(eq(contentReportsTable.id, n.reportId)).limit(1);
    if (!report || !(await counterOpen(n, report, tx))) {
      throw new ReportActionError(409, "This notice is not open to a counter-notice: nothing was removed under it, or the material is already restored.");
    }
    const [row] = await tx.insert(copyrightCounterNoticesTable).values({
      noticeId, receivedAt: input.receivedAt, channel: input.channel, enteredBy: input.enteredBy,
      name: input.name, email: input.email, address: input.address, phone: input.phone, signature: input.signature,
      statement: { material: input.material, mistake: true, jurisdiction: true, service: true },
    }).returning({ id: copyrightCounterNoticesTable.id });
    if (input.enteredBy) {
      await record(tx, input.enteredBy, "copyright_counter_entered", report, { counterNoticeId: row!.id, channel: input.channel, receivedAt: input.receivedAt.toISOString() });
    }
    return row!.id;
  });
}


/** One counter-notice decision: under the counter-notice's lock, with its notice and report. */
async function onCounter<T>(counterId: number, fn: (tx: Tx, c: CopyrightCounterNotice, notice: CopyrightNotice, report: ContentReport) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    const [c] = await tx.select().from(copyrightCounterNoticesTable).where(eq(copyrightCounterNoticesTable.id, counterId)).for("update");
    if (!c) throw new ReportActionError(404, "No such counter-notice.");
    const [notice] = await tx.select().from(copyrightNoticesTable).where(eq(copyrightNoticesTable.id, c.noticeId)).for("update");
    const [report] = await tx.select().from(contentReportsTable).where(eq(contentReportsTable.id, notice!.reportId)).limit(1);
    return fn(tx, c, notice!, report!);
  });
}

function counterContent(c: CopyrightCounterNotice) {
  return { name: c.name, address: c.address, phone: c.phone, email: c.email, signature: c.signature, material: typeof c.statement.material === "string" ? c.statement.material : null };
}

/**
 * Accept a counter-notice: schedule the restoration 10 to 14 business days
 * from its receipt, send it to the complainant by email (or leave it for
 * David to post when they left no address), and tell the poster.
 */
export async function acceptCounterNotice(counterId: number, adminId: string, note: string | null): Promise<{ forwarded: boolean; restoreAfter: string; restoreBy: string }> {
  const { c, report, window } = await onCounter(counterId, async (tx, c, notice, report) => {
    if (c.status !== "received") throw new ReportActionError(409, "This counter-notice is already decided.");
    if (!(await counterOpen(notice, report, tx))) throw new ReportActionError(409, "This notice is not open to a counter-notice.");
    const [other] = await tx.select({ id: copyrightCounterNoticesTable.id }).from(copyrightCounterNoticesTable)
      .where(and(eq(copyrightCounterNoticesTable.noticeId, notice.id), eq(copyrightCounterNoticesTable.status, "accepted"))).limit(1);
    if (other) throw new ReportActionError(409, "Another counter-notice on this notice is already accepted.");
    const window = restorationWindow(c.receivedAt);
    await tx.update(copyrightCounterNoticesTable).set({
      status: "accepted", decidedAt: new Date(), decidedBy: adminId, decisionNote: note, ...window,
    }).where(eq(copyrightCounterNoticesTable.id, counterId));
    await record(tx, adminId, "copyright_counter_accepted", report, { counterNoticeId: counterId, note, restoreAfter: window.restoreAfter.toISOString(), restoreBy: window.restoreBy.toISOString() });
    return { c, report, window };
  });
  const reference = referenceFor(report.id);
  const forwarded = await send(report.reporterEmail, "report_outcome", counterForwardMail(reference, counterContent(c), c.receivedAt, window.restoreAfter, window.restoreBy), { counterId });
  if (forwarded) {
    await db.update(copyrightCounterNoticesTable).set({ forwardedAt: new Date(), forwardedHow: "email" }).where(eq(copyrightCounterNoticesTable.id, counterId));
  }
  await send(await counterRecipient(c, report), "report_owner_notice", counterAcceptedMail(report.targetKind, reference, window.restoreAfter, window.restoreBy, forwarded), { counterId });
  return { forwarded, restoreAfter: window.restoreAfter.toISOString(), restoreBy: window.restoreBy.toISOString() };
}

export async function rejectCounterNotice(counterId: number, adminId: string, note: string | null): Promise<void> {
  const { c, report } = await onCounter(counterId, async (tx, c, _notice, report) => {
    if (c.status !== "received") throw new ReportActionError(409, "This counter-notice is already decided.");
    await tx.update(copyrightCounterNoticesTable).set({ status: "rejected", decidedAt: new Date(), decidedBy: adminId, decisionNote: note })
      .where(eq(copyrightCounterNoticesTable.id, counterId));
    await record(tx, adminId, "copyright_counter_rejected", report, { counterNoticeId: counterId, note });
    return { c, report };
  });
  await send(await counterRecipient(c, report), "report_owner_notice", counterRejectedMail(referenceFor(report.id), note), { counterId });
}

/** Record that an accepted counter-notice was sent to the complainant by post (they left no email). */
export async function recordCounterPosted(counterId: number, adminId: string): Promise<void> {
  await onCounter(counterId, async (tx, c, _notice, report) => {
    if (c.status !== "accepted") throw new ReportActionError(409, "Only an accepted counter-notice is sent on.");
    if (c.forwardedAt) throw new ReportActionError(409, "This counter-notice was already sent on.");
    await tx.update(copyrightCounterNoticesTable).set({ forwardedAt: new Date(), forwardedHow: "post" }).where(eq(copyrightCounterNoticesTable.id, counterId));
    await record(tx, adminId, "copyright_counter_posted", report, { counterNoticeId: counterId });
  });
}

/** "Court action reported": the complainant says they filed one; the restoration is cancelled. */
export async function reportCourtAction(counterId: number, adminId: string, note: string): Promise<void> {
  const { c, report } = await onCounter(counterId, async (tx, c, _notice, report) => {
    if (c.status !== "accepted") throw new ReportActionError(409, "Only an accepted counter-notice has a restoration to cancel.");
    if (c.restoredAt) throw new ReportActionError(409, "The material is already restored.");
    if (c.courtActionAt) throw new ReportActionError(409, "A court action is already recorded.");
    await tx.update(copyrightCounterNoticesTable).set({ courtActionAt: new Date(), courtActionBy: adminId, courtActionNote: note })
      .where(eq(copyrightCounterNoticesTable.id, counterId));
    await record(tx, adminId, "copyright_court_action", report, { counterNoticeId: counterId, note });
    return { c, report };
  });
  await send(await counterRecipient(c, report), "report_owner_notice", courtActionMail(referenceFor(report.id)), { counterId });
}

// ─── Restoration ────────────────────────────────────────────────────────────

/** Whether the item a report names still exists for its owner (not deleted by them or with their account). */
async function stillThere(tx: Executor, report: ContentReport): Promise<boolean> {
  const id = positiveInt(report.targetKey);
  switch (report.targetKind) {
    case "photo": {
      const [r] = await tx.select({ live: liveContent(uploadImageMetadataTable) }).from(uploadImageMetadataTable).where(eq(uploadImageMetadataTable.objectPath, report.targetKey)).limit(1);
      return !!r?.live;
    }
    case "meme": {
      if (id === null) return false;
      const [r] = await tx.select({ live: liveContent(memesTable) }).from(memesTable).where(eq(memesTable.id, id)).limit(1);
      return !!r?.live;
    }
    case "overhype": {
      if (id === null) return false;
      const [r] = await tx.select({ live: liveContent(userAiImagesTable) }).from(userAiImagesTable).where(eq(userAiImagesTable.id, id)).limit(1);
      return !!r?.live;
    }
    case "fact": {
      if (id === null) return false;
      const [r] = await tx.select({ id: factsTable.id }).from(factsTable).where(eq(factsTable.id, id)).limit(1);
      return !!r;
    }
    case "comment": {
      if (id === null) return false;
      const [r] = await tx.select({ id: commentsTable.id }).from(commentsTable).where(eq(commentsTable.id, id)).limit(1);
      return !!r;
    }
  }
}

const RESTORE_REASON = "restored after a counter-notice";

/**
 * Restore one counter-notice's material, once its window has opened: lift
 * the restrictions its notice's report placed (never another's, never a
 * child-safety one), void the notice's strike, and tell both sides. False when
 * it was not due, or already restored or cancelled (another run won).
 */
export async function restoreCounterNotice(counterId: number, now = new Date()): Promise<boolean> {
  const done = await db.transaction(async (tx) => {
    const [c] = await tx.select().from(copyrightCounterNoticesTable).where(eq(copyrightCounterNoticesTable.id, counterId)).for("update");
    if (!c || c.status !== "accepted" || c.restoredAt || c.courtActionAt || !c.restoreAfter || c.restoreAfter > now) return null;
    const [notice] = await tx.select().from(copyrightNoticesTable).where(eq(copyrightNoticesTable.id, c.noticeId)).limit(1);
    const [report] = await tx.select().from(contentReportsTable).where(eq(contentReportsTable.id, notice!.reportId)).limit(1);
    const by = { liftedBy: null, reason: RESTORE_REASON };
    const commentId = report!.targetKind === "comment" ? positiveInt(report!.targetKey) : null;
    if (commentId !== null) await setCommentRestriction(commentId, { lift: { reportId: report!.id }, by }, tx);
    else await liftRestrictions(tx, { reportId: report!.id }, by);
    await tx.update(copyrightStrikesTable).set({ voidedAt: now, voidReason: RESTORE_REASON })
      .where(and(eq(copyrightStrikesTable.noticeId, notice!.id), isNull(copyrightStrikesTable.voidedAt)));
    const there = await stillThere(tx, report!);
    const restoreNote = there ? null : "The item was deleted before restoration; there was nothing to bring back.";
    await tx.update(copyrightCounterNoticesTable).set({ restoredAt: now, restoreNote }).where(eq(copyrightCounterNoticesTable.id, counterId));
    await record(tx, null, "copyright_restored", report!, { counterNoticeId: counterId, late: c.restoreBy !== null && now > c.restoreBy, itemGone: !there });
    return { c, report: report!, there };
  });
  if (!done) return false;
  const { c, report, there } = done;
  const reference = referenceFor(report.id);
  const state: RestoredState = !there ? "gone" : (await isRestricted(report.targetKind, report.targetKey)) ? "still_hidden" : "visible";
  await send((await ownerEmailOf(report)) ?? c.email, "report_owner_notice", restoredOwnerMail(report.targetKind, reference, state), { counterId });
  await send(report.reporterEmail, "report_outcome", restoredComplainantMail(reference), { counterId });
  return true;
}

interface RestorationRun { restored: number; overdue: number }

/** The recurring run: every accepted counter-notice whose window has opened is restored; one still unrestored past its window's end raises an alert. */
export async function runCopyrightRestorations(now = new Date()): Promise<RestorationRun> {
  const due = await db.select({ id: copyrightCounterNoticesTable.id }).from(copyrightCounterNoticesTable).where(and(SCHEDULED, lte(copyrightCounterNoticesTable.restoreAfter, now))).orderBy(copyrightCounterNoticesTable.restoreAfter).limit(100);
  let restored = 0;
  for (const { id } of due) {
    try {
      if (await restoreCounterNotice(id, now)) restored++;
    } catch (err) {
      logger.error({ err, counterId: id }, "[copyright] restoration failed; retried next run");
    }
  }
  const [{ overdue }] = await db.select({ overdue: sql<number>`count(*)::int` }).from(copyrightCounterNoticesTable).where(and(SCHEDULED, lte(copyrightCounterNoticesTable.restoreBy, now)));
  if (overdue > 0) reportOperationalAlert("report_attention", { copyrightRestorationOverdue: overdue });
  if (restored || overdue) logger.info({ restored, overdue }, "[copyright] restoration run");
  return { restored, overdue };
}

// ─── Strikes ────────────────────────────────────────────────────────────────

export interface StrikeStanding {
  /** Active (unvoided) strikes struck in the last twelve months. */
  recent: number;
  /** Three active strikes fall within some twelve months: David is shown "end this account?". */
  thirdStrike: boolean;
}

/** The strike standing of each named account; an account with no active strike is absent. */
export async function strikeStanding(userIds: string[]): Promise<Map<string, StrikeStanding>> {
  const out = new Map<string, StrikeStanding>();
  const ids = [...new Set(userIds.filter(Boolean))];
  if (ids.length === 0) return out;
  const rows = await db.execute<{ user_id: string; recent: number; third: boolean }>(sql`
    SELECT s.user_id,
      count(*) FILTER (WHERE s.struck_at > now() - ${STRIKE_WINDOW_SQL})::int AS recent,
      bool_or((
        SELECT count(*) FROM copyright_strikes s2
        WHERE s2.user_id = s.user_id AND s2.voided_at IS NULL
          AND s2.struck_at >= s.struck_at AND s2.struck_at < s.struck_at + ${STRIKE_WINDOW_SQL}
      ) >= ${STRIKE_LIMIT}) AS third
    FROM copyright_strikes s
    WHERE s.voided_at IS NULL AND s.user_id IN (${sql.join(ids.map((i) => sql`${i}`), sql`, `)})
    GROUP BY s.user_id
  `);
  for (const r of rows.rows) out.set(r.user_id, { recent: r.recent, thirdStrike: r.third });
  return out;
}

/** The notices on the admin Copyright list, newest first, with their counter-notices and strike. */
export const NOTICE_PAGE = 50;

/** Where a page of the Copyright list starts: below this (receipt, id), newest first. */
export interface NoticeCursor { receivedAt: Date; id: number }

/**
 * One page of notices, newest first, and the cursor for the next: every
 * notice stays reachable however many arrive after it (Codex, PR #1556
 * round 1), so an old one's counter-notice controls are never out of reach.
 */
export async function listNotices(before: NoticeCursor | null = null, limit = NOTICE_PAGE) {
  const rows = await db.select({ notice: copyrightNoticesTable, report: contentReportsTable })
    .from(copyrightNoticesTable)
    .innerJoin(contentReportsTable, eq(contentReportsTable.id, copyrightNoticesTable.reportId))
    .where(before ? sql`(${copyrightNoticesTable.receivedAt}, ${copyrightNoticesTable.id}) < (${before.receivedAt.toISOString()}::timestamptz, ${before.id})` : undefined)
    .orderBy(sql`${copyrightNoticesTable.receivedAt} DESC`, sql`${copyrightNoticesTable.id} DESC`)
    .limit(limit + 1);
  const more = rows.length > limit;
  if (more) rows.pop();
  const last = rows[rows.length - 1];
  const next: NoticeCursor | null = more && last ? { receivedAt: last.notice.receivedAt, id: last.notice.id } : null;
  const ids = rows.map((r) => r.notice.id);
  const [counters, strikes] = ids.length === 0 ? [[], []] : await Promise.all([
    db.select().from(copyrightCounterNoticesTable).where(inArray(copyrightCounterNoticesTable.noticeId, ids)).orderBy(copyrightCounterNoticesTable.receivedAt),
    db.select().from(copyrightStrikesTable).where(inArray(copyrightStrikesTable.noticeId, ids)),
  ]);
  return { rows, counters, strikes, next };
}

/** Counter-notices waiting on David: received and undecided, or accepted with the complainant not yet sent it. */
export async function counterNoticesWaiting(): Promise<number> {
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(copyrightCounterNoticesTable).where(sql`
    ${copyrightCounterNoticesTable.status} = 'received'
    OR (${copyrightCounterNoticesTable.status} = 'accepted' AND ${copyrightCounterNoticesTable.forwardedAt} IS NULL AND ${copyrightCounterNoticesTable.restoredAt} IS NULL)`);
  return n;
}
