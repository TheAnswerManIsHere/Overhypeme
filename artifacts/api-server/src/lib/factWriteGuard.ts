/**
 * @purpose The one coordination point between a write that may put an AI Image in front of someone else and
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

/**
 * A SHARE lock on the fact's row, held until the caller's transaction ends; the caller reads in a later
 * statement. For a reader that only records what it saw (a delivery's outcome, PR #1887 round 1), so it conflicts with
 * the fact coming off or coming back, and with heat's FOR NO KEY UPDATE, but never with another such reader —
 * members' deliveries on one fact do not queue behind each other. A caller that credits heat does so first.
 */
export async function lockFactShared(tx: Executor, factId: number): Promise<void> {
  await tx.select({ id: factsTable.id }).from(factsTable).where(eq(factsTable.id, factId)).for("share");
}

/** Take the fact row's lock before a change that may take it off the site, so `factPublicForWrite` readers serialise with it. */
export async function lockFactForChange(tx: Executor, factId: number): Promise<void> {
  if (!Number.isSafeInteger(factId)) return;
  // FOR NO KEY UPDATE, the fact-row lock this repository's writers take (lib/reviewLocks.ts): it serialises
  // with every reader here and with deactivation, but lets a foreign-key insert's KEY SHARE through, so a
  // decision that holds the fact and then writes an audit row naming its submitter cannot deadlock against
  // that member's picture admission (PR #1887 round 2).
  await tx.select({ id: factsTable.id }).from(factsTable).where(eq(factsTable.id, factId)).for("no key update");
}
