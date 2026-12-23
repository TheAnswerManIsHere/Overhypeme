import { useState, useRef, useLayoutEffect, useCallback, useEffect } from "react";
import { Link } from "wouter";
import { motion, AnimatePresence, useReducedMotion } from "framer-motion";
import { FactSummary } from "@workspace/api-client-react";
import { cn } from "@/components/ui/Button";
import { useRenderIdentity } from "@/hooks/use-identity-gate";
import { FactComments } from "./FactComments";
import { FactActionCluster } from "./FactActionCluster";
import { HighlightedFactText } from "./HighlightedFactText";
import { useFactExpansion, useReopenLeftCard } from "@/contexts/fact-expansion-context";
import { useRecordDisplay } from "@/hooks/use-record-display";
import { tagHref } from "@/lib/facts-view";

type Size = "feed" | "detail";

export function FactCard({
  fact,
  showRank = false,
  size = "feed",
  onCommentClick,
}: {
  fact: FactSummary;
  /** Draw the fact's rank (`fact.rank`, the server's) as the corner badge. */
  showRank?: boolean;
  /** Visual scale + chrome.
      - `feed`: default card in feeds/grids.
      - `detail`: the fact's own page — h1 headline, no Link wrap, larger padding. */
  size?: Size;
  /** When provided, the comment icon in the default action cluster calls
      this instead of toggling inline expansion. Used by the detail page
      to scroll to its full comments section below the fold. */
  onCommentClick?: () => void;
  index?: number;
}) {
  const { name, pronouns } = useRenderIdentity();
  const rank = fact.rank;
  const isDetail = size === "detail";
  // The detail page renders its own full-fidelity comment surface below the
  // card, so the inline-expand affordance is suppressed there.
  const inlineExpansionEnabled = !isDetail;

  // Cards use the shared context so the inline expansion survives
  // re-renders and so reflowing the feed doesn't lose your draft.
  const sharedExpansion = useFactExpansion();
  const expanded = sharedExpansion.isExpanded(fact.id);
  const toggle = () => sharedExpansion.toggle(fact.id);
  const collapse = () => sharedExpansion.collapse(fact.id);
  const getDraft = () => sharedExpansion.getDraft(fact.id);
  const setDraft = (text: string) => sharedExpansion.setDraft(fact.id, text);

  const [commentCountDelta, setCommentCountDelta] = useState(0);
  const prevCommentCountRef = useRef(fact.commentCount);

  useEffect(() => {
    if (fact.commentCount > prevCommentCountRef.current) {
      // Server count advanced — it now includes the comment we were tracking
      // optimistically. Zero the delta so we don't double-count.
      setCommentCountDelta(0);
    }
    prevCommentCountRef.current = fact.commentCount;
  }, [fact.commentCount]);

  const handleEscape = useCallback((e: React.KeyboardEvent) => {
    if (e.key === "Escape" && expanded) {
      collapse();
    }
  }, [expanded, collapse]);

  const cardRef = useRef<HTMLDivElement>(null);
  useReopenLeftCard(fact.id, cardRef);
  const prefersReducedMotion = useReducedMotion();
  const [show, setShow] = useState(false);
  const [instant, setInstant] = useState(false);

  useLayoutEffect(() => {
    const el = cardRef.current;
    if (!el) return;

    if (prefersReducedMotion) {
      setInstant(true);
      setShow(true);
      return;
    }

    const { top, bottom } = el.getBoundingClientRect();
    if (top < window.innerHeight && bottom > 0) {
      setInstant(true);
      setShow(true);
      return;
    }

    let rafId = 0;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          observer.disconnect();
          setShow(true);
        }
      },
      { threshold: 0.01 }
    );
    observer.observe(el);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(rafId);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The fact counts as seen once its text is on screen (Issue #1616,
  // increment 3); nothing about the card changes for it.
  const textRef = useRef<HTMLHeadingElement>(null);
  useRecordDisplay(textRef, fact.id);

  const commentsRegionId = `fact-${fact.id}-comments`;

  // Opacity is driven via inline style (and matched by framer-motion's
  // animate prop) so React's first paint already carries the correct
  // value. iOS Safari was flashing the card at opacity 1 before
  // framer-motion's `initial` prop had a chance to apply, because the
  // inline-style hand-off and the animation system were racing on the
  // first frame.
  return (
    <motion.div
      ref={cardRef}
      animate={{ opacity: show ? 1 : 0 }}
      transition={instant ? { duration: 0 } : { duration: 0.4, ease: "easeOut" }}
      whileHover={prefersReducedMotion ? undefined : { y: -3 }}
      onKeyDown={handleEscape}
      className={cn(
        // transition-colors only — letting transition-all win would
        // conflict with framer-motion's opacity animation on iOS Safari
        // and cause the load-in flash.
        "relative group block transition-colors duration-300 overflow-hidden",
        isDetail
          ? "bg-card rounded-2xl border border-border shadow-lg"
          : cn(
            "bg-card rounded-[20px] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] border",
            expanded ? "border-primary/25" : "border-border hover:border-primary/40",
          ),
      )}
      style={{ opacity: show ? 1 : 0 }}
    >
      {showRank && rank != null && (
        <div className="absolute top-0 left-0 min-w-[2.5rem] h-10 px-2 bg-primary text-primary-foreground font-display font-bold text-xl flex items-center justify-center z-10 rounded-br-[12px] rounded-tl-[20px]">
          #{rank}
        </div>
      )}

      <div className={cn(
        "relative z-10",
        // A rank badge takes the top corner, so the text starts below it at every width.
        isDetail
          ? (showRank && rank != null ? "px-6 pb-6 pt-14 md:px-8 md:pb-8" : "p-6 md:p-8")
          : (showRank && rank != null ? "px-5 pb-5 pt-14 sm:px-6 sm:pb-6" : "p-5 sm:p-6"),
      )}>
        {/* Fact text — a feed card links to the detail page; on the
            detail page itself we're already there, so we render plain text. */}
        {isDetail ? (
          <h1 ref={textRef} className="text-2xl md:text-3xl font-display font-bold text-foreground leading-tight uppercase tracking-tight mb-4">
            {'"'}<HighlightedFactText template={fact.text} name={name} pronouns={pronouns} />{'"'}
          </h1>
        ) : (
          <Link href={`/facts/${fact.id}`} className="block w-full text-left mb-4 hover:opacity-90 transition-opacity">
            <h3 ref={textRef} className="text-lg sm:text-xl md:text-2xl font-display font-bold text-foreground leading-tight uppercase tracking-tight">
              {'"'}<HighlightedFactText template={fact.text} name={name} pronouns={pronouns} />{'"'}
            </h3>
          </Link>
        )}

        {/* Hashtags */}
        {fact.hashtags.length > 0 && (
          <div className="flex flex-wrap gap-1.5 mb-4">
            {fact.hashtags.map(tag => (
              <Link
                key={tag}
                href={tagHref(tag)}
                onClick={e => e.stopPropagation()}
                className="font-semibold font-display tracking-wide transition-colors uppercase text-xs text-muted-foreground hover:text-primary bg-secondary/80 px-2.5 py-1 rounded-full"
              >
                #{tag}
              </Link>
            ))}
          </div>
        )}

        {/* Engagement row */}
        <div className="border-t pt-3 border-border/50">
          <FactActionCluster
            fact={{ ...fact, commentCount: fact.commentCount + commentCountDelta }}
            onCommentClick={onCommentClick ?? toggle}
            size={isDetail ? "md" : "sm"}
            showMakeMeme={!isDetail}
            commentAriaExpanded={!onCommentClick && inlineExpansionEnabled ? expanded : undefined}
            commentAriaControls={!onCommentClick && inlineExpansionEnabled ? commentsRegionId : undefined}
          />
        </div>

        {/* Inline expansion */}
        {inlineExpansionEnabled && (
          <AnimatePresence>
            {expanded && (
              <FactComments
                fact={fact}
                variant="feed"
                name={name}
                draft={getDraft()}
                onDraftChange={setDraft}
                onCommentSubmit={() => setCommentCountDelta(d => d + 1)}
                onCommentError={() => setCommentCountDelta(d => Math.max(0, d - 1))}
              />
            )}
          </AnimatePresence>
        )}
      </div>
    </motion.div>
  );
}
