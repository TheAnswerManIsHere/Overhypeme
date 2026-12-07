/**
 * @purpose PROTOTYPE (Issue #1673; plan PLAN_FACTS_HERO_CARD.md §2): a compact fact below the hero — the fact's text and one slim line (its rank on a ranked tab, its reaction total). A tap makes it the hero, in place of the compact card's "More".
 * @subsystem public-site
 */
import { useRef } from "react";
import { Heart } from "lucide-react";
import type { FactSummary } from "@workspace/api-client-react";
import { useRenderIdentity } from "@/hooks/use-identity-gate";
import { useRecordDisplay } from "@/hooks/use-record-display";
import { HighlightedFactText } from "../HighlightedFactText";

export function HeroCompactCard({ fact, showRank, onPromote }: { fact: FactSummary; showRank: boolean; onPromote: () => void }) {
  const { name, pronouns } = useRenderIdentity();
  const textRef = useRef<HTMLHeadingElement>(null);
  useRecordDisplay(textRef, fact.id);
  const rank = showRank ? fact.rank : null;
  return (
    <button
      type="button"
      onClick={onPromote}
      data-testid="hero-compact-card"
      data-fact-id={fact.id}
      className="w-full text-left bg-card rounded-[16px] border border-border px-4 py-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] active:border-primary/40"
    >
      <h3 ref={textRef} className="text-base font-display font-bold text-foreground leading-tight uppercase tracking-tight">
        {'"'}<HighlightedFactText template={fact.text} name={name} pronouns={pronouns} />{'"'}
      </h3>
      <span className="mt-2 flex items-center gap-3 text-xs text-muted-foreground">
        {rank != null && <span className="font-display font-bold text-primary">#{rank}</span>}
        <span className="flex items-center gap-1" aria-label={`${fact.reactionTotal} reactions`}>
          <Heart aria-hidden className="w-3.5 h-3.5" /> {fact.reactionTotal}
        </span>
      </span>
    </button>
  );
}
