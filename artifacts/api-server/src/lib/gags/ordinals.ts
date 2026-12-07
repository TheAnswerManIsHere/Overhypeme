/**
 * A gag's name to an admin is its place in the fact's current list of gags —
 * Gag 1, Gag 2, Gag 3 — never its stored slot or its id (#1669; plan
 * PLAN_GAG_ORDINAL_NAMES.md). The current list is `loadGags`: the fact's gags
 * not removed, in slot order, a gag the unpublished changes remove still in it
 * until they are published (David, Q2). One derivation, here, feeds every
 * screen and every server message, so the same gag carries the same number
 * everywhere at the same moment; a view showing only some gags keeps their
 * numbers. A gag no longer in the list has no number. Nothing stores one.
 */
import { and, inArray, isNull } from "drizzle-orm";
import { db, factGagsTable } from "@workspace/db";

/** Gag id → 1-based place in one fact's current list (given in any order; ranked by slot). */
export function ordinalsOf(gags: ReadonlyArray<{ id: number; slot: number }>): Map<number, number> {
  return new Map([...gags].sort((a, b) => a.slot - b.slot).map((g, i) => [g.id, i + 1]));
}

/** Gag id → ordinal across many facts' current lists; a gag in none of them is absent. Reads ids and slots only. */
export async function ordinalsForFacts(factIds: number[]): Promise<Map<number, number>> {
  const ids = [...new Set(factIds)];
  if (ids.length === 0) return new Map();
  const rows = await db.select({ id: factGagsTable.id, factId: factGagsTable.factId, slot: factGagsTable.slot })
    .from(factGagsTable).where(and(inArray(factGagsTable.factId, ids), isNull(factGagsTable.removedAt)));
  return ordinalsOfFacts(rows);
}

/** Gag id → ordinal over rows holding every non-removed gag of each fact they touch, grouped by fact. */
export function ordinalsOfFacts(rows: ReadonlyArray<{ id: number; factId: number; slot: number }>): Map<number, number> {
  const byFact = new Map<number, Array<{ id: number; slot: number }>>();
  for (const r of rows) {
    const list = byFact.get(r.factId);
    if (list) list.push(r); else byFact.set(r.factId, [r]);
  }
  const out = new Map<number, number>();
  for (const gags of byFact.values()) for (const [id, n] of ordinalsOf(gags)) out.set(id, n);
  return out;
}
