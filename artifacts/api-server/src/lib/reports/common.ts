/**
 * @purpose What the report decisions share (launch Phase 9): the error a decision refuses with, the transaction type, and the audit entry's fact id. Kept apart so the copyright module and the report actions both use them without importing each other.
 * @subsystem community
 */
import { eq } from "drizzle-orm";
import { db } from "@workspace/db";
import { factsTable, type ContentReport } from "@workspace/db/schema";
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
