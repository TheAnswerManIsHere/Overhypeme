/**
 * @purpose A fact's comment list and composer in two variants, the compact feed form on expanded cards and the hero and the full form on the fact page, with optimistic adds, captcha gating and draft persistence.
 * @subsystem community
 */
import { CreatorName } from "@/components/creators/CreatorName";
import { useState, useRef, useEffect, useMemo } from "react";
import { Link, useLocation } from "wouter";
import { motion } from "framer-motion";
import { format } from "date-fns";
import { Flame, Loader2, CheckCircle2, Crown, Trash2, Clock } from "lucide-react";
import { UserAvatar } from "@/components/UserAvatar";
import { FactSummary, useListComments, getListCommentsQueryKey, type CommentHoldReason } from "@workspace/api-client-react";
import { useAppMutations } from "@/hooks/use-mutations";
import { ReportControl } from "@/components/reports/ReportControl";
import { useAuth } from "@workspace/replit-auth-web";
import { useToast } from "@/hooks/use-toast";
import { useFormDraft } from "@/hooks/use-form-draft";
import { createLocalStorageAdapter } from "@/lib/form-draft-storage";
import { ReactionRow } from "@/components/reactions/ReactionRow";
import { Button } from "@/components/ui/Button";
import { Textarea } from "@/components/ui/Input";
import { AccessGate } from "@/components/AccessGate";
import { VoiceLine } from "@/components/VoiceLine";
import { pickVoiceLine } from "@/lib/voiceLines";
import { Turnstile, type TurnstileHandle } from "@/components/ui/Turnstile";
import { useAskBefore, useAskBeforeSignedIn } from "@/hooks/use-identity-gate";
import { isReadOnlyNow, isReadOnlyRefusal } from "@/lib/readOnlyNotice";
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";
import { accountHrefFrom } from "@/lib/account-entry";
import { BusyLabel } from "@/components/ui/BusyLabel";

type FormState = "idle" | "submitting" | "error";

type HoldReason = NonNullable<CommentHoldReason>;

/** What a member is told when their comment waits (launch Phase 9; Q1: 2, Q7: 1). */
export function heldMessage(reason: HoldReason | null | undefined): string {
  switch (reason) {
    case "screen_held":
      return "Your comment is waiting for a quick review before it appears.";
    case "screen_unavailable":
      return "Our automatic check isn't available right now, so a person will review your comment before it appears.";
    default:
      return "A person reviews a new member's first few comments before they appear. Yours is waiting for review.";
  }
}

/** The wait a 429 asks for, in words. */
function retryWords(err: unknown): string {
  const secs = (err as { data?: { retryAfterSeconds?: unknown } })?.data?.retryAfterSeconds;
  if (typeof secs !== "number" || secs <= 0) return "Try again in a few minutes.";
  if (secs < 90) return "Try again in a minute.";
  const mins = Math.ceil(secs / 60);
  return mins < 90 ? `Try again in ${mins} minutes.` : `Try again in about ${Math.ceil(mins / 60)} hours.`;
}

function isRateLimited(err: unknown): boolean {
  return (err as { status?: unknown })?.status === 429;
}

interface OptimisticComment {
  id: number;
  text: string;
  authorName: string;
  pending: true;
}

interface Props {
  fact: FactSummary;
  /**
   * `feed` renders the compact inline variant used when a fact card opens its comments
   * and on the hero (3-comment limit, "View all" link, optimistic adds,
   * footer CTAs to make a meme / open the fact page).
   *
   * `detail` renders the full-page variant used on FactDetail (50-comment
   * limit, no "View all" link, full comment cards, no footer CTAs because
   * the page has its own primary CTA).
   */
  variant: "feed" | "detail";

  /** Feed variant only — drives the focused-name decoration on the
      composer avatar and is forwarded to the success-state copy. */
  name?: string;

  /** Feed variant only — draft text persisted by the parent (so the
      draft survives card collapse/expand). */
  draft?: string;
  onDraftChange?: (text: string) => void;

  /** Feed variant only — bumps the parent's local commentCount delta
      before the server count refreshes. */
  onCommentSubmit?: () => void;
  onCommentError?: () => void;
}

const FEED_LIMIT = 3;
const DETAIL_LIMIT = 50;

export function FactComments({
  fact,
  variant,
  name,
  draft = "",
  onDraftChange,
  onCommentSubmit,
  onCommentError,
}: Props) {
  const [, setLocation] = useLocation();
  const { isAuthenticated, can, user } = useAuth();
  const askBefore = useAskBefore();
  const askBeforeSignedIn = useAskBeforeSignedIn();
  const { addComment, deleteComment, refreshFactComments } = useAppMutations();
  const { toast } = useToast();

  // The SAME entitlement the server gates on (facts.ts), so the control and
  // the write can no longer disagree.
  const needsCaptcha = isAuthenticated && !can("comment_captcha_bypass");

  const limit = variant === "feed" ? FEED_LIMIT : DETAIL_LIMIT;
  const [commentSort, setCommentSort] = useState<"top" | "new">("top");
  const queryParams = { limit, sort: commentSort } as const;
  const { data: commentsData, isLoading } = useListComments(
    fact.id,
    queryParams,
    { query: { queryKey: getListCommentsQueryKey(fact.id, queryParams) } },
  );
  const comments = commentsData?.comments ?? [];

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const captchaRef = useRef<TurnstileHandle>(null);

  const [formState, setFormState] = useState<FormState>("idle");
  const [text, setText] = useState(draft);
  const [captchaToken, setCaptchaToken] = useState("");
  const [optimisticComments, setOptimisticComments] = useState<OptimisticComment[]>([]);
  // A held post replaces the composer with why it waits; set only by a post's answer.
  const [heldReason, setHeldReason] = useState<HoldReason | null>(null);
  const submitted = heldReason !== null;
  const [deletingId, setDeletingId] = useState<number | null>(null);
  // The comment whose delete is waiting for the member's in-app confirmation (no native box: Phase 17, increment 1).
  const [confirmingId, setConfirmingId] = useState<number | null>(null);

  // A member deletes their own comment, for everyone, after confirming.
  const removeOwnComment = (commentId: number) => {
    setConfirmingId(null);
    setDeletingId(commentId);
    deleteComment.mutate(
      { id: commentId },
      {
        onSuccess: () => {
          refreshFactComments(fact.id);
          toast({ title: "Comment deleted", duration: 3000 });
        },
        onError: (err: unknown) => {
          if (!isReadOnlyRefusal(err)) toast({ title: "Couldn't delete your comment", description: "Please try again.", variant: "destructive", duration: 4000 });
        },
        onSettled: () => setDeletingId(null),
      },
    );
  };

  // After a post: published comments appear in the list; a held one shows why it waits.
  const afterPosted = (data: { status?: string; holdReason?: HoldReason | null }) => {
    if (data.status === "published") {
      setHeldReason(null);
      toast({ title: pickVoiceLine("commentPosted"), duration: 3000 });
    } else {
      setHeldReason(data.holdReason ?? "new_member");
    }
  };

  const postFailed = (err: unknown) => {
    if (isReadOnlyRefusal(err)) return; // it shows its own toast (Issue #1107)
    if (isRateLimited(err)) {
      toast({ title: "You're commenting fast", description: `To keep things friendly there's a limit on how often you can comment. ${retryWords(err)}`, variant: "destructive", duration: 6000 });
      return;
    }
    toast({ title: "Failed to post comment", description: "Please try again.", variant: "destructive", duration: 4000 });
  };

  // Persist the comment draft to localStorage (per user + fact, 24h TTL) so a
  // half-written comment survives a reload / tab close. The in-memory fast path
  // (`draft`/`onDraftChange`) still handles instant card collapse/expand and
  // takes precedence on restore so no keystrokes are lost.
  const commentDraftAdapter = useMemo(
    () =>
      createLocalStorageAdapter<{ text: string }>({
        key: user?.id ? `comment_draft::${user.id}::${fact.id}` : `comment_draft::${fact.id}`,
        isValid: (v): v is { text: string } =>
          !!v && typeof v === "object" && typeof (v as { text: unknown }).text === "string",
      }),
    [user?.id, fact.id],
  );

  const commentDraft = useFormDraft<{ text: string }>({
    value: { text },
    adapter: commentDraftAdapter,
    enabled: !submitted,
    isEmpty: (d) => d.text.trim() === "",
    onRestore: (d) => {
      // In-memory fast path wins — never clobber an existing draft.
      if (text.trim().length > 0) return;
      setText(d.text);
      onDraftChange?.(d.text);
    },
  });

  // The challenge mounts only once a comment is being written: Cloudflare's
  // script keeps network activity going while a widget is on the page, and a
  // reader who never comments should not load a third-party script at all.
  const showCaptcha = needsCaptcha && text.trim().length > 0;
  useEffect(() => {
    if (!showCaptcha) setCaptchaToken("");
  }, [showCaptcha]);

  const canSubmit =
    text.trim().length > 0 &&
    (!needsCaptcha || !!captchaToken) &&
    (formState === "idle" || formState === "error");

  // Auto-focus the composer only on the feed variant — autofocus inside a
  // page-long article would steal scroll position.
  useEffect(() => {
    if (variant !== "feed") return;
    const id = requestAnimationFrame(() => {
      textareaRef.current?.focus();
    });
    return () => cancelAnimationFrame(id);
  }, [variant]);

  function resetCaptcha() {
    captchaRef.current?.reset();
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    // A form can still be submitted from the keyboard; while paused it is a no-op (#1109).
    if (isReadOnlyNow()) return;
    askBeforeSignedIn(accountHrefFrom(`/facts/${fact.id}`), submitComment);
  };

  const submitComment = () => {
    const trimmedText = text.trim();
    if (!trimmedText || formState === "submitting") return;

    if (variant === "feed") {
      const optimisticId = Date.now();
      setOptimisticComments((prev) => [{
        id: optimisticId,
        text: trimmedText,
        authorName: user?.displayName ?? user?.firstName ?? name ?? "You",
        pending: true,
      }, ...prev]);
      setFormState("submitting");
      setText("");
      onDraftChange?.("");
      commentDraft.clear();
      setCaptchaToken("");
      onCommentSubmit?.();

      addComment.mutate(
        { factId: fact.id, data: { text: trimmedText, captchaToken } },
        {
          onSuccess: (data) => {
            setOptimisticComments((prev) => prev.filter((c) => c.id !== optimisticId));
            setFormState("idle");
            onDraftChange?.("");
            afterPosted(data);
            resetCaptcha();
          },
          onError: (err: unknown) => {
            setOptimisticComments((prev) => prev.filter((c) => c.id !== optimisticId));
            setText(trimmedText);
            resetCaptcha();
            onCommentError?.();
            postFailed(err);
            setFormState("error");
          },
        },
      );
      return;
    }

    // Detail variant: simpler — no optimistic insert, no draft persistence.
    setFormState("submitting");
    addComment.mutate(
      { factId: fact.id, data: { text: trimmedText, captchaToken } },
      {
        onSuccess: (data) => {
          setText("");
          commentDraft.clear();
          setCaptchaToken("");
          setFormState("idle");
          afterPosted(data);
          resetCaptcha();
        },
        onError: (err: unknown) => {
          resetCaptcha();
          postFailed(err);
          setFormState("error");
        },
      },
    );
  };

  // ── Sub-renders ────────────────────────────────────────────────────────────

  const avatarInitial = (str: string | null | undefined) => (str?.[0] ?? "?").toUpperCase();
  const myInitial = name ? name[0].toUpperCase() : avatarInitial(user?.displayName ?? user?.firstName);

  function renderFeedRow(c: OptimisticComment | (typeof comments)[number]) {
    const isPending = "pending" in c && c.pending;
    return (
      <div key={c.id} className="flex gap-2.5">
        <div className="w-7 h-7 rounded-full bg-primary/15 flex items-center justify-center flex-shrink-0 text-xs font-bold font-display text-primary">
          {avatarInitial(c.authorName)}
        </div>
        <div className="flex-1 pt-1.5">
          <p className="text-xs text-muted-foreground leading-relaxed">
            <CreatorName name={c.authorName ?? "Anonymous"} handle={"authorHandle" in c ? c.authorHandle : null} legendary={"authorLegendary" in c && c.authorLegendary === true} className="text-foreground font-semibold" />{" "}
            {c.text}
          </p>
          {isPending && (
            <p className="text-[10px] text-muted-foreground/70 mt-0.5 italic">Waiting for review · only you can see this</p>
          )}
          <div className="mt-1 flex flex-wrap items-center gap-2">
            {!isPending && "reactionCounts" in c && (
              <ReactionRow
                targetType="comment"
                targetId={c.id}
                initialCounts={c.reactionCounts}
                initialViewerReactions={c.viewerReactions}
                ownContent={c.viewerOwns}
              />
            )}
            {"authorId" in c && isOwn(c) ? renderDelete(c.id, "sm") : !isPending && renderReport(c.id, "sm")}
          </div>
        </div>
      </div>
    );
  }

  function isOwn(c: { authorId?: string | null }): boolean {
    return !!user?.id && c.authorId === user.id;
  }

  function renderDelete(commentId: number, size: "sm" | "md") {
    const busy = deletingId === commentId;
    const text = size === "sm" ? "text-[10px]" : "text-xs";
    if (confirmingId === commentId && !busy) {
      return (
        <span role="group" aria-label="Confirm deleting your comment" className={`inline-flex flex-wrap items-center gap-2 ${text}`} data-testid={`comment-delete-confirm-${commentId}`}>
          <span className="text-foreground">Delete for everyone? This can't be undone.</span>
          <PausedWhenReadOnly>
            <button type="button" onClick={() => removeOwnComment(commentId)} className="font-bold text-destructive hover:underline" data-testid={`comment-delete-yes-${commentId}`}>
              Delete
            </button>
          </PausedWhenReadOnly>
          <button type="button" onClick={() => setConfirmingId(null)} className="text-muted-foreground hover:underline" autoFocus>
            Cancel
          </button>
        </span>
      );
    }
    return (
      <PausedWhenReadOnly>
        <button
          type="button"
          onClick={() => setConfirmingId(commentId)}
          disabled={busy}
          aria-label="Delete your comment"
          className={`inline-flex items-center gap-1 text-muted-foreground hover:text-destructive transition-colors disabled:opacity-50 ${text}`}
        >
          {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Trash2 className="w-3 h-3" />}
          {busy ? "Deleting…" : "Delete"}
        </button>
      </PausedWhenReadOnly>
    );
  }

  /** Anyone may report someone else's comment (Issue #1634). */
  function renderReport(commentId: number, size: "sm" | "md") {
    return <ReportControl kind="comment" targetKey={String(commentId)} factId={fact.id} size={size} />;
  }

  function renderDetailRow(c: (typeof comments)[number]) {
    const waiting = !!c.pending;
    return (
      <div key={c.id} className="bg-card p-5 border-l-4 border-muted rounded-sm">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-3">
            {/* The author's picture: their uploaded photo, or their initial. */}
            <UserAvatar avatarUrl={c.authorImage ?? null} fallbackInitial={c.authorName?.trim()[0]?.toUpperCase()} isLegendary={c.authorLegendary === true} size="md" />
            <CreatorName name={c.authorName || "ANONYMOUS"} handle={c.authorHandle} legendary={c.authorLegendary === true} className="font-bold text-primary" testId="comment-author" />
          </div>
          <span className="text-xs text-muted-foreground font-medium">{format(new Date(c.createdAt), "MMM dd, yyyy")}</span>
        </div>
        <p className="text-foreground leading-relaxed">{c.text}</p>
        {waiting && (
          <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground italic">
            <Clock className="w-3 h-3" /> Waiting for review · only you can see this
          </p>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
          {!waiting && (
            <ReactionRow
              targetType="comment"
              targetId={c.id}
              initialCounts={c.reactionCounts}
              initialViewerReactions={c.viewerReactions}
              ownContent={c.viewerOwns}
            />
          )}
          {isOwn(c) ? renderDelete(c.id, "md") : !waiting && renderReport(c.id, "md")}
        </div>
      </div>
    );
  }

  // ── Composer (variant-specific styling, shared logic) ──────────────────────

  function renderFeedComposer() {
    if (submitted) {
      return (
        <div className="mb-4 flex items-start gap-2.5 rounded-xl bg-primary/10 border border-primary/20 px-4 py-3">
          <CheckCircle2 className="w-4 h-4 text-primary flex-shrink-0 mt-0.5" />
          <p className="text-xs text-foreground leading-relaxed">
            {heldMessage(heldReason)}
          </p>
        </div>
      );
    }
    if (!isAuthenticated) {
      return (
        <div className="mb-4 text-center py-2">
          <Link href={accountHrefFrom(`/facts/${fact.id}`)} className="text-xs font-semibold text-primary hover:underline">
            Sign up or sign in to comment
          </Link>
        </div>
      );
    }
    return (
      <form onSubmit={handleSubmit} className="space-y-2 mb-4">
        <div className="flex gap-2.5">
          <div className="w-7 h-7 rounded-full bg-primary/15 flex items-center justify-center flex-shrink-0 text-xs font-bold font-display text-primary mt-1">
            {myInitial}
          </div>
          <textarea
            ref={textareaRef}
            value={text}
            onChange={(e) => { setText(e.target.value); onDraftChange?.(e.target.value); }}
            disabled={formState === "submitting"}
            placeholder="Add a comment…"
            rows={2}
            className="flex-1 px-3.5 py-2 bg-secondary border border-border rounded-xl text-sm text-foreground placeholder:text-muted-foreground resize-none focus:border-primary/60 transition-colors disabled:opacity-50"
          />
        </div>
        {showCaptcha && (
          <div className="pl-9">
            <Turnstile
              ref={captchaRef}
              theme="dark"
              size="compact"
              onVerify={setCaptchaToken}
              onExpire={() => setCaptchaToken("")}
            />
          </div>
        )}
        <div className="flex justify-end pl-9">
          <PausedWhenReadOnly>
          <button
            type="submit"
            disabled={!canSubmit}
            className="px-4 py-1.5 bg-primary text-white rounded-full text-xs font-display font-bold uppercase tracking-widest hover:opacity-90 transition-opacity disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {formState === "submitting" ? <BusyLabel>Posting…</BusyLabel> : "Post"}
          </button>
          </PausedWhenReadOnly>
        </div>
      </form>
    );
  }

  function renderDetailComposer() {
    if (!isAuthenticated) {
      return (
        <AccessGate
          reason="login"
          size="sm"
          description={<VoiceLine k="wallComment" />}
          returnTo={`/facts/${fact.id}`}
        />
      );
    }
    if (submitted) {
      return (
        <div className="bg-secondary p-6 rounded-sm border-2 border-border text-center space-y-3">
          <p className="font-display font-bold text-foreground uppercase tracking-wide">Comment Received</p>
          <p className="text-sm text-muted-foreground">{heldMessage(heldReason)}</p>
          <Button variant="outline" size="sm" onClick={() => setHeldReason(null)}>Submit Another</Button>
        </div>
      );
    }
    return (
      <form onSubmit={handleSubmit} className="bg-secondary p-6 rounded-sm border-2 border-border space-y-4">
        <Textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Smack some knowledge on us..."
          className="bg-background min-h-[100px]"
          disabled={formState === "submitting"}
        />
        <div className="flex flex-col sm:flex-row gap-4 items-start sm:items-center justify-between">
          {!needsCaptcha && isAuthenticated ? (
            <div className="flex items-center gap-2 text-yellow-500 text-sm font-display font-bold uppercase tracking-wider">
              <Crown className="w-4 h-4" /> Captcha skipped (Legendary)
            </div>
          ) : showCaptcha ? (
            <div className="overflow-hidden rounded-sm border-2 border-border">
              <Turnstile
                ref={captchaRef}
                onVerify={setCaptchaToken}
                onExpire={() => setCaptchaToken("")}
              />
            </div>
          ) : (
            <span />
          )}
          <PausedWhenReadOnly className="w-full sm:w-auto">
          <Button type="submit" isLoading={formState === "submitting"} disabled={!canSubmit} className="w-full sm:w-auto">
            POST COMMENT
          </Button>
          </PausedWhenReadOnly>
        </div>
      </form>
    );
  }

  // ── Layout ─────────────────────────────────────────────────────────────────

  if (variant === "feed") {
    const allFeed: Array<OptimisticComment | (typeof comments)[number]> = [
      ...optimisticComments,
      ...comments.slice(0, FEED_LIMIT),
    ];
    return (
      <motion.div
        initial={{ opacity: 0, y: -4 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -4 }}
        transition={{ duration: 0.24, ease: [0.2, 0.8, 0.2, 1] }}
      >
        <section
          id={`fact-${fact.id}-comments`}
          aria-label="Comments"
          className="mt-3 pt-4 border-t border-border/50"
        >
          {isLoading ? (
            <div className="flex items-center gap-2 text-xs text-muted-foreground mb-3">
              <Loader2 className="w-3 h-3 animate-spin" /> Loading comments…
            </div>
          ) : allFeed.length > 0 ? (
            <div className="space-y-3 mb-3">
              {allFeed.map(renderFeedRow)}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground mb-3 italic">Be the first to comment.</p>
          )}

          <Link
            href={`/facts/${fact.id}#comments`}
            className="block text-xs font-semibold text-muted-foreground hover:text-primary transition-colors mb-4"
          >
            View all {fact.commentCount} comments →
          </Link>

          {renderFeedComposer()}

          <PausedWhenReadOnly className="w-full">
          <button
            onClick={() => setLocation(`/facts/${fact.id}/meme`)}
            className="w-full h-11 bg-primary text-white rounded-xl font-display font-bold text-sm tracking-widest uppercase flex items-center justify-center gap-2 hover:opacity-90 transition-opacity shadow-[0_4px_16px_rgba(255,101,0,0.25)]"
          >
            <Flame className="w-4 h-4" /> Make a meme of this
          </button>
          </PausedWhenReadOnly>

          <Link
            href={`/facts/${fact.id}`}
            className="block w-full text-center text-xs text-muted-foreground hover:text-primary transition-colors mt-2 py-1 font-medium"
          >
            Open fact page
          </Link>
        </section>
      </motion.div>
    );
  }

  // Detail variant — full-page comments section.
  return (
    <div className="space-y-8">
      <div className="flex items-end justify-between gap-4 border-b-2 border-border pb-2">
        <h3 id="comments" className="text-2xl font-display uppercase tracking-wide">
          Comments ({fact.commentCount})
        </h3>
        {comments.length > 1 && (
          <div className="flex items-center gap-2 text-xs">
            <span className="text-muted-foreground font-display tracking-wider uppercase">Sort</span>
            <select
              value={commentSort}
              onChange={(e) => {
                const next = e.target.value as "top" | "new";
                askBefore(() => setCommentSort(next));
              }}
              className="bg-secondary border border-border/80 rounded-full px-3 py-1.5 text-xs font-semibold text-foreground hover:border-primary/50 transition-colors focus:border-primary"
              aria-label="Sort comments"
            >
              <option value="top">Top</option>
              <option value="new">Newest</option>
            </select>
          </div>
        )}
      </div>

      <div className="space-y-4">
        {comments.map(renderDetailRow)}
        {comments.length === 0 && (
          <p className="text-muted-foreground py-8 text-center border-2 border-dashed border-border rounded-sm">
            <VoiceLine k="noComments" />
          </p>
        )}
      </div>

      {renderDetailComposer()}
    </div>
  );
}
