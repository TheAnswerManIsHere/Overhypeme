/**
 * @purpose The face cut-out placements on example pictures (prototype, Issue #1733): load them for the public reads, and save or clear one from the admin.
 * @subsystem public-site
 *
 * Plan docs/plans/PLAN_EXAMPLE_MASK.md. A placement is keyed by the example's
 * render attempt (migration 0225), so it belongs to the picture.
 */
import { eq, inArray, sql } from "drizzle-orm";
import { db, exampleFaceMasksTable, type StoredExampleFaceMask } from "@workspace/db";
import type { ExampleFaceMaskPlacement } from "@workspace/api-zod";

/** The placements of several example pictures, by attempt id; a picture with none is absent. */
export async function loadFaceMasks(attemptIds: number[]): Promise<Map<number, StoredExampleFaceMask>> {
  const ids = [...new Set(attemptIds)];
  if (ids.length === 0) return new Map();
  const rows = await db.select().from(exampleFaceMasksTable).where(inArray(exampleFaceMasksTable.attemptId, ids));
  return new Map(rows.map((r) => [r.attemptId, r.mask]));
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
