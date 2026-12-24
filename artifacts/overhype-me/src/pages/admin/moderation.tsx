import type { CommentHoldReason } from "@workspace/api-client-react";
import { scrollBehavior } from "@/lib/motion";
import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { AdminLayout } from "@/components/admin/AdminLayout";
import { Link } from "wouter";
import { Button } from "@/components/ui/Button";
import {
  CheckCircle, CheckCircle2, XCircle, Clock, ChevronLeft, ChevronRight,
  ExternalLink, ClipboardList, Loader2, AlertTriangle,
  MessageSquare, Trash2, User, Rocket,
  CheckCheck, Wand2, Search,
} from "lucide-react";
import {
  type FactEnrichment,
  REVIEW_WORKFLOW_STAGE_DISPLAY,
  isPreparingStage,
  type ReviewWorkflowStage,
  type RenderReviewState,
  type VisualConceptsResponse,
  type StoredCandidateConcept,
  type FactGagsView,
  type ReviewReadingView,
  canEditWording,
  joinWithAnd,
  REJECTION_REASON_VALUES,
  REJECTION_REASON_LABELS,
  type RejectionReason,
} from "@workspace/api-zod";
import {
  deriveModerationQueueState,
  stageToWizardStep,
  canOpenWizardStep,
  type WizardStep,
} from "@/components/admin/moderationQueueState";
import { ReadingStep } from "@/components/admin/ReadingStep";
import { FinalHashtagsEditor } from "@/components/admin/FinalHashtagsEditor";
import { VisualConceptCandidates } from "@/components/admin/VisualConceptCandidates";
import { GagsPanel } from "@/components/admin/gags/GagsPanel";
import { ApprovedRenders } from "@/components/admin/gags/ApprovedRenders";
import { ReadyToPublish, RendersToReview } from "@/components/admin/moderation/BatchViews";
import { findShortcutButton, Kbd, REJECT_KEYS, ShortcutSheet, useShortcutKeys } from "@/components/admin/moderation/keyboard";
import { stepFrom } from "@/components/admin/moderation/queueStep";
import { SubmissionWording, type WordingSaved } from "@/components/admin/SubmissionWording";
import { DuplicateMatchPanel, DuplicateVerdictLine, NOT_CHECKED, duplicateMatchShown, useDuplicateCheck, verdictLabel, type DuplicateView } from "@/components/admin/DuplicateVerdict";
import { useGagIdeaActions } from "@/components/admin/gags/useGagIdeaActions";
import { DEFAULT_SUBJECT_EXAMPLE_NAMES } from "@/components/admin/subjectExampleNames";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { FocusedDialog } from "@/components/FocusedDialog";
import { rovingKeys, rovingTabIndex } from "@/lib/rovingFocus";
import { useFocusWhenLost } from "@/lib/dialogFocus";
import { Scroller } from "@/components/ui/Scroller";

/** Names the Gags panel's tokenizer recognises as the subject. */
const SUBJECT_NAMES: string[] = [...DEFAULT_SUBJECT_EXAMPLE_NAMES];

// ─── Shared ───────────────────────────────────────────────────────────────────

type ModerationSection = "facts" | "comments";

// ─── Fact Reviews (was "Duplicate Reviews") ───────────────────────────────────

interface Submitter {
  id: string;
  displayName: string | null;
  email: string | null;
}

/** Lifecycle of a prep step on the staging fact: null/"pending" = working. */
type PrepStatus = "pending" | "ok" | "failed" | null;

/** Lightweight staging-fact prep slice returned on each list row. */
interface StagingFactSlice {
  id: number;
  isActive: boolean;
  /** Visual-Idea generation lifecycle (facts.visual_concept_status). */
  visualConceptStatus: PrepStatus;
}

/**
 * The staging-fact slice on the review detail. Its stored taxonomy is not
 * shown or edited here (Issue #1018, increment 1.2c-ii); two things are read
 * from it when it exists: the fact's characters (naming hints for a gag's
 * cast) and its suggested hashtags.
 */
interface StagingFactDetail extends StagingFactSlice {
  enrichment: FactEnrichment | null;
}

interface Review {
  id: number;
  submittedText: string;
  /** The wording as submitted, when a moderator edited it at triage. */
  submittedTextOriginal?: string | null;
  status: "pending" | "approved" | "rejected";
  workflowStage: ReviewWorkflowStage;
  stagingFactId: number | null;
  stagingFact: StagingFactSlice | null;
  reason: string | null;
  adminNote: string | null;
  createdAt: string;
  reviewedAt: string | null;
  submitter: Submitter | null;
  /** The server's duplicate verdict for the saved wording (plan PLAN_DUPLICATE_VERDICT.md). */
  duplicate?: DuplicateView;
  approvedFactId: number | null;
  hashtags: string[] | null;
  /** True while a test render (auto-batch or manual re-run) is queued/rendering. */
  rendersRunning?: boolean;
  /** Coarse render state (Test Renders rows only; null otherwise). */
  renderReviewState?: RenderReviewState | null;
  /** The latest reading run's status (Reading rows only; null otherwise). */
  readingStatus?: PrepStatus;
}

interface ReviewsResponse {
  reviews: Review[];
  total: number;
  page: number;
  limit: number;
}

/** The pending stages the queue can be narrowed to. */
export type ModerationStageFilter = "triage" | "reading" | "gags" | "test_renders";
const STAGE_FILTER_LABELS: Record<ModerationStageFilter, string> = { triage: "Triage", reading: "Analysis", gags: "Gags", test_renders: "Test Renders" };
/** The queue's batch views (launch Phase 13, increment 2), opened by `?view=`. */
export type ModerationBatchView = "renders" | "publish";
export function batchViewFromSearch(search: string): ModerationBatchView | null {
  const v = new URLSearchParams(search).get("view");
  return v === "renders" || v === "publish" ? v : null;
}

/** `?section=comments` opens Comment Reviews (the dashboard's held-comments row). */
export function sectionFromSearch(search: string): ModerationSection {
  return new URLSearchParams(search).get("section") === "comments" ? "comments" : "facts";
}

export function stageFromSearch(search: string): ModerationStageFilter | null {
  const s = new URLSearchParams(search).get("stage");
  return s && s in STAGE_FILTER_LABELS ? (s as ModerationStageFilter) : null;
}

function useReviews(status: string, page: number, query: string, stage: ModerationStageFilter | null = null) {
  const [data, setData] = useState<ReviewsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  // Only the most recent request may write state: a slow earlier request (an
  // older search, tab or page) must not overwrite the results of a newer one.
  const latestRequest = useRef(0);

  const load = useCallback(async () => {
    const requestId = ++latestRequest.current;
    setLoading(true);
    setError("");
    try {
      const stageParam = stage ? `&stage=${stage}` : "";
      const r = await fetch(`/api/admin/reviews?status=${status}&page=${page}&limit=20&q=${encodeURIComponent(query)}${stageParam}`, {
        credentials: "include",
      });
      if (!r.ok) throw new Error("Failed to load reviews");
      const body = await r.json() as ReviewsResponse;
      if (requestId === latestRequest.current) setData(body);
    } catch (e) {
      if (requestId === latestRequest.current) setError(String(e));
    } finally {
      if (requestId === latestRequest.current) setLoading(false);
    }
  }, [status, page, query, stage]);

  return { data, loading, error, load };
}

const STAGE_GROUP_STYLE: Record<string, string> = {
  needs_first_pass: "bg-yellow-500/15 text-yellow-600 dark:text-yellow-400 border-yellow-500/30",
  reading:          "bg-blue-500/15 text-blue-600 dark:text-blue-400 border-blue-500/30",
  gags:             "bg-blue-500/15 text-blue-600 dark:text-blue-400 border-blue-500/30",
  test_renders:     "bg-primary/15 text-primary border-primary/30",
  resolved:         "bg-muted text-muted-foreground border-border",
};

/** The fine-grained workflow-stage chip (label + tooltip from the shared map). */
function StageBadge({ stage }: { stage: ReviewWorkflowStage }) {
  const d = REVIEW_WORKFLOW_STAGE_DISPLAY[stage];
  return (
    <span
      title={d.hint}
      className={`inline-flex items-center gap-1 px-2 py-0.5 text-xs font-semibold rounded-full border ${STAGE_GROUP_STYLE[d.group] ?? STAGE_GROUP_STYLE.resolved}`}
    >
      {d.label}
    </span>
  );
}

/**
 * One background step's live state on a queue row: null/"pending" render as
 * "working" (spinner). `attentionWhenNull` is for a step whose `null` means
 * "never run for this cycle" (e.g. Visual ideas on a review the stage cutover
 * moved to Gags) — an actionable not-ready state, NOT work in progress. It
 * renders as amber "not generated" with no spinner.
 */
function PrepStepPill({ icon: Icon, label, status, attentionWhenNull }: { icon: typeof Wand2; label: string; status: PrepStatus; attentionWhenNull?: boolean }) {
  const ok = status === "ok";
  const failed = status === "failed";
  const notGenerated = attentionWhenNull === true && status == null;
  const tone = ok
    ? "text-green-600 dark:text-green-400 border-green-500/30 bg-green-500/10"
    : failed
    ? "text-destructive border-destructive/30 bg-destructive/10"
    : notGenerated
    ? "text-amber-700 dark:text-amber-400 border-amber-500/30 bg-amber-500/10"
    : "text-blue-600 dark:text-blue-400 border-blue-500/30 bg-blue-500/10";
  const word = ok ? "ready" : failed ? "failed" : notGenerated ? "not generated" : "working…";
  return (
    <span className={`inline-flex items-center gap-1.5 px-2 py-1 text-xs font-medium rounded-sm border ${tone}`}>
      <Icon className="w-3.5 h-3.5 shrink-0" />
      <span className="font-semibold">{label}</span>
      {ok ? <CheckCircle2 className="w-3.5 h-3.5" />
        : failed ? <XCircle className="w-3.5 h-3.5" />
        : notGenerated ? <AlertTriangle className="w-3.5 h-3.5" />
        : <Loader2 className="w-3.5 h-3.5 animate-spin" />}
      <span>{word}</span>
    </span>
  );
}

function ReasonBadge({ reason }: { reason: string | null }) {
  if (reason === "duplicate") {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-semibold rounded-full border bg-blue-500/15 text-blue-600 dark:text-blue-400 border-blue-500/30">
        Duplicate Conflict
      </span>
    );
  }
  if (reason === "spam") {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-semibold rounded-full border bg-orange-500/15 text-orange-600 dark:text-orange-400 border-orange-500/30">
        Spam
      </span>
    );
  }
  if (reason === "offensive") {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-semibold rounded-full border bg-red-500/15 text-red-600 dark:text-red-400 border-red-500/30">
        Offensive
      </span>
    );
  }
  if (reason && (REJECTION_REASON_VALUES as readonly string[]).includes(reason)) {
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-semibold rounded-full border bg-muted text-muted-foreground border-border">
        {REJECTION_REASON_LABELS[reason as RejectionReason]}
      </span>
    );
  }
  return null;
}

const REJECTION_REASONS = REJECTION_REASON_VALUES.map((value) => ({ value, label: REJECTION_REASON_LABELS[value] }));

interface ReviewDetail extends Review {
  stagingFact: StagingFactDetail | null;
  /** Slice 2A: normalized candidate Visual concepts (server-computed `current`). */
  visualConcepts?: VisualConceptsResponse;
  /** The Reading step: the latest reading run and the approved note (null before acceptance). */
  reading?: ReviewReadingView | null;
}

/** Four-step wizard for a non-terminal review (WizardStep from the shared helper). */
const WIZARD_STEPS: { id: WizardStep; label: string }[] = [
  { id: "triage", label: "Triage" },
  { id: "reading", label: "Analysis" },
  { id: "concept", label: "Gags and renders" },
  { id: "render", label: "Approved Renders" },
];

/**
 * The four-step header (numbered steps + connector). A step that has a screen
 * at the review's stage is a button that opens it (`canOpen`); the rest are
 * labels. It follows the same rule as the Back and Continue buttons.
 */
function StepIndicator({
  step,
  canOpen,
  onSelect,
}: {
  step: WizardStep;
  canOpen: (target: WizardStep) => boolean;
  onSelect: (target: WizardStep) => void;
}) {
  const stepIndex = WIZARD_STEPS.findIndex((s) => s.id === step);
  return (
    <div className="flex items-center justify-center" data-testid="moderation-step-indicator">
      {WIZARD_STEPS.map((s, i) => {
        const current = step === s.id;
        const clickable = !current && canOpen(s.id);
        const className = `flex items-center gap-2 px-4 py-1.5 rounded-full text-sm font-bold tracking-wide transition-all ${
          current
            ? "bg-primary text-primary-foreground"
            : stepIndex > i
              ? "text-green-500"
              : "text-muted-foreground"
        } ${clickable ? "cursor-pointer hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary" : ""}`;
        const content = (
          <>
            {stepIndex > i ? (
              <CheckCheck className="w-4 h-4" />
            ) : (
              <span className="w-5 h-5 rounded-full border-2 flex items-center justify-center text-xs border-current">
                {i + 1}
              </span>
            )}
            {s.label}
          </>
        );
        return (
          <div key={s.id} className="flex items-center">
            {clickable ? (
              <button type="button" className={className} onClick={() => onSelect(s.id)}
                data-testid={`step-tab-${s.id}`}>
                {content}
              </button>
            ) : (
              <div className={className} aria-current={current ? "step" : undefined} data-testid={`step-tab-${s.id}`}>
                {content}
              </div>
            )}
            {i < WIZARD_STEPS.length - 1 && (
              <div className={`w-10 h-px mx-1 ${stepIndex > i ? "bg-green-500/40" : "bg-border"}`} />
            )}
          </div>
        );
      })}
    </div>
  );
}

/** A request whose window was gone when it failed (#1564). */
interface LostFailure {
  reviewId: number;
  text: string;
  /** What didn't land, in the button's words. */
  action: string;
  message: string;
}

/** The decision buttons' words, by the route each one posts to. */
const DECISION_LABEL: Record<string, string> = {
  "provisional-approve": "Accept",
  reject: "Reject",
  "approve-for-production": "Publish",
};

/**
 * Stage-aware review modal, presented as a four-step wizard for non-terminal
 * reviews (plan PLAN_FACT_LIFECYCLE_REBUILD.md, 1D; Issue #1018, increment
 * 1.2c-ii):
 *
 *  - Triage: keep/reject decision + duplicate context + submitter info.
 *  - Reading: how the fact was read — the draft humor note (editable) and,
 *    beneath it, the reference research it was written from. "Approve the
 *    humor note" opens Gags.
 *  - Gags and renders (launch Phase 13, increment 2): the gag ideas, above
 *    the gags; each gag's editor with one render window, a subject choice
 *    (male by default) and "Save and draw"; its drawn versions. It shows a
 *    review at the gags stage ("Writing gags") and at test_renders ("Testing
 *    renders"): the first "Save and draw" passes the unchanged gate and moves
 *    the stored stage to test_renders, then draws. Nothing else draws.
 *  - Approved Renders: a view, not a stage — each gag's approved examples,
 *    the final hashtags and "Approve for Production".
 *  - resolved → read-only summary + link to the live fact.
 *
 * The taxonomy is not on this screen: it runs beside moderation and blocks
 * nothing. Reject (with a reason) is available on every step until the fact
 * goes live; past triage it asks for confirmation first.
 */
function ReviewModal({
  review,
  onClose,
  onActionDone,
  onRendersEnqueued,
  onPrevious,
  onNext,
  onLostFailure,
  keysSuspended = false,
}: {
  review: Review;
  onClose: () => void;
  onActionDone: () => void;
  /** Open the previous / next fact on the queue's page, as j / k do; absent where that key would not move (Issue #1594). */
  onPrevious?: () => void;
  onNext?: () => void;
  /**
   * A request this window made failed after the window was gone (David moved
   * on with j / k, or closed it): its error has nowhere to show here, so the
   * queue shows it instead (#1564). `action` names what didn't land.
   */
  onLostFailure: (failure: LostFailure) => void;
  /** Refresh the list after a test render is (re-)run so its row pill lights up. */
  onRendersEnqueued: () => void;
  /** The shortcut sheet covers the review: its keys do nothing until it closes. */
  keysSuspended?: boolean;
}) {
  const [detail, setDetail] = useState<ReviewDetail | null>(null);
  const [stage, setStage] = useState<ReviewWorkflowStage>(review.workflowStage);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  // Whether this window is still on screen. A request outlives its window when
  // David moves on mid-save; its failure then goes to the queue (#1564).
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  /** True when the failure went to the queue, because this window is gone. */
  const reportIfGone = useCallback((action: string, message: string): boolean => {
    if (mountedRef.current) return false;
    onLostFailure({ reviewId: review.id, text: review.submittedText, action, message });
    return true;
  }, [onLostFailure, review.id, review.submittedText]);
  const [showClosest, setShowClosest] = useState(false);
  // The submission's wording and its duplicate verdict, which a triage edit
  // replaces together (plans PLAN_THREE_GAGS.md increment 3, PLAN_DUPLICATE_VERDICT.md).
  const [wording, setWording] = useState<WordingSaved>({
    submittedText: review.submittedText,
    submittedTextOriginal: review.submittedTextOriginal ?? null,
    duplicate: review.duplicate ?? NOT_CHECKED,
  });
  const [wordingDirty, setWordingDirty] = useState(false);

  // Decision inputs (local; the decision POST is the commit).
  const [note, setNote] = useState("");
  const [reason, setReason] = useState<RejectionReason | "">("");

  const modalBodyRef = useRef<HTMLDivElement | null>(null);

  const stagingFactId = detail?.stagingFact?.id ?? review.stagingFactId ?? 0;
  const isReading = stage === "reading";
  const isConceptReview = stage === "gags";
  const isProductionReview = stage === "test_renders";
  /** Past triage and unresolved: the stages Reading has a screen at. */
  const isPreparing = isPreparingStage(stage);
  const isResolved = review.status !== "pending";
  // Reject past triage asks first: it deletes the submission's gags and emails
  // the submitter, and cannot be undone.
  const [confirmReject, setConfirmReject] = useState(false);

  // The duplicate verdict belongs to the saved wording: the on-open check
  // (David, Q1) applies only while that wording stands, and a wording save
  // supersedes any check in flight.
  const setDuplicate = useCallback((duplicate: DuplicateView) => {
    setWording((w) => ({ ...w, duplicate }));
    setShowClosest(false);
  }, []);
  const duplicateCheck = useDuplicateCheck({
    reviewId: review.id,
    submittedText: wording.submittedText,
    view: wording.duplicate,
    canCheck: stage === "triage",
    onView: setDuplicate,
    onChecked: onActionDone,
  });
  const duplicateSeq = duplicateCheck.seq;   // stable

  // The stored taxonomy, read-only and only for two conveniences: the fact's
  // characters (naming hints for a gag's cast) and its suggested hashtags. It
  // is absent until (and unless) the taxonomy run succeeds; nothing waits on it.
  const classification = detail?.stagingFact?.enrichment ?? null;
  const [gagsReloadKey, setGagsReloadKey] = useState(0);

  // The fact's gags, as the Gags panel last loaded them (plan
  // docs/plans/PLAN_THREE_GAGS.md). `gagsReloadKey` reloads the panel after an
  // idea is used on a gag from the Gag ideas cards.
  const [gagsView, setGagsView] = useState<FactGagsView | null>(null);
  // The gags with an edit not yet saved (or still saving) in the Gags panel,
  // named ("Gag 2"): approvals act on the saved gags, so they wait for it
  // (Codex, PR #956 round 2), and the warning says which gag.
  const [gagsUnsavedNames, setGagsUnsavedNames] = useState<string[]>([]);
  const gagsUnsaved = gagsUnsavedNames.length > 0;
  const unsavedGagsWords = joinWithAnd(gagsUnsavedNames) || "your gag";


  // Moderator-curated FINAL discovery tags — what actually ships on approval.
  // Seeded from the submitter's tags, the one place hashtags are generated (the
  // submit form's AI suggester, reviewed by the submitter); moderation adds or
  // removes by hand and generates none (David, 2026-11-24).
  // `finalHashtagsDirtyRef` keeps the moderator's edits from being reseeded by
  // polling. Sent in the approve body; a fact can't be approved with none.
  const [finalHashtags, setFinalHashtags] = useState<string[]>([]);
  const finalHashtagsDirtyRef = useRef(false);
  useEffect(() => {
    if (finalHashtagsDirtyRef.current) return;
    setFinalHashtags(review.hashtags ?? []);
  }, [review.hashtags]);
  const onFinalHashtagsChange = (tags: string[]) => {
    finalHashtagsDirtyRef.current = true;
    setFinalHashtags(tags);
  };

  // Wizard step. The step follows the stage. When the stage first reaches a NEW
  // value (e.g. acceptance → reading, or the dedicated approve/back handlers
  // moving it), auto-navigate to the matching step — but
  // only ONCE per newly-seen stage, so a moderator who manually flips back isn't
  // yanked forward again by polling.
  const [step, setStep] = useState<WizardStep>(stageToWizardStep(review.workflowStage) ?? "triage");
  const autoNavStagesRef = useRef<Set<ReviewWorkflowStage>>(new Set([review.workflowStage]));
  useEffect(() => {
    if (autoNavStagesRef.current.has(stage)) return;
    autoNavStagesRef.current.add(stage);
    const target = stageToWizardStep(stage);
    if (target) setStep(target);
  }, [stage]);

  // Every step change — auto-nav, "Continue", "Back" — starts the new step at
  // the top of the modal body. The rAF defers until after the new step's
  // content has rendered. (Only the modal body scrolls: the admin shell is a
  // fixed viewport, so the page behind never moves.)
  useEffect(() => {
    requestAnimationFrame(() => modalBodyRef.current?.scrollTo({ top: 0, behavior: scrollBehavior() }));
  }, [step]);

  const loadDetail = useCallback(async () => {
    const seqAtStart = duplicateSeq();
    const r = await fetch(`/api/admin/reviews/${review.id}`, { credentials: "include" });
    if (!r.ok) return;
    const d = (await r.json()) as ReviewDetail;
    setDetail(d);
    // The detail's verdict, unless the wording moved on or a newer check or
    // save replaced the verdict while this request was in flight.
    if (d.duplicate && duplicateSeq() === seqAtStart) {
      const fresh = d.duplicate;
      setWording((w) => (w.submittedText === d.submittedText ? { ...w, duplicate: fresh } : w));
    }
    setStage(d.workflowStage);
    setNote((cur) => (cur === "" && d.adminNote ? d.adminNote : cur));
    setReason((cur) => (cur === "" && d.reason ? (d.reason as RejectionReason) : cur));
  }, [review.id, duplicateSeq]);

  useEffect(() => { void loadDetail(); }, [loadDetail]);

  // Live reading polling (rule 8): while the reading run is in flight, poll
  // ~1.2s with NO timeout so the Reading step updates until it is terminal —
  // at any stage past triage, since a reading can be run again later (#1764).
  const readingPending = isPreparing && detail?.reading?.latest?.status === "pending";
  useEffect(() => {
    if (!readingPending) return;
    const h = setInterval(() => { void loadDetail(); }, 1200);
    return () => clearInterval(h);
  }, [readingPending, loadDetail]);

  // Finite candidate-concept polling: the concept job runs in the background,
  // so poll ONLY while its status is "pending" and
  // stop on any terminal state. `null` = not started (no poll — the picker shows
  // a manual Generate), so old/pre-feature rows never poll forever.
  const visualConceptStatus: PrepStatus = detail?.visualConcepts?.status ?? null;
  useEffect(() => {
    if (visualConceptStatus !== "pending") return;
    const h = setInterval(() => { void loadDetail(); }, 1200);
    return () => clearInterval(h);
  }, [visualConceptStatus, loadDetail]);

  // POST regenerate: draft 3 fresh concepts. The server offers the moderator's
  // CURRENT unsaved Visual concept draft as "here's my direction — propose
  // distinct alternatives" context (it can't see local drafts otherwise). We
  // optimistically flip the local status to "pending" so the picker shows
  // "working" immediately, then let polling reconcile.
  const onGenerateConcepts = useCallback(async (): Promise<void> => {
    // The gag writer reads the fact's saved gags itself; an unsaved edit in a
    // gag card is not sent.
    const coreSceneDraft = null;
    const bubblesDraft = null;
    setError("");
    // Optimistic "pending" for instant feedback; loadDetail() in finally
    // reconciles against the real server state, so a rejected POST (409 stale
    // stage, 400, 5xx) reverts the pending rather than sticking on "Writing…".
    setDetail((d) => (d ? { ...d, visualConcepts: { status: "pending", candidates: [], current: false, humorNote: d.visualConcepts?.humorNote ?? null } } : d));
    try {
      const r = await fetch(`/api/admin/reviews/${review.id}/visual-concepts/regenerate`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ coreSceneDraft, bubblesDraft }),
      });
      if (!r.ok) {
        const d = (await r.json().catch(() => ({}))) as { error?: string };
        setError(d.error ?? `Could not write gag ideas (${r.status}).`);
      }
    } catch {
      setError("Network error — could not write gag ideas.");
    } finally {
      void loadDetail();
    }
  }, [review.id, loadDetail]);

  // PUT the humor note (confirm or correction). Returns an error message, or
  // null when saved; the panel shows "Saving…" and keeps the text on failure.
  // With `readingId` it is Reading's "Use this note" (Issue #1764): it adopts
  // that reading and records it as the note's source; the review stays put.
  const onSaveHumorNote = useCallback(async (text: string, readingId?: number): Promise<string | null> => {
    try {
      const r = await fetch(`/api/admin/reviews/${review.id}/humor-note`, {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(readingId === undefined ? { text } : { text, readingId }),
      });
      if (!r.ok) {
        // A refused adoption means the reading on screen is out of date.
        if (readingId !== undefined) void loadDetail();
        const d = (await r.json().catch(() => ({}))) as { error?: string };
        return d.error ?? `Could not save the humor note (${r.status}).`;
      }
      void loadDetail();
      return null;
    } catch {
      return "Network error: the humor note was not saved.";
    }
  }, [review.id, loadDetail]);

  // Using a visual idea on a gag saves it as that gag's change (plan
  // docs/plans/PLAN_THREE_GAGS.md): in place of the default gag, as an
  // additional gag, or in place of a named one. The Facts editor's Draft more
  // gags offers the same actions (useGagIdeaActions).
  const onIdeaApplied = useCallback((view: FactGagsView) => {
    setGagsView(view);
    setGagsReloadKey((k) => k + 1);
  }, []);
  const { actions: conceptActions, saving: ideaSaving } = useGagIdeaActions({
    factId: stagingFactId,
    reviewId: review.id,
    gagsView,
    onApplied: onIdeaApplied,
    onError: setError,
  });

  const runAction = useCallback(async (path: string, body: Record<string, unknown>): Promise<void> => {
    setLoading(true); setError("");
    try {
      const r = await fetch(`/api/admin/reviews/${review.id}/${path}`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (r.ok) { onActionDone(); onClose(); return; }
      // A refused approval says why in words: CONCEPT_MISSING names each gag's
      // missing renders ("Gag 1 needs its male render approved.").
      const d = (await r.json().catch(() => ({}))) as { error?: string };
      const message = d.error ?? `Request failed (${r.status})`;
      if (!reportIfGone(DECISION_LABEL[path] ?? path, message)) setError(message);
    } catch {
      const message = "Network error — could not reach the server.";
      if (!reportIfGone(DECISION_LABEL[path] ?? path, message)) setError(message);
    } finally {
      setLoading(false);
    }
  }, [review.id, onActionDone, onClose, reportIfGone]);

  const onProvisionalApprove = () => {
    const body: Record<string, unknown> = { adminNote: note || undefined };
    if (wordingDirty) { setError("Save or undo the wording edit before accepting."); return; }
    void runAction("provisional-approve", body);
  };
  const onReject = () => {
    // The rejection reason judges whether the FACT belongs in the database.
    if (!reason) { setError("Please select a rejection reason before rejecting."); return; }
    // Past triage, Reject deletes the submission's gags: ask first.
    if (stage !== "triage" && !confirmReject) { setError(""); setConfirmReject(true); return; }
    setConfirmReject(false);
    void runAction("reject", { rejectionReason: reason, adminNote: note || undefined });
  };
  const onApproveProduction = () => {
    const body: Record<string, unknown> = {
      adminNote: note || undefined,
      hashtags: finalHashtags,
    };
    void runAction("approve-for-production", body);
  };

  // ── Keyboard review (launch Phase 13, increment 3) ──
  // a / s / d / e / p press the on-screen button carrying that key, nearest
  // what David last clicked; 1–4 choose a reject reason and a second press of
  // the same key rejects (the second press is the confirmation, past triage
  // too); Esc or any other key cancels a waiting reject.
  const modalRef = useRef<HTMLDivElement>(null);
  const lastTouchedRef = useRef<Element | null>(null);
  const [armedReject, setArmedReject] = useState<string | null>(null);
  useShortcutKeys((key) => {
    // Esc cancels a waiting reject; with none waiting it closes the window, as a click outside does.
    if (key === "Escape") {
      if (armedReject && !isResolved && !loading) setArmedReject(null);
      else onClose();
      return true;
    }
    if (isResolved || loading) return false;
    const rejectAs = REJECT_KEYS[key];
    if (rejectAs) {
      setError("");
      if (armedReject === key) {
        setArmedReject(null);
        setConfirmReject(false);
        void runAction("reject", { rejectionReason: rejectAs, adminNote: note || undefined });
      } else {
        setArmedReject(key);
        setReason(rejectAs);
      }
      return true;
    }
    if (armedReject) setArmedReject(null);
    // The buttons are the registry: any key one carries as data-shortcut.
    if (key.length !== 1 || !modalRef.current) return false;
    const button = findShortcutButton(modalRef.current, key, lastTouchedRef.current);
    if (!button) return false;
    button.click();
    return true;
  }, !keysSuspended);
  // Opening the sheet cancels a reject waiting for its second press, so
  // closing it never leaves a surprise confirmation pending.
  useEffect(() => { if (keysSuspended) setArmedReject(null); }, [keysSuspended]);
  const RejectArmed = armedReject && REJECT_KEYS[armedReject] && (
    <div className="rounded-sm border-2 border-destructive/60 bg-destructive/10 p-3 text-sm text-foreground" data-testid="reject-armed">
      <strong>Press {armedReject} again to reject as {REJECTION_REASON_LABELS[REJECT_KEYS[armedReject]!].toLowerCase()}.</strong>{" "}
      {stage !== "triage" ? "Its gags are deleted, it" : "It"} never goes live, and the submitter is emailed the reason. This can't be undone. Esc cancels.
    </div>
  );

  // Dedicated step-transition handlers. Unlike runAction (which CLOSES
  // the modal on success), these keep it OPEN: apply the returned workflowStage,
  // move the wizard step, and reload detail + the list row.
  const applyTransition = useCallback((nextStage: ReviewWorkflowStage, nextStep: WizardStep) => {
    setStage(nextStage);
    autoNavStagesRef.current.add(nextStage); // don't let the sync effect re-nav
    setStep(nextStep);
    void loadDetail();
    onRendersEnqueued(); // refresh the list row (stage / render state)
  }, [loadDetail, onRendersEnqueued]);

  // Reading → Gags: approve the note as shown. Resolves to an error message
  // for the Reading step, or null when the review moved on.
  const onApproveReading = useCallback(async (text: string, readingId: number): Promise<string | null> => {
    try {
      const r = await fetch(`/api/admin/reviews/${review.id}/approve-reading`, {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text, readingId }),
      });
      const d = (await r.json().catch(() => ({}))) as { error?: string; workflowStage?: ReviewWorkflowStage };
      if (r.ok && d.workflowStage) { applyTransition(d.workflowStage, "concept"); return null; }
      void loadDetail();
      const message = d.error ?? `Could not approve the humor note (${r.status}).`;
      reportIfGone("Approve the humor note", message);
      return message;
    } catch {
      const message = "Network error: the humor note was not approved.";
      reportIfGone("Approve the humor note", message);
      return message;
    }
  }, [review.id, applyTransition, loadDetail, reportIfGone]);

  // The Reading step's "Try again" / "Analyze the fact" / "Run the analysis again".
  const onRetryReading = useCallback(async (): Promise<void> => {
    setError("");
    try {
      const r = await fetch(`/api/admin/reviews/${review.id}/reading/retry`, {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" }, body: "{}",
      });
      if (!r.ok) {
        const d = (await r.json().catch(() => ({}))) as { error?: string };
        const message = d.error ?? `Could not start the analysis (${r.status}).`;
        if (!reportIfGone("Run the analysis", message)) setError(message);
      }
    } catch {
      const message = "Network error — could not start the analysis.";
      if (!reportIfGone("Run the analysis", message)) setError(message);
    } finally {
      void loadDetail();
      onRendersEnqueued();
    }
  }, [review.id, loadDetail, onRendersEnqueued, reportIfGone]);

  // The workbench's first "Save and draw" on a review at the gags stage
  // passes today's gate (approve-visual-concept: a saved scene, ideas `ok`,
  // no fill running) and moves the stored stage to test_renders; only then is
  // anything drawn. A refusal comes back in its usual words and draws nothing.
  const stageRef = useRef(stage);
  stageRef.current = stage;
  const beforeDraw = useCallback(async (): Promise<string | null> => {
    if (stageRef.current !== "gags") return null;
    try {
      const r = await fetch(`/api/admin/reviews/${review.id}/approve-visual-concept`, {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" }, body: "{}",
      });
      const d = (await r.json().catch(() => ({}))) as { error?: string; workflowStage?: ReviewWorkflowStage };
      if (r.ok && d.workflowStage) {
        stageRef.current = d.workflowStage;
        applyTransition(d.workflowStage, "concept");
        return null;
      }
      void loadDetail();
      const message = d.error ?? `Could not start testing renders (${r.status}); nothing was drawn.`;
      reportIfGone("Save and draw", message);
      return message;
    } catch {
      const message = "Network error: nothing was drawn.";
      reportIfGone("Save and draw", message);
      return message;
    }
  }, [review.id, applyTransition, loadDetail, reportIfGone]);


  // A fact can't ship without discovery tags (the server refuses it too).
  // ── Gag gates (plans PLAN_THREE_GAGS.md and PLAN_GAG_EXAMPLES.md) ──
  // Approving the Gags step needs a saved gag; approving for production needs
  // the fact's whole draft set to meet the go-live rule: one to three gags,
  // each with approved male, female and pet renders of its current content
  // (plan PLAN_FACT_LIFECYCLE_REBUILD.md, item 12). The server evaluates the
  // rule, here (`draftReady`) and again when approving; this only keeps the
  // button honest.
  const draftReady = gagsView?.draftReady ?? { ok: false, reason: null };
  const canApproveProduction = finalHashtags.length > 0 && draftReady.ok;
  const ideasPending = visualConceptStatus === "pending";
  const ideasTerminalOk = visualConceptStatus === "ok";
  // "Approve the gags": enabled with a saved gag AND terminal-OK ideas.
  // A fill from the gag ideas still running would be carried past by approving (Codex 4649903956).
  const gagsFilling = !!gagsView?.filling;
  // Why "Save and draw" cannot start now. Only the first draw, at the gags
  // stage, passes the ideas gate; at test_renders a draw is never held on ideas.
  const drawBlockedReason = stage !== "gags" ? null
    : ideasPending ? "Gag ideas are still being written; drawing waits for them."
    : gagsFilling ? "The gags are being filled from the gag ideas; drawing waits for it."
    : !ideasTerminalOk ? "Drawing waits until the gag ideas are written. Write them above."
    : null;
  const workbench = useMemo(() => ({ beforeDraw, drawBlockedReason }), [beforeDraw, drawBlockedReason]);
  const matchVisible = duplicateMatchShown(wording.duplicate, showClosest);

  // ── Sub-renders ────────────────────────────────────────────────────────────

  const SubmitterContext = (
    <>
      <div className="flex flex-wrap gap-4 text-sm text-muted-foreground">
        <span>
          Submitted by:{" "}
          <strong className="text-foreground">
            {review.submitter?.displayName ?? review.submitter?.email ?? "Unknown"}
          </strong>
        </span>
        {review.submitter?.email && <span>Email: <strong className="text-foreground">{review.submitter.email}</strong></span>}
        <DuplicateVerdictLine
          view={wording.duplicate}
          checking={duplicateCheck.checking}
          failed={duplicateCheck.failed}
          canCheck={stage === "triage"}
          onRetry={() => void duplicateCheck.check()}
          showClosest={showClosest}
          onShowClosest={() => setShowClosest(true)}
        />
        <span>Date: <strong className="text-foreground">{new Date(review.createdAt).toLocaleDateString()}</strong></span>
      </div>

      <div className={`grid gap-4 ${matchVisible ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-1"}`}>
        <SubmissionWording
          reviewId={review.id}
          label="Submitted Fact"
          text={wording.submittedText}
          originalText={wording.submittedTextOriginal}
          editable={canEditWording(stage, review.status, review.stagingFactId != null)}
          onSaved={(saved) => { duplicateCheck.supersede(); setWording(saved); setShowClosest(false); onActionDone(); }}
          onDirtyChange={setWordingDirty}
        />
        {matchVisible && <DuplicateMatchPanel view={wording.duplicate} showClosest={showClosest} />}
      </div>
    </>
  );

  const DecisionInputs = (
    <div className="space-y-4">
      {/* Rejection Reason judges whether the FACT belongs in the database. */}
      <div>
        <label className="block text-sm font-semibold text-foreground mb-2">
          Rejection Reason <span className="text-muted-foreground font-normal">(required to reject)</span>
        </label>
        <select
          value={reason}
          onChange={(e) => { setReason(e.target.value as RejectionReason | ""); setError(""); }}
          className="w-full px-3 py-2 bg-background border border-border rounded-sm text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
        >
          <option value="">— Select a reason —</option>
          {REJECTION_REASONS.map((r) => (
            <option key={r.value} value={r.value}>{r.label}</option>
          ))}
        </select>
      </div>
      <div>
        <label className="block text-sm font-semibold text-foreground mb-2">
          Admin Note{" "}
          <span className="text-muted-foreground font-normal">
            (optional, sent to user)
          </span>
        </label>
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={3}
          maxLength={500}
          placeholder="Add a personal message to explain your decision…"
          className="w-full px-3 py-2 bg-background border border-border rounded-sm text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary resize-none"
        />
        <span className="text-xs text-muted-foreground">{note.length}/500</span>
      </div>
    </div>
  );

  // The submitted/live fact card, repeated at the top of Reading, Gags and Test Renders (each
  // may be reviewed in a separate pass, so the fact must be in view on both).
  const SubmittedFactCard = (
    <div className="bg-background border-2 border-border rounded-sm p-4">
      <p className="text-xs font-bold text-muted-foreground uppercase tracking-wide mb-3">
        Submitted Fact
      </p>
      <p className="text-base italic text-foreground leading-relaxed">"{review.submittedText}"</p>
    </div>
  );

  // Reject past triage, confirmed first.
  const RejectConfirm = confirmReject && (
    <div className="rounded-sm border-2 border-destructive/60 bg-destructive/10 p-4 space-y-3" data-testid="reject-confirm">
      <p className="text-sm text-foreground">
        <strong>Reject this submission?</strong> Its gags are deleted, it never goes live, and the submitter is emailed
        the reason{note ? " and your note" : ""}. This can't be undone.
      </p>
      <div className="flex flex-wrap gap-3">
        <Button onClick={onReject} isLoading={loading} disabled={loading}
          className="bg-destructive hover:bg-destructive/90 text-destructive-foreground gap-2" data-testid="reject-confirm-yes">
          <XCircle className="w-4 h-4" /> Yes, reject it
        </Button>
        <Button variant="outline" onClick={() => setConfirmReject(false)} disabled={loading}>Keep it</Button>
      </div>
    </div>
  );

  // data-modal-overlay: FieldInfo's popover uses this to close ONLY itself
  // (not the whole modal) when an outside-tap lands on this backdrop.
  return (
    <div data-modal-overlay className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4" onClick={onClose}>
      {/* Focus starts on the window itself: the keys act on what was last clicked or focused, and nothing is yet. */}
      <FocusedDialog
        ref={modalRef}
        initialFocus="panel"
        aria-label={`Review #${review.id}`}
        data-keyboard-review=""
        className="bg-card border-2 border-border rounded-sm w-full max-w-3xl shadow-2xl flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
        onPointerDownCapture={(e) => { lastTouchedRef.current = e.target as Element; }}
        onFocusCapture={(e) => { lastTouchedRef.current = e.target as Element; }}
      >
        <div className="border-b border-border px-6 py-4 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 flex-wrap">
            <ClipboardList className="w-5 h-5 text-primary" />
            <h2 className="font-display font-bold uppercase tracking-wide text-foreground">Review #{review.id}</h2>
            <StageBadge stage={stage} />
            <ReasonBadge reason={review.reason} />
          </div>
          <div className="flex items-center gap-2 ml-auto shrink-0">
            {/* The queue owns j / k, so these carry no data-shortcut. j is Previous and k is Next, matching their places on the keyboard and on screen (David, 2026-12-13). */}
            <Button size="sm" variant="outline" className="normal-case" data-testid="review-previous"
              aria-label="Previous fact (j)" disabled={!onPrevious} onClick={onPrevious}>
              ← Previous (j)
            </Button>
            <Button size="sm" variant="outline" className="normal-case" data-testid="review-next"
              aria-label="Next fact (k)" disabled={!onNext} onClick={onNext}>
              Next → (k)
            </Button>
            <button onClick={onClose} aria-label="Close" className="text-muted-foreground hover:text-foreground text-xl leading-none shrink-0 ml-1">×</button>
          </div>
        </div>

        <Scroller axis="y" frame="min-h-0" className="p-6 space-y-6" ref={modalBodyRef}>
          {/* Step indicator — only for the non-terminal wizard. */}
          {!isResolved && (
            <StepIndicator step={step} onSelect={setStep}
              canOpen={(target) => !loading && canOpenWizardStep(target, stage, { gagsUnsaved })} />
          )}

          {/* Submitter + fact + duplicate context: Triage step, and always when resolved. */}
          {(isResolved || step === "triage") && SubmitterContext}

          {/* ── Stage helper line (Triage step) ── */}
          {!isResolved && step === "triage" && (
            <p className="text-sm text-muted-foreground">{REVIEW_WORKFLOW_STAGE_DISPLAY[stage].hint}</p>
          )}

          {/* ── READING: the draft humor note and the research beneath it ── */}
          {!isResolved && step === "reading" && isPreparing && (
            <div className="space-y-4">
              {SubmittedFactCard}
              <ReadingStep
                reading={detail?.reading}
                stage={stage}
                disabled={loading}
                onApprove={onApproveReading}
                onUseNote={onSaveHumorNote}
                onRetry={onRetryReading}
              />
            </div>
          )}

          {/* ── GAGS AND RENDERS — the workbench (launch Phase 13, increment 2) ── */}
          {!isResolved && step === "concept" && (isConceptReview || isProductionReview) && (
            <div className="space-y-4">
              {SubmittedFactCard}

              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground" data-testid="workbench-phase">
                {isConceptReview ? "Writing gags" : "Testing renders"}
              </p>

              {/* Gag ideas first (David, 2026-12-03): they show at once that
                  ideas are being written, and each card's uses apply to the
                  gags below. */}
              <VisualConceptCandidates
                visualConcepts={detail?.visualConcepts}
                disabled={loading || !gagsView || ideaSaving}
                pickBlockedReason={gagsUnsaved ? `Save or undo your edits to ${unsavedGagsWords} first: using an idea replaces that gag's saved version.` : null}
                actions={conceptActions}
                onGenerate={onGenerateConcepts}
                onSaveNote={onSaveHumorNote}
              />

              {/* Each gag: its editor, one render window with a subject
                  choice, "Save and draw", and its drawn versions. */}
              {stagingFactId > 0 && (
                <GagsPanel
                  factId={stagingFactId}
                  characters={classification?.characters}
                  reviewId={review.id}
                  rendersEnabled={false}
                  subjectNames={SUBJECT_NAMES}
                  reloadKey={gagsReloadKey}
                  onView={setGagsView}
                  onUnsavedChange={setGagsUnsavedNames}
                  disabled={loading || ideaSaving}
                  startWithGag1={isConceptReview}
                  awaitingIdeas={ideasPending}
                  workbench={workbench}
                />
              )}
            </div>
          )}

          {/* ── APPROVED RENDERS — a view of what is approved; final hashtags ── */}
          {!isResolved && step === "render" && isProductionReview && (
            <div className="space-y-4">
              {SubmittedFactCard}
              <div className="rounded-sm border border-border bg-card p-3" data-testid="final-hashtags-section">
                <FinalHashtagsEditor
                  finalHashtags={finalHashtags}
                  onFinalHashtagsChange={onFinalHashtagsChange}
                />
              </div>
              {stagingFactId > 0 && <ApprovedRenders factId={stagingFactId} reloadKey={gagsReloadKey} onView={setGagsView} />}
            </div>
          )}

          {/* ── Decision inputs on the Triage step (Gags and Test Renders show them beside their actions) ── */}
          {!isResolved && step === "triage" && DecisionInputs}

          {/* ── Resolved: stored reason / note ── */}
          {isResolved && (review.reason || review.adminNote) && (
            <div className="bg-muted/40 border border-border rounded-sm p-3 space-y-2">
              {review.reason && (
                <div>
                  <p className="text-xs font-semibold text-muted-foreground uppercase mb-1">Rejection Reason</p>
                  <ReasonBadge reason={review.reason} />
                </div>
              )}
              {review.adminNote && (
                <div>
                  <p className="text-xs font-semibold text-muted-foreground uppercase mb-1">Admin Note</p>
                  <p className="text-sm text-foreground">{review.adminNote}</p>
                </div>
              )}
            </div>
          )}

          {error && (
            <div className="flex items-start gap-2 rounded-sm border border-destructive/50 bg-destructive/10 px-3 py-2">
              <AlertTriangle className="w-4 h-4 text-destructive shrink-0 mt-0.5" />
              <p className="text-sm text-destructive">{error}</p>
            </div>
          )}

          {/* ── Stage-specific actions ── */}
          <div className="pt-2 border-t border-border space-y-3">
            {RejectArmed}
            {RejectConfirm}
            {/* Triage-step decisions: provisional approve / reject. */}
            {!isResolved && step === "triage" && stage === "triage" && (
              <div className="flex flex-wrap gap-3">
                <Button onClick={onProvisionalApprove} isLoading={loading} disabled={loading || wordingDirty}
                  className="bg-green-600 hover:bg-green-700 text-white gap-2" data-shortcut="a">
                  <CheckCircle2 className="w-4 h-4" /> Provisional Approve — Start Prep <Kbd k="a" />
                </Button>
                <Button variant="outline" onClick={onReject} isLoading={loading}
                  className="border-destructive text-destructive hover:bg-destructive/10 gap-2">
                  <XCircle className="w-4 h-4" /> Reject <Kbd k="1–4" />
                </Button>
                <Button variant="outline" onClick={onClose} disabled={loading}>Cancel</Button>
              </div>
            )}

            {/* A later step reachable from Triage: a "next" affordance. */}
            {!isResolved && step === "triage" && isPreparing && (
              <div className="flex flex-wrap gap-3">
                <Button onClick={() => setStep("reading")} disabled={loading}
                  className="bg-primary hover:bg-primary/90 text-primary-foreground gap-2" data-testid="continue-reading">
                  Continue to Analysis <ChevronRight className="w-4 h-4" />
                </Button>
                <Button variant="outline" onClick={onReject} isLoading={loading}
                  className="border-destructive text-destructive hover:bg-destructive/10 gap-2">
                  <XCircle className="w-4 h-4" /> Reject <Kbd k="1–4" />
                </Button>
                <Button variant="outline" onClick={onClose} disabled={loading}>Cancel</Button>
              </div>
            )}

            {/* Reading: on the first pass approving the note is in the step body;
                past it, Continue goes forward whatever a re-run is doing. */}
            {!isResolved && step === "reading" && isPreparing && (
              <div className="space-y-3">
                {DecisionInputs}
                <div className="flex flex-wrap gap-3">
                  <Button variant="outline" onClick={() => setStep("triage")} disabled={loading} className="gap-2"
                    data-testid="back-to-triage">
                    <ChevronLeft className="w-4 h-4" /> Back to Triage
                  </Button>
                  {!isReading && (
                    <Button onClick={() => setStep("concept")} disabled={loading}
                      className="bg-primary hover:bg-primary/90 text-primary-foreground gap-2" data-testid="continue-gags">
                      Continue to Gags and renders <ChevronRight className="w-4 h-4" />
                    </Button>
                  )}
                  <Button variant="outline" onClick={onReject} isLoading={loading}
                    className="border-destructive text-destructive hover:bg-destructive/10 gap-2">
                    <XCircle className="w-4 h-4" /> Reject <Kbd k="1–4" />
                  </Button>
                  <Button variant="outline" onClick={onClose} disabled={loading}>Cancel</Button>
                </div>
              </div>
            )}

            {/* Gags and renders: continue to Approved Renders once renders are being tested, or reject. */}
            {!isResolved && step === "concept" && (isConceptReview || isProductionReview) && (
              <div className="space-y-3">
                {DecisionInputs}
                <div className="flex flex-wrap gap-3">
                  <Button variant="outline" onClick={() => setStep("reading")} disabled={loading} className="gap-2"
                    data-testid="back-to-reading">
                    <ChevronLeft className="w-4 h-4" /> Back to Analysis
                  </Button>
                  {isProductionReview && (
                    <Button onClick={() => setStep("render")} disabled={loading || gagsUnsaved}
                      title={gagsUnsaved ? `Save or undo your edits to ${unsavedGagsWords} first` : undefined}
                      className="bg-primary hover:bg-primary/90 text-primary-foreground gap-2" data-testid="continue-approved-renders">
                      Continue to Approved Renders <ChevronRight className="w-4 h-4" />
                    </Button>
                  )}
                  <Button variant="outline" onClick={onReject} isLoading={loading}
                    className="border-destructive text-destructive hover:bg-destructive/10 gap-2">
                    <XCircle className="w-4 h-4" /> Reject <Kbd k="1–4" />
                  </Button>
                  <Button variant="outline" onClick={onClose} disabled={loading}>Cancel</Button>
                </div>
                {isProductionReview && gagsUnsaved && (
                  <p className="text-xs text-amber-600 dark:text-amber-400 flex items-center gap-1.5" data-testid="workbench-unsaved">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    Save or undo your edits to {unsavedGagsWords} first: Approved Renders and publishing use what is saved.
                  </p>
                )}
                {isConceptReview && (
                  <p className="text-xs text-muted-foreground" data-testid="workbench-first-draw">
                    The first "Save and draw" starts testing renders for this fact; until then nothing is drawn.
                  </p>
                )}
              </div>
            )}

            {/* Approved Renders: approve for production. */}
            {!isResolved && step === "render" && isProductionReview && (
              <div className="space-y-3">
                {DecisionInputs}
                <div className="flex flex-wrap gap-3">
                  <Button variant="outline" onClick={() => setStep("concept")} disabled={loading}
                    className="gap-2" data-testid="back-to-workbench">
                    <ChevronLeft className="w-4 h-4" /> Back to Gags and renders
                  </Button>
                  <Button onClick={() => void onApproveProduction()} isLoading={loading} disabled={!canApproveProduction || loading}
                    title={canApproveProduction ? undefined : "Approve is disabled — see the note below"}
                    className="bg-green-600 hover:bg-green-700 text-white gap-2 disabled:opacity-50"
                    data-testid="approve-for-production" data-shortcut="p">
                    <Rocket className="w-4 h-4" /> Approve for Production <Kbd k="p" />
                  </Button>
                  <Button variant="outline" onClick={onReject} isLoading={loading}
                    className="border-destructive text-destructive hover:bg-destructive/10 gap-2">
                    <XCircle className="w-4 h-4" /> Reject <Kbd k="1–4" />
                  </Button>
                  <Button variant="outline" onClick={onClose} disabled={loading}>Cancel</Button>
                </div>
                {!canApproveProduction && (
                  <p className="text-xs text-amber-600 dark:text-amber-400 flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    {!draftReady.ok
                      ? `Approve is locked: ${draftReady.reason ?? "every visual gag needs its male render approved."}`
                      : "Approve is locked until there's at least one hashtag. Add a tag under Final hashtags (above) — clearing them all is usually a mistake."}
                  </p>
                )}
              </div>
            )}

            {isResolved && (
              <div className="flex gap-3">
                {review.approvedFactId && (
                  <a href={`/facts/${review.approvedFactId}`} target="_blank" rel="noreferrer">
                    <Button variant="outline" className="gap-2"><ExternalLink className="w-4 h-4" /> View Live Fact</Button>
                  </a>
                )}
                <Button variant="outline" onClick={onClose}>Close</Button>
              </div>
            )}
          </div>
        </Scroller>
      </FocusedDialog>
    </div>
  );
}

function FactReviewsPanel() {
  const [statusFilter, setStatusFilter] = useState<"pending" | "approved" | "rejected" | "all">("pending");
  const [page, setPage] = useState(1);
  // `searchInput` is what's typed; `search` is what the list is filtered by,
  // applied after a short pause so each keystroke isn't a request.
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [selectedReview, setSelectedReview] = useState<Review | null>(null);
  const [actionMsg, setActionMsg] = useState("");
  // Decisions that failed after their window was gone (#1564). Kept until
  // dismissed: a later reload of the list must not hide one.
  const [lostFailures, setLostFailures] = useState<Array<LostFailure & { key: number }>>([]);
  const lostKey = useRef(0);
  const onLostFailure = useCallback((f: LostFailure) => {
    lostKey.current += 1;
    const key = lostKey.current;
    setLostFailures((cur) => [...cur, { ...f, key }]);
  }, []);
  // A stage named in the address (the dashboard's pipeline links, launch
  // Phase 13, increment 1) narrows the pending queue to that stage.
  const [stageFilter, setStageFilter] = useState<ModerationStageFilter | null>(() => stageFromSearch(typeof window !== "undefined" ? window.location.search : ""));
  const [batchView, setBatchView] = useState<ModerationBatchView | null>(() => batchViewFromSearch(typeof window !== "undefined" ? window.location.search : ""));
  const { data, loading, error, load } = useReviews(statusFilter, page, search, statusFilter === "pending" ? stageFilter : null);

  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === search) return;
    const h = setTimeout(() => {
      setSearch(trimmed);
      setPage(1);
      setInitialized(false);
    }, 300);
    return () => clearTimeout(h);
  }, [searchInput, search]);

  // (Re)load the list when a filter change clears `initialized`. In an effect,
  // not during render: a render React throws away and redoes would otherwise
  // start a request whose answer lands on a component that never mounted
  // (#1591; the routeLoadSmoke moderation check catches React's warning).
  const [initialized, setInitialized] = useState(false);
  useEffect(() => {
    if (initialized) return;
    setInitialized(true);
    void load();
  }, [initialized, load]);

  // Live list refresh (rule 8, aggregate altitude): while any row is still
  // "working" — prep running, visual ideas generating, or test renders in flight
  // (incl. a just-forced batch not yet materialized) — poll the page so its stage
  // + per-item status advance without a manual refresh. `deriveModerationQueueState`
  // owns the "is this row spinning?" decision (shared with the row chip).
  const anyActive = !!data?.reviews.some(
    (r) => deriveModerationQueueState({
      status: r.status,
      workflowStage: r.workflowStage,
      readingStatus: r.readingStatus ?? null,
      visualConceptStatus: r.stagingFact?.visualConceptStatus ?? null,
      renderReviewState: r.renderReviewState ?? null,
    }).spinner,
  );
  useEffect(() => {
    // A batch view replaces the list: nothing to keep fresh behind it.
    if (!anyActive || batchView) return;
    const h = setInterval(() => { void load(); }, 2500);
    return () => clearInterval(h);
  }, [anyActive, batchView, load]);

  const handleFilterChange = (f: typeof statusFilter) => {
    setStatusFilter(f);
    setPage(1);
    setInitialized(false);
  };

  const reloadList = useCallback(() => {
    setActionMsg("");
    setInitialized(false);
    void load();
  }, [load]);

  // j / k step through the facts on this page (opening the first or last
  // when none is open); ? shows the shortcut sheet. The review window takes
  // the other keys.
  const [sheetOpen, setSheetOpen] = useState(false);
  useShortcutKeys((key) => {
    if (key === "?") { setSheetOpen((o) => !o); return true; }
    if (key === "Escape" && sheetOpen) { setSheetOpen(false); return true; }
    // While the sheet covers the queue, only ? and Esc do anything.
    if (sheetOpen || (key !== "j" && key !== "k")) return false;
    const list = data?.reviews ?? [];
    if (list.length === 0) return false;
    // Consumed even at an end of the page, where it moves nothing.
    const target = stepFrom(list, selectedReview?.id ?? null, key === "k" ? "next" : "previous");
    if (target) setSelectedReview(target);
    return true;
  }, !batchView);

  // The review window's Previous / Next buttons: the same step as k / j.
  const previousReview = selectedReview ? stepFrom(data?.reviews ?? [], selectedReview.id, "previous") : null;
  const nextReview = selectedReview ? stepFrom(data?.reviews ?? [], selectedReview.id, "next") : null;

  const preppingCount = data?.reviews.filter((r) => r.workflowStage === "reading" && r.readingStatus === "pending").length ?? 0;

  const totalPages = data ? Math.ceil(data.total / data.limit) : 1;

  const FILTERS: { label: string; value: typeof statusFilter }[] = [
    { label: "Pending", value: "pending" },
    { label: "Approved", value: "approved" },
    { label: "Rejected", value: "rejected" },
    { label: "All", value: "all" },
  ];

  const ViewSwitch = (
    <div className="flex items-center gap-2 flex-wrap" data-testid="moderation-views">
      {([[null, "Queue"], ["renders", "Renders to review"], ["publish", "Ready to publish"]] as Array<[ModerationBatchView | null, string]>).map(([v, label]) => (
        <button key={label} onClick={() => { setBatchView(v); if (v == null) { setInitialized(false); } }} data-testid={`moderation-view-${v ?? "queue"}`}
          className={`px-3 py-1 text-xs font-semibold rounded-sm border transition-colors ${
            batchView === v ? "bg-foreground text-background border-foreground" : "bg-card text-muted-foreground border-border hover:text-foreground"
          }`}>
          {label}
        </button>
      ))}
    </div>
  );

  if (batchView) {
    return (
      <div className="space-y-4">
        {ViewSwitch}
        {batchView === "renders" ? <RendersToReview /> : <ReadyToPublish />}
      </div>
    );
  }

  return (
    <div className="space-y-4" data-keyboard-review="">
      {ViewSwitch}
      <div className="relative">
        <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
        <input
          type="search"
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          placeholder="Search reviews by fact text or review number…"
          aria-label="Search reviews"
          data-testid="moderation-search"
          className="w-full pl-9 pr-3 py-2 bg-card border border-border rounded-sm text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary"
        />
      </div>

      <div className="flex items-center gap-2 flex-wrap">
        {FILTERS.map((f) => (
          <button key={f.value} onClick={() => handleFilterChange(f.value)}
            className={`px-4 py-1.5 text-sm font-medium rounded-sm border transition-colors ${
              statusFilter === f.value
                ? "bg-primary text-primary-foreground border-primary"
                : "bg-card text-muted-foreground border-border hover:text-foreground"
            }`}>
            {f.label}
          </button>
        ))}
        <button type="button" onClick={() => setSheetOpen(true)} className="ml-auto text-xs text-muted-foreground hover:text-foreground" data-testid="shortcut-sheet-open">
          Keyboard shortcuts <Kbd k="?" />
        </button>
        <button onClick={reloadList}
          className="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1"
          disabled={loading}>
          {loading ? <Loader2 className="w-3 h-3 animate-spin" /> : null}
          Refresh
        </button>
      </div>

      {stageFilter && statusFilter === "pending" && (
        <div className="p-2 rounded-sm text-sm bg-muted flex items-center gap-2" data-testid="moderation-stage-filter">
          Showing facts at {STAGE_FILTER_LABELS[stageFilter]} only.
          <button className="underline text-xs" onClick={() => { setStageFilter(null); setPage(1); setInitialized(false); }}>Show every stage</button>
        </div>
      )}

      {preppingCount > 0 && (
        <div className="p-3 rounded-sm text-sm bg-blue-500/10 text-blue-600 dark:text-blue-400 flex items-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin shrink-0" />
          {preppingCount} {preppingCount === 1 ? "fact is" : "facts are"} being read — updating live.
        </div>
      )}

      {actionMsg && (
        <div className="p-3 rounded-sm text-sm bg-green-500/10 text-green-600">
          {actionMsg}
        </div>
      )}

      {lostFailures.map((f) => {
        const row = data?.reviews.find((r) => r.id === f.reviewId);
        return (
          <div key={f.key} role="alert" data-testid="lost-failure"
            className="p-3 rounded-sm text-sm bg-destructive/10 text-destructive flex items-start gap-3">
            <div className="flex-1">
              <strong>{f.action} didn't save for Review #{f.reviewId}</strong>{" "}
              ("{f.text.length > 60 ? `${f.text.slice(0, 60)}…` : f.text}"): {f.message}
            </div>
            {row && (
              <button className="underline text-xs shrink-0" onClick={() => setSelectedReview(row)}>Open it</button>
            )}
            <button className="underline text-xs shrink-0"
              onClick={() => setLostFailures((cur) => cur.filter((x) => x.key !== f.key))}>Dismiss</button>
          </div>
        );
      })}

      {error && <div className="p-3 bg-destructive/10 text-destructive text-sm rounded-sm">{error}</div>}

      {loading && !data && (
        <div className="flex justify-center py-16">
          <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
        </div>
      )}

      {data && data.reviews.length === 0 && (
        <div className="text-center py-16 text-muted-foreground">
          <ClipboardList className="w-12 h-12 mx-auto mb-3 opacity-30" />
          <p>
            No {statusFilter === "all" ? "" : statusFilter} reviews found
            {search ? <> matching &ldquo;{search}&rdquo;</> : null}.
          </p>
        </div>
      )}

      {data && data.reviews.length > 0 && (
        <div className="space-y-3">
          {data.reviews.map((r) => {
            // Shared queue-state derivation (§8 label table) — one place decides
            // the row's headline label + spinner (also used for the poll trigger).
            const qs = deriveModerationQueueState({
              status: r.status,
              workflowStage: r.workflowStage,
              readingStatus: r.readingStatus ?? null,
              visualConceptStatus: r.stagingFact?.visualConceptStatus ?? null,
              renderReviewState: r.renderReviewState ?? null,
            });
            const qsTone =
              qs.tone === "working" ? "text-blue-600 dark:text-blue-400"
              : qs.tone === "ready" ? "text-green-600 dark:text-green-400"
              : qs.tone === "attention" ? "text-amber-600 dark:text-amber-400"
              : "text-muted-foreground";
            return (
            <div key={r.id}
              className="bg-card border border-border rounded-sm p-4 hover:border-primary/40 cursor-pointer transition-colors"
              onClick={() => setSelectedReview(r)}>
              <div className="flex items-start justify-between gap-4">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-3 mb-2 flex-wrap">
                    <StageBadge stage={r.workflowStage} />
                    <ReasonBadge reason={r.reason} />
                    {r.duplicate?.state === "duplicate" && (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-primary" data-testid="queue-duplicate-label" title={verdictLabel(r.duplicate)}>
                        Possible duplicate
                      </span>
                    )}
                    {r.status === "pending" && (
                      <span className={`inline-flex items-center gap-1.5 text-xs font-semibold ${qsTone}`} data-testid="queue-state-label">
                        {qs.spinner && <Loader2 className="w-3 h-3 animate-spin" />}
                        {qs.label}
                      </span>
                    )}
                    <span className="text-xs text-muted-foreground">
                      Review #{r.id} ·{" "}
                      by {r.submitter?.displayName ?? r.submitter?.email ?? "unknown"} · {new Date(r.createdAt).toLocaleDateString()}
                    </span>
                  </div>
                  <p className="text-sm text-foreground italic line-clamp-2">"{r.submittedText}"</p>
                  {r.duplicate?.state === "duplicate" && (r.duplicate.fact ?? r.duplicate.review) && (
                    <p className="text-xs text-muted-foreground mt-1 truncate" data-testid="queue-duplicate-match">
                      vs. "{(r.duplicate.fact ?? r.duplicate.review)!.text}"
                    </p>
                  )}
                  {/* Per-row live prep status (rule 8: per-item, in place). */}
                  {r.stagingFact && (r.workflowStage === "reading" || r.workflowStage === "gags" || r.workflowStage === "test_renders") && (
                    <div className="flex flex-wrap gap-2 mt-2">
                      {r.workflowStage === "reading" && (
                        <PrepStepPill icon={Wand2} label="Analysis" status={r.readingStatus ?? null} attentionWhenNull />
                      )}
                      {/* Gags: Gag ideas are the required gate. A null status
                          reads as "not generated", never a spinner. */}
                      {r.workflowStage === "gags" && (
                        <PrepStepPill icon={Wand2} label="Gag ideas" status={r.stagingFact.visualConceptStatus} attentionWhenNull />
                      )}
                      {/* Test Renders: renders in flight (re-run, or the forced batch). */}
                      {r.workflowStage === "test_renders" && r.rendersRunning && (
                        <PrepStepPill icon={Wand2} label="Test renders" status="pending" />
                      )}
                    </div>
                  )}
                </div>
                <button
                  className="shrink-0 text-xs text-primary hover:underline whitespace-nowrap"
                  onClick={(e) => { e.stopPropagation(); setSelectedReview(r); }}>
                  {r.status === "pending" ? "Review →" : "Details →"}
                </button>
              </div>
            </div>
            );
          })}
        </div>
      )}

      {data && totalPages > 1 && (
        <div className="flex items-center justify-between pt-4">
          <span className="text-sm text-muted-foreground">
            Page {data.page} of {totalPages} · {data.total} total
          </span>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={page <= 1}
              onClick={() => { setPage(p => p - 1); setInitialized(false); }}>
              <ChevronLeft className="w-4 h-4" />
            </Button>
            <Button size="sm" variant="outline" disabled={page >= totalPages}
              onClick={() => { setPage(p => p + 1); setInitialized(false); }}>
              <ChevronRight className="w-4 h-4" />
            </Button>
          </div>
        </div>
      )}

      {sheetOpen && <ShortcutSheet onClose={() => setSheetOpen(false)} />}

      {selectedReview && (
        <ReviewModal
          key={selectedReview.id}
          review={selectedReview}
          // Closes only the review that asked: a decision still saving when
          // j / k (or a click) opened the next one must not close that one.
          onClose={() => { const closing = selectedReview.id; setSelectedReview((cur) => (cur?.id === closing ? null : cur)); }}
          onActionDone={reloadList}
          onRendersEnqueued={() => void load()}
          onPrevious={previousReview ? () => setSelectedReview(previousReview) : undefined}
          onNext={nextReview ? () => setSelectedReview(nextReview) : undefined}
          onLostFailure={onLostFailure}
          keysSuspended={sheetOpen}
        />
      )}
    </div>
  );
}

// ─── Comment Reviews (was "Comments") ────────────────────────────────────────

interface CommentAuthor {
  authorId: string | null;
  authorFirstName: string | null;
  authorLastName: string | null;
  authorDisplayName: string | null;
  authorEmail: string | null;
}

interface PendingComment extends CommentAuthor {
  id: number;
  factId: number;
  text: string;
  createdAt: string;
  /** Why it waits (launch Phase 9): a new member's, held by the AI screen, or the screen was unavailable. */
  holdReason: CommentHoldReason | null;
  /** The AI screen's suggestion and its reason; it never moves a comment by itself. */
  aiSuggestion: "publish" | "hold" | null;
  aiReason: string | null;
}

const HOLD_REASON_LABEL: Record<NonNullable<CommentHoldReason>, string> = {
  new_member: "New member (one of their first few)",
  screen_held: "Held by the AI screen",
  screen_unavailable: "AI screen was unavailable",
};

/** The AI's suggested verdict, or that it has none (plan: "AI unavailable"). */
function AiSuggestion({ c }: { c: PendingComment }) {
  if (!c.aiSuggestion) {
    return <p className="text-xs text-muted-foreground mt-1.5">AI suggestion: unavailable</p>;
  }
  const publish = c.aiSuggestion === "publish";
  return (
    <p className={`text-xs mt-1.5 font-medium ${publish ? "text-green-600" : "text-orange-600"}`}>
      AI suggests {publish ? "approving" : "rejecting"}{c.aiReason ? `: ${c.aiReason}` : ""}
    </p>
  );
}

interface RejectModalState {
  commentId: number;
  note: string;
}

function AuthorInfo({ comment }: { comment: CommentAuthor }) {
  const name = [comment.authorFirstName, comment.authorLastName].filter(Boolean).join(" ");
  const displayName = comment.authorDisplayName;
  const email = comment.authorEmail;

  if (!comment.authorId) {
    return <span className="text-xs text-muted-foreground italic">Anonymous</span>;
  }

  return (
    <div className="flex items-start gap-1.5 mt-2">
      <User className="w-3.5 h-3.5 text-muted-foreground mt-0.5 shrink-0" />
      <div className="text-xs text-muted-foreground space-y-0.5">
        {(displayName || name) && (
          <div>
            <span className="font-medium text-foreground">{displayName ?? name}</span>
            {displayName && name && displayName !== name && <span className="text-muted-foreground"> ({name})</span>}
          </div>
        )}
        {email && <div>{email}</div>}
        {!name && !displayName && !email && (
          <span className="italic">ID: {comment.authorId}</span>
        )}
      </div>
    </div>
  );
}

function CommentReviewsPanel() {
  const [pending, setPending] = useState<PendingComment[]>([]);
  const [trustThreshold, setTrustThreshold] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [rejectModal, setRejectModal] = useState<RejectModalState | null>(null);

  const loadPending = useCallback(() => {
    setLoading(true);
    setError(null);
    fetch("/api/admin/comments/pending", { credentials: "include" })
      .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json() as Promise<{ comments: PendingComment[]; trustThreshold: number }>; })
      .then((d) => { setPending(d.comments); setTrustThreshold(d.trustThreshold); })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "Failed to load"))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { loadPending(); }, [loadPending]);
  // Approving or deleting removes the comment with the focused button: the panel then takes focus (Issue #1618).
  const acted = useRef(false);
  const root = useRef<HTMLDivElement>(null);
  useFocusWhenLost(root, acted.current ? pending : null);

  const approve = async (id: number) => {
    const r = await fetch(`/api/admin/comments/${id}/approve`, { method: "POST", credentials: "include" });
    if (r.ok) {
      acted.current = true;
      setPending((p) => p.filter((c) => c.id !== id));
    } else {
      alert(`Failed to approve (${r.status})`);
    }
  };

  const confirmReject = async () => {
    if (!rejectModal) return;
    const { commentId, note } = rejectModal;
    const r = await fetch(`/api/admin/comments/${commentId}/reject`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ note: note.trim() || undefined }),
    });
    if (r.ok) {
      setPending((p) => p.filter((c) => c.id !== commentId));
      setRejectModal(null);
    } else {
      alert(`Failed to reject (${r.status})`);
    }
  };

  const deleteComment = async (id: number) => {
    if (!window.confirm("Permanently delete this comment? This can't be undone.")) return;
    const r = await fetch(`/api/admin/comments/${id}`, { method: "DELETE", credentials: "include" });
    if (r.ok) {
      acted.current = true;
      setPending((p) => p.filter((c) => c.id !== id));
    } else {
      alert(`Failed to delete (${r.status})`);
    }
  };


  return (
    <div ref={root} className="space-y-6" data-testid="comment-reviews">
      {rejectModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
          <FocusedDialog aria-label="Reject comment" onEscape={() => setRejectModal(null)} className="bg-card border border-border rounded-sm p-6 w-full max-w-md space-y-4 shadow-xl">
            <h2 className="text-base font-semibold text-foreground">Reject Comment</h2>
            <p className="text-sm text-muted-foreground">
              Optionally provide a reason for rejection. This will be included in the submitter's activity feed.
            </p>
            <textarea
              className="w-full border border-border rounded-sm bg-background text-foreground text-sm px-3 py-2 resize-none focus:outline-none focus:ring-1 focus:ring-primary"
              rows={3}
              placeholder="Reason for rejection (optional)"
              value={rejectModal.note}
              onChange={(e) => setRejectModal((m) => m ? { ...m, note: e.target.value } : m)}
            />
            <div className="flex gap-2 justify-end">
              <button onClick={() => setRejectModal(null)}
                className="px-4 py-2 text-sm font-medium bg-muted text-muted-foreground border border-border rounded-sm hover:bg-muted/80 transition-colors">
                Cancel
              </button>
              <button onClick={confirmReject}
                className="px-4 py-2 text-sm font-medium bg-destructive/10 text-destructive border border-destructive/30 rounded-sm hover:bg-destructive/20 transition-colors">
                Confirm Reject
              </button>
            </div>
          </FocusedDialog>
        </div>
      )}

      <div className="flex items-center gap-2 border-b border-border pb-2.5">
        <Clock className="w-3.5 h-3.5 text-muted-foreground" />
        <span className="text-sm font-medium text-foreground">Waiting for review</span>
        {pending.length > 0 && (
          <span className="bg-destructive text-destructive-foreground text-[10px] font-bold px-1.5 py-0.5 rounded-full leading-none">
            {pending.length}
          </span>
        )}
      </div>

      <p className="text-sm text-muted-foreground">
        A new member's first {trustThreshold ?? "few"} comments wait here, and so does any later comment the AI screen held or could not check.
        Everything else posts at once. Each approval counts toward the member's {trustThreshold ?? "first few"}.
      </p>

      {loading && <div className="text-muted-foreground text-sm"><BusyLabel>Loading…</BusyLabel></div>}
      {error && <div className="text-destructive text-sm">Error: {error}</div>}

      {!loading && !error && pending.length === 0 && (
        <div className="text-center py-16 text-muted-foreground">
          <MessageSquare className="w-12 h-12 mx-auto mb-4 opacity-30" />
          <p className="text-lg font-medium">No comments waiting</p>
          <p className="text-sm mt-1">All caught up.</p>
        </div>
      )}

      {!loading && !error && pending.length > 0 && (
        <div className="space-y-4">
          {pending.map((c) => (
            <div key={c.id} className="bg-card border border-border rounded-sm p-5 space-y-3">
              <div className="flex items-start justify-between gap-4">
                <div className="flex-1 min-w-0">
                  <p className="text-foreground">{c.text}</p>
                  {c.holdReason && (
                    <p className="text-xs text-muted-foreground mt-1.5">Waiting because: {HOLD_REASON_LABEL[c.holdReason]}</p>
                  )}
                  <AiSuggestion c={c} />
                  <div className="flex items-center gap-3 mt-2 text-xs text-muted-foreground">
                    <span>{new Date(c.createdAt).toLocaleString()}</span>
                    <span>·</span>
                    <Link href={`/facts/${c.factId}`} className="flex items-center gap-1 hover:text-primary transition-colors">
                      <ExternalLink className="w-3 h-3" />
                      Fact #{c.factId}
                    </Link>
                  </div>
                  <AuthorInfo comment={c} />
                </div>
                <div className="flex gap-2 shrink-0">
                  <button onClick={() => approve(c.id)}
                    className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-green-500/10 text-green-600 border border-green-500/30 rounded-sm hover:bg-green-500/20 transition-colors">
                    <CheckCircle className="w-3.5 h-3.5" /> Approve
                  </button>
                  <button onClick={() => setRejectModal({ commentId: c.id, note: "" })}
                    className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-destructive/10 text-destructive border border-destructive/30 rounded-sm hover:bg-destructive/20 transition-colors">
                    <XCircle className="w-3.5 h-3.5" /> Reject
                  </button>
                  <button onClick={() => deleteComment(c.id)}
                    className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-muted text-muted-foreground border border-border rounded-sm hover:bg-destructive/10 hover:text-destructive hover:border-destructive/30 transition-colors"
                    title="Permanently delete">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── Main Moderation Page ─────────────────────────────────────────────────────

const SECTION_TABS: { value: ModerationSection; label: string }[] = [
  { value: "facts", label: "Fact Reviews" },
  { value: "comments", label: "Comment Reviews" },
];

export default function AdminModeration() {
  const [section, setSection] = useState<ModerationSection>(() => sectionFromSearch(typeof window === "undefined" ? "" : window.location.search));

  return (
    <AdminLayout title="Moderation">
      <div className="space-y-6">
        {/* Section toggle */}
        <div role="tablist" aria-label="Moderation" onKeyDown={rovingKeys} className="flex gap-1 p-1 bg-muted rounded-lg w-fit">
          {SECTION_TABS.map((t) => (
            <button
              key={t.value}
              type="button"
              role="tab"
              aria-selected={section === t.value}
              tabIndex={rovingTabIndex(section === t.value)}
              data-testid={`moderation-section-${t.value}`}
              onClick={() => setSection(t.value)}
              className={`px-5 py-2 text-sm font-semibold rounded-md transition-colors ${
                section === t.value
                  ? "bg-card text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {section === "facts" && <FactReviewsPanel />}
        {section === "comments" && <CommentReviewsPanel />}
      </div>
    </AdminLayout>
  );
}
