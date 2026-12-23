/**
 * @purpose What David does with a report on the Reports page (launch Phase 9, increment 2): uphold it (the item stays hidden, an intimate image's confirmed copies with it), dismiss it (its restrictions lift), lift one restriction, and for an involves-a-minor report the one audited "view to assess", the hand-off to child safety, or "not a child-safety matter". Nothing here destroys content; every action is audited with its actor and reason.
 * @subsystem community
 *
 * Plan docs/plans/PLAN_PHASE9_COMMUNITY_TAKEDOWN.md, *Nothing in the report
 * workflow destroys content* and *Involves a minor (Q12)*. Once child safety
 * accepts a hand-off its restriction (`cause = 'child_safety'`) governs the
 * item: no dismissal, lift or restoration releases it (`liftRestrictions`
 * never lifts one), and every handling copy of the item is marked governed.
 */
import { returnCreditsUnderReport } from "../memberPictures/removalReturn";
import { and, eq, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { db } from "@workspace/db";
import {
  contentReportsTable,
  contentRestrictionsTable,
  factsTable,
  handlingCopiesTable,
  memesTable,
  quarantinedMemesTable,
  usersTable,
  type ContentReport,
  type ReportTargetKind,
} from "@workspace/db/schema";
import { setCommentRestriction } from "../comments/lifecycle";
import { ObjectStorageService } from "../objectStorage";
import { quarantineImage } from "../moderation/quarantine";
import { reportOperationalAlert } from "../operationalAlerts";
import { logger } from "../logger";
import { childSafetyGoverns, isRestricted, liftRestrictions, lockReportTarget, placeRestriction, settleLifted, type RestrictionInput } from "./restrictions";
import { releaseClaims } from "./preservation";
import { copyExpiryFor, readStoredOrMissing } from "./handlingCopies";
import { readVersion, recordedVersions } from "./representation";
import { renderStoredMeme } from "../memeBake";
import { notifyOwner, notifyReporter, referenceFor } from "./mail";
import { positiveInt, reportActivityData } from "./targets";
import { recordActivity } from "../activity";
import { ReportActionError, auditFactId, insertReportAudit, record, type Tx } from "./common";
import { acceptNoticeIn } from "./copyright";
import { discoverCopies, enterCopyBoundary, isIntimate } from "./copyMatching";
import { releaseSomeoneElseReport, qualifyingReportSql, someoneElseOf, upholdSomeoneElse } from "./someoneElse";

export { ReportActionError };

/**
 * Run one decision on one report: under the report row's lock, open, with its
 * restrictions, claims, closure and audit entry committed together or not at
 * all (Codex, PR #1517 round 1). A second decision on the same report waits,
 * then finds it closed and changes nothing.
 */
async function decide<T>(reportId: number, fn: (tx: Tx, report: ContentReport) => Promise<T>): Promise<{ report: ContentReport; out: T }> {
  return db.transaction(async (tx) => {
    // A decision on an intimate-image report is a copy-matching participant,
    // and the boundary comes before the report row's lock (#1635; plan
    // PLAN_PHASE9_COPY_ON_ARRIVAL.md: one lock order everywhere, so an upload
    // or meme overlapping it is either seen by it or sees it). Category and
    // the intimate tick never change, so an unlocked read decides it.
    const [kind] = await tx.select({ category: contentReportsTable.category, intimate: contentReportsTable.intimate })
      .from(contentReportsTable).where(eq(contentReportsTable.id, reportId));
    if (kind && isIntimate(kind)) await enterCopyBoundary(tx);
    const [report] = await tx.select().from(contentReportsTable).where(eq(contentReportsTable.id, reportId)).for("update");
    if (!report) throw new ReportActionError(404, "No such report.");
    if (report.status === "closed") throw new ReportActionError(409, "This report is already closed.");
    return { report, out: await fn(tx, report) };
  });
}


/** Place a restriction in `tx`; a comment's through its lifecycle, which moves the fact's count. */
async function restrictIn(tx: Tx, input: RestrictionInput): Promise<void> {
  if (input.kind === "comment") {
    const id = positiveInt(String(input.key));
    if (id === null) return;
    const r = await setCommentRestriction(id, { place: { cause: input.cause, reportId: input.reportId ?? null, placedBy: input.placedBy ?? null } }, tx);
    if (!r.ok && r.reason !== "not_found") throw new ReportActionError(409, "The comment could not be hidden.");
    return;
  }
  await placeRestriction(tx, input);
}

/**
 * Hand the report's restrictions on its item to another open urgent report
 * about the same item, before they would be lifted: an urgent report a repeat
 * from one address restricted nothing for relies on the first one's (plan,
 * *Security*), so deciding one never shows what another still holds hidden
 * (Codex, PR #1517 round 3). A restriction the heir already has its own copy
 * of is left to lift. Every hold the report placed moves, its known copies'
 * included: a Someone Else report hides its lineage at intake (increment 4 of
 * PLAN_FRIEND_PHOTO_PROTECTIONS.md), and those copies are the same item's.
 */
async function handOverToOpenUrgent(tx: Tx, report: ContentReport): Promise<void> {
  await lockReportTarget(tx, report.targetKind, report.targetKey);
  const [heir] = await tx.select({ id: contentReportsTable.id }).from(contentReportsTable).where(and(
    eq(contentReportsTable.targetKind, report.targetKind), eq(contentReportsTable.targetKey, report.targetKey),
    ne(contentReportsTable.id, report.id), ne(contentReportsTable.status, "closed"),
    sql`(${contentReportsTable.category} = 'minor' OR (${contentReportsTable.category} = 'about_me' AND ${contentReportsTable.intimate}) OR ${qualifyingReportSql("content_reports")})`,
    // A report about nothing that existed holds nothing up (Codex, PR #1517 round 9).
    sql`(${contentReportsTable.targetSnapshot}->>'existed') IS DISTINCT FROM 'false'`,
  )).orderBy(contentReportsTable.id).limit(1);
  if (!heir) return;
  await tx.execute(sql`
    UPDATE content_restrictions x SET report_id = ${heir.id}
    WHERE x.report_id = ${report.id} AND x.lifted_at IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM content_restrictions y
        WHERE y.target_kind = x.target_kind AND y.target_key = x.target_key AND y.cause = x.cause
          AND y.report_id = ${heir.id} AND y.lifted_at IS NULL
      )`);
}

/** Lift, in `tx`, the restrictions one report placed (never a child-safety one), its confirmed copies' included. */
async function liftForReport(tx: Tx, report: ContentReport, adminId: string, reason: string): Promise<void> {
  await handOverToOpenUrgent(tx, report);
  const by = { liftedBy: adminId, reason };
  if (report.targetKind === "comment") {
    const id = positiveInt(report.targetKey);
    if (id !== null) await setCommentRestriction(id, { lift: { reportId: report.id }, by }, tx);
  } else {
    await liftRestrictions(tx, { reportId: report.id }, by);
  }
  for (const c of report.knownCopies) {
    if (c.kind === "comment") continue;
    const lifted = await tx.update(contentRestrictionsTable).set({ liftedAt: new Date(), liftedBy: adminId, liftReason: reason }).where(and(
      eq(contentRestrictionsTable.targetKind, c.kind), eq(contentRestrictionsTable.targetKey, c.key),
      eq(contentRestrictionsTable.reportId, report.id), isNull(contentRestrictionsTable.liftedAt),
      ne(contentRestrictionsTable.cause, "child_safety"),
    )).returning({ kind: contentRestrictionsTable.targetKind, key: contentRestrictionsTable.targetKey });
    await settleLifted(tx, lifted);
  }
}

/**
 * After a decision is closed, its item's and known copies' status records say what was decided (Phase 17,
 * increment 2): a restriction placed before the close was settled while the report was still open.
 */
async function settleDecided(tx: Tx, report: ContentReport): Promise<void> {
  await settleLifted(tx, [{ kind: report.targetKind, key: report.targetKey }, ...report.knownCopies]);
  // Every Overhype the decision now removes returns its credit, once, in this transaction (Phase 17 plan 1,
  // Amendment 1, C): the reported one (a hold placed at intake included), its known copies and same-photo
  // pictures, private ones too. A dismissal lifted them first, so it returns nothing.
  await returnCreditsUnderReport(tx, report.id);
}

/** Close in `tx`; the report's existing handling copies take the Q13 deadline (a later one takes it at publish). */
async function close(tx: Tx, report: ContentReport, adminId: string, resolution: ContentReport["resolution"], note: string | null, extra: Partial<ContentReport> = {}): Promise<void> {
  const now = new Date();
  await tx.update(contentReportsTable)
    .set({ status: "closed", closedAt: now, closedBy: adminId, resolution, resolutionNote: note, ...extra })
    .where(eq(contentReportsTable.id, report.id));
  const expiry = copyExpiryFor(report.category, now);
  if (expiry) {
    await tx.update(handlingCopiesTable).set({ expiresAt: expiry })
      .where(and(eq(handlingCopiesTable.reportId, report.id), isNull(handlingCopiesTable.childSafetyQuarantineId)));
  }
  // The decision is recorded: the item's and its copies' status records now say what was decided.
  await settleDecided(tx, report);
  // A member who reported it is told whether action was taken, never what was done to whom (Phase 17 plan 1,
  // increment 6), with the decision.
  if (report.intake === "member" && report.reporterUserId) {
    await recordActivity(tx, {
      userId: report.reporterUserId, kind: "report_outcome", key: `report:${report.id}:outcome`,
      data: {
        ...reportActivityData(report.id, report.targetKind, report.targetKey, report.targetSnapshot as Record<string, unknown> | null),
        actionTaken: resolution === "upheld" || resolution === "child_safety",
      },
      at: now,
    });
  }
}

function notMinor(report: ContentReport): void {
  if (report.category === "minor") throw new ReportActionError(409, "A report about a minor is decided by \"Confirm\" or \"Not a child-safety matter\".");
}

/**
 * Uphold: the item stays hidden (or is hidden now), and an intimate image's
 * known copies are hidden with it. Not for an involves-a-minor report.
 */
export async function upholdReport(reportId: number, adminId: string, note: string | null): Promise<void> {
  const { report, out: copyright } = await decide(reportId, async (tx, report) => {
    notMinor(report);
    const existed = report.targetSnapshot.existed !== false;
    if (existed) {
      await restrictIn(tx, { kind: report.targetKind, key: report.targetKey, cause: "report", reportId, placedBy: adminId });
    }
    let copies = report.knownCopies;
    if (isIntimate(report)) {
      // Uphold's final discovery (#1635, Product Intent 3): copies that
      // arrived since receipt, and memes built on the picture or any copy.
      copies = await discoverCopies(tx, report);
      await tx.update(contentReportsTable).set({ knownCopies: copies }).where(eq(contentReportsTable.id, report.id));
    }
    const someone = someoneElseOf(report);
    if (report.category === "about_me" && (report.intimate || someone)) {
      for (const c of copies) await restrictIn(tx, { kind: c.kind, key: c.key, cause: "known_copy", reportId, placedBy: adminId });
    }
    // A "that's me" report on a Someone Else picture: the uploader's Someone
    // Else off, the uploader's other pictures from the same file hidden, the
    // file refused, engine copies released (plan
    // PLAN_FRIEND_PHOTO_PROTECTIONS.md, increment 4; Q46, Q51: 1).
    const consequences = someone && existed ? await upholdSomeoneElse(tx, report, adminId, someone) : null;
    // A copyright notice accepted: the removal above, a strike against the
    // poster and the counter-notice link (launch Phase 9, increment 3). A
    // notice about nothing that existed removes nothing and strikes no one.
    const accepted = report.category === "copyright" && existed ? await acceptNoticeIn(tx, report) : null;
    await close(tx, { ...report, knownCopies: copies }, adminId, "upheld", note);
    await record(tx, adminId, "report_upheld", report, { note, copies: copies.length, ...(accepted ? { strike: accepted.struck } : {}), ...(consequences ? { someoneElse: consequences } : {}) });
    return accepted;
  });
  // A copyright acceptance queued the poster's mail inside the decision.
  if (!copyright && report.targetSnapshot.existed !== false) await notifyOwner(report, "removed");
  await notifyReporter(report, true);
}

/** Dismiss: this report's restrictions lift; anything else keeping the item hidden stays. */
export async function dismissReport(reportId: number, adminId: string, note: string | null): Promise<void> {
  const { report } = await decide(reportId, async (tx, report) => {
    notMinor(report);
    await liftForReport(tx, report, adminId, note ?? "report dismissed");
    await releaseClaims(tx, report.id, adminId);
    // A dismissed "that's me" report keeps no photo file's hash (PR #1656, round 1).
    if (someoneElseOf(report)) await releaseSomeoneElseReport(tx, report.id);
    await close(tx, report, adminId, "dismissed", note);
    await record(tx, adminId, "report_dismissed", report, { note });
  });
  if (report.ownerNotifiedAt && !(await isRestricted(report.targetKind, report.targetKey))) await notifyOwner(report, "restored");
  await notifyReporter(report, false);
}

/** Lift one restriction. A child-safety restriction is never lifted here. */
export async function liftOneRestriction(restrictionId: number, adminId: string, reason: string): Promise<void> {
  const lifted = await db.transaction(async (tx) => {
    await enterCopyBoundary(tx);
    const [x] = await tx.select().from(contentRestrictionsTable).where(eq(contentRestrictionsTable.id, restrictionId)).for("update");
    if (!x || x.liftedAt) throw new ReportActionError(404, "No such restriction in force.");
    if (x.cause === "child_safety") throw new ReportActionError(409, "Child safety governs this item; it is released only through the Safety screen.");
    const by = { liftedBy: adminId, reason };
    const commentId = x.targetKind === "comment" ? positiveInt(x.targetKey) : null;
    if (commentId !== null) await setCommentRestriction(commentId, { lift: { id: restrictionId }, by }, tx);
    else await liftRestrictions(tx, { id: restrictionId }, by);
    // Lifting an upheld report's own hold on the reported item reverses the
    // removal, so its photo file is no longer refused (increment 4, intent 10).
    // Only for an upheld report: lifting an open report's intake hold keeps the
    // hash its eventual decision needs (PR #1656, round 2).
    if (x.cause === "report" && x.reportId !== null) {
      const [r] = await tx.select({ status: contentReportsTable.status, resolution: contentReportsTable.resolution })
        .from(contentReportsTable).where(eq(contentReportsTable.id, x.reportId)).limit(1);
      if (r?.status === "closed" && r.resolution === "upheld") await releaseSomeoneElseReport(tx, x.reportId);
    }
    // The owner its report recorded names the member when the item itself is
    // gone (purged after its copy was kept), but only for the report's own
    // item: a known copy's lift is never put on the original's owner.
    const [ownReport] = x.reportId === null ? [] : await tx.select({ snapshot: contentReportsTable.targetSnapshot })
      .from(contentReportsTable).where(and(eq(contentReportsTable.id, x.reportId),
        eq(contentReportsTable.targetKind, x.targetKind), eq(contentReportsTable.targetKey, x.targetKey))).limit(1);
    await insertReportAudit(tx, {
      kind: x.targetKind, key: x.targetKey, snapshotOwner: ownReport?.snapshot["ownerId"],
      factId: await auditFactId(tx, x.targetKind, x.targetKey),
      actorId: adminId, action: "restriction_lifted",
      detail: { restrictionId, kind: x.targetKind, key: x.targetKey, cause: x.cause, reason },
    });
    return x;
  });
  // The owner told it was hidden or removed is told it is back, once nothing
  // else keeps it hidden: lifting is how an upheld report is reversed (Codex,
  // PR #1517 round 3). Only the reported item's owner, and only when the
  // lifted restriction was on the reported item: a copy's lift tells nobody
  // (#1635, Product Intent 5).
  if (lifted.reportId === null || (await isRestricted(lifted.targetKind, lifted.targetKey))) return;
  const [report] = await db.select().from(contentReportsTable).where(eq(contentReportsTable.id, lifted.reportId)).limit(1);
  if (!report || report.targetKind !== lifted.targetKind || report.targetKey !== lifted.targetKey) return;
  if (report.ownerNotifiedAt) await notifyOwner(report, "restored");
}

// ─── Involves a minor (Q12: 1) ──────────────────────────────────────────────

/** A maxed Overhype's view carries every version recorded at intake, each labelled (M6); `dataUrl` is the first. */
export type AssessedVersion = { label: string; contentType: string; dataUrl: string } | { label: string; gone: true };
export type AssessedMaterial = { kind: "text"; text: string } | { kind: "image"; contentType: string; dataUrl: string; versions?: AssessedVersion[] } | { kind: "gone" };

/**
 * The first of `paths` that can be read; `"missing"` when every one is
 * verifiably gone, null when one could not be read for another reason (which
 * may pass).
 */
async function firstReadable(paths: string[]): Promise<{ bytes: Buffer; contentType: string } | "missing" | null> {
  const storage = new ObjectStorageService();
  let missing = 0;
  for (const path of paths) {
    const stored = await readStoredOrMissing(storage, path);
    if (stored === "missing") { missing++; continue; }
    if (stored) return stored;
  }
  return missing === paths.length ? "missing" : null;
}

async function materialOf(report: ContentReport): Promise<{ text?: string; paths: string[]; ownerId: string | null }> {
  const [claim] = await db.execute<{ material: { objectPaths?: string[]; text?: string; ownerId?: string | null } }>(sql`
    SELECT material FROM preservation_claims WHERE report_id = ${report.id} ORDER BY id LIMIT 1
  `).then((r) => r.rows);
  const m = claim?.material ?? {};
  return { text: m.text, paths: m.objectPaths ?? [], ownerId: m.ownerId ?? null };
}

/**
 * A reported picture's bytes: its first readable file, or for a recipe meme
 * never baked, its render (as `makeHandlingCopy` does). `"missing"` when it is
 * verifiably gone, null when it could not be read now.
 */
async function pictureOf(report: ContentReport, paths: string[]): Promise<{ bytes: Buffer; contentType: string } | "missing" | null> {
  // The version recorded at intake, never another one in its place (M6, #2032): the larger one if it was maxed.
  const versions = recordedVersions(report);
  if (versions) return readVersion(new ObjectStorageService(), report.id, versions[0]!);
  const stored = await firstReadable(paths);
  // A report about nothing that existed has a submitted slug for its key, never an id (Codex, PR #1517 round 9).
  if (stored !== "missing" || report.targetKind !== "meme" || report.targetSnapshot.existed === false) return stored;
  const id = positiveInt(report.targetKey);
  const [meme] = id === null ? [] : await db.select().from(memesTable).where(eq(memesTable.id, id)).limit(1);
  if (!meme?.imageSource) return "missing";
  try { return { bytes: await renderStoredMeme(meme), contentType: "image/jpeg" }; } catch { return null; }
}

/** What the view shows, read before the one view is spent; null when it could not be read now. */
async function assessable(report: ContentReport): Promise<AssessedMaterial | null> {
  const m = await materialOf(report);
  if (m.text != null) return { kind: "text", text: m.text };
  const versions = recordedVersions(report);
  if (versions) {
    // Every recorded version, labelled; one unreadable now spends nothing (null), and none stands in for another.
    const storage = new ObjectStorageService();
    const read = await Promise.all(versions.map((v) => readVersion(storage, report.id, v)));
    if (read.some((r) => r === null)) return null;
    const shown: AssessedVersion[] = versions.map((v, i) => {
      const r = read[i]!;
      return r === "missing" ? { label: v.label, gone: true } : { label: v.label, contentType: r.contentType, dataUrl: `data:${r.contentType};base64,${r.bytes.toString("base64")}` };
    });
    const first = shown.find((v): v is Extract<AssessedVersion, { dataUrl: string }> => "dataUrl" in v);
    if (!first) return { kind: "gone" };
    return { kind: "image", contentType: first.contentType, dataUrl: first.dataUrl, versions: shown };
  }
  const stored = await pictureOf(report, m.paths);
  if (stored === null) return null;
  if (stored === "missing") return { kind: "gone" };
  return { kind: "image", contentType: stored.contentType, dataUrl: `data:${stored.contentType};base64,${stored.bytes.toString("base64")}` };
}

/**
 * The one audited "view to assess": the reported item as it was publicly
 * shown, once. A second call is refused, and so is one after child safety
 * has accepted the item. The view is spent only when there is something to
 * show: material that could not be read now leaves it to try again, and
 * material that is gone spends nothing (Codex, PR #1517 round 5).
 */
export async function assessMinorReport(reportId: number, adminId: string): Promise<AssessedMaterial> {
  const [report] = await db.select().from(contentReportsTable).where(eq(contentReportsTable.id, reportId)).limit(1);
  if (!report) throw new ReportActionError(404, "No such report.");
  if (report.category !== "minor") throw new ReportActionError(409, "Only a report about a minor has a view to assess.");
  if (report.status === "closed") throw new ReportActionError(409, "This report is already closed.");
  if (report.assessedAt) throw new ReportActionError(409, "This report has already been viewed once.");
  if (await childSafetyGoverns(report.targetKind, report.targetKey)) throw new ReportActionError(409, "Child safety governs this item.");
  const material = await assessable(report);
  if (material === null) throw new ReportActionError(503, "It could not be read just now. Your one view is not used; try again shortly.");
  if (material.kind === "gone") return material;
  // The view and its audit entry commit together, once, before anything is shown.
  await db.transaction(async (tx) => {
    const won = await tx.update(contentReportsTable).set({ assessedAt: new Date(), assessedBy: adminId })
      .where(and(eq(contentReportsTable.id, reportId), isNull(contentReportsTable.assessedAt), ne(contentReportsTable.status, "closed")))
      .returning({ id: contentReportsTable.id });
    if (won.length === 0) throw new ReportActionError(409, "This report has already been viewed once.");
    await record(tx, adminId, "report_assess_view", report);
  });
  return material;
}

/**
 * The child-safety case already made for this item, which a repeated confirm
 * links to: read from the case records themselves, so a hand-off whose report
 * update did not commit is still found and never made twice.
 */
async function existingCase(kind: ReportTargetKind, key: string): Promise<number | null> {
  const [q] = await db.select({ id: quarantinedMemesTable.id }).from(quarantinedMemesTable).where(and(
    eq(quarantinedMemesTable.source, "human_report"),
    sql`${quarantinedMemesTable.requestMetadata}->>'targetKind' = ${kind}`,
    sql`${quarantinedMemesTable.requestMetadata}->>'targetKey' = ${key}`,
  )).orderBy(quarantinedMemesTable.id).limit(1);
  return q?.id ?? null;
}

/** The owner as a live account, or null: a preserved id may name an account since deleted. */
async function liveOwner(ownerId: string | null): Promise<string | null> {
  if (!ownerId) return null;
  const [u] = await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.id, ownerId)).limit(1);
  return u?.id ?? null;
}

/**
 * Confirm: a picture's stored media goes to the quarantine entry point with
 * the human-confirmed source, preserved as a case in manual handling, filed
 * by hand; a fact's or comment's text is hidden and the report records that
 * David files by hand. A failed hand-off leaves the report restricted,
 * claimed and "awaiting hand-off", and the upkeep job re-alerts.
 *
 * The case is made outside the decision's transaction (storage cannot roll
 * back), under the report's lock, and found again by `existingCase` on a
 * retry, so it is made once whatever fails after it.
 */
export async function confirmChildSafety(reportId: number, adminId: string, note: string | null): Promise<{ quarantineId: number | null; linked: boolean }> {
  const textual = (r: ContentReport) => r.targetKind === "fact" || r.targetKind === "comment";
  let failed = false;
  try {
    const { report, out } = await decide(reportId, async (tx, report) => {
      if (report.category !== "minor") throw new ReportActionError(409, "Only a report about a minor is handed to child safety.");
      // Nothing by that name existed: there is nothing to hand over, and its key names no item (Codex, PR #1517 round 9).
      if (report.targetSnapshot.existed === false) throw new ReportActionError(409, "Nothing by that name existed when this was reported, so there is nothing to hand to child safety. Use \"Not a child-safety matter\".");
      let quarantineId: number | null = null;
      let linked = false;
      if (!textual(report)) {
        quarantineId = await existingCase(report.targetKind, report.targetKey);
        linked = quarantineId !== null;
        if (!linked) {
          const m = await materialOf(report);
          const stored = await pictureOf(report, m.paths);
          if (!stored || stored === "missing") { failed = true; throw new Error("the reported picture's files could not be read"); }
          const owner = await liveOwner(m.ownerId);
          const memeId = report.targetKind === "meme" ? Number(report.targetKey) : null;
          const [meme] = memeId ? await tx.select({ id: memesTable.id }).from(memesTable).where(eq(memesTable.id, memeId)).limit(1) : [];
          const q = await quarantineImage({
            source: "human_report",
            bytes: stored.bytes,
            mimeType: stored.contentType,
            userId: owner,
            memeId: meme?.id ?? null,
            evidence: { source: "human_report", classification: "human_confirmed" },
            reportToNcmec: true,
            // The former owner is kept here when their account is gone; the
            // case's live account link is then empty.
            ncmecMetadata: { contentReportId: report.id, targetKind: report.targetKind, targetKey: report.targetKey, formerOwnerId: owner ? null : m.ownerId },
            manualHandling: { actor: { userId: adminId, label: `admin:${adminId}` }, reason: `Confirmed from report ${referenceFor(report.id)}; filed by hand (Q12: 1).` },
          }).catch((err) => { failed = true; throw err; });
          quarantineId = q.quarantineId;
        }
      }
      await restrictIn(tx, { kind: report.targetKind, key: report.targetKey, cause: "child_safety", reportId, placedBy: adminId });
      if (quarantineId !== null) {
        await tx.update(handlingCopiesTable).set({ childSafetyQuarantineId: quarantineId, expiresAt: null })
          .where(and(eq(handlingCopiesTable.targetKind, report.targetKind), eq(handlingCopiesTable.targetKey, report.targetKey)));
      }
      await close(tx, report, adminId, "child_safety", note ?? (textual(report) ? "Text removed; David files by hand." : null), { quarantineId });
      await record(tx, adminId, "report_child_safety", report, { quarantineId, linked, textual: textual(report) });
      return { quarantineId, linked };
    });
    await notifyReporter(report, true);
    return out;
  } catch (err) {
    if (err instanceof ReportActionError || !failed) throw err;
    logger.error({ err, reportId }, "[reports] child-safety hand-off failed; the report waits");
    await db.update(contentReportsTable).set({ status: "awaiting_handoff" }).where(and(eq(contentReportsTable.id, reportId), ne(contentReportsTable.status, "closed")));
    reportOperationalAlert("report_attention", { reportId, step: "child_safety_handoff" });
    throw new ReportActionError(502, "The hand-off to child safety did not complete. The item stays hidden; try again.");
  }
}

/** "Not a child-safety matter": the hold is released and the report's restriction lifts. */
export async function notChildSafety(reportId: number, adminId: string, note: string | null): Promise<void> {
  const { report } = await decide(reportId, async (tx, report) => {
    if (report.category !== "minor") throw new ReportActionError(409, "Only a report about a minor is decided this way.");
    await liftForReport(tx, report, adminId, note ?? "not a child-safety matter");
    await releaseClaims(tx, report.id, adminId);
    await close(tx, report, adminId, "not_child_safety", note);
    await record(tx, adminId, "report_not_child_safety", report, { note });
  });
  await notifyReporter(report, false);
}
