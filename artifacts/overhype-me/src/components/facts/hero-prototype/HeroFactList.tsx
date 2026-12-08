/**
 * @purpose PROTOTYPE (Issue #1673; plan PLAN_FACTS_HERO_CARD.md; version 7 on David's direction, 2026-12-07: "Let's scrap the blurring … make all cards the same size as the hero card … snap the cards into position as a user swipes and releases with no momentum so that each swipe is really a movement of one position up or down", and "The animation should be very smooth"). The Facts page's list on a phone: every fact is a hero-size card. A swipe on the list is followed by the finger alone (no native momentum); on release the list moves exactly one card up or down — or, too short to count, back — and the card glides into place just below the sticky tabs and filter on a critically damped spring that starts at the finger's own speed, so the drag and the glide are one smooth motion. Scrolling that does not start on the list (a mouse wheel, the tabs) snaps to the nearest card once it stops. The order is always the server's.
 * @subsystem public-site
 */
import { useCallback, useEffect, useRef, type RefObject } from "react";
import type { FactSummary } from "@workspace/api-client-react";
import { HeroFactCard } from "./HeroFactCard";
import { useHeroPictures } from "./heroPictures";

/** A swipe moves one card once the finger has travelled this far … */
const SWIPE_MIN_PX = 40;
/** … or lifted at this speed (px/ms), however short. */
const SWIPE_MIN_SPEED = 0.3;
/** Only the finger's last stretch of movement counts toward its speed. */
const VELOCITY_WINDOW_MS = 90;
/** The spring's natural frequency (rad/s): critically damped, it settles in about a third of a second. */
const SPRING_OMEGA = 13;
/** A card at rest sits this far below the sticky bar. */
const SLOT_GAP = 12;
/** Scrolling that is not a swipe snaps once it has been still this long. */
const SCROLL_IDLE_MS = 140;

/**
 * Where a swipe ends (version 7): one card on (`dy` > 0, swiping up) or back,
 * once the finger has moved `SWIPE_MIN_PX` or lifted at `SWIPE_MIN_SPEED`; else
 * where it began. Never more than one, however fast. `v` is px/ms, positive up.
 */
export function swipeTarget({ dy, v, startIdx, count }: { dy: number; v: number; startIdx: number; count: number }): number {
  const dir = Math.abs(v) >= SWIPE_MIN_SPEED ? Math.sign(v) : Math.abs(dy) >= SWIPE_MIN_PX ? Math.sign(dy) : 0;
  return Math.min(count - 1, Math.max(0, startIdx + dir));
}

export function HeroFactList({ facts, ranked, slotRef }: {
  facts: FactSummary[];
  ranked: boolean;
  /** The sticky tabs-and-filter bar; a card at rest sits just below it. */
  slotRef: RefObject<HTMLElement | null>;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const cards = useRef(new Map<number, HTMLElement>());
  const anim = useRef<number | null>(null);
  const current = useRef(0);

  // A new list (tab or filter change) starts from its first fact.
  const firstId = facts[0]?.id;
  useEffect(() => { current.current = 0; }, [firstId]);

  const slotBottom = useCallback(() => slotRef.current?.getBoundingClientRect().bottom ?? 0, [slotRef]);

  /** The scroll position at which card `idx` rests just below the sticky bar. */
  const restFor = useCallback((idx: number): number | null => {
    const el = cards.current.get(facts[idx]?.id ?? -1);
    if (!el) return null;
    return Math.max(0, window.scrollY + el.getBoundingClientRect().top - slotBottom() - SLOT_GAP);
  }, [facts, slotBottom]);

  /** The card nearest to resting position now. */
  const nearest = useCallback((): number => {
    const slot = slotBottom() + SLOT_GAP;
    let best = 0, bestD = Infinity;
    facts.forEach((f, i) => {
      const el = cards.current.get(f.id);
      if (!el) return;
      const d = Math.abs(el.getBoundingClientRect().top - slot);
      if (d < bestD) { bestD = d; best = i; }
    });
    return best;
  }, [facts, slotBottom]);

  const stop = () => { if (anim.current != null) { cancelAnimationFrame(anim.current); anim.current = null; } };

  /**
   * Glide to card `idx` on a critically damped spring that starts at `v0`
   * (scroll px/ms), so a release carries the finger's speed straight into the
   * glide: x(t) = (x0 + (v0 + ωx0)t)e^(−ωt), with x the distance from rest.
   */
  const glideTo = useCallback((idx: number, v0 = 0) => {
    const to = restFor(idx);
    stop();
    if (to == null) return;
    current.current = idx;
    if (listRef.current) listRef.current.dataset.current = String(facts[idx]?.id ?? "");
    const x0 = window.scrollY - to;
    const w = SPRING_OMEGA / 1000; // per ms
    const start = performance.now();
    const step = (now: number) => {
      const t = now - start;
      const e = Math.exp(-w * t);
      const x = (x0 + (v0 + w * x0) * t) * e;
      const v = (v0 - w * (x0 + (v0 + w * x0) * t)) * e;
      if (Math.abs(x) < 0.5 && Math.abs(v) < 0.02) { window.scrollTo(0, to); anim.current = null; return; }
      window.scrollTo(0, to + x);
      anim.current = requestAnimationFrame(step);
    };
    anim.current = requestAnimationFrame(step);
  }, [facts, restFor]);

  useEffect(() => {
    // Below the last card (Load more and the foot of the list), scrolling is free.
    const pastEnd = () => {
      const last = restFor(facts.length - 1);
      return last != null && window.scrollY > last + 4;
    };
    let idle: number | undefined;
    let gesture: { y0: number; x0: number; scroll0: number; startIdx: number; vertical: boolean | null; samples: { t: number; y: number }[] } | null = null;

    const onScroll = () => {
      window.clearTimeout(idle);
      if (gesture || anim.current != null) return;
      // A wheel, a keyboard or a swipe that began off the list: snap once it stops.
      idle = window.setTimeout(() => { if (!pastEnd()) glideTo(nearest()); }, SCROLL_IDLE_MS);
    };
    const down = (e: TouchEvent) => {
      const t = e.touches[0];
      const inList = e.target instanceof Node && listRef.current?.contains(e.target);
      if (!t || !inList || e.touches.length !== 1) { gesture = null; return; }
      stop(); // a finger catches the glide
      gesture = { y0: t.clientY, x0: t.clientX, scroll0: window.scrollY, startIdx: nearest(), vertical: null, samples: [{ t: e.timeStamp, y: t.clientY }] };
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
      const g = gesture;
      gesture = null;
      if (!g?.vertical) return;
      const last = g.samples[g.samples.length - 1]!;
      const first = g.samples.find((s) => last.t - s.t <= VELOCITY_WINDOW_MS) ?? last;
      const stale = e.timeStamp - last.t > VELOCITY_WINDOW_MS; // held still before lifting
      const v = stale || last.t === first.t ? 0 : (first.y - last.y) / (last.t - first.t);
      if (pastEnd() && v >= 0) return;
      const target = swipeTarget({ dy: g.y0 - last.y, v, startIdx: g.startIdx, count: facts.length });
      if (listRef.current) Object.assign(listRef.current.dataset, { swipeFrom: String(g.startIdx), swipeTo: String(target) });
      glideTo(target, v);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("touchstart", down, { passive: true });
    window.addEventListener("touchmove", move, { passive: false });
    window.addEventListener("touchend", up, { passive: true });
    window.addEventListener("touchcancel", up, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("touchstart", down);
      window.removeEventListener("touchmove", move);
      window.removeEventListener("touchend", up);
      window.removeEventListener("touchcancel", up);
      window.clearTimeout(idle);
      stop();
    };
  }, [facts, glideTo, nearest, restFor]);

  const pictures = useHeroPictures(facts.map((f) => f.id));

  return (
    <div ref={listRef} className="flex flex-col gap-3" data-testid="hero-fact-list">
      {facts.map((fact) => (
        <div key={fact.id} ref={(el) => { if (el) cards.current.set(fact.id, el); else cards.current.delete(fact.id); }}>
          <HeroFactCard fact={fact} showRank={ranked} picture={pictures.get(fact.id)} side="right" />
        </div>
      ))}
      {/* Room for the last card to rest just below the bar. */}
      <div aria-hidden style={{ height: "35svh" }} />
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
