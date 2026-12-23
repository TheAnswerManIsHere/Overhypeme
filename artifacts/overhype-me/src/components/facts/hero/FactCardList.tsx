/**
 * @purpose Every list of facts outside the Facts page (walk item W25, Issue #1566; plan docs/plans/PLAN_WALK_PAGE_CHANGES.md): the Facts page's own card, its picture included, one under another in a centred column of the Facts page's width, with the page's ordinary scrolling and no rank number. The Facts page's swipe movement stays in HeroFactList.
 * @subsystem public-site
 */
import { useEffect, useRef } from "react";
import type { FactSummary } from "@workspace/api-client-react";
import { HeroFactCard } from "./HeroFactCard";
import { useHeroPictures } from "./heroPictures";
import { bottomNavHeight, topBarsHeight } from "@/lib/pageBars";
import { pageZoomed } from "@/lib/pageZoom";
import { OneAtATimeList } from "../one-at-a-time/OneAtATimeList";
import { useOneFactTrial } from "../one-at-a-time/trial";

/** The gap a card keeps from the page's fixed bars on a short screen. */
const BAR_GAP_PX = 8;

/** `trialList`: one of the four lists the one-fact-at-a-time prototype may take over (Issue #2202). */
export function FactCardList({ facts, trialList = false }: { facts: readonly FactSummary[]; trialList?: boolean }) {
  const trial = useOneFactTrial();
  return trial && trialList ? <OneAtATimeList facts={facts} /> : <ScrollingList facts={facts} />;
}

function ScrollingList({ facts }: { facts: readonly FactSummary[] }) {
  const listRef = useRef<HTMLDivElement>(null);
  const pictures = useHeroPictures(facts.map((f) => f.id));

  useEffect(() => {
    // The room between the page's bars, which a card on a short screen sizes itself by. Not read while
    // the page is zoomed: in Safari it would shrink the cards under the reader (Issue #2079).
    const measure = () => {
      if (pageZoomed()) return;
      const room = window.innerHeight - topBarsHeight() - bottomNavHeight() - 2 * BAR_GAP_PX;
      listRef.current?.style.setProperty("--hero-room", `${Math.max(0, room)}px`);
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
      {facts.map((fact) => <HeroFactCard key={fact.id} fact={fact} showRank={false} picture={pictures.get(fact.id)} />)}
    </div>
  );
}
