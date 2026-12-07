/**
 * @purpose PROTOTYPE (Issue #1673; plan PLAN_FACTS_HERO_CARD.md): the hero card's pictures for the facts on screen, from `GET /api/facts/hero-pictures` (the server chooses: the member's own Overhype of themselves, else the gag example, else none — the card then draws the placeholder, Q18), and the picture side the visitor picked on the switch (remembered in this browser).
 * @subsystem public-site
 */
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";

export type HeroPicture = { factId: number; imageUrl: string | null; source: "own" | "example" | null };

const BASE = import.meta.env.BASE_URL ?? "/";

export function useHeroPictures(factIds: number[]) {
  const ids = factIds.slice(0, 50).join(",");
  return useQuery({
    queryKey: ["hero-pictures", ids],
    enabled: ids.length > 0,
    staleTime: 60_000,
    queryFn: async (): Promise<Map<number, HeroPicture>> => {
      const r = await fetch(`${BASE}api/facts/hero-pictures?ids=${ids}`, { credentials: "include" });
      if (!r.ok) throw new Error(`hero pictures: ${r.status}`);
      const body = (await r.json()) as { pictures: HeroPicture[] };
      return new Map(body.pictures.map((p) => [p.factId, p]));
    },
  });
}

/** A picture URL the server gave is an API path; the app is served under BASE_URL. */
export function pictureSrc(url: string): string {
  return url.startsWith("/") ? `${BASE.replace(/\/$/, "")}${url}` : url;
}

export type PictureSide = "left" | "right";
const SIDE_KEY = "overhype.heroPictureSide";

export function usePictureSide(): [PictureSide, (s: PictureSide) => void] {
  const [side, setSide] = useState<PictureSide>(() => {
    try { return localStorage.getItem(SIDE_KEY) === "left" ? "left" : "right"; } catch { return "right"; }
  });
  useEffect(() => { try { localStorage.setItem(SIDE_KEY, side); } catch { /* private mode */ } }, [side]);
  return [side, setSide];
}
