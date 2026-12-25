import { useState } from "react";
import { MessageSquare, Flame, Wand2 } from "lucide-react";
import { FactSummary } from "@workspace/api-client-react";
import { ReactionRow } from "@/components/reactions/ReactionRow";
import { ShareModal } from "@/components/ShareModal";
import { useAskBefore } from "@/hooks/use-identity-gate";
import { useMake } from "@/hooks/use-make";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";

type Props = {
  fact: FactSummary;
  onCommentClick: () => void;
  /** ARIA state for the comment button — used by callers that toggle an
      inline expansion below the cluster. */
  commentAriaExpanded?: boolean;
  /** The fact's two actions at the row's end, "Overhype me" first and "Make a
      meme" second, as on the fact page (#1360, plan PLAN_OVERHYPE_WHO.md). The
      fact page leaves them out: its own full-width buttons are the page's way
      in (#1350). */
  showMakeMeme?: boolean;
  /** Whether the fact has anything to draw, where the card can tell; the fact is read first otherwise, for a visitor who would be sent to sign up. */
  drawable?: boolean | null;
};

export function FactActionCluster({ fact, onCommentClick, commentAriaExpanded, showMakeMeme = true, drawable = null }: Props) {
  const { make, asking } = useMake(fact.id, drawable);

  const [shareOpen, setShareOpen] = useState(false);
  // A visitor without a complete identity is asked first, then the action
  // runs (identity-flow Phase 3).
  const askBefore = useAskBefore();
  const displayedShareCount = fact.shareCount ?? 0;

  const handleShare = (e: React.MouseEvent) => {
    e.stopPropagation();
    // Opening the share modal is the deferred action, so the native share,
    // the social links and the clipboard run on the visitor's next tap.
    askBefore(() => setShareOpen(true));
  };


  const handleComment = (e: React.MouseEvent) => {
    e.stopPropagation();
    askBefore(onCommentClick);
  };

  const handleMakeMeme = (e: React.MouseEvent) => {
    e.stopPropagation();
    make("meme");
  };

  // Every fact offers "Overhype me": a fact with nothing to draw yet says so
  // there and offers a meme instead (Q26: 1).
  const handleOverhype = (e: React.MouseEvent) => {
    e.stopPropagation();
    make("overhype");
  };

  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-3">
        {/* The reaction row (launch Phase 6, increment 4) — grayed out while the site is read-only (#1109) */}
        <ReactionRow
          targetType="fact"
          targetId={fact.id}
          initialCounts={fact.reactionCounts}
          initialViewerReactions={fact.viewerReactions}
          ownContent={fact.viewerOwns}
          stopPropagation
          size="sm"
        />

        {/* Comments */}
        <button
          onClick={handleComment}
          aria-expanded={commentAriaExpanded}
          className="flex items-center gap-1.5 text-muted-foreground hover:text-foreground transition-colors"
          title="Comments"
        >
          <MessageSquare className="w-5 h-5" />
          <span className="text-xs font-semibold">{fact.commentCount}</span>
        </button>

        {/* Share */}
        <button
          onClick={handleShare}
          className="flex items-center gap-1.5 text-muted-foreground hover:text-foreground transition-colors"
          title="Share"
          // With a count beside the icon, the title alone would leave it announced as its count.
          aria-label={displayedShareCount > 0 ? `Share, shared ${displayedShareCount} ${displayedShareCount === 1 ? "time" : "times"}` : undefined}
        >
          <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24" aria-hidden="true">
            <line x1="22" y1="2" x2="11" y2="13" /><polygon points="22 2 15 22 11 13 2 9 22 2" />
          </svg>
          {displayedShareCount > 0 && (
            <span className="text-xs font-semibold">{displayedShareCount}</span>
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
          disabled={asking}
          data-testid="fact-card-overhype"
          className="flex-shrink-0 flex items-center gap-1.5 bg-primary text-white rounded-full font-display font-bold uppercase tracking-[0.1em] hover:bg-primary/90 active:scale-95 transition-all shadow-[0_0_12px_rgba(249,115,22,0.35)] px-3 py-1.5 text-[11px] max-[359px]:px-2 max-[359px]:tracking-normal"
        >
          <Flame className="w-3 h-3" />
          {asking ? <BusyLabel>One moment…</BusyLabel> : "Overhype me"}
        </button>
        </PausedWhenReadOnly>
        <PausedWhenReadOnly className="flex-shrink-0">
        <button
          onClick={handleMakeMeme}
          data-testid="fact-card-make-meme"
          className="flex-shrink-0 flex items-center gap-1.5 rounded-full border border-border/80 bg-secondary text-foreground font-display font-bold uppercase tracking-[0.1em] hover:bg-secondary/80 active:scale-95 transition-all px-3 py-1.5 text-[11px] max-[359px]:px-2 max-[359px]:tracking-normal"
        >
          <Wand2 className="w-3 h-3" />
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
        factTemplate={fact.text}
      />
    </div>
  );
}
