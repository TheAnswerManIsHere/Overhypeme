/**
 * The report row and the first alert for a child-safety case.
 *
 * This module records the case in `ncmec_reports` and alerts the fixed safety
 * address and the reachable admins (`safetyCases.sendCaseAlert`). Filing is
 * by the automated worker once David switches it on (increment 7b), and by
 * hand from the Safety screen until then and as the fallback (Q34).
 *
 * Preservation (US 18 USC § 2258A(h)): the evidence is kept until the case is
 * filed and for one year and 30 days after (Q8). The retention date is empty
 * until a filing is recorded; `objectStorage.deleteObject` refuses restricted
 * evidence without `force: true`, which only the evidence purge passes.
 *
 * @purpose NCMEC case row: inserts a pending ncmec_reports row from the preserved case (copying its reporter snapshot and the picture's origin) and sends the first alert; a failed alert is left for the daily recovery to repeat. It never contacts NCMEC itself: the automated filing worker (ncmecSubmission.ts) does, once switched on.
 * @subsystem legal-safety
 */

import { db } from "@workspace/db";
import { ncmecReportsTable, type ContentOrigin, type NcmecMatchSource } from "@workspace/db/schema";
import { logger } from "../logger";
import { audit, sendCaseAlert, type SafetyActor, type Tx } from "./safetyCases";

export interface NcmecReportInput {
  matchSource: NcmecMatchSource;
  /** Object-storage path inside the restricted prefix. */
  evidenceUri: string;
  userId?: string | null;
  /** Anything else worth preserving (request headers, fact id, classifier raw). */
  requestMetadata?: Record<string, unknown>;
  /** The uploader's details as of preservation, copied from the case. */
  reporterSnapshot?: Record<string, unknown> | null;
  /** Where the picture came from (7b, A2), copied from the case. */
  contentOrigin?: ContentOrigin | null;
  /** The preserved case this report is for. */
  quarantineId?: number | null;
  /**
   * A human-confirmed case (`human_report`, launch Phase 9, increment 2):
   * placed in manual handling at creation (A4), audited as taken by the
   * person who confirmed it. Required for that source, ignored otherwise.
   */
  manualHandling?: { actor: SafetyActor; reason: string };
}

/** Write the report row, and a human-confirmed case's manual-handling audit entry with it, in the caller's transaction. */
export async function insertNcmecReport(tx: Tx, input: NcmecReportInput): Promise<{ id: number }> {
  const human = input.matchSource === "human_report";
  if (human && !input.manualHandling) throw new Error("a human-confirmed case enters manual handling: say who confirmed it");
  const now = new Date();
  const [r] = await tx
    .insert(ncmecReportsTable)
    .values({
      matchSource: input.matchSource,
      evidenceUri: input.evidenceUri,
      userId: input.userId ?? null,
      requestMetadata: input.requestMetadata ?? null,
      reporterSnapshot: input.reporterSnapshot ?? null,
      contentOrigin: input.contentOrigin ?? null,
      quarantineId: input.quarantineId ?? null,
      submissionStatus: "pending",
      // Agreed with Phase 14 on Issue #1030 (2026-12-03): a human-confirmed
      // case is filed by hand, so it starts in manual handling.
      manualHandlingSince: human ? now : null,
    })
    .returning({ id: ncmecReportsTable.id });
  if (human) {
    await audit(tx, r!.id, input.manualHandling!.actor, "take_manual_handling", input.manualHandling!.reason,
      { manualHandlingSince: null }, { manualHandlingSince: now.toISOString() });
  }
  return { id: r!.id };
}

/**
 * The first alert, once the case is committed. Never fails the surrounding
 * pipeline: an alert that was not sent leaves the case unstamped, and the
 * daily recovery sends it.
 */
export async function announceCase(reportId: number, matchSource: NcmecMatchSource): Promise<void> {
  try {
    await sendCaseAlert([reportId]);
  } catch (err) {
    logger.warn({ err, reportId }, "[ncmec] case alert failed; the daily recovery will send it");
  }
  logger.warn({ reportId, matchSource }, "[ncmec] case recorded");
}

export async function submitNcmecReport(input: NcmecReportInput): Promise<{ id: number }> {
  const row = await db.transaction((tx) => insertNcmecReport(tx, input));
  await announceCase(row.id, input.matchSource);
  return row;
}
