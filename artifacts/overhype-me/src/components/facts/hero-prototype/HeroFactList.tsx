/**
 * @purpose PROTOTYPE (Issue #1673; plan PLAN_FACTS_HERO_CARD.md; version 2 on David's feedback, 2026-12-07): the Facts page's list on a phone as a pinned hero. The hero card never scrolls: it is pinned just below the sticky tabs and filter, and the facts after it scroll up over it. As the next fact crosses the hero's bottom edge the hero blurs, fully blurred when that fact has wholly crossed; the hero then becomes that fact and comes back into focus, and the crossed fact leaves the list. Scrolling back down reverses it. Tapping a fact scrolls it there quickly, through the same blur. Version 3 (David, 2026-12-07): the blur starts only once the next fact is a third of the way across, and on release the list settles so the hero is never left blurred — a fact past halfway finishes crossing, any less slides back below. Version 4 (David, 2026-12-07): the new hero arrives blurred and clears; the blur follows the scroll with no lag (the lag kept blurring after release, which read as a flash); a release completes the swap only from 70% across; a missed release is settled after 0.7 s. Version 6 (David's screenshot, 2026-12-07): the arrival unblur is driven frame by frame, never a CSS transition, and the hero's filter is always a blur() on its own layer, after Safari left one stuck. Version 5 (David, 2026-12-07): the unblur takes 0.5 s, and a swipe over the list is followed by the finger alone — no native momentum — and on release moves one fact (two on a hard flick) and glides into place, slowing quickly. The order is always the server's.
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
 * Version 6 ("still way too sensitive … much further"): 0.6, was 0.35.
 */
const BLUR_DEAD_ZONE = 0.6;
/** On release, a fact at least this far across finishes crossing; less, it slides back below the hero (version 4: "a bit further", was 0.5). */
const SNAP_FORWARD_AT = 0.7;
/**
 * A fact whose bottom is within this of the hero's edge counts as across, so a
 * fraction of a pixel on a phone screen never flips the hero back and forth.
 */
const CROSS_TOLERANCE = 2;
/** At rest, the fact below the hero sits this far beneath its edge. */
const REST_GAP = 8;
/** The new hero arrives blurred and clears over this long (version 4: "pop in with an un-blur"; version 5: "a bit too fast", was 280). */
const UNBLUR_MS = 500;
/**
 * Version 5 (David, 2026-12-07: "much less momentum … no more than one or two
 * facts"): a swipe on the list is followed by the finger alone, with no native
 * momentum, and on release it moves to the next fact (or back one), or two on a
 * hard flick, then slows quickly into place. Speeds are in pixels per millisecond.
 */
const FLICK_MIN_SPEED = 0.3;
const FLICK_TWO_SPEED = 1.4;
/** The release glide: a base, plus a little per fact it travels. */
const GLIDE_MS = 260;
const GLIDE_PER_FACT_MS = 90;
/** Only the finger's last stretch of movement counts toward its speed. */
const VELOCITY_WINDOW_MS = 90;
/** If the hero is still blurred this long after scrolling stops, settle regardless (the rare stuck blur). */
const STUCK_BLUR_MS = 700;
/** Scrolling is over (finger lifted, momentum spent) once it has been still this long. */
const SCROLL_IDLE_MS = 120;
/** How long the release's settle takes. */
const SETTLE_MS = 240;
/** The hero pins this far below the sticky bar: the list's own top padding, so the hero does not move to pin. */
const PIN_GAP = 16;
/** The pictures are asked for in windows of facts around the hero. */
const PICTURE_WINDOW = 10;

const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
/**
 * Where a release ends (version 5): `v` is the finger's speed at release in
 * px/ms, positive swiping up (toward later facts); `idx` the hero and `across`
 * how far the next fact is over it at release; `startIdx` the hero the swipe
 * began on; `count` how many facts are loaded. Too slow is `null`: settle where
 * it is. Otherwise one fact on from where the swipe began, two on a hard flick,
 * never behind the nearest rest to where the finger let go.
 */
export function releaseTarget({ v, idx, across, startIdx, count }: { v: number; idx: number; across: number; startIdx: number; count: number }): number | null {
  if (Math.abs(v) < FLICK_MIN_SPEED) return null;
  const steps = Math.abs(v) >= FLICK_TWO_SPEED ? 2 : 1;
  const here = across >= 0.5 ? idx + 1 : idx;
  return v > 0
    ? Math.min(count - 1, Math.max(here, startIdx + steps))
    : Math.max(0, Math.min(here, startIdx - steps));
}

/** Fast at first, slowing quickly: the release glide. */
const easeOut = (t: number) => 1 - (1 - t) ** 3;

export function HeroFactList({ facts, ranked, slotRef }: {
  facts: FactSummary[];
  ranked: boolean;
  /** The sticky tabs-and-filter bar; the hero is pinned just below it. */
  slotRef: RefObject<HTMLElement | null>;
}) {
  const [heroIdx, setHeroIdx] = useState(0);
  const [pinTop, setPinTop] = useState(0);
  const heroRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const cards = useRef(new Map<number, HTMLElement>());
  const anim = useRef<number | null>(null);
  const touching = useRef(false);
  const lastIdx = useRef(0);
  /** When the current hero arrived (its unblur runs from here), and the scroll's own blur (0–1) last worked out. */
  const arrivedAt = useRef(-Infinity);
  const scrollBlur = useRef(0);
  const unblurFrame = useRef(0);
  /** Set below: what to do when a scroll animation ends (look again, in case it ended short). */
  const onAnimEnd = useRef<() => void>(() => {});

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
      if (r.bottom <= edge + CROSS_TOLERANCE) { idx = i; continue; }
      return { idx, across: Math.min(1, Math.max(0, (edge - r.top) / r.height)), next: r };
    }
    return { idx, across: 0, next: null as DOMRect | null };
  }, [facts]);

  /** Scroll the window to `to` over `ms`, cancelling any scroll animation already running. */
  const animateTo = useCallback((to: number, ms: number, ease: (t: number) => number = easeInOut) => {
    if (anim.current != null) cancelAnimationFrame(anim.current);
    const from = window.scrollY;
    if (Math.abs(to - from) < 1) return;
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / ms);
      window.scrollTo(0, from + (to - from) * ease(t));
      if (t < 1) { anim.current = requestAnimationFrame(step); return; }
      anim.current = null;
      onAnimEnd.current();
    };
    anim.current = requestAnimationFrame(step);
  }, []);

  /**
   * Paint the hero's blur: the larger of the scroll's and what is left of the
   * arrival unblur. It is always a `blur()` — never `none` — and the pin keeps
   * `will-change: filter`, so Safari keeps it on its own layer and repaints it
   * when it clears (version 6, the stuck blur).
   */
  const paintBlur = useCallback(() => {
    const hero = heroRef.current;
    if (!hero) return;
    const t = (performance.now() - arrivedAt.current) / UNBLUR_MS;
    const arrival = t >= 1 ? 0 : 1 - easeOut(Math.max(0, t));
    const blur = Math.max(scrollBlur.current, arrival);
    hero.style.filter = `blur(${(blur * MAX_BLUR_PX).toFixed(2)}px)`;
    hero.dataset.blur = scrollBlur.current.toFixed(2);
    hero.dataset.paintedBlur = blur.toFixed(2);
  }, []);

  // Which fact is the hero, and how blurred, follow from where the cards are.
  const update = useCallback(() => {
    const hero = heroRef.current;
    if (!hero) return;
    const h = hero.getBoundingClientRect();
    if (h.height === 0) return; // not laid out (tests, hidden)
    const edge = h.bottom;
    const { idx, across } = crossing(edge);
    scrollBlur.current = Math.max(0, (across - BLUR_DEAD_ZONE) / (1 - BLUR_DEAD_ZONE));
    if (idx !== lastIdx.current) {
      // A new hero arrives fully blurred and clears (version 4), driven frame by frame
      // here rather than by a CSS transition, which Safari left stuck (version 6).
      lastIdx.current = idx;
      arrivedAt.current = performance.now();
      cancelAnimationFrame(unblurFrame.current);
      const tick = () => {
        paintBlur();
        if (performance.now() - arrivedAt.current < UNBLUR_MS) unblurFrame.current = requestAnimationFrame(tick);
      };
      tick();
    } else {
      paintBlur();
    }
    setHeroIdx(idx);
  }, [facts, paintBlur]);

  // On release, never rest blurred: a fact past halfway finishes crossing, any less slides back below the hero.
  const settle = useCallback(() => {
    const hero = heroRef.current;
    if (!hero || touching.current || anim.current != null) return;
    const h = hero.getBoundingClientRect();
    if (h.height === 0) return;
    const { across, next } = crossing(h.bottom);
    if (!next || across <= 0 || across >= 1) return;
    const to = across >= SNAP_FORWARD_AT
      ? window.scrollY + (next.bottom - h.bottom)
      : window.scrollY + (next.top - (h.bottom + REST_GAP));
    animateTo(to, SETTLE_MS);
  }, [crossing, animateTo]);
  onAnimEnd.current = () => { window.setTimeout(settle, 30); };

  /** Where to scroll so `idx` is the hero at rest: its card just across the edge, or, for the first fact, the second just below it. */
  const restScrollFor = useCallback((idx: number): number | null => {
    const hero = heroRef.current;
    if (!hero) return null;
    const edge = hero.getBoundingClientRect().bottom;
    if (idx <= 0) {
      const first = cards.current.get(facts[1]?.id ?? -1);
      return first ? window.scrollY + (first.getBoundingClientRect().top - (edge + REST_GAP)) : null;
    }
    const el = cards.current.get(facts[idx]!.id);
    return el ? window.scrollY + (el.getBoundingClientRect().bottom - edge) : null;
  }, [facts]);

  /**
   * A release with speed `v` (positive = swiping up, toward later facts): one
   * fact from where the swipe began, two on a hard flick — counted from the
   * hero the swipe started on, so the drag and the glide together never go
   * further — or, too slow to count, settle where it is.
   */
  const release = useCallback((v: number, startIdx: number) => {
    const hero = heroRef.current;
    if (!hero) return;
    const { idx, across } = crossing(hero.getBoundingClientRect().bottom);
    const target = releaseTarget({ v, idx, across, startIdx, count: facts.length });
    if (listRef.current) Object.assign(listRef.current.dataset, { releaseFrom: String(startIdx), releaseTo: String(target ?? "settle") });
    if (target == null) { settle(); return; }
    if (v > 0 && idx >= facts.length - 1) return; // past the last fact: free scrolling down to Load more
    const to = restScrollFor(target);
    if (to == null) { settle(); return; }
    animateTo(Math.max(0, to), GLIDE_MS + GLIDE_PER_FACT_MS * Math.abs(target - idx), easeOut);
  }, [crossing, facts.length, restScrollFor, animateTo, settle]);

  useEffect(() => {
    let frame = 0;
    let idle: number | undefined;
    let stuck: number | undefined;
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(update);
      window.clearTimeout(idle);
      idle = window.setTimeout(settle, SCROLL_IDLE_MS);
      // The safety net: still blurred well after scrolling stopped means a release was missed.
      window.clearTimeout(stuck);
      stuck = window.setTimeout(() => {
        touching.current = false;
        settle();
        // Whatever happened, repaint from where the cards are now: a hero at rest is never left blurred.
        update();
        paintBlur();
      }, STUCK_BLUR_MS);
    };
    // The swipe, driven by the finger alone over the list (version 5). A swipe that
    // starts elsewhere — the tabs, the hashtag rail, the top bar — is the browser's.
    let gesture: { y0: number; x0: number; scroll0: number; startIdx: number; vertical: boolean | null; samples: { t: number; y: number }[] } | null = null;
    const down = (e: TouchEvent) => {
      touching.current = true;
      if (anim.current != null) { cancelAnimationFrame(anim.current); anim.current = null; }
      const t = e.touches[0];
      const inList = e.target instanceof Node && listRef.current?.contains(e.target);
      gesture = t && inList && e.touches.length === 1
        ? { y0: t.clientY, x0: t.clientX, scroll0: window.scrollY, startIdx: lastIdx.current, vertical: null, samples: [{ t: e.timeStamp, y: t.clientY }] }
        : null;
    };
    const move = (e: TouchEvent) => {
      const t = e.touches[0];
      if (!gesture || !t) return;
      if (gesture.vertical == null) {
        const dx = Math.abs(t.clientX - gesture.x0), dy = Math.abs(t.clientY - gesture.y0);
        if (dx < 4 && dy < 4) return;
        gesture.vertical = dy >= dx;
      }
      if (!gesture.vertical) return;
      e.preventDefault(); // no native scrolling, so no native momentum
      window.scrollTo(0, gesture.scroll0 + (gesture.y0 - t.clientY));
      gesture.samples.push({ t: e.timeStamp, y: t.clientY });
      if (gesture.samples.length > 20) gesture.samples.shift();
    };
    const up = (e: TouchEvent) => {
      touching.current = false;
      const g = gesture;
      gesture = null;
      if (g?.vertical) {
        const last = g.samples[g.samples.length - 1]!;
        const first = g.samples.find((s) => last.t - s.t <= VELOCITY_WINDOW_MS) ?? last;
        // A finger held still before lifting has no speed left.
        const stale = e.timeStamp - last.t > VELOCITY_WINDOW_MS;
        const v = stale || last.t === first.t ? 0 : (first.y - last.y) / (last.t - first.t);
        window.clearTimeout(idle);
        release(v, g.startIdx);
        return;
      }
      window.clearTimeout(idle);
      idle = window.setTimeout(settle, SCROLL_IDLE_MS);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("touchstart", down, { passive: true });
    window.addEventListener("touchmove", move, { passive: false });
    window.addEventListener("touchend", up, { passive: true });
    window.addEventListener("touchcancel", up, { passive: true });
    update();
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("touchstart", down);
      window.removeEventListener("touchmove", move);
      window.removeEventListener("touchend", up);
      window.removeEventListener("touchcancel", up);
      cancelAnimationFrame(frame);
      window.clearTimeout(idle);
      window.clearTimeout(stuck);
    };
  }, [update, settle, release, paintBlur]);

  // A tap scrolls the fact quickly to where it has just wholly crossed the hero.
  const promote = useCallback((idx: number) => {
    const el = cards.current.get(facts[idx]!.id);
    const hero = heroRef.current;
    if (!el || !hero) return;
    // Where the hero's bottom edge will be once pinned (it may not be pinned yet, below the returning strip).
    const pinnedBottom = pinTop + PIN_GAP + hero.getBoundingClientRect().height;
    animateTo(window.scrollY + (el.getBoundingClientRect().bottom - pinnedBottom), TAP_SCROLL_MS);
  }, [facts, pinTop, animateTo]);

  const hero = facts[heroIdx] ?? facts[0];
  const windowStart = Math.floor(heroIdx / PICTURE_WINDOW) * PICTURE_WINDOW;
  const pictures = useHeroPictures(facts.slice(windowStart, windowStart + PICTURE_WINDOW + 2).map((f) => f.id));
  if (!hero) return null;

  return (
    <div ref={listRef} data-testid="hero-fact-list">
      <div
        ref={heroRef}
        className="sticky z-10 [will-change:filter]"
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
