/**
 * @purpose Which files a child-safety case holds (Issue #2029; docs/plans/PLAN_CHILD_SAFETY_BOTH_VERSIONS.md): the one reader every consumer of a case's evidence uses, for a case with a list of versions and for one that is the single file its path names, and the words the Safety screen uses for each. A file's number is its place in the list and never changes.
 * @subsystem legal-safety
 */
import type { EvidenceVersion, EvidenceVersionKind } from "@workspace/db/schema";
import { referenceFor } from "../reports/reference";

export interface CaseFile {
  /** Its number on the Safety screen and in the operator's transfer. */
  number: number;
  version: EvidenceVersionKind;
  state: "held" | "gone" | "deleted";
  /** Set while it is held. Never sent to a client. */
  path: string | null;
  entry: EvidenceVersion;
}

export const VERSION_LABEL: Record<EvidenceVersionKind, string> = {
  maxed: "Maxed version",
  page: "Page version",
  record: "Picture on record",
};

export interface CaseEvidence {
  versions: EvidenceVersion[] | null;
  /** The case's first stored file: all there is when it has no list. */
  primaryPath: string;
  /** When the whole case's evidence was deleted. */
  deletedAt: Date | null;
}

export function caseFiles(c: CaseEvidence): CaseFile[] {
  const entries: EvidenceVersion[] = c.versions ?? [{ version: "record", source: null, path: c.primaryPath }];
  return entries.map((entry, i) => {
    const state = !entry.path ? "gone" : entry.deletedAt || c.deletedAt ? "deleted" : "held";
    return { number: i + 1, version: entry.version, state, path: state === "held" ? entry.path : null, entry };
  });
}

/** One file as the Safety screen shows it: words, dates and a reference, never a path. */
export interface ShownFile {
  number: number;
  label: string;
  state: CaseFile["state"];
  deletedAt: string | null;
  /** The report whose confirmation found this version gone for good. */
  goneInReport: string | null;
  addedAt: string | null;
  addedAfterFiling: boolean;
}

export function shownFiles(c: CaseEvidence): ShownFile[] {
  return caseFiles(c).map((f) => ({
    number: f.number,
    label: VERSION_LABEL[f.version],
    state: f.state,
    deletedAt: f.state === "deleted" ? f.entry.deletedAt ?? c.deletedAt?.toISOString() ?? null : null,
    goneInReport: f.entry.goneReportId === undefined ? null : referenceFor(f.entry.goneReportId),
    addedAt: f.entry.added?.at ?? null,
    addedAfterFiling: f.entry.added?.afterFiling ?? false,
  }));
}
