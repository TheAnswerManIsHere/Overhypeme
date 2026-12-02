import { useState } from "react";
import { useLocation } from "wouter";
import { MessageSquare, ThumbsUp, ThumbsDown, Flame, Wand2 } from "lucide-react";
import { overhypePagePath } from "@/components/ai-picture/pictureApi";
import { FactSummary } from "@workspace/api-client-react";
import { useAppMutations } from "@/hooks/use-mutations";
import { useAuth } from "@workspace/replit-auth-web";
import { cn } from "@/components/ui/Button";
import { ShareModal } from "@/components/ShareModal";
import { useAskBefore, useAskBeforeSignedIn } from "@/hooks/use-identity-gate";
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";

type Size = "sm" | "md" | "lg";

type Props = {
  fact: FactSummary;
  onCommentClick: () => void;
  size?: Size;
  /** ARIA attrs for the comment button — used by callers that toggle an
      inline expansion below the cluster. */
  commentAriaExpanded?: boolean;
  commentAriaControls?: string;
  /** The fact's two actions at the row's end, "Overhype me" first and "Make a
      meme" second, as on the fact page (#1360, plan PLAN_OVERHYPE_WHO.md). The
      fact page leaves them out: its own full-width buttons are the page's way
      in (#1350). */
  showMakeMeme?: boolean;
};

const SIZES: Record<Size, {
  pillH: string;
  pillUpPad: string;
  pillDownPad: string;
  pillIcon: string;
  countText: string;
  divH: string;
  iconLg: string;
  iconCount: string;
  ctaPad: string;
  ctaText: string;
  ctaIcon: string;
}> = {
  sm: {
    pillH: "h-8",
    pillUpPad: "pl-3 pr-2",
    pillDownPad: "px-2.5",
    pillIcon: "w-4 h-4",
    countText: "text-xs font-bold",
    divH: "h-3.5",
    iconLg: "w-5 h-5",
    iconCount: "text-xs font-semibold",
    ctaPad: "px-3 py-1.5",
    ctaText: "text-[11px]",
    ctaIcon: "w-3 h-3",
  },
  md: {
    pillH: "h-9",
    pillUpPad: "pl-4 pr-2.5",
    pillDownPad: "px-2.5",
    pillIcon: "w-4 h-4",
    countText: "text-sm font-bold",
    divH: "h-4",
    iconLg: "w-5 h-5",
    iconCount: "text-sm font-semibold",
    ctaPad: "px-3.5 py-2",
    ctaText: "text-[12px]",
    ctaIcon: "w-3.5 h-3.5",
  },
  lg: {
    pillH: "h-10",
    pillUpPad: "pl-3.5 pr-2.5",
    pillDownPad: "px-3",
    pillIcon: "w-5 h-5",
    countText: "text-sm font-bold",
    divH: "h-4",
    iconLg: "w-5 h-5",
    iconCount: "text-[13px] font-bold",
    ctaPad: "px-7 py-2.5",
    ctaText: "text-[13px]",
    ctaIcon: "w-4 h-4",
  },
};

/**
 * The social copy a fact's share dialog carries (the card's Share button, and
 * the fact page's dialog opened from Fact of the Day). Undefined falls back
 * to the dialog's generic message when the fact text is missing.
 */
export function factShareText(text: string | null | undefined): string | undefined {
  return text ? `Did you know this? "${text}" — see your version on Overhype.me →` : undefined;
}

export function FactActionCluster({ fact, onCommentClick, size = "sm", commentAriaExpanded, commentAriaControls, showMakeMeme = true }: Props) {
  const { rateFact } = useAppMutations();
  const { isAuthenticated } = useAuth();
  const [, setLocation] = useLocation();
  const s = SIZES[size];

  const [shareOpen, setShareOpen] = useState(false);
  // A visitor without a complete identity is asked first, then the action
  // runs (identity-flow Phase 3).
  const askBefore = useAskBefore();
  const askBeforeSignedIn = useAskBeforeSignedIn();
  const displayedShareCount = fact.shareCount ?? 0;

  const handleRate = (e: React.MouseEvent, type: "up" | "down") => {
    e.stopPropagation();
    askBeforeSignedIn(`/login?from=/facts/${fact.id}`, () => {
      const newRating = fact.userRating === type ? "none" : type;
      rateFact.mutate({ factId: fact.id, data: { rating: newRating } });
    });
  };

  const handleShare = (e: React.MouseEvent) => {
    e.stopPropagation();
    // Opening the share modal is the deferred action, so the native share,
    // the social links and the clipboard run on the visitor's next tap.
    askBefore(() => setShareOpen(true));
  };

  const shareText = factShareText(fact.text);


  const handleComment = (e: React.MouseEvent) => {
    e.stopPropagation();
    askBefore(onCommentClick);
  };

  const handleMakeMeme = (e: React.MouseEvent) => {
    e.stopPropagation();
    setLocation(`/facts/${fact.id}/meme`);
  };

  // Every fact offers "Overhype me": a fact with nothing to draw yet says so
  // there and offers a meme instead (Q26: 1).
  const handleOverhype = (e: React.MouseEvent) => {
    e.stopPropagation();
    setLocation(overhypePagePath(fact.id));
  };

  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-3">
        {/* Vote pill (up + down combined) — grayed out while the site is read-only (#1109) */}
        <PausedWhenReadOnly>
        <div className={cn(
          "inline-flex items-center rounded-full border transition-colors",
          s.pillH,
          fact.userRating === "up"
            ? "bg-primary/[0.14] border-primary text-primary"
            : "bg-secondary border-border/80 text-foreground",
        )}>
          <button
            onClick={(e) => handleRate(e, "up")}
            disabled={rateFact.isPending}
            className={cn("flex items-center gap-1.5 h-full", s.pillUpPad)}
            title="Upvote"
          >
            <ThumbsUp className={cn(s.pillIcon, fact.userRating === "up" && "fill-current")} />
            <span className={s.countText}>{fact.upvotes}</span>
          </button>
          <span className={cn("w-px bg-border/80 flex-shrink-0", s.divH)} />
          <button
            onClick={(e) => handleRate(e, "down")}
            disabled={rateFact.isPending}
            className={cn(
              "flex items-center h-full transition-colors",
              s.pillDownPad,
              fact.userRating === "down" ? "text-destructive" : "text-muted-foreground/60 hover:text-muted-foreground",
            )}
            title="Downvote"
          >
            <ThumbsDown className={cn("w-3.5 h-3.5", fact.userRating === "down" && "fill-current")} />
          </button>
        </div>
        </PausedWhenReadOnly>

        {/* Comments */}
        <button
          onClick={handleComment}
          aria-expanded={commentAriaExpanded}
          aria-controls={commentAriaControls}
          className="flex items-center gap-1.5 text-muted-foreground hover:text-foreground transition-colors"
          title="Comments"
        >
          <MessageSquare className={s.iconLg} />
          <span className={s.iconCount}>{fact.commentCount}</span>
        </button>

        {/* Share */}
        <button
          onClick={handleShare}
          className="flex items-center gap-1.5 text-muted-foreground hover:text-foreground transition-colors"
          title="Share"
        >
          <svg className={s.iconLg} fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24" aria-hidden="true">
            <line x1="22" y1="2" x2="11" y2="13" /><polygon points="22 2 15 22 11 13 2 9 22 2" />
          </svg>
          {displayedShareCount > 0 && (
            <span className={s.iconCount}>{displayedShareCount}</span>
          )}
        </button>
      </div>

      {/* The fact's two actions, as on the fact page: "Overhype me" the main
          one, "Make a meme" the second; grayed out while read-only (#1109, #1360). */}
      {showMakeMeme && (
      <div className="flex flex-shrink-0 items-center gap-2" data-testid="fact-card-actions">
        <PausedWhenReadOnly className="flex-shrink-0">
        <button
          onClick={handleOverhype}
          data-testid="fact-card-overhype"
          className={cn(
            "flex-shrink-0 flex items-center gap-1.5 bg-primary text-white rounded-full font-display font-bold uppercase tracking-[0.1em] hover:bg-primary/90 active:scale-95 transition-all shadow-[0_0_12px_rgba(249,115,22,0.35)]",
            s.ctaPad,
            s.ctaText,
          )}
        >
          <Flame className={s.ctaIcon} />
          Overhype me
        </button>
        </PausedWhenReadOnly>
        <PausedWhenReadOnly className="flex-shrink-0">
        <button
          onClick={handleMakeMeme}
          data-testid="fact-card-make-meme"
          className={cn(
            "flex-shrink-0 flex items-center gap-1.5 rounded-full border border-border/80 bg-secondary text-foreground font-display font-bold uppercase tracking-[0.1em] hover:bg-secondary/80 active:scale-95 transition-all",
            s.ctaPad,
            s.ctaText,
          )}
        >
          <Wand2 className={s.ctaIcon} />
          Make a meme
        </button>
        </PausedWhenReadOnly>
      </div>
      )}

      <ShareModal
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        path={`/facts/${fact.id}`}
        factId={fact.id}
        shareText={shareText}
      />
    </div>
  );
}
