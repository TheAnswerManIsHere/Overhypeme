/**
 * @purpose Report intake (launch Phase 9, increment 2): one intake for all five target kinds. Ordinary categories come from eligible members; the legal ones (involves a minor, a picture of me, copyright) from anyone, behind Turnstile, independent of account state. Places the preservation claim first, then the immediate restriction an intimate-image or minor report carries, the comment threshold, the 48-hour clock and the urgent alert.
 * @subsystem community
 *
 * Plan docs/plans/PLAN_PHASE9_COMMUNITY_TAKEDOWN.md, *Reports*, *Urgent
 * alerts*, *The intimate-image request*, *Involves a minor*; David's Q2,
 * Q3/Q6, Q4, Q5 and Q10 (all 1, Q4: 2). The response never depends on
 * whether the target exists, is private or is deleted: a member's report of
 * something they cannot see is answered as received and records nothing; a
 * legal report is recorded either way, so David sees the complaint.
 */
import { and, eq, isNotNull, sql } from "drizzle-orm";
import type { Request } from "express";
import { db } from "@workspace/db";
import {
  contentReportsTable,
  contentRestrictionsTable,
  LEGAL_REPORT_CATEGORIES,
  type CopyrightChannel,
  type ReportCategory,
  type ReportTargetKind,
} from "@workspace/db/schema";
import { reportOperationalAlert } from "../operationalAlerts";
import { logger } from "../logger";
import { setCommentRestriction } from "../comments/lifecycle";
import { holdBoundaryExclusive, placeClaim } from "./preservation";
import { lockReportTarget, placeRestriction } from "./restrictions";
import { findKnownCopies, reportedItemLink, resolveTarget } from "./targets";
import { recordActivity } from "../activity";
import { enterCopyBoundary, recordHashes } from "./copyMatching";
import { mergeCopies, qualifyingReportSql, snapshotOf, someoneLineageOf } from "./someoneElse";
import { makeHandlingCopy } from "./handlingCopies";
import { notifyOwner } from "./mail";
import { registerNotice } from "./copyright";

/** Intimate images carry 48 clock hours from receipt, weekends included (Q3: 1, Q6: 1). */
const INTIMATE_DEADLINE_MS = 48 * 3_600_000;
/** A comment hides once this many distinct members report it (Q5: 1). */
const COMMENT_HIDE_THRESHOLD = 3;

export function isLegalCategory(c: ReportCategory): boolean {
  return (LEGAL_REPORT_CATEGORIES as readonly string[]).includes(c);
}

/** Whether a report of this category hides the item at once (Q5: 1). */
export function hidesAtOnce(category: ReportCategory, intimate: boolean): boolean {
  return category === "minor" || (category === "about_me" && intimate);
}

export interface ReportSubmission {
  kind: ReportTargetKind;
  key: string;
  category: ReportCategory;
  intimate: boolean;
  details: string | null;
  /** The legal forms' fields, as submitted (the intimate-image request's elements among them). */
  form: Record<string, unknown>;
  intake: "member" | "legal";
  reporterUserId: string | null;
  reporterName: string | null;
  reporterEmail: string | null;
  addressHash: string | null;
  networkHash: string | null;
  /**
   * A copyright notice's true receipt and channel (launch Phase 9, increment
   * 3): an email or letter David enters later carries the date it arrived.
   * Absent: received now, by the form.
   */
  notice?: { receivedAt: Date; channel: CopyrightChannel; enteredBy: string | null };
}

export type IntakeResult =
  | { outcome: "received"; reference: string }
  | { outcome: "already_reported" };

/** The reference the reporter is shown: identifies the submission only. */
function referenceOf(id: number | null): string {
  return id === null ? `R-${Date.now().toString(36).toUpperCase()}` : `R-${id.toString(36).toUpperCase()}`;
}

/**
 * Take one report. The caller has already applied the intake's own gate
 * (eligibility for `member`, Turnstile for `legal`) and its rate limits.
 */
export async function submitReport(input: ReportSubmission, req: Request): Promise<IntakeResult> {
  const legal = input.intake === "legal";
  if (legal !== isLegalCategory(input.category)) throw new Error("intake and category disagree");

  const after = await db.transaction(async (tx) => {
    // A legal report reads what it will claim under the preservation
    // boundary, so a purge or account deletion in flight finishes first and
    // the claim names only material that is there (Codex, PR #1517 round 1).
    // An intimate-image report is a copy-matching participant (#1635): its
    // boundary comes first, so an upload committing alongside it is either
    // found below or finds this report (plan PLAN_PHASE9_COPY_ON_ARRIVAL.md).
    const intimate = input.category === "about_me" && input.intimate;
    if (intimate) await enterCopyBoundary(tx);
    if (legal) await holdBoundaryExclusive(tx);
    const target = await resolveTarget(input.kind, input.key, tx);
    // A member reports only what they can see; anything else is answered as
    // received and recorded nowhere, so a guess learns nothing.
    if (!legal && (!target.exists || !target.viewableBy(req))) return { reportId: null };

    if (!legal && input.reporterUserId) {
      const [dup] = await tx.select({ id: contentReportsTable.id }).from(contentReportsTable).where(and(
        eq(contentReportsTable.reporterUserId, input.reporterUserId),
        eq(contentReportsTable.targetKind, input.kind),
        eq(contentReportsTable.targetKey, target.key),
        eq(contentReportsTable.category, input.category),
      )).limit(1);
      if (dup) return { duplicate: true as const };
    }

    // A "that's me" report on a Someone Else Overhype, or a meme made from
    // one, hides it and its lineage at once (plan
    // PLAN_FRIEND_PHOTO_PROTECTIONS.md, increment 4; Q45: 1).
    const someone = target.exists && input.category === "about_me" ? await someoneLineageOf(input.kind, target.key, tx) : null;
    const urgent = target.exists && (hidesAtOnce(input.category, input.intimate) || someone !== null);
    const now = new Date();
    const [report] = await tx.insert(contentReportsTable).values({
      targetKind: input.kind,
      targetKey: target.key,
      targetSnapshot: { ...target.snapshot, existed: target.exists, ...(someone ? { someoneElse: snapshotOf(someone) } : {}) },
      category: input.category,
      intimate,
      intake: input.intake,
      // A signed-in member's legal report is still attributed to them; the
      // once-per-category rule covers member intake only.
      reporterUserId: legal ? null : input.reporterUserId,
      reporterName: input.reporterName,
      reporterEmail: input.reporterEmail,
      reporterAddressHash: input.addressHash,
      reporterNetworkHash: input.networkHash,
      details: input.details,
      form: { ...input.form, ...(legal && input.reporterUserId ? { signedInAs: input.reporterUserId } : {}) },
      deadlineAt: target.exists && intimate ? new Date(now.getTime() + INTIMATE_DEADLINE_MS) : null,
      knownCopies: mergeCopies(target.exists && intimate ? await findKnownCopies(target, tx) : [], someone?.copies ?? []),
    }).onConflictDoNothing().returning({ id: contentReportsTable.id });
    if (!report) return { duplicate: true as const };
    // Its reporter is told it arrived, with the report (Phase 17 plan 1, increment 6; Q55's one requested
    // exception). Only a signed-in member's own report: a legal notice is answered by mail.
    if (!legal && input.reporterUserId) {
      const link = reportedItemLink(input.kind, target.key, target.snapshot);
      await recordActivity(tx, {
        userId: input.reporterUserId, kind: "report_received", key: `report:${report.id}:received`,
        data: { reportId: report.id, itemKind: input.kind, ...(link ?? {}) },
      });
    }
    if (input.category === "copyright") {
      await registerNotice(tx, report.id, input.notice ?? { receivedAt: now, channel: "form", enteredBy: null });
    }

    // The preservation claim, for a legal report about existing material,
    // whether or not the report hides it (plan, *Preservation starts at intake*).
    let claimId: number | null = null;
    if (legal && target.exists) {
      claimId = await placeClaim(tx, {
        kind: input.kind, key: target.key, reportId: report.id,
        claim: input.category === "minor" ? "hold" : "copy",
        material: target.material,
      });
    } else if (legal) {
      // Recorded as unavailable: nothing by that name existed at intake.
      await placeClaim(tx, { kind: input.kind, key: target.key, reportId: report.id, claim: "copy", material: {}, unavailable: true });
    }

    // Its match hashes, from the files the claim just named (#1635).
    if (intimate) {
      const [row] = await tx.select().from(contentReportsTable).where(eq(contentReportsTable.id, report.id)).limit(1);
      if (row) await recordHashes(tx, row);
    }

    // The immediate restriction (Q5: 1), at most one active urgent one per
    // item per reporter address (plan, *Security*): a repeat from the same
    // address is recorded and restricts nothing more. Only another URGENT
    // report's hold counts: an urgent report never leans on a non-urgent one
    // (an accepted copyright notice, say), whose hold a restoration or a
    // dismissal lifts without deciding the urgent report (Codex, PR #1556
    // round 1).
    let restrict = false;
    if (urgent) {
      await lockReportTarget(tx, input.kind, target.key);
      const repeat = input.addressHash ? await tx.execute<{ n: number }>(sql`
        SELECT count(*)::int AS n FROM content_restrictions x JOIN content_reports r ON r.id = x.report_id
        WHERE x.target_kind = ${input.kind} AND x.target_key = ${target.key} AND x.lifted_at IS NULL
          AND r.reporter_address_hash = ${input.addressHash} AND r.id <> ${report.id}
          -- only a hold owned by a report about this same item, which a hand-over can pass on (PR #1656, round 2)
          AND r.target_kind = x.target_kind AND r.target_key = x.target_key
          AND (r.category = 'minor' OR (r.category = 'about_me' AND r.intimate) OR ${qualifyingReportSql("r")})
      `) : null;
      restrict = !(repeat && (repeat.rows[0]?.n ?? 0) > 0);
      if (restrict && input.kind !== "comment") await placeRestriction(tx, { kind: input.kind, key: target.key, cause: "report", reportId: report.id });
      // The Someone Else lineage is hidden with it, as the report's known
      // copies, so a dismissal lifts them with the report's own hold. The
      // per-address limit above covers the reported item's hold only: an
      // earlier urgent report (a minor report, say) never hid the lineage
      // (PR #1656, round 1). One hold per item, cause and report still holds.
      if (someone) {
        for (const c of someone.copies) await placeRestriction(tx, { kind: c.kind, key: c.key, cause: "known_copy", reportId: report.id });
      }
    }
    return { reportId: report.id, claimId, restrictComment: restrict && input.kind === "comment", urgent, targetKey: target.key, exists: target.exists };
  });

  if ("duplicate" in after) return { outcome: "already_reported" };
  if (after.reportId === null) return { outcome: "received", reference: referenceOf(null) };
  const reportId = after.reportId;

  // A comment's restriction moves its fact's count, so it is written through
  // the comment lifecycle, in its own transaction.
  if (after.restrictComment) {
    await setCommentRestriction(Number(after.targetKey), { place: { cause: "report", reportId } }).catch((err) => {
      logger.error({ err, reportId }, "[reports] could not hide a reported comment");
      reportOperationalAlert("report_attention", { reportId, step: "hide" });
    });
  }
  if (!legal && input.kind === "comment" && after.exists) await maybeHideCommentByThreshold(Number(after.targetKey));

  if (after.urgent) {
    reportOperationalAlert("urgent_report", { reportId, category: input.category, kind: input.kind });
    await db.update(contentReportsTable).set({ alertedAt: new Date() }).where(eq(contentReportsTable.id, reportId));
    // The owner of an intimate image hidden at once is told (plan, *Mail*).
    // Never for a report about a minor: telling its uploader could warn them.
    if (input.category === "about_me") {
      const [report] = await db.select().from(contentReportsTable).where(eq(contentReportsTable.id, reportId)).limit(1);
      if (report) await notifyOwner(report, "hidden");
    }
  }
  if (after.claimId !== null) {
    const outcome = await makeHandlingCopy(after.claimId).catch(() => "pending" as const);
    if (outcome === "pending") reportOperationalAlert("report_attention", { reportId, step: "preservation" });
  }
  return { outcome: "received", reference: referenceOf(reportId) };
}

/**
 * Three distinct members reporting a comment hide it, once (Q5: 1): a
 * threshold restriction David has lifted is not placed again by later reports.
 */
export async function maybeHideCommentByThreshold(commentId: number): Promise<boolean> {
  const [{ n }] = await db.select({ n: sql<number>`count(DISTINCT ${contentReportsTable.reporterUserId})::int` })
    .from(contentReportsTable)
    .where(and(
      eq(contentReportsTable.targetKind, "comment"),
      eq(contentReportsTable.targetKey, String(commentId)),
      eq(contentReportsTable.intake, "member"),
      isNotNull(contentReportsTable.reporterUserId),
    ));
  if (n < COMMENT_HIDE_THRESHOLD) return false;
  const [ever] = await db.select({ id: contentRestrictionsTable.id }).from(contentRestrictionsTable).where(and(
    eq(contentRestrictionsTable.targetKind, "comment"),
    eq(contentRestrictionsTable.targetKey, String(commentId)),
    eq(contentRestrictionsTable.cause, "member_threshold"),
  )).limit(1);
  if (ever) return false;
  const r = await setCommentRestriction(commentId, { place: { cause: "member_threshold" } });
  return r.ok;
}
