/**
 * The report row and the first alert for a child-safety case.
 *
 * Filing with NCMEC is manual (David, 2026-11-17, Q2): this module records
 * the case in `ncmec_reports` and alerts the fixed safety address and the
 * reachable admins (`safetyCases.sendCaseAlert`). The operator files through
 * NCMEC's form from the Safety screen. It never contacts NCMEC.
 *
 * Preservation (US 18 USC § 2258A(h)): the evidence is kept until the case is
 * filed and for one year and 30 days after (Q8). The retention date is empty
 * until a filing is recorded; `objectStorage.deleteObject` refuses restricted
 * evidence without `force: true`, which only the evidence purge passes.
 *
 * @purpose NCMEC case row: inserts a pending ncmec_reports row from the preserved case (copying its reporter snapshot) and sends the first alert; a failed alert is left for the daily recovery to repeat. It never contacts NCMEC.
 * @subsystem legal-safety
 */

import { db } from "@workspace/db";
import { ncmecReportsTable, type NcmecMatchSource } from "@workspace/db/schema";
import { logger } from "../logger";
import { sendCaseAlert } from "./safetyCases";

export interface NcmecReportInput {
  matchSource: NcmecMatchSource;
  /** Object-storage path inside the restricted prefix. */
  evidenceUri: string;
  userId?: string | null;
  /** Anything else worth preserving (request headers, fact id, classifier raw). */
  requestMetadata?: Record<string, unknown>;
  /** The uploader's details as of preservation, copied from the case. */
  reporterSnapshot?: Record<string, unknown> | null;
  /** The preserved case this report is for. */
  quarantineId?: number | null;
}

export async function submitNcmecReport(input: NcmecReportInput): Promise<{ id: number }> {
  const [row] = await db
    .insert(ncmecReportsTable)
    .values({
      matchSource: input.matchSource,
      evidenceUri: input.evidenceUri,
      userId: input.userId ?? null,
      requestMetadata: input.requestMetadata ?? null,
      reporterSnapshot: input.reporterSnapshot ?? null,
      quarantineId: input.quarantineId ?? null,
      submissionStatus: "pending",
    })
    .returning({ id: ncmecReportsTable.id });

  // The first alert. Never fails the surrounding pipeline: an alert that was
  // not sent leaves the case unstamped, and the daily recovery sends it.
  if (row?.id) {
    try {
      await sendCaseAlert([row.id]);
    } catch (err) {
      logger.warn({ err, reportId: row.id }, "[ncmec] case alert failed; the daily recovery will send it");
    }
  }

  logger.warn(
    { reportId: row?.id, matchSource: input.matchSource, userId: input.userId ?? null },
    "[ncmec] case recorded (filing with NCMEC is manual, from the Safety screen)",
  );
  return { id: row?.id ?? 0 };
}
