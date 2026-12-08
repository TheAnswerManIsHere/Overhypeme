/**
 * @purpose The phone Facts page cards' pictures (Issue #1673; plan docs/plans/PLAN_FACTS_HERO_HARDENING.md): for every loaded fact, the picture the server chose (`GET /api/facts/hero-pictures` — the member's own Overhype of themselves, else the gag example, else none, when the card draws a placeholder) and its shape, asked for through the generated client in batches of twelve.
 * @subsystem public-site
 */
import { useQueries } from "@tanstack/react-query";
import { getGetFactHeroPicturesQueryOptions, type FactHeroPicture } from "@workspace/api-client-react";

export type HeroPicture = FactHeroPicture;

/** Facts per request; the route takes up to fifty. */
const BATCH = 12;

/** The pictures for every loaded fact, by fact id; a fact whose batch has not answered is absent. */
export function useHeroPictures(factIds: number[]): Map<number, HeroPicture> {
  const batches: number[][] = [];
  for (let i = 0; i < factIds.length; i += BATCH) batches.push(factIds.slice(i, i + BATCH));
  const results = useQueries({
    queries: batches.map((ids) => getGetFactHeroPicturesQueryOptions({ ids: ids.join(",") }, { query: { staleTime: 60_000 } })),
  });
  return new Map(results.flatMap((q) => q.data?.pictures ?? []).map((p) => [p.factId, p]));
}
