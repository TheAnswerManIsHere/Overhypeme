/**
 * @purpose The one thing that removes image provenance records (plan docs/plans/PLAN_IMAGE_TRACING.md, Data Model): when `image_provenance.retention_days` is above 0, records older than that are deleted, with any generation request older than it that no remaining record names. At 0, the default, nothing is ever deleted (David, 2026-11-10: records are kept indefinitely).
 */
import { db, imageGenerationRequestsTable, imageProvenanceTable } from "@workspace/db";
import { and, eq, lt, notExists, sql } from "drizzle-orm";
import { getConfigInt } from "../lib/adminConfig";
import { logger } from "../lib/logger";

export const PROVENANCE_RETENTION_KEY = "image_provenance.retention_days";

interface ProvenancePurgeResult {
  retentionDays: number;
  deletedRecords: number;
  deletedRequests: number;
}

/** `retentionDays` replaces the setting for one run (tests: the setting is shared by every suite). */
export async function runProvenanceRetentionPurge(opts: { retentionDays?: number } = {}): Promise<ProvenancePurgeResult> {
  const retentionDays = opts.retentionDays ?? await getConfigInt(PROVENANCE_RETENTION_KEY, 0);
  if (!(retentionDays > 0)) return { retentionDays: 0, deletedRecords: 0, deletedRequests: 0 };
  const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);
  const records = await db.delete(imageProvenanceTable)
    .where(lt(imageProvenanceTable.createdAt, cutoff))
    .returning({ id: imageProvenanceTable.id });
  const requests = await db.delete(imageGenerationRequestsTable)
    .where(and(
      lt(imageGenerationRequestsTable.createdAt, cutoff),
      // A request still owed a cleanup at the engine keeps its row, which is
      // the only record of that obligation (migration 0215; lib/vendorCleanup.ts).
      sql`${imageGenerationRequestsTable.vendorCleanup} IS DISTINCT FROM 'pending'`,
      notExists(db.select({ one: imageProvenanceTable.id }).from(imageProvenanceTable)
        .where(eq(imageProvenanceTable.generationRequestId, imageGenerationRequestsTable.id))),
    ))
    .returning({ id: imageGenerationRequestsTable.id });
  const result = { retentionDays, deletedRecords: records.length, deletedRequests: requests.length };
  if (result.deletedRecords || result.deletedRequests) logger.info(result, "image provenance retention purge");
  return result;
}
