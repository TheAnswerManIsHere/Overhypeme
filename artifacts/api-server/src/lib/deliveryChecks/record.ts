/**
 * @purpose The one row each delivery check keeps — its outstanding attempt, last pass, state and reason — read by the check itself, the health verdict and the Operations page.
 * @subsystem operations
 *
 * Operations watch, Phase 1 (plan `PLAN_OPS_CANARY.md`, "The result record").
 * Diagnostic storage off the alert path: a check raises its alert before it
 * writes here, and a write that fails is logged and answered `false`, never
 * thrown. A read that fails throws, so its caller can treat an unreadable
 * record as what it is (never as "nothing to suppress was recorded").
 */
import { eq, inArray, sql } from "drizzle-orm";
import { db as defaultDb } from "@workspace/db";
import { deliveryCheckResultsTable, type DeliveryCheckResult } from "@workspace/db/schema";
import { logger } from "../logger";
import type { DeliveryCheckId } from "./table";

export type { DeliveryCheckResult };
export type DeliveryCheckPatch = Partial<Omit<DeliveryCheckResult, "checkId" | "updatedAt">>;

type Db = Pick<typeof defaultDb, "select" | "insert">;

/** The check's row, or null when it has never run. Throws when the table cannot be read. */
export async function readCheckRecord(id: DeliveryCheckId, dbInstance: Db = defaultDb): Promise<DeliveryCheckResult | null> {
  const [row] = await dbInstance.select().from(deliveryCheckResultsTable).where(eq(deliveryCheckResultsTable.checkId, id)).limit(1);
  return row ?? null;
}

/** Every check's row that exists. Throws when the table cannot be read. */
export async function readCheckRecords(ids: readonly DeliveryCheckId[], dbInstance: Db = defaultDb): Promise<Map<string, DeliveryCheckResult>> {
  if (ids.length === 0) return new Map();
  const rows = await dbInstance.select().from(deliveryCheckResultsTable).where(inArray(deliveryCheckResultsTable.checkId, [...ids]));
  return new Map(rows.map((r) => [r.checkId, r]));
}

/** Writes the given fields of the check's row, creating it. False when the write failed; never throws. */
export async function writeCheckRecord(id: DeliveryCheckId, patch: DeliveryCheckPatch, dbInstance: Db = defaultDb): Promise<boolean> {
  try {
    await dbInstance
      .insert(deliveryCheckResultsTable)
      .values({ checkId: id, ...patch, updatedAt: new Date() })
      .onConflictDoUpdate({ target: deliveryCheckResultsTable.checkId, set: { ...patch, updatedAt: sql`now()` } });
    return true;
  } catch (err) {
    logger.error({ err, check: id }, "[deliveryChecks] a check's result could not be stored");
    return false;
  }
}
