/**
 * @purpose Every list of facts outside the Facts page (walk item W25, Issue #1566): the Facts page's own card, its picture included, one under another in a centred column of the Facts page's width, with no rank number. The page scrolls normally, save where the caller asks for `oneAtATime` (Issue #2202; plan docs/plans/PLAN_FACT_LIST_ONE_AT_A_TIME_LIVE.md; David, 2026-12-23): Liked Facts, approved Submissions, a creator's Facts tab and facts-only search move one fact per gesture once the facts reach the top, and let go at both ends. Never for a list mixed with other things.
 * @subsystem public-site
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { FactSummary } from "@workspace/api-client-react";
import { HeroFactCard } from "./HeroFactCard";
import { useHeroPictures } from "./heroPictures";
import { PageMoreBelow } from "@/components/ui/MoreBelow";
import { useOneCardPerGesture, type CardPage } from "./oneCardPerGesture";
import { isShortScreen } from "@/hooks/use-mobile";
import { footHeight, topBarsHeight } from "@/lib/pageBars";
import { pageZoomed } from "@/lib/pageZoom";

/** The gap a card keeps from the page's fixed bars on a short screen. */
const BAR_GAP_PX = 8;
/** One at a time on any other screen: a resting card's gap from the bars, the gap to the next card (the list's gap-4), and how much of that card shows. */
const REST_GAP_PX = 12;
const LIST_GAP_PX = 16;
const PEEK_PX = 16;
/** On a short screen, just enough under a card for its buttons to be clear of the page's sign. */
const SIGN_CLEAR_PX = 24;

/** Any page of the site: its own bars, which stay, and content of its own above and below the list. */
const ORDINARY_PAGE: CardPage = {
  barFoot: topBarsHeight,
  gap: () => (isShortScreen() ? BAR_GAP_PX : REST_GAP_PX),
  slidesBars: false,
  openEnds: true,
};

export function FactCardList({ facts, oneAtATime = false, sign = true }: {
  facts: readonly FactSummary[];
  /** One fact per gesture: only for a page whose list holds nothing but facts. (A single fact scrolls normally.) */
  oneAtATime?: boolean;
  /** The page's sign that there is more below; false on a page that has its own. */
  sign?: boolean;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<number | null>(null);
  const cards = useRef(new Map<number, HTMLElement>());
  const pictures = useHeroPictures(facts.map((f) => f.id));
  // Pages hand over a new array each time they draw. The movement needs only which facts, in what
  // order, and a new array would stop a glide part-way, so it is given one that changes with those.
  const order = facts.map((f) => f.id).join();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const steps = useMemo(() => facts, [order]);
  useOneCardPerGesture({ facts: steps, listRef, cards, page: ORDINARY_PAGE, off: !oneAtATime || facts.length < 2 });

  useEffect(() => {
    // The room between the page's bars, which a card on a short screen sizes itself by; one at a time,
    // the next card's peek is kept too where there is height for it. Not read while the page is zoomed:
    // in Safari it would shrink the cards under the reader (Issue #2079).
    const measure = () => {
      if (pageZoomed()) return;
      // Below a card its buttons keep clear of the sign, which the next card's edge is behind.
      const spare = REST_GAP_PX + (isShortScreen() ? SIGN_CLEAR_PX : LIST_GAP_PX + PEEK_PX);
      const room = window.innerHeight - topBarsHeight() - footHeight() - spare;
      setRoom(Math.max(0, room));
    };
    measure();
    window.addEventListener("resize", measure);
    window.visualViewport?.addEventListener("resize", measure); // zoomed back out
    return () => {
      window.removeEventListener("resize", measure);
      window.visualViewport?.removeEventListener("resize", measure);
    };
  }, []);

  return (
    <div ref={listRef} className="mx-auto flex w-full max-w-[632px] flex-col gap-4" data-testid="fact-card-list">
      {facts.map((fact) => (
        <div key={fact.id} ref={(el) => { if (el) cards.current.set(fact.id, el); else cards.current.delete(fact.id); }}>
          <HeroFactCard fact={fact} showRank={false} picture={pictures.get(fact.id)} room={room} />
        </div>
      ))}
      {sign && <PageMoreBelow />}
    </div>
  );
}
