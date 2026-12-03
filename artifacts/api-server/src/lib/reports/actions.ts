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
import { and, eq, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { db } from "@workspace/db";
import {
  adminActionsTable,
  contentReportsTable,
  contentRestrictionsTable,
  handlingCopiesTable,
  memesTable,
  type ContentReport,
  type ReportTargetKind,
} from "@workspace/db/schema";
import type { AdminAction } from "@workspace/api-zod";
import { setCommentRestriction } from "../comments/lifecycle";
import { ObjectStorageService } from "../objectStorage";
import { quarantineImage } from "../moderation/quarantine";
import { reportOperationalAlert } from "../operationalAlerts";
import { logger } from "../logger";
import { childSafetyGoverns, isRestricted, liftRestrictions, placeRestriction, type RestrictionInput } from "./restrictions";
import { releaseClaims } from "./preservation";
import { notifyOwner, notifyReporter, referenceFor } from "./mail";

export class ReportActionError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const DAY = 86_400_000;
/** Q13: handling copies go 30 days after an intimate-image or picture-of-me matter closes, 12 months after a copyright one. */
export function copyExpiryFor(category: ContentReport["category"], closedAt: Date): Date | null {
  if (category === "about_me") return new Date(closedAt.getTime() + 30 * DAY);
  if (category === "copyright") return new Date(closedAt.getTime() + 365 * DAY);
  return null;
}

async function load(reportId: number): Promise<ContentReport> {
  const [r] = await db.select().from(contentReportsTable).where(eq(contentReportsTable.id, reportId)).limit(1);
  if (!r) throw new ReportActionError(404, "No such report.");
  return r;
}

async function record(adminId: string, action: AdminAction, report: ContentReport, detail: Record<string, unknown> = {}): Promise<void> {
  await db.insert(adminActionsTable).values({
    factId: report.targetKind === "fact" ? Number(report.targetKey) : null,
    actorId: adminId,
    action,
    detail: { reportId: report.id, kind: report.targetKind, key: report.targetKey, category: report.category, ...detail },
  });
}

/** Place a restriction; a comment's through its lifecycle, which moves the fact's count. */
export async function restrict(input: RestrictionInput): Promise<void> {
  if (input.kind === "comment") {
    const r = await setCommentRestriction(Number(input.key), { place: { cause: input.cause, reportId: input.reportId ?? null, placedBy: input.placedBy ?? null } });
    if (!r.ok && r.reason !== "not_found") throw new ReportActionError(409, "The comment could not be hidden.");
    return;
  }
  await placeRestriction(db, input);
}

/** Lift the restrictions one report placed (never a child-safety one). */
async function liftForReport(report: ContentReport, adminId: string, reason: string): Promise<void> {
  const by = { liftedBy: adminId, reason };
  if (report.targetKind === "comment") {
    await setCommentRestriction(Number(report.targetKey), { lift: { reportId: report.id }, by });
  } else {
    await liftRestrictions(db, { reportId: report.id }, by);
  }
  // Its confirmed copies' restrictions, which name the report too.
  for (const c of report.knownCopies) {
    if (c.kind === "comment") continue;
    await db.update(contentRestrictionsTable).set({ liftedAt: new Date(), liftedBy: adminId, liftReason: reason }).where(and(
      eq(contentRestrictionsTable.targetKind, c.kind), eq(contentRestrictionsTable.targetKey, c.key),
      eq(contentRestrictionsTable.reportId, report.id), isNull(contentRestrictionsTable.liftedAt),
      ne(contentRestrictionsTable.cause, "child_safety"),
    ));
  }
}

async function close(report: ContentReport, adminId: string, resolution: ContentReport["resolution"], note: string | null, extra: Partial<ContentReport> = {}): Promise<Date> {
  const now = new Date();
  const updated = await db.update(contentReportsTable)
    .set({ status: "closed", closedAt: now, closedBy: adminId, resolution, resolutionNote: note, ...extra })
    .where(and(eq(contentReportsTable.id, report.id), ne(contentReportsTable.status, "closed")))
    .returning({ id: contentReportsTable.id });
  if (updated.length === 0) throw new ReportActionError(409, "This report is already closed.");
  const expiry = copyExpiryFor(report.category, now);
  if (expiry) {
    await db.update(handlingCopiesTable).set({ expiresAt: expiry })
      .where(and(eq(handlingCopiesTable.reportId, report.id), isNull(handlingCopiesTable.childSafetyQuarantineId)));
  }
  return now;
}

function requireOpen(report: ContentReport): void {
  if (report.status === "closed") throw new ReportActionError(409, "This report is already closed.");
}

/**
 * Uphold: the item stays hidden (or is hidden now), and an intimate image's
 * known copies are hidden with it. Not for an involves-a-minor report.
 */
export async function upholdReport(reportId: number, adminId: string, note: string | null): Promise<void> {
  const report = await load(reportId);
  requireOpen(report);
  if (report.category === "minor") throw new ReportActionError(409, "A report about a minor is decided by \"Confirm\" or \"Not a child-safety matter\".");
  const existed = report.targetSnapshot.existed !== false;
  if (existed) await restrict({ kind: report.targetKind, key: report.targetKey, cause: "report", reportId, placedBy: adminId });
  if (report.category === "about_me" && report.intimate) {
    for (const c of report.knownCopies) {
      await restrict({ kind: c.kind, key: c.key, cause: "known_copy", reportId, placedBy: adminId });
    }
  }
  await close(report, adminId, "upheld", note);
  await record(adminId, "report_upheld", report, { note, copies: report.knownCopies.length });
  if (existed) await notifyOwner(report, "removed");
  await notifyReporter(report, true);
}

/** Dismiss: this report's restrictions lift; anything else keeping the item hidden stays. */
export async function dismissReport(reportId: number, adminId: string, note: string | null): Promise<void> {
  const report = await load(reportId);
  requireOpen(report);
  if (report.category === "minor") throw new ReportActionError(409, "A report about a minor is decided by \"Confirm\" or \"Not a child-safety matter\".");
  await liftForReport(report, adminId, note ?? "report dismissed");
  await releaseClaims(db, report.id, adminId);
  await close(report, adminId, "dismissed", note);
  await record(adminId, "report_dismissed", report, { note });
  if (report.ownerNotifiedAt && !(await isRestricted(report.targetKind, report.targetKey))) await notifyOwner(report, "restored");
  await notifyReporter(report, false);
}

/** Lift one restriction. A child-safety restriction is never lifted here. */
export async function liftOneRestriction(restrictionId: number, adminId: string, reason: string): Promise<void> {
  const [x] = await db.select().from(contentRestrictionsTable).where(eq(contentRestrictionsTable.id, restrictionId)).limit(1);
  if (!x || x.liftedAt) throw new ReportActionError(404, "No such restriction in force.");
  if (x.cause === "child_safety") throw new ReportActionError(409, "Child safety governs this item; it is released only through the Safety screen.");
  const by = { liftedBy: adminId, reason };
  if (x.targetKind === "comment") await setCommentRestriction(Number(x.targetKey), { lift: { id: restrictionId }, by });
  else await liftRestrictions(db, { id: restrictionId }, by);
  await db.insert(adminActionsTable).values({
    factId: x.targetKind === "fact" ? Number(x.targetKey) : null, actorId: adminId, action: "restriction_lifted" satisfies AdminAction,
    detail: { restrictionId, kind: x.targetKind, key: x.targetKey, cause: x.cause, reason },
  });
}

// ─── Involves a minor (Q12: 1) ──────────────────────────────────────────────

export type AssessedMaterial = { kind: "text"; text: string } | { kind: "image"; contentType: string; dataUrl: string } | { kind: "gone" };

async function firstReadable(paths: string[]): Promise<{ bytes: Buffer; contentType: string } | null> {
  const storage = new ObjectStorageService();
  for (const path of paths) {
    try {
      const res = await storage.downloadObject(await storage.getObjectEntityFile(path), 0);
      if (!res.ok) continue;
      return { bytes: Buffer.from(await res.arrayBuffer()), contentType: (res.headers.get("content-type") ?? "image/png").split(";")[0]!.trim() };
    } catch { /* try the next */ }
  }
  return null;
}

async function materialOf(report: ContentReport): Promise<{ text?: string; paths: string[]; ownerId: string | null }> {
  const [claim] = await db.execute<{ material: { objectPaths?: string[]; text?: string; ownerId?: string | null } }>(sql`
    SELECT material FROM preservation_claims WHERE report_id = ${report.id} ORDER BY id LIMIT 1
  `).then((r) => r.rows);
  const m = claim?.material ?? {};
  return { text: m.text, paths: m.objectPaths ?? [], ownerId: m.ownerId ?? null };
}

/**
 * The one audited "view to assess": the reported item as it was publicly
 * shown, once. A second call is refused, and so is one after child safety
 * has accepted the item.
 */
export async function assessMinorReport(reportId: number, adminId: string): Promise<AssessedMaterial> {
  const report = await load(reportId);
  if (report.category !== "minor") throw new ReportActionError(409, "Only a report about a minor has a view to assess.");
  requireOpen(report);
  if (await childSafetyGoverns(report.targetKind, report.targetKey)) throw new ReportActionError(409, "Child safety governs this item.");
  const won = await db.update(contentReportsTable).set({ assessedAt: new Date(), assessedBy: adminId })
    .where(and(eq(contentReportsTable.id, reportId), isNull(contentReportsTable.assessedAt)))
    .returning({ id: contentReportsTable.id });
  if (won.length === 0) throw new ReportActionError(409, "This report has already been viewed once.");
  await record(adminId, "report_assess_view", report);
  const m = await materialOf(report);
  if (m.text != null) return { kind: "text", text: m.text };
  const stored = await firstReadable(m.paths);
  if (!stored) return { kind: "gone" };
  return { kind: "image", contentType: stored.contentType, dataUrl: `data:${stored.contentType};base64,${stored.bytes.toString("base64")}` };
}

/** An earlier accepted hand-off for the same item, which a repeated confirm links to. */
async function existingCase(kind: ReportTargetKind, key: string): Promise<number | null> {
  const [r] = await db.select({ q: contentReportsTable.quarantineId }).from(contentReportsTable).where(and(
    eq(contentReportsTable.targetKind, kind), eq(contentReportsTable.targetKey, key), isNotNull(contentReportsTable.quarantineId),
  )).limit(1);
  return r?.q ?? null;
}

/**
 * Confirm: a picture's stored media goes to the quarantine entry point with
 * the human-confirmed source, preserved as a case in manual handling, filed
 * by hand; a fact's or comment's text is hidden and the report records that
 * David files by hand. A failed hand-off leaves the report restricted,
 * claimed and "awaiting hand-off", and the upkeep job re-alerts.
 */
export async function confirmChildSafety(reportId: number, adminId: string, note: string | null): Promise<{ quarantineId: number | null; linked: boolean }> {
  const report = await load(reportId);
  if (report.category !== "minor") throw new ReportActionError(409, "Only a report about a minor is handed to child safety.");
  requireOpen(report);
  const textual = report.targetKind === "fact" || report.targetKind === "comment";

  let quarantineId: number | null = null;
  let linked = false;
  if (!textual) {
    quarantineId = await existingCase(report.targetKind, report.targetKey);
    linked = quarantineId !== null;
    if (!linked) {
      try {
        const m = await materialOf(report);
        const stored = await firstReadable(m.paths);
        if (!stored) throw new Error("the reported picture's files could not be read");
        const memeId = report.targetKind === "meme" ? Number(report.targetKey) : null;
        const [meme] = memeId ? await db.select({ id: memesTable.id }).from(memesTable).where(eq(memesTable.id, memeId)).limit(1) : [];
        const q = await quarantineImage({
          source: "human_report",
          bytes: stored.bytes,
          mimeType: stored.contentType,
          userId: m.ownerId,
          memeId: meme?.id ?? null,
          evidence: { source: "human_report", classification: "human_confirmed" },
          reportToNcmec: true,
          ncmecMetadata: { contentReportId: report.id, targetKind: report.targetKind, targetKey: report.targetKey },
          manualHandling: { actor: { userId: adminId, label: `admin:${adminId}` }, reason: `Confirmed from report ${referenceFor(report.id)}; filed by hand (Q12: 1).` },
        });
        quarantineId = q.quarantineId;
      } catch (err) {
        logger.error({ err, reportId }, "[reports] child-safety hand-off failed; the report waits");
        await db.update(contentReportsTable).set({ status: "awaiting_handoff" }).where(eq(contentReportsTable.id, reportId));
        reportOperationalAlert("report_attention", { reportId, step: "child_safety_handoff" });
        throw new ReportActionError(502, "The hand-off to child safety did not complete. The item stays hidden; try again.");
      }
    }
  }

  await restrict({ kind: report.targetKind, key: report.targetKey, cause: "child_safety", reportId, placedBy: adminId });
  if (quarantineId !== null) {
    await db.update(handlingCopiesTable).set({ childSafetyQuarantineId: quarantineId, expiresAt: null })
      .where(and(eq(handlingCopiesTable.targetKind, report.targetKind), eq(handlingCopiesTable.targetKey, report.targetKey)));
  }
  await close(report, adminId, "child_safety", note ?? (textual ? "Text removed; David files by hand." : null), { quarantineId });
  await record(adminId, "report_child_safety", report, { quarantineId, linked, textual });
  await notifyReporter(report, true);
  return { quarantineId, linked };
}

/** "Not a child-safety matter": the hold is released and the report's restriction lifts. */
export async function notChildSafety(reportId: number, adminId: string, note: string | null): Promise<void> {
  const report = await load(reportId);
  if (report.category !== "minor") throw new ReportActionError(409, "Only a report about a minor is decided this way.");
  requireOpen(report);
  await liftForReport(report, adminId, note ?? "not a child-safety matter");
  await releaseClaims(db, report.id, adminId);
  await close(report, adminId, "not_child_safety", note);
  await record(adminId, "report_not_child_safety", report, { note });
  await notifyReporter(report, false);
}
