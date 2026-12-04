/**
 * The AI's triage suggestion on the Triage step (launch Phase 13, increment 3;
 * Q7: 1 — it suggests, David decides). Shows the suggested verdict with its
 * reason, or why there is none: being written, waiting for paid AI to resume,
 * failed, or a submission from before suggestions. It acts on nothing.
 */
import { useEffect, useState } from "react";
import { Loader2, Sparkles } from "lucide-react";
import { REJECTION_REASON_LABELS } from "@workspace/api-zod";

export interface TriageSuggestionView {
  status: "none" | "pending" | "ok" | "unavailable";
  suggestion: "accept" | "duplicate" | "spam" | "offensive" | "lame" | null;
  reason: string | null;
  model: string | null;
  at: string | null;
  note: string | null;
  /** The duplicate check's verdict when the suggestion disagrees with it (the plan: never silently). */
  differsFromDuplicateCheck?: "duplicate" | "distinct" | null;
}

const label = (s: NonNullable<TriageSuggestionView["suggestion"]>) =>
  s === "accept" ? "Accept" : `Reject: ${REJECTION_REASON_LABELS[s].toLowerCase()}`;

export function TriageSuggestionCard({ view, wordingDirty = false }: { view: TriageSuggestionView | null | undefined; wordingDirty?: boolean }) {
  const shell = "rounded-sm border border-border bg-muted/30 px-3 py-2 text-sm";
  if (wordingDirty) {
    return <p className={`${shell} text-muted-foreground`} data-testid="triage-suggestion" data-status="stale">AI suggestion: wording changed — a new suggestion comes once you save it.</p>;
  }
  if (!view || view.status === "none") {
    return <p className={`${shell} text-muted-foreground`} data-testid="triage-suggestion" data-status="none">{view?.note ?? "No suggestion."}</p>;
  }
  if (view.status === "pending" && view.note) {
    // Waiting on something else (paid AI paused): unavailable for now, still watched.
    return <p className={`${shell} text-muted-foreground`} data-testid="triage-suggestion" data-status="pending" data-waiting="true">Suggestion unavailable: {view.note}</p>;
  }
  if (view.status === "pending") {
    return <p className={`${shell} text-muted-foreground flex items-center gap-1.5`} data-testid="triage-suggestion" data-status="pending"><Loader2 className="w-3.5 h-3.5 animate-spin" /> AI suggestion being written…</p>;
  }
  if (view.status === "unavailable" || !view.suggestion) {
    return <p className={`${shell} text-muted-foreground`} data-testid="triage-suggestion" data-status="unavailable">Suggestion unavailable: {view.note ?? "no reason was given."}</p>;
  }
  return (
    <div className={shell} data-testid="triage-suggestion" data-status="ok" data-suggestion={view.suggestion} data-disagrees={view.differsFromDuplicateCheck ?? undefined}>
      <p className="font-semibold text-foreground flex items-center gap-1.5">
        <Sparkles className="w-3.5 h-3.5 text-primary" /> AI suggests: {label(view.suggestion)}
      </p>
      {view.differsFromDuplicateCheck && (
        <p className="text-xs font-medium text-amber-700 dark:text-amber-400 mt-0.5" data-testid="triage-suggestion-disagrees">
          This disagrees with the duplicate check, which says {view.differsFromDuplicateCheck === "distinct" ? "it is not a duplicate" : "it is a duplicate"}.
        </p>
      )}
      {view.reason && <p className="text-xs text-muted-foreground mt-0.5">{view.reason}</p>}
      <p className="text-[10px] text-muted-foreground mt-0.5">A suggestion only. You decide.</p>
    </div>
  );
}

/**
 * How often the AI's triage suggestion matched David's own decision, so the
 * suggestion earns trust from a record rather than a claim. Shown on the
 * queue header; nothing when no suggested fact has been decided yet.
 */
export function SuggestionAgreement({ refreshKey }: { refreshKey?: unknown }) {
  const [counts, setCounts] = useState<{ decided: number; matched: number } | null>(null);
  useEffect(() => {
    let live = true;
    fetch("/api/admin/reviews/suggestion-agreement", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => { if (live && j) setCounts(j); })
      .catch(() => {});
    return () => { live = false; };
  }, [refreshKey]);
  if (!counts || counts.decided === 0) return null;
  return (
    <span className="text-xs text-muted-foreground" data-testid="suggestion-agreement">
      AI suggestion matched your call on {counts.matched} of {counts.decided} decided facts
    </span>
  );
}
