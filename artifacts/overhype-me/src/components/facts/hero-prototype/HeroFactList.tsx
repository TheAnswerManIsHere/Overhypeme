/**
 * @purpose PROTOTYPE (Issue #1673; plan PLAN_FACTS_HERO_CARD.md; version 2 on David's feedback, 2026-12-07): the Facts page's list on a phone as a pinned hero. The hero card never scrolls: it is pinned just below the sticky tabs and filter, and the facts after it scroll up over it. As the next fact crosses the hero's bottom edge the hero blurs, fully blurred when that fact has wholly crossed; the hero then becomes that fact and comes back into focus, and the crossed fact leaves the list. Scrolling back down reverses it. Tapping a fact scrolls it there quickly, through the same blur. The order is always the server's.
 * @subsystem public-site
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { FactSummary } from "@workspace/api-client-react";
import { HeroFactCard } from "./HeroFactCard";
import { HeroCompactCard } from "./HeroCompactCard";
import { useHeroPictures } from "./heroPictures";

/** The hero's blur when the next fact has wholly crossed its bottom edge. */
const MAX_BLUR_PX = 14;
/** How long a tap's quick scroll takes. */
const TAP_SCROLL_MS = 420;
/** The pictures are asked for in windows of facts around the hero. */
const PICTURE_WINDOW = 10;

const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

export function HeroFactList({ facts, ranked, slotRef }: {
  facts: FactSummary[];
  ranked: boolean;
  /** The sticky tabs-and-filter bar; the hero is pinned just below it. */
  slotRef: RefObject<HTMLElement | null>;
}) {
  const [heroIdx, setHeroIdx] = useState(0);
  const [pinTop, setPinTop] = useState(0);
  const heroRef = useRef<HTMLDivElement>(null);
  const cards = useRef(new Map<number, HTMLElement>());
  const tapAnim = useRef<number | null>(null);

  // A new list (tab or filter change) starts from its first fact.
  const firstId = facts[0]?.id;
  useEffect(() => { setHeroIdx(0); }, [firstId]);

  // The hero pins at the bottom edge of the sticky bar, wherever that is.
  useLayoutEffect(() => {
    const bar = slotRef.current;
    if (!bar) return;
    const measure = () => {
      const headerH = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--mobile-header-h")) || 56;
      setPinTop(headerH + bar.getBoundingClientRect().height);
    };
    measure();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    ro?.observe(bar);
    window.addEventListener("resize", measure);
    return () => { ro?.disconnect(); window.removeEventListener("resize", measure); };
  }, [slotRef]);

  // Which fact is the hero, and how blurred, follow from where the cards are.
  const update = useCallback(() => {
    const hero = heroRef.current;
    if (!hero) return;
    const h = hero.getBoundingClientRect();
    if (h.height === 0) return; // not laid out (tests, hidden)
    const edge = h.bottom;
    let idx = 0;
    let progress = 0;
    for (let i = 1; i < facts.length; i++) {
      const el = cards.current.get(facts[i]!.id);
      if (!el) break;
      const r = el.getBoundingClientRect();
      if (r.bottom <= edge) { idx = i; continue; }
      progress = Math.min(1, Math.max(0, (edge - r.top) / r.height));
      break;
    }
    hero.style.filter = progress > 0 ? `blur(${(progress * MAX_BLUR_PX).toFixed(1)}px)` : "";
    hero.dataset.blur = progress.toFixed(2);
    setHeroIdx(idx);
  }, [facts]);

  useEffect(() => {
    let frame = 0;
    const onScroll = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(update); };
    window.addEventListener("scroll", onScroll, { passive: true });
    update();
    return () => { window.removeEventListener("scroll", onScroll); cancelAnimationFrame(frame); };
  }, [update]);

  // A tap scrolls the fact quickly to where it has just wholly crossed the hero.
  const promote = useCallback((idx: number) => {
    const el = cards.current.get(facts[idx]!.id);
    const hero = heroRef.current;
    if (!el || !hero) return;
    const from = window.scrollY;
    // Where the hero's bottom edge will be once pinned (it may not be pinned yet at the top of the page).
    const pinnedBottom = pinTop + 8 + hero.getBoundingClientRect().height;
    const to = from + (el.getBoundingClientRect().bottom - pinnedBottom) + 1;
    if (tapAnim.current != null) cancelAnimationFrame(tapAnim.current);
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / TAP_SCROLL_MS);
      window.scrollTo(0, from + (to - from) * easeInOut(t));
      tapAnim.current = t < 1 ? requestAnimationFrame(step) : null;
    };
    tapAnim.current = requestAnimationFrame(step);
  }, [facts, pinTop]);

  const hero = facts[heroIdx] ?? facts[0];
  const windowStart = Math.floor(heroIdx / PICTURE_WINDOW) * PICTURE_WINDOW;
  const pictures = useHeroPictures(facts.slice(windowStart, windowStart + PICTURE_WINDOW + 2).map((f) => f.id));
  if (!hero) return null;

  return (
    <div data-testid="hero-fact-list">
      <div
        ref={heroRef}
        className="sticky z-10 transition-[filter] duration-150 ease-out"
        style={{ top: pinTop + 8 }}
        data-testid="hero-pin"
      >
        <HeroFactCard fact={hero} showRank={ranked} picture={pictures.data?.get(hero.id)} side="right" />
      </div>
      {/* Over the hero, but only a visible card takes a tap: the crossed ones and the gaps let it through to the hero. */}
      <div className="relative z-20 flex flex-col gap-2.5 mt-2.5 pointer-events-none">
        {facts.slice(1).map((fact, i) => (
          <div
            key={fact.id}
            ref={(el) => { if (el) cards.current.set(fact.id, el); else cards.current.delete(fact.id); }}
            // A fact that has crossed is the hero (or behind it): it leaves the list.
            style={i + 1 <= heroIdx ? { visibility: "hidden" } : { pointerEvents: "auto" }}
            data-crossed={i + 1 <= heroIdx ? "true" : undefined}
          >
            <HeroCompactCard fact={fact} showRank={ranked} onPromote={() => promote(i + 1)} />
          </div>
        ))}
      </div>
      {/* Room for the last fact to cross the hero. */}
      <div aria-hidden style={{ height: "45svh" }} />
    </div>
  );
}

/** The foot of the list: the build the visitor is looking at. */
export function HeroFooter() {
  return (
    <div className="mt-6 text-right text-[11px] text-muted-foreground" data-testid="hero-footer">
      <span data-testid="hero-build">prototype · {import.meta.env.VITE_BUILD_SHA ?? "dev"}</span>
    </div>
  );
}
