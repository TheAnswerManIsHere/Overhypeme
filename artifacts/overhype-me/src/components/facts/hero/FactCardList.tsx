/**
 * @purpose Every list of facts outside the Facts page (walk item W25, Issue #1566; plan docs/plans/PLAN_WALK_PAGE_CHANGES.md): the Facts page's own card, its picture included, one under another in a centred column of the Facts page's width, with the page's ordinary scrolling and no rank number. The Facts page's swipe movement stays in HeroFactList.
 * @subsystem public-site
 */
import { useEffect, useRef } from "react";
import type { FactSummary } from "@workspace/api-client-react";
import { HeroFactCard } from "./HeroFactCard";
import { useHeroPictures } from "./heroPictures";

/** The gap a card keeps from the page's fixed bars on a short screen. */
const BAR_GAP_PX = 8;

/** The room between the page's sticky header and its fixed bottom navigation, which a card on a short screen sizes itself by. */
function roomBetweenBars(): number {
  const heightOf = (el: HTMLElement | null) => (el && getComputedStyle(el).display !== "none" ? el.offsetHeight : 0);
  const headers = [...document.querySelectorAll<HTMLElement>("header")].filter((h) => ["sticky", "fixed"].includes(getComputedStyle(h).position));
  const top = Math.max(0, ...headers.map(heightOf));
  return Math.max(0, window.innerHeight - top - heightOf(document.querySelector<HTMLElement>("[data-bottom-nav]")) - 2 * BAR_GAP_PX);
}

export function FactCardList({ facts }: { facts: readonly FactSummary[] }) {
  const listRef = useRef<HTMLDivElement>(null);
  const pictures = useHeroPictures(facts.map((f) => f.id));

  useEffect(() => {
    const measure = () => listRef.current?.style.setProperty("--hero-room", `${roomBetweenBars()}px`);
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  return (
    <div ref={listRef} className="mx-auto flex w-full max-w-[632px] flex-col gap-4" data-testid="fact-card-list">
      {facts.map((fact) => <HeroFactCard key={fact.id} fact={fact} showRank={false} picture={pictures.get(fact.id)} />)}
    </div>
  );
}
