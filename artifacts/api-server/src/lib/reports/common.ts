/**
 * @purpose What the report decisions share (launch Phase 9): the error a decision refuses with, the transaction type, and the one audit writer for a decision about a report (an admin's, or the restoration task's with no actor). Kept apart so the copyright module and the report actions both use them without importing each other.
 * @subsystem community
 */
import { eq } from "drizzle-orm";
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

/** Audit one decision about a report; `actorId` is null for the restoration task. */
export async function record(tx: Pick<Tx, "select" | "insert">, actorId: string | null, action: AdminAction, report: ContentReport, detail: Record<string, unknown> = {}): Promise<void> {
  await tx.insert(adminActionsTable).values({
    factId: await auditFactId(tx, report.targetKind, report.targetKey),
    actorId,
    action,
    detail: { reportId: report.id, kind: report.targetKind, key: report.targetKey, category: report.category, ...detail },
  });
}
