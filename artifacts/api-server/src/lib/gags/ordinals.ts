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
import { db } from "@workspace/db";
import { loadGagsForFacts } from "./resolver";

type Executor = Parameters<typeof loadGagsForFacts>[1];

/** Gag id → 1-based place in one fact's current list (given in slot order). */
export function ordinalsOf(gags: ReadonlyArray<{ id: number; slot: number }>): Map<number, number> {
  return new Map([...gags].sort((a, b) => a.slot - b.slot).map((g, i) => [g.id, i + 1]));
}

/** Gag id → ordinal across many facts' current lists; a gag in none of them is absent. */
export async function ordinalsForFacts(factIds: number[], executor: Executor = db): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  const byFact = await loadGagsForFacts([...new Set(factIds)], executor);
  for (const gags of byFact.values()) for (const [id, n] of ordinalsOf(gags)) out.set(id, n);
  return out;
}

/** "Gag 2", or "a removed gag" / "Removed gag" when it is no longer in its fact's list. */
export function gagName(ordinal: number | null | undefined, opts: { sentenceStart?: boolean } = {}): string {
  if (ordinal != null) return `Gag ${ordinal}`;
  return opts.sentenceStart ? "A removed gag" : "a removed gag";
}
