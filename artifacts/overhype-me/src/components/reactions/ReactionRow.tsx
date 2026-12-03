/**
 * @purpose The reaction row on a fact, meme, Overhype or comment (launch Phase 6, increment 4): 👍 🔥 😂 ❤️ 🤯 with counts and a small uncounted 👎, one switchable reaction per person, the member's own marked; an optimistic change that restores the previous state and says so when the write fails; signed out, a tap leads to sign-in. A compact form (the total behind one button that opens the row) sits on gallery cards.
 * @subsystem community
 */
import { useEffect, useState } from "react";
import {
  useSetReaction,
  type ReactionCounts,
  type ReactionTargetType,
  type ViewerReaction,
} from "@workspace/api-client-react";
import { useAskBeforeSignedIn } from "@/hooks/use-identity-gate";
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useToast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";

type Reaction = NonNullable<ViewerReaction>;
type Counted = keyof ReactionCounts;

/** The five counted reactions, in the row's order. */
const COUNTED: ReadonlyArray<{ key: Counted; emoji: string; label: string }> = [
  { key: "like", emoji: "👍", label: "Like" },
  { key: "fire", emoji: "🔥", label: "Fire" },
  { key: "laugh", emoji: "😂", label: "Funny" },
  { key: "love", emoji: "❤️", label: "Love" },
  { key: "mindblown", emoji: "🤯", label: "Mind blown" },
];
const DISLIKE = { key: "dislike" as const, emoji: "👎", label: "Not for me" };
const ALL: ReadonlyArray<{ key: Reaction; emoji: string; label: string }> = [...COUNTED, DISLIKE];

export const EMPTY_COUNTS: ReactionCounts = { like: 0, fire: 0, laugh: 0, love: 0, mindblown: 0 };

const isCounted = (r: ViewerReaction | undefined): r is Counted => !!r && r !== "dislike";

/**
 * The counts after the viewer moves from `prev` to `next` (either may be null):
 * a switch moves one count rather than adding one, and 👎 is never counted.
 */
export function applyReaction(counts: ReactionCounts, prev: ViewerReaction, next: ViewerReaction): ReactionCounts {
  const out = { ...counts };
  if (isCounted(prev)) out[prev] = Math.max(0, out[prev] - 1);
  if (isCounted(next)) out[next] = out[next] + 1;
  return out;
}

const totalOf = (c: ReactionCounts) => COUNTED.reduce((s, r) => s + (c[r.key] ?? 0), 0);

interface Props {
  targetType: ReactionTargetType;
  targetId: number;
  initialCounts: ReactionCounts;
  initialViewerReaction: ViewerReaction;
  /** Stop click propagation, so the row can sit inside a clickable card or link. */
  stopPropagation?: boolean;
  /** One button showing the total, which opens the row; for gallery cards. */
  compact?: boolean;
  size?: "sm" | "md";
  className?: string;
}

export function ReactionRow({
  targetType,
  targetId,
  initialCounts,
  initialViewerReaction,
  stopPropagation,
  compact,
  size = "sm",
  className,
}: Props) {
  const askBeforeSignedIn = useAskBeforeSignedIn();
  const { toast } = useToast();
  const mutation = useSetReaction();
  const [counts, setCounts] = useState<ReactionCounts>(initialCounts);
  const [mine, setMine] = useState<ViewerReaction>(initialViewerReaction);
  const [open, setOpen] = useState(false);

  // A different item (or a refetch of this one) resets the row. Counts arrive
  // as a fresh object each render, so the effect reads their five values.
  const { like, fire, laugh, love, mindblown } = initialCounts;
  useEffect(() => {
    setCounts({ like, fire, laugh, love, mindblown });
    setMine(initialViewerReaction);
  }, [targetType, targetId, like, fire, laugh, love, mindblown, initialViewerReaction]);

  const stop = (e: React.MouseEvent) => {
    e.preventDefault();
    if (stopPropagation) e.stopPropagation();
  };

  const choose = (e: React.MouseEvent, r: Reaction) => {
    stop(e);
    askBeforeSignedIn(`/login?from=${encodeURIComponent(window.location.pathname)}`, () => {
      const prevCounts = counts;
      const prev = mine;
      // Tapping your own reaction clears it.
      const next: ViewerReaction = prev === r ? null : r;
      setMine(next);
      setCounts(applyReaction(prevCounts, prev, next));
      setOpen(false);
      mutation.mutate(
        { targetType, targetId, data: { reaction: next } },
        {
          onSuccess: (res) => {
            setCounts(res.reactionCounts);
            setMine(res.viewerReaction);
          },
          onError: () => {
            setCounts(prevCounts);
            setMine(prev);
            toast({ title: "Your reaction wasn't saved", description: "Something went wrong saving it. Try again.", variant: "destructive" });
          },
        },
      );
    });
  };

  const text = size === "sm" ? "text-xs" : "text-sm";
  const chip = size === "sm" ? "h-7 px-2" : "h-8 px-2.5";

  const row = (
    <div className={cn("flex flex-wrap items-center gap-1", !compact && className)} role="group" aria-label="Reactions">
      {COUNTED.map(({ key, emoji, label }) => {
        const active = mine === key;
        const n = counts[key] ?? 0;
        return (
          <button
            key={key}
            type="button"
            onClick={(e) => choose(e, key)}
            aria-pressed={active}
            aria-label={`${label}${n ? `, ${n}` : ""}${active ? " (your reaction)" : ""}`}
            title={label}
            data-testid={`reaction-${key}`}
            className={cn(
              "inline-flex items-center gap-1 rounded-full border transition-colors font-semibold",
              chip,
              text,
              active
                ? "border-primary bg-primary/[0.14] text-primary"
                : "border-border/80 bg-secondary text-muted-foreground hover:text-foreground hover:border-primary/40",
            )}
          >
            <span aria-hidden="true">{emoji}</span>
            {n > 0 && <span>{n}</span>}
          </button>
        );
      })}
      <button
        type="button"
        onClick={(e) => choose(e, DISLIKE.key)}
        aria-pressed={mine === "dislike"}
        aria-label={`${DISLIKE.label}${mine === "dislike" ? " (your reaction)" : ""}`}
        title={DISLIKE.label}
        data-testid="reaction-dislike"
        className={cn(
          "inline-flex items-center justify-center rounded-full transition-opacity",
          size === "sm" ? "h-6 w-6 text-[11px]" : "h-7 w-7 text-xs",
          mine === "dislike" ? "opacity-100 ring-1 ring-primary" : "opacity-50 hover:opacity-80",
        )}
      >
        <span aria-hidden="true">{DISLIKE.emoji}</span>
      </button>
    </div>
  );

  if (!compact) return <PausedWhenReadOnly>{row}</PausedWhenReadOnly>;

  const total = totalOf(counts);
  const shown = ALL.find((r) => r.key === mine)?.emoji ?? "👍";
  return (
    <PausedWhenReadOnly>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            onClick={stop}
            aria-label={`Reactions${total ? `, ${total}` : ""}`}
            data-testid="reaction-open"
            className={cn(
              "inline-flex items-center gap-1.5 font-semibold transition-colors",
              text,
              mine ? "text-primary" : "text-muted-foreground hover:text-primary",
              className,
            )}
          >
            <span aria-hidden="true">{shown}</span>
            <span>{total}</span>
          </button>
        </PopoverTrigger>
        <PopoverContent className="w-auto p-2" onClick={(e) => stopPropagation && e.stopPropagation()}>
          {row}
        </PopoverContent>
      </Popover>
    </PausedWhenReadOnly>
  );
}
