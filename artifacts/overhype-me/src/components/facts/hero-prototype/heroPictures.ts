/**
 * @purpose PROTOTYPE (Issue #1673; plan PLAN_FACTS_HERO_CARD.md): the hero card's pictures for the facts on screen, from `GET /api/facts/hero-pictures` (the server chooses: the member's own Overhype of themselves, else the gag example, else none — the card then draws the placeholder, Q18). The picture sits on the right (David, 2026-12-07, version 1's answers).
 * @subsystem public-site
 */
import { useQueries } from "@tanstack/react-query";

export type HeroPicture = { factId: number; imageUrl: string | null; source: "own" | "example" | null };

const BASE = import.meta.env.BASE_URL ?? "/";

/** The pictures for every loaded fact, asked for in batches of twelve (the route takes up to fifty). */
export function useHeroPictures(factIds: number[]) {
  const batches: number[][] = [];
  for (let i = 0; i < factIds.length; i += 12) batches.push(factIds.slice(i, i + 12));
  const results = useQueries({
    queries: batches.map((ids) => ({
      queryKey: ["hero-pictures", ids.join(",")],
      staleTime: 60_000,
      queryFn: async (): Promise<HeroPicture[]> => {
        const r = await fetch(`${BASE}api/facts/hero-pictures?ids=${ids.join(",")}`, { credentials: "include" });
        if (!r.ok) throw new Error(`hero pictures: ${r.status}`);
        return ((await r.json()) as { pictures: HeroPicture[] }).pictures;
      },
    })),
  });
  return new Map(results.flatMap((q) => q.data ?? []).map((p) => [p.factId, p]));
}

/** A picture URL the server gave is an API path; the app is served under BASE_URL. */
export function pictureSrc(url: string): string {
  return url.startsWith("/") ? `${BASE.replace(/\/$/, "")}${url}` : url;
}

export type PictureSide = "left" | "right";
