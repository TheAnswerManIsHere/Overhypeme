/**
 * Quarantine helpers.
 *
 * Centralizes the side-effects every moderation reject must perform:
 *
 *   1. Persist the bytes into the `restricted/quarantine/{yyyy}/{mm}/{uuid}.{ext}`
 *      prefix (private ACL, blocked from `/storage/objects/*` and
 *      `/storage/public-objects/*`).
 *   2. INSERT a `quarantined_memes` row (audit trail).
 *      Whether a report is owed, the uploader's details a report needs and
 *      the request context are written on that row, with the evidence and
 *      before any report row is attempted, so the daily recovery can rebuild
 *      a missing report from this row alone — even after the account is
 *      deleted (launch Phase 14, increment 7).
 *   3. When a report is owed, INSERT an `ncmec_reports` row via
 *      {@link submitNcmecReport}, which alerts the safety address and admins.
 *
 * Soft-delete only. Rows live forever in the DB; the bytes of a reported case
 * are deleted only by the evidence purge, once the case is filed and its
 * retention date has passed with no hold (`safetyCases.ts`).
 *
 * @purpose quarantineImage: stores rejected image bytes under the restricted quarantine prefix with a quarantined_memes case row carrying whether a report is owed, the uploader snapshot and the request context, then creates the report row when one is owed; throws if the storage or case write fails, while a report-row failure is only logged and left to the daily recovery.
 * @subsystem legal-safety
 */

import { randomUUID } from "node:crypto";
import { db, usersTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { quarantinedMemesTable, type ContentOrigin, type QuarantineSource } from "@workspace/db/schema";
import { ObjectStorageService } from "../objectStorage";
import { logger } from "../logger";
import { submitNcmecReport } from "./ncmec";
import type { SafetyActor } from "./safetyCases";
import type { ScanEvidence } from "./types";

const objectStorageService = new ObjectStorageService();

const EXT_BY_MIME: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};

function pickExt(mimeType: string): string {
  const normalized = mimeType.split(";")[0]?.trim().toLowerCase() ?? "image/jpeg";
  return EXT_BY_MIME[normalized] ?? "bin";
}

function quarantineSubPath(ext: string): string {
  const now = new Date();
  const yyyy = now.getUTCFullYear().toString();
  const mm = (now.getUTCMonth() + 1).toString().padStart(2, "0");
  return `restricted/quarantine/${yyyy}/${mm}/${randomUUID()}.${ext}`;
}

export interface QuarantineImageInput {
  source: QuarantineSource;
  bytes: Buffer;
  mimeType: string;
  userId?: string | null;
  memeId?: number | null;
  evidence: ScanEvidence;
  /** When true (default for Arachnid), also writes an ncmec_reports row. */
  reportToNcmec?: boolean;
  /** Audit metadata persisted on the NCMEC row when applicable. */
  ncmecMetadata?: Record<string, unknown>;
  /**
   * Where the picture came from (7b, A2): a member's upload or a picture we
   * generated. NCMEC's file details carry it (`<generativeAi>`); unknown is
   * left empty rather than guessed.
   */
  contentOrigin?: ContentOrigin | null;
  /** A human-confirmed case (`human_report`): who confirmed it, for its manual-handling audit entry. */
  manualHandling?: { actor: SafetyActor; reason: string };
}

export interface QuarantineImageResult {
  quarantineId: number;
  evidenceObjectPath: string;
  ncmecReportId?: number;
}

/**
 * Write the bytes to the restricted prefix, create the quarantine row, and
 * (when applicable) trigger an NCMEC stub. Throws on storage failure so the
 * caller can fail-closed and refuse the upload.
 */
export async function quarantineImage(input: QuarantineImageInput): Promise<QuarantineImageResult> {
  const ext = pickExt(input.mimeType);
  const subPath = quarantineSubPath(ext);

  await objectStorageService.uploadRestrictedObjectBuffer({
    subPath,
    buffer: input.bytes,
    contentType: input.mimeType,
  });

  const evidenceObjectPath = `/objects/${subPath}`;
  const shouldReport = input.reportToNcmec ?? input.source === "arachnid";
  const reporterSnapshot = shouldReport ? await captureReporterSnapshot(input.userId ?? null) : null;
  const requestMetadata = shouldReport
    ? {
        ...(input.ncmecMetadata ?? {}),
        source: input.source,
        classification: input.evidence.classification ?? null,
        matchType: input.evidence.matchType ?? null,
        classifierScore: input.evidence.classifierScore ?? null,
        classifierModel: input.evidence.classifierModel ?? null,
      }
    : null;

  const [row] = await db
    .insert(quarantinedMemesTable)
    .values({
      memeId: input.memeId ?? null,
      userId: input.userId ?? null,
      evidenceObjectPath,
      source: input.source,
      matchType: input.evidence.matchType ?? null,
      classification: input.evidence.classification ?? null,
      classifierScore:
        input.evidence.classifierScore != null ? input.evidence.classifierScore.toFixed(4) : null,
      classifierModel: input.evidence.classifierModel ?? null,
      rawResponse: (input.evidence.raw ?? null) as object | null,
      reportIntent: shouldReport,
      reporterSnapshot,
      requestMetadata,
      contentOrigin: input.contentOrigin ?? null,
    })
    .returning({ id: quarantinedMemesTable.id });

  let ncmecReportId: number | undefined;
  if (shouldReport) {
    try {
      const matchSource = input.source === "arachnid" ? "arachnid" : input.source === "human_report" ? "human_report" : "classifier";
      const { id } = await submitNcmecReport({
        matchSource,
        evidenceUri: evidenceObjectPath,
        userId: input.userId ?? null,
        requestMetadata: { ...requestMetadata, quarantineId: row?.id },
        reporterSnapshot,
        contentOrigin: input.contentOrigin ?? null,
        quarantineId: row?.id ?? null,
        manualHandling: input.manualHandling,
      });
      ncmecReportId = id;
    } catch (err) {
      // Don't let the report path block the upload rejection — the case row
      // already records that a report is owed, and the daily recovery
      // creates the missing report row from it.
      logger.error({ err, quarantineId: row?.id }, "[quarantine] report row failed; left to the daily recovery");
    }
  }

  return {
    quarantineId: row?.id ?? 0,
    evidenceObjectPath,
    ncmecReportId,
  };
}

/**
 * The uploader's details a report needs, as of now (`NcmecReporterSnapshot`
 * in ncmecXml.ts). A failed lookup records no snapshot rather than refusing
 * the preservation: the case is still kept, and its account id with it.
 */
async function captureReporterSnapshot(userId: string | null): Promise<Record<string, unknown> | null> {
  if (!userId) return null;
  try {
    const [u] = await db.select({ email: usersTable.email, displayName: usersTable.displayName }).from(usersTable).where(eq(usersTable.id, userId)).limit(1);
    return { email: u?.email ?? null, displayName: u?.displayName ?? null, espIdentifier: userId };
  } catch (err) {
    logger.error({ err }, "[quarantine] could not read the uploader's details for the case");
    return { espIdentifier: userId };
  }
}
