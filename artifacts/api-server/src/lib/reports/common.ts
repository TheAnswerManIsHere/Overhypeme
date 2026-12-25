/**
 * @purpose What the report decisions share (launch Phase 9): the error a decision refuses with, the transaction type, the one audit writer for a decision about a report (an admin's, or the restoration task's with no actor), and the member a report audit entry is about. Kept apart so the copyright module and the report actions both use them without importing each other.
 * @subsystem community
 */
import { eq, sql, type SQL } from "drizzle-orm";
import { db } from "@workspace/db";
import { adminActionsTable, factsTable, type ContentReport } from "@workspace/db/schema";
import type { AdminAction } from "@workspace/api-zod";
import { positiveInt } from "./targets";

export class ReportActionError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * The audit entry's fact: the target's id only when it names a fact that
 * still exists. A report's key is history, not a live foreign key (Codex,
 * PR #1517 round 2): a deleted fact, or a key that was never a fact id, must
 * not roll the decision back.
 */
export async function auditFactId(tx: Pick<Tx, "select">, kind: ContentReport["targetKind"], key: string): Promise<number | null> {
  const id = kind === "fact" ? positiveInt(key) : null;
  if (id === null) return null;
  const [f] = await tx.select({ id: factsTable.id }).from(factsTable).where(eq(factsTable.id, id)).limit(1);
  return f?.id ?? null;
}

/**
 * The member whose content an audit entry is about, so it reaches their
 * History (PLAN_ADMIN_USERS_SUPPORT.md, increment 4): the item's owner now,
 * else the owner the report recorded when it arrived (`snapshotOwner`), each
 * only while that account exists, so a gone owner leaves the entry unnamed
 * rather than failing the decision. One statement, read at the insert.
 */
export function contentOwnerSql(kind: ContentReport["targetKind"], key: string, snapshotOwner?: unknown): SQL {
  const current: Record<ContentReport["targetKind"], SQL> = {
    overhype: sql`SELECT created_by_id FROM overhypes WHERE id::text = ${key}`,
    ai_image: sql`SELECT user_id FROM user_ai_images WHERE id::text = ${key}`,
    photo: sql`SELECT user_id FROM upload_image_metadata WHERE object_path = ${key}`,
    fact: sql`SELECT submitted_by_id FROM facts WHERE id::text = ${key}`,
    comment: sql`SELECT author_id FROM comments WHERE id::text = ${key}`,
  };
  const recorded = typeof snapshotOwner === "string" ? snapshotOwner : null;
  return sql`(SELECT u.id FROM users u WHERE u.id = COALESCE((${current[kind]} LIMIT 1), ${recorded}::varchar))`;
}

/**
 * Write one audit entry about a reported item or its report: the one writer
 * on the report paths, so every entry names the content's member
 * (contentOwnerSql) and reaches their History. `kind` and `key` are the
 * item's stored target; `snapshotOwner` the owner its report recorded.
 */
export async function insertReportAudit(
  tx: Pick<Tx, "insert"> | Pick<typeof db, "insert">,
  e: { kind: ContentReport["targetKind"]; key: string; snapshotOwner?: unknown; factId?: number | null; actorId: string | null; action: AdminAction; detail: Record<string, unknown> },
): Promise<void> {
  await tx.insert(adminActionsTable).values({
    factId: e.factId ?? null,
    subjectMemberId: contentOwnerSql(e.kind, e.key, e.snapshotOwner),
    actorId: e.actorId,
    action: e.action,
    detail: e.detail,
  });
}

/** Audit one decision about a report; `actorId` is null for the restoration task. */
export async function record(tx: Pick<Tx, "select" | "insert">, actorId: string | null, action: AdminAction, report: ContentReport, detail: Record<string, unknown> = {}): Promise<void> {
  await insertReportAudit(tx, {
    kind: report.targetKind, key: report.targetKey, snapshotOwner: report.targetSnapshot["ownerId"],
    factId: await auditFactId(tx, report.targetKind, report.targetKey),
    actorId, action,
    detail: { reportId: report.id, kind: report.targetKind, key: report.targetKey, category: report.category, ...detail },
  });
}
