/**
 * @purpose Which picture a report about a maxed Overhype or a meme with a larger file is about (launch Phase 17, plan 3, M6; PLAN_PHASE17_MEME_MAXIT.md D7): the versions recorded as served at intake, in one rule every report consumer reads (the one view to assess, the child-safety handoff, the admin preview).
 * @subsystem moderation
 */
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@workspace/db";
import { handlingCopiesTable } from "@workspace/db/schema";
import type { ContentReport } from "@workspace/db/schema";
import { readStoredOrMissing } from "./handlingCopies";
import type { ObjectStorageService } from "../objectStorage";

/** `original`: an Overhype's own picture without the mark, the one file that may stand in for its page version. */
export interface RecordedVersion { version: "maxed" | "page"; label: string; path: string; original?: string }

/**
 * The pictures an Overhype or a meme served at intake: when it had been maxed, the larger full-screen and
 * download version first, then the page's. An enlargement can change a face, so both are evidence and
 * neither stands in for the other. One reported before its larger file was published records its page version
 * alone. Null for every other report, whose evidence is read as before.
 */
export function recordedVersions(report: Pick<ContentReport, "targetKind" | "targetSnapshot">): RecordedVersion[] | null {
  // A meme's larger file follows the same rule (D7): recorded at intake, the larger one first.
  if (report.targetKind !== "overhype" && report.targetKind !== "meme") return null;
  const { served, original } = report.targetSnapshot as { served?: { screen?: string | null; full?: string | null }; original?: string };
  // One reported before its larger file was published keeps the version it was served (D7, #2032): its page
  // file alone, so a larger file still being made, or published later, never stands in for it. A report
  // recorded before served versions were (no `served`) is read as before.
  const versions: RecordedVersion[] = [];
  if (served?.full) versions.push({ version: "maxed", label: "Maxed version (full screen and download)", path: served.full });
  if (served?.screen) versions.push({ version: "page", label: "Page version", path: served.screen, ...(original && original !== served.screen ? { original } : {}) });
  return versions.length > 0 ? versions : null;
}

/** The stored files that show a version, in the order they are read. */
export const versionPaths = (version: RecordedVersion): string[] => [version.path, ...(version.original ? [version.original] : [])];

/**
 * One recorded version's bytes: its own handling copy when the report has one, else the stored file, and
 * the picture's original when that is gone (`versionPaths`). Never another version's file. "missing" when it
 * is verifiably gone, null when unreadable now.
 */
export async function readVersion(storage: ObjectStorageService, reportId: number, version: RecordedVersion): Promise<{ bytes: Buffer; contentType: string } | "missing" | null> {
  for (const path of versionPaths(version)) {
    const read = await readRecordedFile(storage, reportId, path);
    if (read !== "missing") return read;
  }
  return "missing";
}

async function readRecordedFile(storage: ObjectStorageService, reportId: number, path: string): Promise<{ bytes: Buffer; contentType: string } | "missing" | null> {
  const copies = await db.select({ p: handlingCopiesTable.objectPath }).from(handlingCopiesTable)
    .where(and(eq(handlingCopiesTable.reportId, reportId), eq(handlingCopiesTable.sourcePath, path), isNull(handlingCopiesTable.destroyedAt)));
  for (const c of copies) {
    if (!c.p) continue;
    const stored = await readStoredOrMissing(storage, c.p);
    if (stored && stored !== "missing") return stored;
    if (stored === null) return null;
  }
  return readStoredOrMissing(storage, path);
}
