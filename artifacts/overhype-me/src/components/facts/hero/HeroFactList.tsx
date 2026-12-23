/**
 * @purpose The Facts page's list on every screen (Issue #1673; plan docs/plans/PLAN_FACTS_HERO_HARDENING.md). Every fact is a hero-size card, one card per gesture (oneCardPerGesture.ts), resting just below the sticky tabs and filter with the next card peeking. The order is always the server's. On a short screen (a phone held sideways) the Facts bar and the bottom tab bar slide away while the list moves down a card and come back when it moves up (data-chrome on the root, styled in index.css). A phone held sideways whose visitor chose "Show them anyway" gets the list's free mode (Issue #1738; plan docs/plans/PLAN_FACTS_ROTATE_MESSAGE.md): the page simply scrolls, bars always shown, and cards at their upright-phone size. The lists on other pages are FactCardList.
 * @subsystem public-site
 */
import { useEffect, useMemo, useRef, type RefObject } from "react";
import type { FactSummary } from "@workspace/api-client-react";
import { HeroFactCard } from "./HeroFactCard";
import { useHeroPictures } from "./heroPictures";
import { useOneCardPerGesture, type CardPage } from "./oneCardPerGesture";
import { bottomNavHeight } from "@/lib/pageBars";
import { pageZoomed } from "@/lib/pageZoom";

export { pageTarget, swipeIsBrowsers, swipeTarget, wheelNotches, wheelPixels } from "./oneCardPerGesture";

/** A card at rest sits this far below the sticky bar. */
const SLOT_GAP = 12;
/** The gap between cards (the list's gap-3), and how much of the next card shows below one at rest. */
const LIST_GAP = 12;
const PEEK_PX = 16;

/** The Facts page: its sticky tabs-and-filter bar, sliding away on a short screen, and room of its own at both ends. */
const factsPage = (slotRef: RefObject<HTMLElement | null>): CardPage => ({
  barFoot: () => {
    const bar = slotRef.current;
    return bar ? (parseFloat(getComputedStyle(bar).top) || 0) + bar.offsetHeight : 0;
  },
  barFootNow: () => slotRef.current?.getBoundingClientRect().bottom ?? 0,
  gap: () => SLOT_GAP,
  slidesBars: true,
  openEnds: false,
});

export function HeroFactList({ facts, ranked, slotRef, free = false }: {
  facts: FactSummary[];
  ranked: boolean;
  /** The sticky tabs-and-filter bar; a card at rest sits just below it. */
  slotRef: RefObject<HTMLElement | null>;
  /** Free mode: the page scrolls on its own and cards keep their upright-phone size (a phone held sideways, "Show them anyway"). */
  free?: boolean;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const cards = useRef(new Map<number, HTMLElement>());
  const page = useMemo(() => factsPage(slotRef), [slotRef]);
  useOneCardPerGesture({ facts, listRef, cards, page, off: free });

  // The room a card at rest has: from the sticky bar's foot (as it sits when
  // stuck) to the fixed bottom navigation's top (its safe-area inset
  // included), less the gaps and the next card's peek. Published as
  // --hero-room for a card to size itself by (a landscape picture's cap).
  useEffect(() => {
    const list = listRef.current, slot = slotRef.current;
    if (!list || !slot) return;
    // In free mode no card fits the room: the room is not published.
    if (free) { list.style.removeProperty("--hero-room"); return; }
    const measure = () => {
      // In Safari a window's measures follow the zoomed view (WebKit bug
      // 170981), so none is read until the page is zoomed back out: a smaller
      // room would shrink the cards under the reader (Issue #2079).
      if (pageZoomed()) return;
      const stuckBottom = (parseFloat(getComputedStyle(slot).top) || 0) + slot.offsetHeight;
      // The navigation is fixed to the foot of the screen: its top read from
      // layout, as the bar's foot is (a fixed element's box lags on iOS too).
      const navTop = window.innerHeight - bottomNavHeight();
      list.style.setProperty("--hero-room", `${Math.max(0, navTop - stuckBottom - SLOT_GAP - LIST_GAP - PEEK_PX)}px`);
    };
    measure();
    const resized = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    resized?.observe(slot);
    window.addEventListener("resize", measure);
    window.visualViewport?.addEventListener("resize", measure); // zoomed back out
    return () => {
      resized?.disconnect();
      window.removeEventListener("resize", measure);
      window.visualViewport?.removeEventListener("resize", measure);
    };
  }, [slotRef, free]);

  const pictures = useHeroPictures(facts.map((f) => f.id));

  return (
    <div ref={listRef} className="flex flex-col gap-3" data-testid="hero-fact-list">
      {facts.map((fact) => (
        <div key={fact.id} ref={(el) => { if (el) cards.current.set(fact.id, el); else cards.current.delete(fact.id); }}>
          <HeroFactCard fact={fact} showRank={ranked} picture={pictures.get(fact.id)} upright={free} />
        </div>
      ))}
      {/* Room for the last card to rest just below the bar. */}
      {!free && <div aria-hidden style={{ height: "35svh" }} />}
    </div>
  );
}
