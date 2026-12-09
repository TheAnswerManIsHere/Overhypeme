/**
 * @purpose The phone Facts page's card (Issue #1673; plan docs/plans/PLAN_FACTS_HERO_HARDENING.md): about half the screen, the fact in the visitor's name with its rank and hashtags, its picture (the member's own Overhype, else the gag example, else a placeholder) and the usual action row full width at the foot; comments open below with the shared draft kept. A portrait or square picture runs down the right side, most of the card's height (David, 2026-12-07); a landscape one runs full width under the fact, whole, the card growing to about three fifths of the screen so the fact keeps its room (David, 2026-12-08, Q21: 1).
 * @subsystem public-site
 */
import { useRef } from "react";
import { Link } from "wouter";
import { AnimatePresence } from "framer-motion";
import type { FactSummary } from "@workspace/api-client-react";
import { cn } from "@/components/ui/Button";
import { useRenderIdentity, useSuppliedName } from "@/hooks/use-identity-gate";
import { useRecordDisplay } from "@/hooks/use-record-display";
import { useFactExpansion } from "@/contexts/fact-expansion-context";
import { tagHref } from "@/lib/facts-view";
import { HighlightedFactText } from "../HighlightedFactText";
import { FactActionCluster } from "../FactActionCluster";
import { FactComments } from "../FactComments";
import type { HeroPicture } from "./heroPictures";
import { MaskedExampleImage } from "../example-mask-prototype/MaskedExample";

/** The placeholder a fact without an example shows (Q18: every fact has one by production). */
function Placeholder() {
  return (
    <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-primary/40 via-primary/15 to-card" data-testid="hero-placeholder">
      <img src={`${import.meta.env.BASE_URL ?? "/"}images/logo.svg`} alt="" aria-hidden className="w-1/2 opacity-60" />
    </div>
  );
}

export function HeroFactCard({ fact, showRank, picture }: {
  fact: FactSummary;
  showRank: boolean;
  /** Undefined until its batch answers: the card draws the placeholder on the right meanwhile. */
  picture: HeroPicture | undefined;
}) {
  const { name, pronouns } = useRenderIdentity();
  const suppliedName = useSuppliedName();
  const textRef = useRef<HTMLHeadingElement>(null);
  useRecordDisplay(textRef, fact.id);
  const expansion = useFactExpansion();
  const expanded = expansion.isExpanded(fact.id);
  const rank = showRank ? fact.rank : null;
  const src = picture?.imageUrl ?? null;
  const wide = src != null && picture?.shape === "landscape";

  const text = (
    <>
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
    </>
  );

  return (
    <div
      className="bg-card rounded-[20px] border border-primary/30 overflow-hidden shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]"
      data-testid="hero-fact-card"
      data-fact-id={fact.id}
      data-picture-source={picture?.source ?? "placeholder"}
      data-picture-side={wide ? "bottom" : "right"}
    >
      {wide ? (
        <>
          {/* The fact keeps the room a portrait card gives it (55% of the width
              by 44svh is about 24svh at full width); the picture follows whole,
              16:9 at full width. On a short phone that would push the card past
              the bottom navigation, so its height is capped at the room the
              list measures for a card (--hero-room), less this card's own text
              box and action row (96 px with its border). Capped, the picture
              is letterboxed, never cropped. */}
          <div className="h-[24svh] min-h-[165px] flex flex-col p-3.5">{text}</div>
          <div
            className="w-full aspect-[16/9] bg-secondary"
            style={{ maxHeight: "calc(var(--hero-room, 100svh) - max(24svh, 165px) - 96px)" }}
            data-testid="hero-picture"
          >
            {picture?.source === "example" && src
              ? <MaskedExampleImage src={src} faceMask={picture.faceMask} suppliedName={suppliedName} alt="" className="w-full h-full object-contain" wrapperClassName="w-full h-full" />
              : <img src={src ?? undefined} alt="" className="w-full h-full object-contain" />}
          </div>
        </>
      ) : (
        <div className="flex flex-row-reverse h-[44svh] min-h-[300px]">
          <div className="w-[45%] flex-shrink-0 h-full bg-secondary" data-testid="hero-picture">
            {!src ? <Placeholder />
              : picture?.source === "example"
                ? <MaskedExampleImage src={src} faceMask={picture.faceMask} suppliedName={suppliedName} alt="" className="w-full h-full object-cover" wrapperClassName="w-full h-full" cover />
                : <img src={src} alt="" className="w-full h-full object-cover" />}
          </div>
          <div className="flex-1 min-w-0 flex flex-col p-3.5">{text}</div>
        </div>
      )}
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
    </div>
  );
}
