/**
 * @purpose The one coordination point between a write that may put an Overhype in front of someone else and
 * the two ways its fact comes off the site (Phase 17 plan 1, Amendment 1, B): deactivation, which updates the
 * fact row, and a report restriction, which `placeRestriction` places only after taking the fact row's lock
 * (`lockFactForChange`). A writer reads the fact through `factPublicForWrite` in its own transaction, under a
 * row lock, so a fact cannot come off between that read and the writer's commit. The lock is FOR NO KEY
 * UPDATE, the one heat takes (`lib/heat.ts` `lockFact`), not FOR SHARE: two writers each holding a share lock
 * would deadlock when one then credits heat. A writer that credits heat does so first, keeping heat's order
 * (the heat lock, then the fact's row). Writes on one fact serialise briefly.
 * @subsystem studio
 */
import { eq, sql } from "drizzle-orm";
import type { db } from "@workspace/db";
import { factsTable } from "@workspace/db/schema";
import { factPublic } from "./reports/restrictionSql";

type Executor = Pick<typeof db, "select" | "execute">;

/** Whether the fact is public, read under a lock on its row held until the caller's transaction ends. */
export async function factPublicForWrite(tx: Executor, factId: number): Promise<boolean> {
  // Lock first, then read in a second statement: under READ COMMITTED a statement's subqueries see its own
  // snapshot, taken before any wait for the lock, so a restriction committed while we waited would be missed.
  const [locked] = await tx.select({ id: factsTable.id }).from(factsTable).where(eq(factsTable.id, factId)).for("no key update");
  if (!locked) return false;
  const [row] = await tx.select({ isPublic: sql<boolean>`(${factPublic()})`.mapWith(Boolean) })
    .from(factsTable).where(eq(factsTable.id, factId));
  return row?.isPublic === true;
}

/** Take the fact row's lock before a change that may take it off the site, so `factPublicForWrite` readers serialise with it. */
export async function lockFactForChange(tx: Executor, factId: number): Promise<void> {
  if (!Number.isSafeInteger(factId)) return;
  await tx.select({ id: factsTable.id }).from(factsTable).where(eq(factsTable.id, factId)).for("update");
}
