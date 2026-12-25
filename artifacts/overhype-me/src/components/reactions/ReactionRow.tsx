/**
 * @purpose The reaction row on a fact, Overhype, AI Image or comment (launch Phase 6, increment 4; several per person since Issue #1625): 👍 🔥 😂 ❤️ 🤯 with counts and a small uncounted 👎, each a switch the member turns on or off, any of the five together and 👎 alone, the member's own marked; an optimistic change that restores the previous state and says so when the write fails; signed out, a tap leads to sign-in. The same full row sits on every item, gallery cards and comments included — except on the viewer's own item, where it shows the counts others gave and nothing to press (Phase 17, increment 3; F53, Q57: 1).
 * @subsystem community
 */
import { useEffect, useState } from "react";
import { useIsMutating, useQueryClient, type QueryClient } from "@tanstack/react-query";
import {
  useSetReaction,
  getGetMyProfileQueryKey,
  type ReactionCounts,
  type ReactionTarget,
  type ReactionType,
} from "@workspace/api-client-react";
import { useAskBeforeSignedIn } from "@/hooks/use-identity-gate";
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";
import { useToast } from "@/hooks/use-toast";
import { pictureKeys } from "@/components/ai-picture/pictureApi";
import { LIKED_LIST_KEY } from "@/components/library/likedKey";
import { cn } from "@/lib/utils";
import { accountHrefFrom } from "@/lib/account-entry";
import { failureCopy, readFailure, type FailureSurface } from "@/lib/failure-copy";

type Reaction = ReactionType;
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
const ORDER: ReadonlyArray<Reaction> = [...COUNTED.map((r) => r.key), DISLIKE.key];

export const EMPTY_COUNTS: ReactionCounts = { like: 0, fire: 0, laugh: 0, love: 0, mindblown: 0 };

/**
 * The set after turning `r` on or off — the server's rule (lib/reactions.ts,
 * nextSet): any of the five together; turning on 👎 leaves only 👎, and turning
 * on any of the five removes 👎.
 */
export function nextSet(current: readonly Reaction[], r: Reaction, on: boolean): Reaction[] {
  if (!on) return current.filter((x) => x !== r);
  if (r === "dislike") return ["dislike"];
  const held = new Set<Reaction>([...current.filter((x) => x !== "dislike"), r]);
  return ORDER.filter((x) => held.has(x));
}

/**
 * The counts after the viewer's set moves from `prev` to `next`: each counted
 * reaction leaving the set loses one, each joining gains one; 👎 is never counted.
 */
export function applyReactions(counts: ReactionCounts, prev: readonly Reaction[], next: readonly Reaction[]): ReactionCounts {
  const out = { ...counts };
  for (const { key } of COUNTED) {
    const was = prev.includes(key), is = next.includes(key);
    if (was && !is) out[key] = Math.max(0, out[key] - 1);
    if (is && !was) out[key] = out[key] + 1;
  }
  return out;
}

/** The words when a reaction is not saved (Phase 17, increment 1: never the server's text). */
const REACTION_SAVE: FailureSurface = {
  fallback: "Something went wrong saving it. Try again.",
  // Only from a screen older than the item's ownership; the row refreshes to counts only.
  codes: { OWN_CONTENT: "This is yours. Others can react to it, but you can't." },
};

/** What a row can be on, by its stored kind. */
type ReactionTargetType = "fact" | "overhype" | "ai_image" | "comment";
/** The word each kind's address uses, which is how a write names it. */
const ADDRESS_WORD: Record<ReactionTargetType, ReactionTarget> = { fact: "facts", overhype: "overhypes", ai_image: "ai-images", comment: "comments" };

/** One write in flight per item, across every copy of its row on screen. */
const reactionKey = (targetType: ReactionTargetType, targetId: number) => ["setReaction", targetType, targetId] as const;

const firstKeyPart = (key: readonly unknown[]) => (typeof key[0] === "string" ? key[0] : "");

/**
 * After a reaction is saved, every cached view that shows the item's
 * reactions is refreshed, so returning to one never brings back the previous
 * choice. Runs at the mutation level, so it happens even when the row that
 * started the write has unmounted.
 */
export function syncAfterReaction(queryClient: QueryClient, targetType: ReactionTargetType, targetId: number): void {
  const invalidate = (predicate: (key: readonly unknown[]) => boolean) =>
    void queryClient.invalidateQueries({ predicate: (q) => predicate(q.queryKey) });
  if (targetType === "fact") {
    // Fact lists, the fact, related facts, the profile, and the Library's Liked list under every filter.
    invalidate((k) => /^\/api\/facts(\/\d+)?(\/related)?$/.test(firstKeyPart(k)));
    void queryClient.invalidateQueries({ queryKey: getGetMyProfileQueryKey() });
    void queryClient.invalidateQueries({ queryKey: [LIKED_LIST_KEY] });
  } else if (targetType === "comment") {
    invalidate((k) => /^\/api\/facts\/\d+\/comments$/.test(firstKeyPart(k)));
  } else if (targetType === "overhype") {
    for (const key of ["listFactOverhypes", "overhype-page", "profile-my-overhypes"]) void queryClient.invalidateQueries({ queryKey: [key] });
  } else {
    void queryClient.invalidateQueries({ queryKey: [pictureKeys.aiImage("")[0]] });
  }
}

interface Props {
  targetType: ReactionTargetType;
  targetId: number;
  initialCounts: ReactionCounts;
  initialViewerReactions: readonly Reaction[];
  /** The viewer owns the item (the response's `viewerOwns`): counts only, nothing to press. Nobody reacts to their own content. Required, so no surface can leave it out. */
  ownContent: boolean;
  /** Stop click propagation, so the row can sit inside a clickable card or link. */
  stopPropagation?: boolean;
  size?: "sm" | "md";
  className?: string;
}

export function ReactionRow(props: Props) {
  return props.ownContent ? <OwnReactionCounts counts={props.initialCounts} size={props.size} className={props.className} /> : <ReactionSwitches {...props} />;
}

/**
 * The row on the viewer's own item: the counts the others gave, as plain text,
 * nothing to press and no 👎 (Phase 17, increment 3). With none yet it says so.
 */
function OwnReactionCounts({ counts, size = "sm", className }: { counts: ReactionCounts; size?: "sm" | "md"; className?: string }) {
  const given = COUNTED.filter(({ key }) => (counts[key] ?? 0) > 0);
  const text = size === "sm" ? "text-xs" : "text-sm";
  if (!given.length) {
    return <p className={cn(text, "text-muted-foreground", className)} data-testid="reaction-counts">No reactions yet</p>;
  }
  return (
    <ul className={cn("flex flex-wrap items-center gap-1", className)} aria-label="Reactions from others" data-testid="reaction-counts">
      {given.map(({ key, emoji, label }) => (
        <li
          key={key}
          aria-label={`${label}, ${counts[key]}`}
          title={label}
          data-testid={`reaction-count-${key}`}
          className={cn("inline-flex items-center gap-1 rounded-full bg-secondary px-2 font-semibold text-muted-foreground", size === "sm" ? "h-7" : "h-8", text)}
        >
          <span aria-hidden="true">{emoji}</span>
          <span aria-hidden="true">{counts[key]}</span>
        </li>
      ))}
    </ul>
  );
}

function ReactionSwitches({
  targetType,
  targetId,
  initialCounts,
  initialViewerReactions,
  stopPropagation,
  size = "sm",
  className,
}: Props) {
  const askBeforeSignedIn = useAskBeforeSignedIn();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const mutation = useSetReaction({
    mutation: {
      mutationKey: reactionKey(targetType, targetId),
      onSuccess: () => syncAfterReaction(queryClient, targetType, targetId),
    },
  });
  // A save for this item is in flight, from this row or another copy of it.
  const pending = useIsMutating({ mutationKey: reactionKey(targetType, targetId) }) > 0;
  const [counts, setCounts] = useState<ReactionCounts>(initialCounts);
  const [mine, setMine] = useState<Reaction[]>([...initialViewerReactions]);

  // A different item (or a refetch of this one) resets the row. Counts and the
  // set arrive as fresh objects each render, so the effect reads their values.
  const { like, fire, laugh, love, mindblown } = initialCounts;
  const initialKey = initialViewerReactions.join(",");
  useEffect(() => {
    setCounts({ like, fire, laugh, love, mindblown });
    setMine(initialKey.split(",").filter(Boolean) as Reaction[]);
  }, [targetType, targetId, like, fire, laugh, love, mindblown, initialKey]);

  const stop = (e: React.MouseEvent) => {
    e.preventDefault();
    if (stopPropagation) e.stopPropagation();
  };

  const toggle = (e: React.MouseEvent, r: Reaction) => {
    stop(e);
    // One save at a time: a second tap could overtake the first and leave the
    // row showing a set other than the one stored.
    if (pending) return;
    askBeforeSignedIn(accountHrefFrom(window.location.pathname), () => {
      const prevCounts = counts;
      const prev = mine;
      const on = !prev.includes(r);
      const next = nextSet(prev, r, on);
      setMine(next);
      setCounts(applyReactions(prevCounts, prev, next));
      mutation.mutate(
        { target: ADDRESS_WORD[targetType], targetId, data: { reaction: r, on } },
        {
          onSuccess: (res) => {
            setCounts(res.reactionCounts);
            setMine([...res.viewerReactions]);
          },
          onError: (err) => {
            setCounts(prevCounts);
            setMine(prev);
            // Their own item, on a stale screen: refetch, so the row becomes counts only.
            if (readFailure(err).code === "OWN_CONTENT") syncAfterReaction(queryClient, targetType, targetId);
            toast({ title: "Your reaction wasn't saved", description: failureCopy(err, REACTION_SAVE), variant: "destructive" });
          },
        },
      );
    });
  };

  const text = size === "sm" ? "text-xs" : "text-sm";
  const chip = size === "sm" ? "h-7 px-2" : "h-8 px-2.5";

  const dislikeOn = mine.includes("dislike");

  return (
    <PausedWhenReadOnly>
      <div
        className={cn("flex flex-wrap items-center gap-1", className)}
        role="group"
        aria-label="Reactions"
        // A tap in the gaps between chips never reaches the card or link around the row.
        onClick={(e) => { if (stopPropagation) { e.preventDefault(); e.stopPropagation(); } }}
      >
        {COUNTED.map(({ key, emoji, label }) => {
          const active = mine.includes(key);
          const n = counts[key] ?? 0;
          return (
            <button
              key={key}
              type="button"
              onClick={(e) => toggle(e, key)}
              aria-pressed={active}
              aria-disabled={pending || undefined}
              aria-label={`${label}${n ? `, ${n}` : ""}${active ? " (one of your reactions)" : ""}`}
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
          onClick={(e) => toggle(e, DISLIKE.key)}
          aria-pressed={dislikeOn}
          aria-disabled={pending || undefined}
          aria-label={`${DISLIKE.label}${dislikeOn ? " (one of your reactions)" : ""}`}
          title={DISLIKE.label}
          data-testid="reaction-dislike"
          className={cn(
            "inline-flex items-center justify-center rounded-full transition-opacity",
            size === "sm" ? "h-6 w-6 text-[11px]" : "h-7 w-7 text-xs",
            dislikeOn ? "opacity-100 ring-1 ring-primary" : "opacity-50 hover:opacity-80",
          )}
        >
          <span aria-hidden="true">{DISLIKE.emoji}</span>
        </button>
      </div>
    </PausedWhenReadOnly>
  );
}
