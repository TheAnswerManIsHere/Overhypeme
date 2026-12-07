/**
 * @purpose The Facts page's phone presentation of a fact (Issue #1616, increment 3; Q9: 1): the fact's text and one slim line — its rank on a ranked tab, its reaction total and an expand control; a tap expands it in place to the full fact card, whose text opens the fact page and whose controls each do their own job, with a collapse control below. The page keeps one open at a time. Not a change to FactCard, which every other screen shows unchanged.
 * @subsystem public-site
 */
import { useRef } from "react";
import { ChevronDown, ChevronUp, Heart } from "lucide-react";
import type { FactSummary } from "@workspace/api-client-react";
import { useRenderIdentity } from "@/hooks/use-identity-gate";
import { useRecordDisplay } from "@/hooks/use-record-display";
import { FactCard } from "./FactCard";
import { HighlightedFactText } from "./HighlightedFactText";
import { cn } from "@/components/ui/Button";

export function CompactFactCard({ fact, showRank, open, onToggle }: {
  fact: FactSummary;
  /** Draw the fact's rank (the server's) on the slim line. */
  showRank: boolean;
  open: boolean;
  /** Open this card (the page closes any other) or close it. */
  onToggle: () => void;
}) {
  const { name, pronouns } = useRenderIdentity();
  const textRef = useRef<HTMLHeadingElement>(null);
  // Collapsed, the compact text is what is shown; expanded, FactCard records its own.
  useRecordDisplay(textRef, fact.id, !open);
  const rank = showRank ? fact.rank : null;

  if (open) {
    return (
      <div data-testid="compact-fact-card" data-open="true" data-fact-id={fact.id}>
        <FactCard fact={fact} showRank={showRank} />
        <button
          type="button"
          onClick={onToggle}
          aria-expanded="true"
          className="mt-1 w-full flex items-center justify-center gap-1 py-1.5 text-xs font-bold uppercase tracking-wider text-muted-foreground hover:text-foreground"
        >
          <ChevronUp aria-hidden className="w-4 h-4" /> Collapse
        </button>
      </div>
    );
  }

  return (
    <div data-testid="compact-fact-card" data-open="false" data-fact-id={fact.id}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded="false"
        className="relative w-full text-left bg-card rounded-[16px] border border-border px-4 py-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] active:border-primary/40 overflow-hidden"
      >
        {/* The rank as the full card draws it: the orange corner badge (David, UAT of PR #1652). */}
        {rank != null && (
          <span className="absolute top-0 left-0 min-w-[2.25rem] h-8 px-2 bg-primary text-primary-foreground font-display font-bold text-lg flex items-center justify-center rounded-br-[12px]">
            #{rank}
          </span>
        )}
        <h3 ref={textRef} className={cn("text-xl font-display font-bold text-foreground leading-tight uppercase tracking-tight", rank != null && "pt-8")}>
          {'"'}<HighlightedFactText template={fact.text} name={name} pronouns={pronouns} />{'"'}
        </h3>
        <span className="mt-2 flex items-center gap-3 text-xs text-muted-foreground">
          <span className="flex items-center gap-1" aria-label={`${fact.reactionTotal} reactions`}>
            <Heart aria-hidden className="w-3.5 h-3.5" /> {fact.reactionTotal}
          </span>
          <span className="ml-auto flex items-center gap-0.5 font-bold uppercase tracking-wider">
            More <ChevronDown aria-hidden className="w-4 h-4" />
          </span>
        </span>
      </button>
    </div>
  );
}
