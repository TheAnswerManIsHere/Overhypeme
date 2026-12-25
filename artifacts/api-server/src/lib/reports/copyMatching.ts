/**
 * @purpose An intimate image's identical copies are caught when they arrive, not only when its report is received (Issue #1635; plan docs/plans/PLAN_PHASE9_COPY_ON_ARRIVAL.md, approved by David 2026-12-05). Owns the copy-matching boundary, each report's match hashes, and the admission of an arriving upload or Overhype as a copy.
 * @subsystem community
 *
 * One serialization boundary (plan, *Proposed Design*): every participant
 * that discovers or admits copies takes `enterCopyBoundary` FIRST in its
 * transaction, before any report-row lock, item lock or the preservation
 * boundary, and re-runs its discovery inside it. The participants are
 * intimate-image intake, upload admission, an Overhype insert whose source is a
 * photo or an AI Image, report decisions (`decide`, `liftOneRestriction`),
 * and the start-up catch-up. One key, held for short database work only:
 * scanning, rendering and object writes stay outside it.
 *
 * Which reports match (Product Intent 1, 2 and 6): an intimate-image report
 * (`about_me` with the intimate tick) that is open, or upheld while its
 * reported item's own restriction is still in force. Lifting the reported
 * item stops the report matching (Q22: 1); lifting a copy releases that copy
 * only.
 */
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { db } from "@workspace/db";
import {
  contentReportsTable,
  contentRestrictionsTable,
  preservationClaimsTable,
  reportMatchHashesTable,
  type ContentReport,
  type KnownCopy,
  type ReportTargetKind,
} from "@workspace/db/schema";
import { reportOperationalAlert } from "../operationalAlerts";
import { logger } from "../logger";
import { placeRestriction, type Executor } from "./restrictions";
import { insertReportAudit } from "./common";
import { hashesOfPaths, itemsWithHashes, overhypesEmbedding, originalPaths } from "./targets";

/**
 * The one lock every copy-matching participant takes first. Admission (an
 * upload or an Overhype) takes it shared, so admissions never wait on each other;
 * intake, decisions and the start-up catch-up take it exclusive, so each is
 * ordered against every admission. Two admissions together are safe: each
 * report-row update re-reads the row, and restrictions are unique per
 * (item, cause, report).
 */
export async function enterCopyBoundary(tx: Pick<Executor, "execute">, mode: "admission" | "exclusive" = "exclusive"): Promise<void> {
  await (mode === "admission"
    ? tx.execute(sql`SELECT pg_advisory_xact_lock_shared(hashtext('report-copy-matching'))`)
    : tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('report-copy-matching'))`));
}

const INTIMATE = sql`(${contentReportsTable.category} = 'about_me' AND ${contentReportsTable.intimate})`;

/**
 * The report named something that existed at intake. Its key is otherwise
 * only what was typed, and is never an item's identity for matching (Codex,
 * PR #1661 round 1): a report about nothing matches nothing. Read from the
 * intake snapshot, never from whether the item exists today, so deleting the
 * original leaves matching in place (Product Intent 4).
 */
const EXISTED = sql`((${contentReportsTable.targetSnapshot}->>'existed') IS DISTINCT FROM 'false')`;

export function isIntimate(report: Pick<ContentReport, "category" | "intimate">): boolean {
  return report.category === "about_me" && report.intimate;
}

// ─── Match hashes ──────────────────────────────────────────────────────────

/**
 * The stored files a report's target had: the paths its preservation claim
 * recorded at intake (they outlive the content row), else the content row's.
 */
async function targetPaths(tx: Executor, report: ContentReport): Promise<string[]> {
  const claims = await tx.select({ material: preservationClaimsTable.material })
    .from(preservationClaimsTable).where(eq(preservationClaimsTable.reportId, report.id));
  const claimed = [...new Set(claims.flatMap((c) => c.material.objectPaths ?? []))];
  if (claimed.length) return claimed;
  return originalPaths(report.targetKind, report.targetKey, tx);
}

/**
 * Record one intimate-image report's match hashes, in `tx`: the sha256 of
 * each of its target's stored files from image provenance, and a photo's
 * scan hash. Final: `recorded`, or `unmatchable` when nothing is
 * recoverable. A database error throws and leaves the report pending.
 */
export async function recordHashes(tx: Executor, report: ContentReport): Promise<"recorded" | "unmatchable"> {
  const hashes = report.targetSnapshot.existed === false ? [] : await hashesOfPaths(await targetPaths(tx, report), tx);
  if (hashes.length) {
    await tx.insert(reportMatchHashesTable).values(hashes.map((sha256) => ({ reportId: report.id, sha256 }))).onConflictDoNothing();
  }
  const state = hashes.length ? "recorded" : "unmatchable";
  await tx.update(contentReportsTable).set({ hashState: state }).where(eq(contentReportsTable.id, report.id));
  return state;
}

/**
 * Record every pending intimate-image report, in `tx`, inside the boundary:
 * reports from before #1635, and any the previous release wrote during the
 * deploy overlap. Normally a zero-row read on a partial index.
 */
export async function recordPendingHashes(tx: Executor): Promise<{ recorded: number; unmatchable: number[] }> {
  const pending = await tx.select().from(contentReportsTable)
    .where(and(isNull(contentReportsTable.hashState), INTIMATE))
    .orderBy(contentReportsTable.id);
  const unmatchable: number[] = [];
  let recorded = 0;
  for (const r of pending) {
    if ((await recordHashes(tx, r)) === "recorded") recorded++;
    else unmatchable.push(r.id);
  }
  return { recorded, unmatchable };
}

/** The start-up catch-up (the migration's backfill), in its own boundary. */
export async function catchUpMatchHashes(): Promise<void> {
  const out = await db.transaction(async (tx) => {
    await enterCopyBoundary(tx);
    return recordPendingHashes(tx);
  });
  if (out.recorded || out.unmatchable.length) {
    logger.info({ recorded: out.recorded, unmatchable: out.unmatchable }, "[reports] intimate-image match hashes recorded; unmatchable report ids listed");
  }
}

// ─── Which reports match ───────────────────────────────────────────────────

/**
 * Open, or upheld with its reported item's own restriction still in force
 * (Q22: 1). A report about nothing that existed has no hashes and matches
 * nothing.
 */
const MATCHING = sql`(
  ${INTIMATE} AND ${EXISTED} AND (
    ${contentReportsTable.status} <> 'closed'
    OR (${contentReportsTable.resolution} = 'upheld' AND EXISTS (
      SELECT 1 FROM content_restrictions cr
      WHERE cr.target_kind = ${contentReportsTable.targetKind} AND cr.target_key = ${contentReportsTable.targetKey}
        AND cr.report_id = ${contentReportsTable.id} AND cr.cause <> 'known_copy' AND cr.lifted_at IS NULL
    ))
  )
)`;

// ─── Admission ─────────────────────────────────────────────────────────────

export interface AdmittedCopy {
  reportId: number;
  /** `after_decision`: restricted at once under an upheld report. */
  found: "before_decision" | "after_decision";
}

/** Append one copy to a report's list, in `tx`, unless the item is already on it. */
async function appendCopy(tx: Executor, reportId: number, copy: KnownCopy): Promise<void> {
  const entry = JSON.stringify([copy]);
  await tx.execute(sql`
    UPDATE content_reports SET known_copies = known_copies || ${entry}::jsonb
    WHERE id = ${reportId}
      AND NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(known_copies) e
        WHERE e->>'kind' = ${copy.kind} AND e->>'key' = ${copy.key}
      )`);
}

/**
 * Restrict one copy under an upheld report, in `tx`: placed by the system,
 * audited, never re-placed on an item David already lifted for that report.
 * Returns whether a restriction was placed.
 */
export async function restrictCopy(tx: Executor, reportId: number, kind: ReportTargetKind, key: string): Promise<boolean> {
  const [prior] = await tx.select({ id: contentRestrictionsTable.id }).from(contentRestrictionsTable).where(and(
    eq(contentRestrictionsTable.targetKind, kind), eq(contentRestrictionsTable.targetKey, key),
    eq(contentRestrictionsTable.cause, "known_copy"), eq(contentRestrictionsTable.reportId, reportId),
  )).limit(1);
  if (prior) return false;
  // Only ever reached from `admit`, the arrival path: the copy was never publicly available.
  await placeRestriction(tx, { kind, key, cause: "known_copy", reportId, placedBy: null, atAdmission: true });
  await insertReportAudit(tx, { kind, key, actorId: null, action: "known_copy_restricted", detail: { reportId, kind, key } });
  return true;
}

/** Admit one arriving item as a copy of each report in `reports`, in `tx`. */
async function admit(tx: Executor, reportIds: number[], copy: Omit<KnownCopy, "found" | "foundAt">): Promise<AdmittedCopy[]> {
  if (!reportIds.length) return [];
  const reports = await tx.select({ id: contentReportsTable.id, status: contentReportsTable.status })
    .from(contentReportsTable).where(and(inArray(contentReportsTable.id, reportIds), MATCHING))
    .orderBy(contentReportsTable.id);
  const foundAt = new Date().toISOString();
  const out: AdmittedCopy[] = [];
  for (const r of reports) {
    const found = r.status === "closed" ? "after_decision" : "before_decision";
    await appendCopy(tx, r.id, { ...copy, found, foundAt });
    if (found === "after_decision") await restrictCopy(tx, r.id, copy.kind, copy.key);
    out.push({ reportId: r.id, found });
  }
  return out;
}

/** Alert David, after commit, for each copy restricted under an upheld report. */
export function alertAdmitted(admitted: AdmittedCopy[], kind: ReportTargetKind): void {
  for (const a of admitted) {
    if (a.found === "after_decision") reportOperationalAlert("known_copy_arrived", { reportId: a.reportId, kind, link: `/admin/reports?report=${a.reportId}` });
  }
}

/**
 * An upload's admission, in the transaction that writes its upload row
 * (Product Intent 1 and 2). The caller has entered the boundary.
 */
export async function admitUpload(tx: Executor, objectPath: string, sha256s: string[]): Promise<AdmittedCopy[]> {
  await recordPendingHashes(tx);
  const hashes = [...new Set(sha256s.filter(Boolean).map((h) => h.toLowerCase()))];
  if (!hashes.length) return [];
  const hits = await tx.select({ id: reportMatchHashesTable.reportId }).from(reportMatchHashesTable)
    .where(inArray(reportMatchHashesTable.sha256, hashes));
  return admit(tx, [...new Set(hits.map((h) => h.id))], { kind: "photo", key: objectPath, why: "exact" });
}

/**
 * The reports an Overhype's source belongs to, as their reported item or a listed
 * copy. The source is an upload's object path or an AI Image's id.
 */
async function reportsOfSource(tx: Executor, kind: "photo" | "ai_image", key: string): Promise<number[]> {
  const listed = JSON.stringify([{ kind, key }]);
  const rows = await tx.select({ id: contentReportsTable.id }).from(contentReportsTable).where(and(
    INTIMATE,
    sql`((${contentReportsTable.targetKind} = ${kind} AND ${contentReportsTable.targetKey} = ${key}) OR ${contentReportsTable.knownCopies} @> ${listed}::jsonb)`,
  ));
  return rows.map((r) => r.id);
}

/**
 * An Overhype's admission, in its insert transaction (Product Intent 6; plan,
 * *Overhypes from a reported picture or a copy*). The caller has entered the
 * boundary and refused a restricted source.
 */
export async function admitOverhype(tx: Executor, overhypeId: number, source: { kind: "photo" | "ai_image"; key: string }): Promise<AdmittedCopy[]> {
  await recordPendingHashes(tx);
  const ids = await reportsOfSource(tx, source.kind, source.key);
  return admit(tx, ids, { kind: "overhype", key: String(overhypeId), why: "embeds" });
}

// ─── Uphold's final discovery ──────────────────────────────────────────────

/**
 * Every copy of an intimate-image report that exists now, in `tx`, inside
 * the boundary (Product Intent 3): its listed copies, every stored file with
 * one of its match hashes, and Overhypes built on the reported item or on any of
 * those copies. Entries already listed keep theirs; new ones are marked as
 * found before the decision.
 */
export async function discoverCopies(tx: Executor, report: ContentReport): Promise<KnownCopy[]> {
  // A report about nothing that existed has no copies, including any listed
  // before this guard (Codex, PR #1661 round 1).
  if (report.targetSnapshot.existed === false) return [];
  if (report.hashState == null) {
    const [fresh] = await tx.select().from(contentReportsTable).where(eq(contentReportsTable.id, report.id)).limit(1);
    if (fresh && fresh.hashState == null) await recordHashes(tx, fresh);
  }
  const out = new Map<string, KnownCopy>();
  const key = (k: string, v: string) => `${k}:${v}`;
  for (const c of report.knownCopies) out.set(key(c.kind, c.key), c);
  const isTarget = (k: string, v: string) => k === report.targetKind && v === report.targetKey;
  const foundAt = new Date().toISOString();
  const add = (c: Omit<KnownCopy, "found" | "foundAt">) => {
    if (isTarget(c.kind, c.key) || out.has(key(c.kind, c.key))) return;
    out.set(key(c.kind, c.key), { ...c, found: "before_decision", foundAt });
  };

  const hashRows = await tx.select({ h: reportMatchHashesTable.sha256 }).from(reportMatchHashesTable)
    .where(eq(reportMatchHashesTable.reportId, report.id));
  for (const c of await itemsWithHashes(hashRows.map((r) => r.h), tx)) add(c);
  // Overhypes built on the reported item or on any photo or AI Image copy.
  const sources = [{ kind: report.targetKind, key: report.targetKey }, ...[...out.values()].filter((c) => c.kind === "photo" || c.kind === "ai_image")];
  for (const c of await overhypesEmbedding(sources, tx)) add(c);
  return [...out.values()];
}
