/** PROTOTYPE (Issue #2235; plan PLAN_FACT_GAG_WORKSPACE.md): a fact's video gags, where there are any to have: the published site answers that nothing is here, and the screen then says nothing about video. */
import { useCallback, useEffect, useRef, useState } from "react";
import { REEL_GAGS_MAX, type ReelGagView, type ReelOutfitOption } from "@workspace/api-zod/reelDirection";
import type { GagItem } from "../workspace/GagFrame";
import { ReelRequestError, messageOf, reelsApi } from "./api";

export interface ReelGags {
  /** Whether this site has video gags at all. */
  here: boolean;
  gags: ReelGagView[];
  /** The fact as written, with its places for a name. */
  template: string;
  removed: ReelGagView[];
  outfits: ReelOutfitOption[];
  items: GagItem[];
  error: string | null;
  canAdd: boolean;
  adding: boolean;
  add: () => Promise<number | null>;
  /** The server's answer about one gag. */
  accept: (g: ReelGagView) => void;
  /** What a gag's own card says of it, for the list. */
  report: (id: number, item: Pick<GagItem, "words" | "state" | "tone">) => void;
  setRemoved: (id: number, removed: boolean) => Promise<void>;
}

export function useReelGags(factId: number): ReelGags {
  const [all, setAll] = useState<ReelGagView[] | null>(null);
  const [template, setTemplate] = useState("");
  const [outfits, setOutfits] = useState<ReelOutfitOption[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [here, setHere] = useState(false);
  const [adding, setAdding] = useState(false);
  const [said, setSaid] = useState<Record<number, Pick<GagItem, "words" | "state" | "tone">>>({});
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  useEffect(() => {
    let live = true;
    Promise.all([reelsApi.gags(factId), reelsApi.options()]).then(([g, o]) => {
      if (live) { setHere(true); setAll(g.gags); setTemplate(g.template); setOutfits(o); }
    }, (err: unknown) => {
      if (!live || (err instanceof ReelRequestError && err.status === 404)) return;
      setHere(true);
      setError(`The video gags could not be loaded. ${messageOf(err)}`);
    });
    return () => { live = false; };
  }, [factId]);

  const accept = useCallback((g: ReelGagView) => setAll((l) => (l && l.some((x) => x.id === g.id) ? l.map((x) => (x.id === g.id ? g : x)) : [...(l ?? []), g])), []);
  const run = async (work: Promise<ReelGagView>): Promise<ReelGagView | null> => {
    setError(null);
    try { const g = await work; if (alive.current) accept(g); return g; } catch (err) { if (alive.current) setError(messageOf(err)); return null; }
  };
  const busy = useRef(false);
  const add = async () => {
    if (busy.current) return null;
    busy.current = true;
    setAdding(true);
    const g = await run(reelsApi.addGag(factId));
    busy.current = false;
    if (alive.current) setAdding(false);
    return g?.id ?? null;
  };
  const report = useCallback((id: number, item: Pick<GagItem, "words" | "state" | "tone">) => setSaid((m) => {
    const was = m[id];
    return was && was.words === item.words && was.state === item.state && was.tone === item.tone ? m : { ...m, [id]: item };
  }), []);

  const gags = (all ?? []).filter((g) => !g.removed);
  return {
    here, gags, template, removed: (all ?? []).filter((g) => g.removed), outfits, error, adding, add, accept, report,
    canAdd: all !== null && gags.length < REEL_GAGS_MAX,
    items: gags.map((g, i) => ({ key: `v${g.id}`, title: `Video ${i + 1}`, ...(said[g.id] ?? { words: "", state: "", tone: "plain" as const }) })),
    setRemoved: async (id, removed) => { await run(reelsApi.changeGag(id, { removed })); },
  };
}
