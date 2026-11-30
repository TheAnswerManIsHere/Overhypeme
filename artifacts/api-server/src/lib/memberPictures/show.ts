/**
 * @purpose What deals a member picture's show on the drawing screen (plan docs/plans/PLAN_DRAWING_SHOW.md, *The deal*): its zero-based place among its member's pictures since the show began, read from the credit ledger, and the member's own shuffle seed.
 * @subsystem visual-pipeline
 */
import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { attemptIdOfRef, pictureRef } from "../credits/pictures";

/**
 * The instant the show started dealing. A member's first picture whose credit
 * was spent at or after it is ordinal 0; pictures spent before it deal no card
 * of their own (their ordinal is null). Set a little before the release, so a
 * picture made after the release is never mistaken for an older one.
 */
export const SHOW_EPOCH = new Date("2026-11-30T00:00:00Z");

/** A member's own shuffle of the show's decks: a stable number derived from the account, naming nothing. */
export function showSeed(userId: string): number {
  return createHash("sha256").update(`drawing-show:${userId}`).digest().readUInt32BE(0);
}

/**
 * Each picture's zero-based place among its member's pictures since the show
 * started, keyed by attempt id: the order of their `picture_spend` ledger rows,
 * which every member picture writes exactly once in the transaction that
 * creates it and which only the account's deletion removes. A picture spent
 * before `epoch`, or with no spend row, is absent.
 */
export async function showOrdinals(userId: string, attemptIds: number[], epoch: Date = SHOW_EPOCH): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  if (attemptIds.length === 0) return out;
  const refs = attemptIds.map(pictureRef);
  const rows = await db.execute<{ ref: string; ordinal: string | number }>(sql`
    SELECT ref, ordinal FROM (
      SELECT ref, row_number() OVER (ORDER BY id) - 1 AS ordinal
      FROM credit_ledger
      WHERE user_id = ${userId} AND kind = 'picture_spend' AND created_at >= ${epoch}
    ) s
    WHERE ref IN (${sql.join(refs.map((r) => sql`${r}`), sql`, `)})`);
  for (const r of rows.rows) {
    const id = attemptIdOfRef(r.ref);
    if (id !== null && !out.has(id)) out.set(id, Number(r.ordinal));
  }
  return out;
}
