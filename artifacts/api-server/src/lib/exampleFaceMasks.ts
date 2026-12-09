/**
 * @purpose The face cut-out placements on example pictures (Issue #1733): load them for the public reads, and save or clear one from the admin.
 * @subsystem public-site
 *
 * Plan docs/plans/PLAN_EXAMPLE_MASK_HARDENING.md. A placement is keyed by the example's
 * render attempt (migration 0226), so it belongs to the picture. A stored
 * placement is checked against the same schema the write path uses each time it
 * is read: one that fails is logged and left out (that example only), never
 * rewritten.
 */
import { eq, inArray, sql } from "drizzle-orm";
import { db, exampleFaceMasksTable, type StoredExampleFaceMask } from "@workspace/db";
import { exampleFaceMaskSchema, type ExampleFaceMaskPlacement } from "@workspace/api-zod";
import { logger } from "./logger";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * The valid placements of several example pictures, by attempt id; a picture
 * with none, or with a stored one that fails the placement schema, is absent.
 * Read inside a transaction (an executor other than `db`), they are read FOR
 * SHARE, so a placement checked there cannot be cleared until it commits.
 */
export async function loadFaceMasks(attemptIds: number[], executor: typeof db | Tx = db): Promise<Map<number, StoredExampleFaceMask>> {
  const ids = [...new Set(attemptIds)];
  if (ids.length === 0) return new Map();
  const q = executor.select().from(exampleFaceMasksTable).where(inArray(exampleFaceMasksTable.attemptId, ids));
  const rows = executor !== db ? await q.for("share") : await q;
  const valid = new Map<number, StoredExampleFaceMask>();
  for (const r of rows) {
    const parsed = exampleFaceMaskSchema.safeParse(r.mask);
    if (parsed.success) valid.set(r.attemptId, parsed.data);
    else logger.warn({ attemptId: r.attemptId, issues: parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`) }, "example face mask: stored placement failed validation; left out");
  }
  return valid;
}

/** Save (insert or replace) one picture's placement. */
export async function saveFaceMask(attemptId: number, mask: ExampleFaceMaskPlacement, adminId: string | null): Promise<void> {
  await db.insert(exampleFaceMasksTable)
    .values({ attemptId, mask, updatedBy: adminId })
    .onConflictDoUpdate({ target: exampleFaceMasksTable.attemptId, set: { mask, updatedBy: adminId, updatedAt: sql`now()` } });
}

/** Clear one picture's placement; true when there was one. */
export async function clearFaceMask(attemptId: number): Promise<boolean> {
  const gone = await db.delete(exampleFaceMasksTable).where(eq(exampleFaceMasksTable.attemptId, attemptId)).returning({ id: exampleFaceMasksTable.attemptId });
  return gone.length > 0;
}
