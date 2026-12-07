/**
 * @purpose PROTOTYPE (Issue #1673; plan PLAN_FACTS_HERO_CARD.md §2–3): the Facts page's list on a phone as a snapping hero list. The fact in the top slot — the visible space just below the sticky tabs and filter — is drawn as the hero card; the rest are compact cards, and tapping one makes it the hero. When scrolling comes to rest, the first fact whose middle is below the slot becomes the hero and is aligned to the slot in the same frame its size changes, so it settles there without jumping. The order is always the server's.
 * @subsystem public-site
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { FactSummary } from "@workspace/api-client-react";
import { HeroFactCard } from "./HeroFactCard";
import { HeroCompactCard } from "./HeroCompactCard";
import { useHeroPictures, type PictureSide } from "./heroPictures";

/** How long scrolling must be still before the list settles a hero. */
const SETTLE_MS = 140;
/** Space kept between the slot's edge and the hero. */
const SLOT_GAP = 8;
/** The pictures are asked for in windows of facts around the hero. */
const PICTURE_WINDOW = 10;

export function HeroFactList({ facts, ranked, slotRef, side }: {
  facts: FactSummary[];
  ranked: boolean;
  /** The sticky tabs-and-filter bar; the slot starts at its bottom edge. */
  slotRef: RefObject<HTMLElement | null>;
  side: PictureSide;
}) {
  const [heroId, setHeroId] = useState<number | null>(facts[0]?.id ?? null);
  const cards = useRef(new Map<number, HTMLElement>());
  const alignNext = useRef(false);

  // A new list (tab or filter change) starts from its first fact.
  const firstId = facts[0]?.id ?? null;
  useEffect(() => {
    setHeroId((cur) => (cur != null && facts.some((f) => f.id === cur) ? cur : firstId));
  }, [facts, firstId]);

  const slotTop = useCallback(() => slotRef.current?.getBoundingClientRect().bottom ?? 0, [slotRef]);

  const alignToSlot = useCallback((id: number) => {
    const el = cards.current.get(id);
    if (!el) return;
    const y = window.scrollY + el.getBoundingClientRect().top - slotTop() - SLOT_GAP;
    window.scrollTo({ top: Math.max(0, y), behavior: "auto" });
  }, [slotTop]);

  // The hero changed: align it in the same frame its size did, so it does not jump.
  useLayoutEffect(() => {
    if (alignNext.current && heroId != null) {
      alignNext.current = false;
      alignToSlot(heroId);
    }
  }, [heroId, alignToSlot]);

  const promote = useCallback((id: number) => {
    alignNext.current = true;
    setHeroId(id);
  }, []);

  // When scrolling comes to rest, the first fact whose middle is below the slot is the hero.
  useEffect(() => {
    let timer: number | undefined;
    const settle = () => {
      const top = slotTop();
      let candidate: number | null = null;
      for (const f of facts) {
        const el = cards.current.get(f.id);
        if (!el) continue;
        const r = el.getBoundingClientRect();
        if (r.top + r.height / 2 > top) { candidate = f.id; break; }
      }
      if (candidate != null && candidate !== heroId) promote(candidate);
    };
    const onScroll = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(settle, SETTLE_MS);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => { window.removeEventListener("scroll", onScroll); window.clearTimeout(timer); };
  }, [facts, heroId, promote, slotTop]);

  const heroIdx = Math.max(0, facts.findIndex((f) => f.id === heroId));
  const windowStart = Math.floor(heroIdx / PICTURE_WINDOW) * PICTURE_WINDOW;
  const pictures = useHeroPictures(facts.slice(windowStart, windowStart + PICTURE_WINDOW + 2).map((f) => f.id));

  return (
    <div className="flex flex-col gap-2.5" data-testid="hero-fact-list">
      {facts.map((fact) => (
        <div key={fact.id} ref={(el) => { if (el) cards.current.set(fact.id, el); else cards.current.delete(fact.id); }}>
          {fact.id === heroId
            ? <HeroFactCard fact={fact} showRank={ranked} picture={pictures.data?.get(fact.id)} side={side} />
            : <HeroCompactCard fact={fact} showRank={ranked} onPromote={() => promote(fact.id)} />}
        </div>
      ))}
    </div>
  );
}

/** The foot of the list: which side the picture sits on, and the build the visitor is looking at. */
export function HeroFooter({ side, onSide }: { side: PictureSide; onSide: (s: PictureSide) => void }) {
  return (
    <div className="mt-6 flex items-center justify-between text-[11px] text-muted-foreground" data-testid="hero-footer">
      <div role="group" aria-label="Picture side" className="flex items-center gap-1">
        <span className="mr-1 uppercase tracking-wider font-bold">Picture:</span>
        {(["left", "right"] as const).map((s) => (
          <button key={s} type="button" aria-pressed={side === s} onClick={() => onSide(s)}
            className={side === s ? "px-2 py-1 rounded-full bg-foreground text-background font-bold" : "px-2 py-1 rounded-full border border-border"}>
            {s}
          </button>
        ))}
      </div>
      <span data-testid="hero-build">prototype · {import.meta.env.VITE_BUILD_SHA ?? "dev"}</span>
    </div>
  );
}
