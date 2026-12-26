/** PROTOTYPE (Issue #2235; plan PLAN_FACT_GAG_WORKSPACE.md): one video gag's words: typed here, saved on the server a moment later, and never lost to a failed save, another window, or this one closing. */
import { useCallback, useEffect, useRef, useState } from "react";
import { reelDirectionSchema, reelStarSchema, type ReelDirection, type ReelGagView, type ReelStar } from "@workspace/api-zod/reelDirection";
import { ReelRequestError, messageOf, reelsApi } from "./api";

export interface Words { star: ReelStar; direction: ReelDirection }
/** The database hands the parts back in an order of its own, so they are read in one order here. */
const inOrder = (_k: string, v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v);
export const sameParts = (a: unknown, b: unknown) => JSON.stringify(a, inOrder) === JSON.stringify(b, inOrder);
export const sameWords = (a: Words, b: Words) => a.star === b.star && sameParts(a.direction, b.direction);
const same = sameWords;
const wordsOf = (g: ReelGagView): Words => ({ star: g.star, direction: g.direction });

const SAVE_AFTER_MS = 800;
const keptKey = (gagId: number) => `reel-gag:${gagId}`;
/** Where the Reels page kept a fact's unfinished direction before video gags were saved with the fact. */
const oldKey = (factId: number) => `reel-direction:${factId}`;

function read(key: string): Words | null {
  try {
    const raw = JSON.parse(localStorage.getItem(key) ?? "null") as Words | null;
    const star = reelStarSchema.safeParse(raw?.star), direction = reelDirectionSchema.safeParse(raw?.direction);
    return star.success && direction.success ? { star: star.data, direction: direction.data } : null;
  } catch { return null; }
}
const write = (key: string, w: Words | null) => { try { if (w) localStorage.setItem(key, JSON.stringify(w)); else localStorage.removeItem(key); } catch { /* full or refused: it stays on screen */ } };

export type SaveState = { kind: "saved" } | { kind: "saving" } | { kind: "failed"; message: string } | { kind: "clash"; theirs: ReelGagView };

export function useDirection(factId: number, gag: ReelGagView, takeOver: boolean, onGag: (g: ReelGagView) => void) {
  const [w, setW] = useState<Words>(() => wordsOf(gag));
  const [state, setState] = useState<SaveState>({ kind: "saved" });
  // Words this browser still holds that the server does not: offered, never applied by themselves.
  const [leftover, setLeftover] = useState<Words | null>(() => {
    for (const key of [keptKey(gag.id), ...(takeOver ? [oldKey(factId)] : [])]) {
      const kept = read(key);
      if (kept && !same(kept, wordsOf(gag))) return kept;
      write(key, null);
    }
    return null;
  });
  // Until he answers, what is held here stays held.
  const offering = useRef(leftover !== null);
  const keep = useCallback((x: Words | null) => { if (!offering.current) write(keptKey(gag.id), x); }, [gag.id]);
  const now = useRef(w);
  now.current = w;
  const server = useRef({ version: gag.version, words: wordsOf(gag) });
  const sending = useRef<Promise<boolean> | null>(null);
  const stopped = useRef(false);
  const onGagRef = useRef(onGag);
  onGagRef.current = onGag;

  /** Save what is on screen, one save at a time. True once the server holds it. */
  const flush = useCallback(async (): Promise<boolean> => {
    while (!same(now.current, server.current.words)) {
      if (stopped.current) return false;
      if (sending.current) { if (!(await sending.current)) return false; continue; }
      const mine = now.current;
      setState({ kind: "saving" });
      sending.current = reelsApi.saveGag(gag.id, { version: server.current.version, ...mine }).then((g) => {
        server.current = { version: g.version, words: mine };
        onGagRef.current(g);
        return true;
      }, (err: unknown) => {
        const theirs = err instanceof ReelRequestError ? err.gag : undefined;
        if (theirs) { stopped.current = true; setState({ kind: "clash", theirs }); } else setState({ kind: "failed", message: messageOf(err) });
        return false;
      });
      const ok = await sending.current;
      sending.current = null;
      if (!ok) return false;
    }
    keep(null);
    setState({ kind: "saved" });
    return true;
  }, [gag.id, keep]);

  useEffect(() => {
    if (same(w, server.current.words)) { if (!stopped.current) { keep(null); if (!sending.current) setState({ kind: "saved" }); } return; }
    keep(w);
    if (stopped.current) return;
    setState((x) => (x.kind === "failed" ? x : { kind: "saving" }));
    const t = setTimeout(() => void flush(), SAVE_AFTER_MS);
    return () => clearTimeout(t);
  }, [w, flush, keep]);

  // The last words leave with the screen or the page. What does not get through is kept in this browser and offered back.
  useEffect(() => {
    const leaving = () => {
      if (!stopped.current && !same(now.current, server.current.words)) void reelsApi.saveGag(gag.id, { version: server.current.version, ...now.current }, true).catch(() => {});
    };
    window.addEventListener("pagehide", leaving);
    return () => { window.removeEventListener("pagehide", leaving); void flush(); };
  }, [gag.id, flush]);

  /** Another window saved first: go on with its words, or put these over them. Either way he chose. */
  const settle = (whose: "theirs" | "mine") => {
    if (state.kind !== "clash") return;
    server.current = { version: state.theirs.version, words: wordsOf(state.theirs) };
    stopped.current = false;
    onGagRef.current(state.theirs);
    if (whose === "theirs") { setW(wordsOf(state.theirs)); setState({ kind: "saved" }); } else void flush();
  };
  const answerLeftover = (use: boolean): Words | null => {
    offering.current = false;
    if (takeOver) write(oldKey(factId), null);
    write(keptKey(gag.id), null);
    setLeftover(null);
    return use ? leftover : null;
  };
  return { w, setW, state, flush, settle, leftover, answerLeftover };
}
