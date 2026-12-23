/**
 * @purpose Makes or adds to the one child-safety case of a reported picture (Issue #2029; docs/plans/PLAN_CHILD_SAFETY_BOTH_VERSIONS.md): every version the report recorded is read first, stored under restricted names chosen beforehand, and published with the decision in its own transaction, so a case is never half made; a report on an item that already has a case adds only what that case lacks; and whatever a failed attempt stored is cleaned up only once no committed case can name it.
 * @subsystem legal-safety
 *
 * The caller holds the item's lock (`lockReportTarget`) from before it looks
 * for a case until its decision commits, so two confirmations of one item run
 * one after the other. The item's originals stay under their preservation hold
 * throughout: an attempt that fails loses nothing.
 */
import { randomUUID } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@workspace/db";
import {
  contentReportsTable,
  ncmecReportsTable,
  quarantinedMemesTable,
  type ContentReport,
  type EvidenceVersion,
  type ReportTargetKind,
} from "@workspace/db/schema";
import { logger } from "../logger";
import { insertNcmecReport } from "../moderation/ncmec";
import { captureReporterSnapshot, pickExt } from "../moderation/quarantine";
import { audit, readCaseEvidence, recoverMissingCaseRows, type SafetyActor } from "../moderation/safetyCases";
import { caseFiles, VERSION_LABEL } from "../moderation/caseFiles";
import { ObjectStorageService } from "../objectStorage";
import { reportOperationalAlert } from "../operationalAlerts";
import type { Tx } from "./common";
import { readStoredOrMissing } from "./handlingCopies";
import { referenceFor } from "./reference";
import { readVersion, recordedVersions, type RecordedVersion } from "./representation";
import { lockReportTarget } from "./restrictions";

type Stored = { bytes: Buffer; contentType: string };

/** The storage a handoff uses. Replaced in tests. */
export type HandoffStorage = Pick<ObjectStorageService, "getObjectEntityFile" | "downloadObject" | "uploadRestrictedObjectBuffer" | "deleteObject">;

/** A version could not be read just now: the handoff waits for another try. */
export class VersionUnreadable extends Error {}

/** The restricted files one confirmation stored, until its transaction is known to have committed. */
export class HandoffFiles {
  /** Named before the upload, so a write whose answer was lost is still known. */
  private readonly named: string[] = [];
  /** Uploads that ended in an error: whether the bytes landed, or still will, is not known. */
  private readonly unanswered: string[] = [];

  constructor(private readonly report: Pick<ContentReport, "id" | "targetKind" | "targetKey">, readonly storage: HandoffStorage = new ObjectStorageService()) {}

  /** Store one file. Its name carries the report's id, so a leftover is found by hand. */
  async store(file: Stored): Promise<string> {
    const now = new Date();
    const subPath = `restricted/quarantine/${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, "0")}/report-${this.report.id}-${randomUUID()}.${pickExt(file.contentType)}`;
    const path = `/objects/${subPath}`;
    this.named.push(path);
    try {
      await this.storage.uploadRestrictedObjectBuffer({ subPath, buffer: file.bytes, contentType: file.contentType });
    } catch (err) {
      this.unanswered.push(path);
      throw err;
    }
    return path;
  }

  /**
   * After the confirmation failed, or its commit's answer was lost. Taking the
   * item's lock again waits out the transaction that may still be committing,
   * and only then is what the committed cases name read. A file none names is
   * deleted; one whose upload never answered is kept, and so is every one when
   * this cannot be settled, with an alert naming the report. Never throws.
   */
  async settle(): Promise<void> {
    if (this.named.length === 0) return;
    let left = this.named;
    try {
      left = await db.transaction(async (tx) => {
        await lockReportTarget(tx, this.report.targetKind, this.report.targetKey);
        const committed = await namedByCases(tx, this.named);
        const unnamed = this.named.filter((p) => !committed.has(p));
        for (const path of unnamed) {
          if (!this.unanswered.includes(path)) await this.storage.deleteObject(path, { force: true });
        }
        return unnamed.filter((p) => this.unanswered.includes(p));
      });
    } catch (err) {
      logger.error({ err, reportId: this.report.id }, "[reports] a failed hand-off's files could not be settled; they are kept");
    }
    if (left.length > 0) {
      logger.error({ reportId: this.report.id, files: left.length }, "[reports] a failed hand-off may have left files no case names");
      reportOperationalAlert("report_attention", { reportId: this.report.id, step: "child_safety_leftover_files", files: left.length });
    }
  }
}

/** Of these restricted files, the ones a case names. */
async function namedByCases(tx: Tx, paths: string[]): Promise<Set<string>> {
  const rows = await tx.select({ path: quarantinedMemesTable.evidenceObjectPath, versions: quarantinedMemesTable.evidenceVersions })
    .from(quarantinedMemesTable)
    .where(sql`${inArray(quarantinedMemesTable.evidenceObjectPath, paths)} OR EXISTS (
      SELECT 1 FROM jsonb_array_elements(${quarantinedMemesTable.evidenceVersions}) AS v WHERE v->>'path' IN (${sql.join(paths.map((p) => sql`${p}`), sql`, `)}))`);
  return new Set(rows.flatMap((r) => [r.path, ...(r.versions ?? []).map((v) => v.path)]).filter((p): p is string => p !== null));
}

/** One version as it can be read now, or `VersionUnreadable`. */
async function read(files: HandoffFiles, reportId: number, version: RecordedVersion): Promise<Stored | "missing"> {
  const got = await readVersion(files.storage as ObjectStorageService, reportId, version);
  if (got === null) throw new VersionUnreadable(`the reported picture's ${VERSION_LABEL[version.version].toLowerCase()} could not be read`);
  return got;
}

export interface NewCase {
  report: ContentReport;
  /** The picture's one file, for a report with no recorded versions. */
  single: () => Promise<Stored | "missing" | null>;
  ownerId: string | null;
  formerOwnerId: string | null;
  memeId: number | null;
  actor: SafetyActor;
}

/**
 * Preserve the reported picture as a new case, in the decision's transaction.
 * Its report row is written under a savepoint: a failure there alone leaves
 * the complete case to commit, and the daily recovery makes the row. Returns
 * the row's id for the alert the caller sends once this has committed.
 */
export async function makeCase(tx: Tx, input: NewCase, files: HandoffFiles): Promise<{ quarantineId: number; caseId: number | null }> {
  const { report } = input;
  const recorded = recordedVersions(report);
  let versions: EvidenceVersion[] | null = null;
  let primary: string;
  if (recorded) {
    // Every version is read before any is stored.
    const reads: Array<{ v: RecordedVersion; got: Stored | "missing" }> = [];
    for (const v of recorded) reads.push({ v, got: await read(files, report.id, v) });
    if (reads.every((r) => r.got === "missing")) throw new Error("the reported picture's files are gone");
    versions = [];
    for (const { v, got } of reads) {
      versions.push(got === "missing"
        ? { version: v.version, source: v.path, path: null, goneReportId: report.id }
        : { version: v.version, source: v.path, path: await files.store(got) });
    }
    primary = versions.find((v) => v.path)!.path!;
  } else {
    const got = await input.single();
    if (!got || got === "missing") throw new Error("the reported picture's files could not be read");
    primary = await files.store(got);
  }

  const reporterSnapshot = await captureReporterSnapshot(input.ownerId);
  // The former owner is kept here when their account is gone; the case's live
  // account link is then empty.
  const requestMetadata = {
    contentReportId: report.id, targetKind: report.targetKind, targetKey: report.targetKey, formerOwnerId: input.formerOwnerId,
    source: "human_report", classification: "human_confirmed", matchType: null, classifierScore: null, classifierModel: null,
  };
  const [q] = await tx.insert(quarantinedMemesTable).values({
    memeId: input.memeId, userId: input.ownerId, evidenceObjectPath: primary, evidenceVersions: versions,
    source: "human_report", classification: "human_confirmed", reportIntent: true, reporterSnapshot, requestMetadata,
  }).returning({ id: quarantinedMemesTable.id });
  const quarantineId = q!.id;

  let caseId: number | null = null;
  try {
    caseId = (await tx.transaction((sp) => insertNcmecReport(sp, {
      matchSource: "human_report", evidenceUri: primary, userId: input.ownerId, reporterSnapshot, quarantineId,
      requestMetadata: { ...requestMetadata, quarantineId },
      manualHandling: { actor: input.actor, reason: `Confirmed from report ${referenceFor(report.id)}; filed by hand (Q12: 1).` },
    }))).id;
  } catch (err) {
    logger.error({ err, quarantineId }, "[reports] report row failed; left to the daily recovery");
  }
  return { quarantineId, caseId };
}

/** The case already made for this item, whichever report made it. Read under the item's lock. */
export async function existingCase(tx: Tx, kind: ReportTargetKind, key: string): Promise<number | null> {
  const [q] = await tx.select({ id: quarantinedMemesTable.id }).from(quarantinedMemesTable).where(and(
    eq(quarantinedMemesTable.source, "human_report"),
    sql`${quarantinedMemesTable.requestMetadata}->>'targetKind' = ${kind}`,
    sql`${quarantinedMemesTable.requestMetadata}->>'targetKey' = ${key}`,
  )).orderBy(quarantinedMemesTable.id).limit(1);
  return q?.id ?? null;
}

/**
 * Add to the item's case what this report recorded and the case lacks: a
 * version with no entry, or one that was gone and can now be read. Nothing for
 * the report that made the case (a retry only links), for a report with no
 * recorded versions, or once the case's evidence was deleted. The case's row
 * is locked first, as the daily deletion locks it, so each waits for the other.
 */
export async function addToCase(tx: Tx, quarantineId: number, report: ContentReport, actor: SafetyActor, files: HandoffFiles): Promise<void> {
  const recorded = recordedVersions(report);
  if (!recorded) return;
  const [made] = await tx.select({ metadata: quarantinedMemesTable.requestMetadata }).from(quarantinedMemesTable).where(eq(quarantinedMemesTable.id, quarantineId));
  const madeBy = Number((made?.metadata as { contentReportId?: unknown } | null)?.contentReportId) || null;
  if (madeBy === report.id) return;

  // A row to lock and to audit against, if recovery has not made it yet.
  await recoverMissingCaseRows(tx, quarantineId);
  const [row] = await tx.select().from(ncmecReportsTable).where(eq(ncmecReportsTable.quarantineId, quarantineId)).for("update");
  if (!row) throw new Error("the item's case has no report row");
  if (row.evidenceDeletedAt) return;

  const evidence = await readCaseEvidence(tx, row);
  const before = evidence.versions ?? [await identifyOnlyFile(tx, evidence.primaryPath, madeBy, report, recorded, files)];
  const after = [...before];
  const filed = row.manuallyFiledAt !== null || row.submissionStatus === "submitted" || row.submissionStatus === "filed_manually";
  const added = { at: new Date().toISOString(), reportId: report.id, afterFiling: filed };
  const stored: Array<{ file: number; version: string }> = [];
  // As for a new case, every version is read before any is stored.
  const reads: Array<{ v: RecordedVersion; at: number; got: Stored | "missing" }> = [];
  for (const v of recorded) {
    const at = before.findIndex((e) => e.source === v.path);
    if (at >= 0 && before[at]!.path) continue;
    reads.push({ v, at, got: await read(files, report.id, v) });
  }
  for (const { v, at, got } of reads) {
    if (got === "missing") {
      if (at < 0) after.push({ version: v.version, source: v.path, path: null, goneReportId: report.id });
      continue;
    }
    const path = await files.store(got);
    if (at >= 0) after[at] = { ...before[at]!, path, added };
    else after.push({ version: v.version, source: v.path, path, added });
    stored.push({ file: (at >= 0 ? at : after.length - 1) + 1, version: v.version });
  }
  if (reads.length === 0 && evidence.versions) return;
  await tx.update(quarantinedMemesTable).set({ evidenceVersions: after }).where(eq(quarantinedMemesTable.id, quarantineId));
  for (const s of stored) {
    await audit(tx, row.id, actor, "evidence_added", `Recorded by report ${referenceFor(report.id)}, confirmed for the same item.`,
      { files: before.length }, { ...s, reportId: report.id, afterFiling: filed });
  }
}

/**
 * What the one file of a case with no list is. The report that made the case
 * says: such a case kept the first version its report recorded. When that
 * report recorded none, the bytes are compared with this report's versions, so
 * a picture the case already holds is never added a second time.
 */
async function identifyOnlyFile(tx: Tx, path: string, madeBy: number | null, report: ContentReport, recorded: RecordedVersion[], files: HandoffFiles): Promise<EvidenceVersion> {
  const [origin] = madeBy === null ? [] : await tx.select().from(contentReportsTable).where(eq(contentReportsTable.id, madeBy));
  const first = origin ? recordedVersions(origin)?.[0] : undefined;
  if (first) return { version: first.version, source: first.path, path };
  const held = await readStoredOrMissing(files.storage as ObjectStorageService, path);
  if (held === null) throw new VersionUnreadable("the case's own file could not be read to compare it");
  if (held !== "missing") {
    for (const v of recorded) {
      const got = await read(files, report.id, v);
      if (got !== "missing" && got.bytes.equals(held.bytes)) return { version: v.version, source: v.path, path };
    }
  }
  return { version: "record", source: null, path };
}

/** How many files a case holds now, for its report's audit entry. */
export async function heldFiles(tx: Tx, quarantineId: number): Promise<number> {
  const [q] = await tx.select({ versions: quarantinedMemesTable.evidenceVersions, path: quarantinedMemesTable.evidenceObjectPath }).from(quarantinedMemesTable).where(eq(quarantinedMemesTable.id, quarantineId));
  return q ? caseFiles({ versions: q.versions, primaryPath: q.path, deletedAt: null }).filter((f) => f.path).length : 0;
}
