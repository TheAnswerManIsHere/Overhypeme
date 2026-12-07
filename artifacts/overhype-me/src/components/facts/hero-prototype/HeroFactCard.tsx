/**
 * @purpose PROTOTYPE (Issue #1673; plan PLAN_FACTS_HERO_CARD.md §2): the Facts page's hero card on a phone — about half the screen, the picture down one side running most of the card's height (David, 2026-12-07), the fact in the visitor's name, its rank, hashtags and the usual action row; comments open below with the shared draft kept. Settles in with a short scale-and-fade, skipped under reduced motion.
 * @subsystem public-site
 */
import { useRef } from "react";
import { Link } from "wouter";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import type { FactSummary } from "@workspace/api-client-react";
import { cn } from "@/components/ui/Button";
import { useRenderIdentity } from "@/hooks/use-identity-gate";
import { useRecordDisplay } from "@/hooks/use-record-display";
import { useFactExpansion } from "@/contexts/fact-expansion-context";
import { tagHref } from "@/lib/facts-view";
import { HighlightedFactText } from "../HighlightedFactText";
import { FactActionCluster } from "../FactActionCluster";
import { FactComments } from "../FactComments";
import { pictureSrc, type HeroPicture, type PictureSide } from "./heroPictures";

/** The placeholder a fact without an example shows (Q18: every fact has one by production). */
function Placeholder() {
  return (
    <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-primary/40 via-primary/15 to-card" data-testid="hero-placeholder">
      <img src={`${import.meta.env.BASE_URL ?? "/"}images/logo.svg`} alt="" aria-hidden className="w-1/2 opacity-60" />
    </div>
  );
}

export function HeroFactCard({ fact, showRank, picture, side }: {
  fact: FactSummary;
  showRank: boolean;
  picture: HeroPicture | undefined;
  side: PictureSide;
}) {
  const { name, pronouns } = useRenderIdentity();
  const reduce = useReducedMotion();
  const textRef = useRef<HTMLHeadingElement>(null);
  useRecordDisplay(textRef, fact.id);
  const expansion = useFactExpansion();
  const expanded = expansion.isExpanded(fact.id);
  const rank = showRank ? fact.rank : null;
  const src = picture?.imageUrl ? pictureSrc(picture.imageUrl) : null;

  return (
    <motion.div
      initial={reduce ? false : { scale: 0.96, opacity: 0.6 }}
      animate={{ scale: 1, opacity: 1 }}
      transition={{ duration: 0.25, ease: "easeOut" }}
      className="bg-card rounded-[20px] border border-primary/30 overflow-hidden shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]"
      data-testid="hero-fact-card"
      data-fact-id={fact.id}
      data-picture-source={picture?.source ?? "placeholder"}
      data-picture-side={side}
    >
      <div className={cn("flex h-[44svh] min-h-[300px]", side === "left" ? "flex-row" : "flex-row-reverse")}>
        <div className="w-[45%] flex-shrink-0 h-full bg-secondary" data-testid="hero-picture">
          {src ? <img src={src} alt="" className="w-full h-full object-cover" /> : <Placeholder />}
        </div>
        <div className="flex-1 min-w-0 flex flex-col p-3.5">
          {rank != null && (
            <span className="self-start mb-2 px-2 h-7 min-w-[2rem] rounded-md bg-primary text-primary-foreground font-display font-bold text-base flex items-center justify-center">#{rank}</span>
          )}
          <Link href={`/facts/${fact.id}`} className="block flex-1 min-h-0 overflow-y-auto no-scrollbar">
            <h3 ref={textRef} className="font-display font-bold text-foreground leading-[1.05] uppercase tracking-tight text-[clamp(17px,5vw,22px)]">
              {'"'}<HighlightedFactText template={fact.text} name={name} pronouns={pronouns} />{'"'}
            </h3>
          </Link>
          {fact.hashtags.length > 0 && (
            <div className="flex flex-wrap gap-1 mt-2">
              {fact.hashtags.slice(0, 3).map((tag) => (
                <Link key={tag} href={tagHref(tag)} className="font-display uppercase text-[10px] font-semibold text-muted-foreground bg-secondary/80 px-2 py-0.5 rounded-full">#{tag}</Link>
              ))}
            </div>
          )}
        </div>
      </div>
      <div className="border-t border-border/50 px-3.5 py-2.5">
        <FactActionCluster fact={fact} onCommentClick={() => expansion.toggle(fact.id)} size="sm" showMakeMeme commentAriaExpanded={expanded} />
        <AnimatePresence>
          {expanded && (
            <FactComments
              fact={fact}
              variant="feed"
              name={name}
              draft={expansion.getDraft(fact.id)}
              onDraftChange={(t) => expansion.setDraft(fact.id, t)}
            />
          )}
        </AnimatePresence>
      </div>
    </motion.div>
  );
}
