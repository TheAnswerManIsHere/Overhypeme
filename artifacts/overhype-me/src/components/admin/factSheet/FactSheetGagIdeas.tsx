/**
 * @purpose The gag ideas on an approved fact's sheet: the moderation screen's ideas panel, run outside a review, whose ideas change only the fact's draft.
 * @subsystem visual-pipeline
 *
 * Plan docs/plans/PLAN_FACT_SHEET_GAG_IDEAS.md. Generate asks the gag writer
 * for three ideas (one paid batch, as in moderation); the panel polls while
 * they are written and stops on any finished state, so reopening the sheet
 * reads the same stored batch or its failure. Using an idea saves it into
 * the draft through the gag routes with no review named; members see it only
 * after "Publish changes". The humor note saves through the fact sheet's own
 * route, which starts no generation.
 */
import { useCallback, useEffect, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { joinWithAnd, type FactGagsView, type VisualConceptsResponse } from "@workspace/api-zod";
import { VisualConceptCandidates } from "@/components/admin/VisualConceptCandidates";
import { useGagIdeaActions } from "@/components/admin/gags/useGagIdeaActions";
import { readError } from "@/components/admin/readError";
import { saveHumorNote } from "./factSheetView";

const POLL_MS = 1200;

export function FactSheetGagIdeas({
  factId,
  gagsView,
  unsavedGags,
  disabled,
  onApplied,
  onNoteSaved,
  onNoteDirtyChange,
  onSavingChange,
}: {
  factId: number;
  /** The gags as the panel below last loaded them; null until it has. */
  gagsView: FactGagsView | null;
  /** The gags on the tab with unsaved edits, by name: using an idea waits for them. */
  unsavedGags: string[];
  disabled?: boolean;
  /** The server's view after an idea was used: reload the gags panel with it. */
  onApplied: (view: FactGagsView) => void;
  /** The humor note was saved: the sheet reloads, so its Reading tab shows it. */
  onNoteSaved: () => void;
  onNoteDirtyChange: (dirty: boolean) => void;
  /** An idea is being saved: the gags panel waits, since its drafts would be replaced by the answer. */
  onSavingChange: (saving: boolean) => void;
}) {
  const [ideas, setIdeas] = useState<VisualConceptsResponse | undefined>(undefined);
  const [refusal, setRefusal] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/admin/facts/${factId}/gag-ideas`, { credentials: "include" });
      if (!r.ok) {
        // A fact in moderation (or never approved) has no ideas here: say why.
        setRefusal(await readError(r));
        return;
      }
      setRefusal("");
      setIdeas((await r.json()) as VisualConceptsResponse);
    } catch {
      // Keep the last known state; the next poll or action tries again.
    }
  }, [factId]);

  useEffect(() => { void load(); }, [load]);

  // Poll only while ideas are being written; any finished state stops it.
  const pending = ideas?.status === "pending";
  useEffect(() => {
    if (!pending) return;
    const h = setInterval(() => { void load(); }, POLL_MS);
    return () => clearInterval(h);
  }, [pending, load]);

  const onGenerate = useCallback(async (): Promise<void> => {
    setError("");
    try {
      const r = await fetch(`/api/admin/facts/${factId}/gag-ideas`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      if (!r.ok) setError(await readError(r));
    } catch {
      setError("Network error — could not write gag ideas.");
    } finally {
      void load();
    }
  }, [factId, load]);

  const onSaveNote = useCallback(async (text: string): Promise<string | null> => {
    try {
      await saveHumorNote(factId, text);
    } catch (e) {
      return e instanceof Error ? e.message : "The humor note was not saved.";
    }
    void load();
    onNoteSaved();
    return null;
  }, [factId, load, onNoteSaved]);

  const { actions, saving } = useGagIdeaActions({ factId, reviewId: null, gagsView, onApplied, onError: setError });
  useEffect(() => { onSavingChange(saving); }, [saving, onSavingChange]);
  useEffect(() => () => onSavingChange(false), [onSavingChange]);

  if (refusal) {
    return (
      <p className="text-xs text-muted-foreground flex items-center gap-1.5" data-testid="sheet-gag-ideas-refused">
        <AlertTriangle className="w-3.5 h-3.5 shrink-0" /> {refusal}
      </p>
    );
  }

  return (
    <div className="space-y-2" data-testid="sheet-gag-ideas">
      {error && <p className="text-sm text-destructive flex items-center gap-1.5" role="alert" data-testid="sheet-gag-ideas-error"><AlertTriangle className="w-4 h-4 shrink-0" /> {error}</p>}
      <VisualConceptCandidates
        visualConcepts={ideas}
        disabled={disabled || !gagsView || saving}
        pickBlockedReason={unsavedGags.length > 0 ? `Save or undo your edits to ${joinWithAnd(unsavedGags)} first: using an idea replaces that gag's saved version.` : null}
        actions={actions}
        onGenerate={onGenerate}
        onSaveNote={onSaveNote}
        onNoteDirtyChange={onNoteDirtyChange}
      />
    </div>
  );
}
