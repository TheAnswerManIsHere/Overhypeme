/**
 * The Reading step of moderation (plan docs/plans/PLAN_FACT_LIFECYCLE_REBUILD.md,
 * 1B; Issue #1018, increment 1.2c-ii): how the fact was read. The reading's
 * draft humor note, editable, which the moderator approves to open Gags; and
 * beneath it, read-only, the reference research it was written from.
 *
 * States (async-ui-status.md: the step that waits for background work shows it):
 *   no run    → a review the stage cutover moved here: "Analyze the fact".
 *   pending   → "Analyzing the fact…", live (the parent polls).
 *   failed    → why, and "Try again".
 *   ok        → the note editor, Approve, the research, "Run the analysis again".
 *
 * Past the first pass (the review is at gags or test_renders; Issue #1764) the
 * step is reopened from the wizard: the approved note, read-only, stays on top
 * in every state; the latest run shows beneath it in the states above; a
 * finished run that is not the approved note's source offers its draft with
 * "Use this note", which changes nothing until pressed. While a newer run is
 * pending or failed, the last finished run's draft and research stay shown.
 */
import { useEffect, useState, type ReactNode } from "react";
import { AlertTriangle, BookOpen, CheckCircle2, ExternalLink, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { HUMOR_NOTE_MAX_CHARS, isWebUrl, type FactReadingView, type ReviewReadingView, type ReviewWorkflowStage } from "@workspace/api-zod";

export function ReadingResearch({ reading }: { reading: FactReadingView }) {
  const refs = reading.research?.references ?? [];
  return (
    <div className="space-y-3" data-testid="reading-research">
      <p className="text-xs font-bold text-muted-foreground uppercase tracking-wide flex items-center gap-1.5">
        <BookOpen className="w-3.5 h-3.5" /> Reference research
      </p>
      {refs.length === 0 ? (
        <p className="text-sm text-muted-foreground" data-testid="reading-no-references">
          No references found: the fact stands on its own words.
        </p>
      ) : (
        <ul className="space-y-3">
          {refs.map((r, i) => (
            <li key={i} className="rounded-sm border border-border bg-background p-3 space-y-1.5">
              <p className="text-sm font-semibold text-foreground">"{r.phrase}"</p>
              <p className="text-sm text-foreground">{r.meaning}</p>
              {r.pictureImplication && (
                <p className="text-sm text-muted-foreground"><span className="font-semibold">In a picture:</span> {r.pictureImplication}</p>
              )}
              {r.sources.length > 0 && (
                <ul className="flex flex-wrap gap-x-3 gap-y-1">
                  {r.sources.map((s, j) => (
                    <li key={j}>
                      {/* A reading stored before the schema dropped non-web links is
                          still shown, as plain text, never as a link. */}
                      {isWebUrl(s.url) ? (
                        <a href={s.url} target="_blank" rel="noreferrer noopener" className="text-xs text-primary underline inline-flex items-center gap-1">
                          {s.title || s.url} <ExternalLink className="w-3 h-3" />
                        </a>
                      ) : (
                        <span className="text-xs text-muted-foreground" data-testid="reading-source-unlinked">{s.title || s.url}</span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The note editor both passes share: the draft, editable, and one button that submits it. */
function NoteEditor({
  id, label, hint, text, onText, busy, disabled, error, submitLabel, onSubmit, testIds,
}: {
  id: string;
  label: string;
  hint: string;
  text: string;
  onText: (t: string) => void;
  busy: boolean;
  disabled?: boolean;
  error: string;
  submitLabel: string;
  onSubmit: () => void;
  testIds: { box?: string; input: string; submit: string; error: string };
}) {
  const empty = text.trim().length === 0;
  return (
    <div className="rounded-sm border-2 border-border bg-card p-4 space-y-2" data-testid={testIds.box}>
      <label htmlFor={id} className="block text-xs font-bold text-muted-foreground uppercase tracking-wide">{label}</label>
      <p className="text-xs text-muted-foreground">{hint}</p>
      <textarea
        id={id}
        value={text}
        onChange={(e) => onText(e.target.value)}
        rows={4}
        maxLength={HUMOR_NOTE_MAX_CHARS}
        disabled={disabled || busy}
        className="w-full px-3 py-2 bg-background border border-border rounded-sm text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
        data-testid={testIds.input}
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={onSubmit} isLoading={busy} disabled={disabled || busy || empty}
          className="bg-green-600 hover:bg-green-700 text-white gap-2" data-testid={testIds.submit}>
          <CheckCircle2 className="w-4 h-4" /> {submitLabel}
        </Button>
        {empty && <span className="text-xs text-amber-600 dark:text-amber-400">The note can't be empty.</span>}
      </div>
      {error && <p className="text-sm text-destructive" data-testid={testIds.error}>{error}</p>}
    </div>
  );
}

export function ReadingStep({
  reading,
  stage = "reading",
  disabled,
  onApprove,
  onUseNote,
  onRetry,
}: {
  reading: ReviewReadingView | null | undefined;
  /**
   * The review's stored stage. At `reading` (the first pass) the note is
   * approved here; past it the step shows the approved note, and what
   * "Use this note" changes depends on the stage.
   */
  stage?: ReviewWorkflowStage;
  disabled?: boolean;
  /** Approve the note as shown; resolves to an error message, or null when it moved on. */
  onApprove: (text: string, readingId: number) => Promise<string | null>;
  /** Past the first pass: adopt a newer reading's note; an error message, or null when saved. */
  onUseNote?: (text: string, readingId: number) => Promise<string | null>;
  onRetry: () => Promise<void>;
}) {
  const latest = reading?.latest ?? null;
  const [text, setText] = useState(latest?.draftNote ?? "");
  const [seededFrom, setSeededFrom] = useState<number | null>(latest?.status === "ok" ? latest.id : null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // Seed the editor from each newly finished run, once: polling never
  // overwrites what the moderator is typing.
  useEffect(() => {
    if (latest?.status === "ok" && latest.id !== seededFrom) {
      setText(latest.draftNote ?? "");
      setSeededFrom(latest.id);
      setError("");
    }
  }, [latest?.status, latest?.id, latest?.draftNote, seededFrom]);

  const retry = async () => {
    setBusy(true); setError("");
    try { await onRetry(); } finally { setBusy(false); }
  };
  const submit = async (fn: (t: string, id: number) => Promise<string | null>, readingId: number) => {
    setBusy(true); setError("");
    try {
      const err = await fn(text.trim(), readingId);
      if (err) setError(err);
    } finally {
      setBusy(false);
    }
  };
  const onText = (t: string) => { setText(t); setError(""); };

  // The latest run while it has no draft to show: none, pending or failed.
  const stateBlock = (): ReactNode => {
    if (!latest) {
      return (
        <div className="rounded-sm border border-amber-500/40 bg-amber-500/10 p-4 space-y-3" data-testid="reading-none">
          <p className="text-sm text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4 shrink-0" /> The AI hasn't analyzed this fact yet.
          </p>
          <Button onClick={() => void retry()} isLoading={busy} disabled={disabled || busy} className="gap-2" data-testid="reading-start">
            <RefreshCw className="w-4 h-4" /> Analyze the fact
          </Button>
        </div>
      );
    }
    if (latest.status === "pending") {
      return (
        <div className="rounded-sm border border-blue-500/30 bg-blue-500/10 p-4" data-testid="reading-pending">
          <p className="text-sm text-blue-700 dark:text-blue-300 flex items-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin shrink-0" />
            Analyzing the fact: researching its references, then drafting the humor note. This updates live; you don't need to refresh.
          </p>
        </div>
      );
    }
    if (latest.status === "failed") {
      return (
        <div className="rounded-sm border border-destructive/50 bg-destructive/10 p-4 space-y-3" data-testid="reading-failed">
          <p className="text-sm text-destructive flex items-start gap-1.5">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{latest.error ?? "The analysis could not be written."}</span>
          </p>
          <Button onClick={() => void retry()} isLoading={busy} disabled={disabled || busy} className="gap-2" data-testid="reading-retry">
            <RefreshCw className="w-4 h-4" /> Try again
          </Button>
        </div>
      );
    }
    return null;
  };

  // Offered once the latest run has finished; a pending run is refused, a failed one has Try again.
  const runAgain = latest?.status === "ok" && (
    <Button variant="outline" onClick={() => void retry()} isLoading={busy} disabled={disabled || busy}
      className="gap-2" data-testid="reading-run-again">
      <RefreshCw className="w-4 h-4" /> Run the analysis again
    </Button>
  );

  // ── First pass: the review waits at Reading ──
  if (stage === "reading") {
    if (!latest || latest.status !== "ok") return stateBlock();
    return (
      <div className="space-y-4" data-testid="reading-ok">
        <NoteEditor id="reading-note" label="Humor note"
          hint="The AI's analysis of the joke, written from the research below. Correct it if it's wrong: the gag ideas are written from the note you approve."
          text={text} onText={onText} busy={busy} disabled={disabled} error={error}
          submitLabel="Approve the humor note" onSubmit={() => void submit(onApprove, latest.id)}
          testIds={{ input: "reading-note", submit: "approve-reading", error: "reading-approve-error" }} />
        <ReadingResearch reading={latest} />
        {runAgain}
      </div>
    );
  }

  // ── Past the first pass: the approved note stays on top ──
  const approved = reading?.approved ?? null;
  const lastOk = latest?.status === "ok" ? latest : (reading?.lastOk ?? null);
  const newDraft = latest?.status === "ok" && latest.id !== approved?.readingId && onUseNote ? latest : null;
  const effect = stage === "gags"
    ? "Using it saves it as the approved note and writes fresh gag ideas. Gags still exactly an earlier idea take the new ones; gags you edited are kept."
    : "Using it saves it as the approved note and writes fresh gag ideas. Your gags and their renders stay as they are.";
  return (
    <div className="space-y-4" data-testid="reading-revisit">
      <div className="rounded-sm border-2 border-green-600/40 bg-card p-4 space-y-2" data-testid="reading-approved-note">
        <p className="text-xs font-bold text-muted-foreground uppercase tracking-wide flex items-center gap-1.5">
          <CheckCircle2 className="w-3.5 h-3.5 text-green-600" /> Approved humor note
        </p>
        <p className="text-sm text-foreground whitespace-pre-wrap">{approved?.text ?? "No note is approved yet."}</p>
        <p className="text-xs text-muted-foreground">You can also edit it on Gags and renders.</p>
      </div>

      {stateBlock()}

      {newDraft && onUseNote ? (
        <NoteEditor id="reading-new-note" label="New analysis"
          hint={`The AI's new analysis of the joke. Nothing changes until you use it. ${effect}`}
          text={text} onText={onText} busy={busy} disabled={disabled} error={error}
          submitLabel="Use this note" onSubmit={() => void submit(onUseNote, newDraft.id)}
          testIds={{ box: "reading-new-draft", input: "reading-new-note", submit: "use-reading-note", error: "reading-use-error" }} />
      ) : lastOk && (
        <div className="rounded-sm border border-border bg-card p-4 space-y-1.5" data-testid="reading-original-draft">
          <p className="text-xs font-bold text-muted-foreground uppercase tracking-wide">
            {lastOk.id === approved?.readingId ? "The AI's draft from this analysis" : "The last finished analysis"}
          </p>
          <p className="text-sm text-muted-foreground whitespace-pre-wrap">{lastOk.draftNote ?? ""}</p>
        </div>
      )}

      {lastOk && <ReadingResearch reading={lastOk} />}
      {runAgain}
      {error && !newDraft && <p className="text-sm text-destructive" data-testid="reading-revisit-error">{error}</p>}
    </div>
  );
}
