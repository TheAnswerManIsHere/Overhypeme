/**
 * @purpose PROTOTYPE (Issue #1673; plan PLAN_FACTS_HERO_CARD.md; version 2 on David's feedback, 2026-12-07): the Facts page's list on a phone as a pinned hero. The hero card never scrolls: it is pinned just below the sticky tabs and filter, and the facts after it scroll up over it. As the next fact crosses the hero's bottom edge the hero blurs, fully blurred when that fact has wholly crossed; the hero then becomes that fact and comes back into focus, and the crossed fact leaves the list. Scrolling back down reverses it. Tapping a fact scrolls it there quickly, through the same blur. Version 3 (David, 2026-12-07): the blur starts only once the next fact is a third of the way across, and on release the list settles so the hero is never left blurred — a fact past halfway finishes crossing, any less slides back below. The order is always the server's.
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
/**
 * Version 3 (David, 2026-12-07: "too sensitive"): how far across the hero's
 * bottom edge the next fact must be, as a share of its height, before the
 * hero starts to blur; it is fully blurred when the fact is wholly across.
 */
const BLUR_DEAD_ZONE = 0.35;
/** On release, a fact at least this far across finishes crossing; less, it slides back below the hero. */
const SNAP_FORWARD_AT = 0.5;
/** Scrolling is over (finger lifted, momentum spent) once it has been still this long. */
const SCROLL_IDLE_MS = 120;
/** How long the release's settle takes. */
const SETTLE_MS = 240;
/** The hero pins this far below the sticky bar: the list's own top padding, so the hero does not move to pin. */
const PIN_GAP = 16;
/** The gap between cards (`gap-2.5`), kept between the hero and the fact below it at rest. */
const CARD_GAP = 10;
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
  const anim = useRef<number | null>(null);
  const touching = useRef(false);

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

  /** The last fact wholly across the hero's edge, and how far across (0–1) the next one is, with its box. */
  const crossing = useCallback((edge: number) => {
    let idx = 0;
    for (let i = 1; i < facts.length; i++) {
      const el = cards.current.get(facts[i]!.id);
      if (!el) break;
      const r = el.getBoundingClientRect();
      if (r.bottom <= edge) { idx = i; continue; }
      return { idx, across: Math.min(1, Math.max(0, (edge - r.top) / r.height)), next: r };
    }
    return { idx, across: 0, next: null as DOMRect | null };
  }, [facts]);

  /** Scroll the window to `to` over `ms`, cancelling any scroll animation already running. */
  const animateTo = useCallback((to: number, ms: number) => {
    if (anim.current != null) cancelAnimationFrame(anim.current);
    const from = window.scrollY;
    if (Math.abs(to - from) < 1) return;
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / ms);
      window.scrollTo(0, from + (to - from) * easeInOut(t));
      anim.current = t < 1 ? requestAnimationFrame(step) : null;
    };
    anim.current = requestAnimationFrame(step);
  }, []);

  // Which fact is the hero, and how blurred, follow from where the cards are.
  const update = useCallback(() => {
    const hero = heroRef.current;
    if (!hero) return;
    const h = hero.getBoundingClientRect();
    if (h.height === 0) return; // not laid out (tests, hidden)
    const edge = h.bottom;
    const { idx, across } = crossing(edge);
    const blur = Math.max(0, (across - BLUR_DEAD_ZONE) / (1 - BLUR_DEAD_ZONE));
    hero.style.filter = blur > 0 ? `blur(${(blur * MAX_BLUR_PX).toFixed(1)}px)` : "";
    hero.dataset.blur = blur.toFixed(2);
    setHeroIdx(idx);
  }, [facts]);

  // On release, never rest blurred: a fact past halfway finishes crossing, any less slides back below the hero.
  const settle = useCallback(() => {
    const hero = heroRef.current;
    if (!hero || touching.current || anim.current != null) return;
    const h = hero.getBoundingClientRect();
    if (h.height === 0) return;
    const { across, next } = crossing(h.bottom);
    if (!next || across <= 0 || across >= 1) return;
    const to = across >= SNAP_FORWARD_AT
      ? window.scrollY + (next.bottom - h.bottom) + 1
      : window.scrollY + (next.top - (h.bottom + CARD_GAP));
    animateTo(to, SETTLE_MS);
  }, [crossing, animateTo]);

  useEffect(() => {
    let frame = 0;
    let idle: number | undefined;
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(update);
      window.clearTimeout(idle);
      idle = window.setTimeout(settle, SCROLL_IDLE_MS);
    };
    const down = () => { touching.current = true; if (anim.current != null) { cancelAnimationFrame(anim.current); anim.current = null; } };
    const up = () => { touching.current = false; window.clearTimeout(idle); idle = window.setTimeout(settle, SCROLL_IDLE_MS); };
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("touchstart", down, { passive: true });
    window.addEventListener("touchend", up, { passive: true });
    window.addEventListener("touchcancel", up, { passive: true });
    update();
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("touchstart", down);
      window.removeEventListener("touchend", up);
      window.removeEventListener("touchcancel", up);
      cancelAnimationFrame(frame);
      window.clearTimeout(idle);
    };
  }, [update, settle]);

  // A tap scrolls the fact quickly to where it has just wholly crossed the hero.
  const promote = useCallback((idx: number) => {
    const el = cards.current.get(facts[idx]!.id);
    const hero = heroRef.current;
    if (!el || !hero) return;
    // Where the hero's bottom edge will be once pinned (it may not be pinned yet, below the returning strip).
    const pinnedBottom = pinTop + PIN_GAP + hero.getBoundingClientRect().height;
    animateTo(window.scrollY + (el.getBoundingClientRect().bottom - pinnedBottom) + 1, TAP_SCROLL_MS);
  }, [facts, pinTop, animateTo]);

  const hero = facts[heroIdx] ?? facts[0];
  const windowStart = Math.floor(heroIdx / PICTURE_WINDOW) * PICTURE_WINDOW;
  const pictures = useHeroPictures(facts.slice(windowStart, windowStart + PICTURE_WINDOW + 2).map((f) => f.id));
  if (!hero) return null;

  return (
    <div data-testid="hero-fact-list">
      <div
        ref={heroRef}
        className="sticky z-10 transition-[filter] duration-150 ease-out"
        style={{ top: pinTop + PIN_GAP }}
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
