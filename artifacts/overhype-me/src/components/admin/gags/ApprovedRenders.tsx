/**
 * The Approved Renders tab (launch Phase 13, increment 2; David, 2026-12-03):
 * the renamed Test Renders tab, a view of what has been approved and not a
 * stored stage. Each gag shows its approved hero render (its male example) and
 * any approved female and pet examples — the draft's picks when the gag has a
 * draft change, else the published ones, the same picks production approval
 * publishes. A place per gag is kept for styled examples, which a later
 * increment draws and approves; none is drawn here. Under the hero render
 * sits the face cut-out editor (Issue #1733), so the moderator places the
 * oval, label and arrow as part of moderation; a fact cannot go live until
 * each gag's hero render has one, and a save re-reads that here.
 */
import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Loader2 } from "lucide-react";
import { GAG_EXAMPLE_KINDS, KIND_LABEL, pickSet, type FactGagsView } from "@workspace/api-zod";
import { gagApi } from "./gagApi";
import { FaceMaskEditor } from "@/components/facts/example-mask/FaceMaskEditor";

export function ApprovedRenders({ factId, reloadKey = 0, onView }: { factId: number; reloadKey?: number; onView?: (v: FactGagsView) => void }) {
  const [view, setView] = useState<FactGagsView | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Bumped when a placement is saved or cleared here, so whether the fact may go live is re-read.
  const [savedKey, setSavedKey] = useState(0);
  const onViewRef = useRef(onView);
  onViewRef.current = onView;

  useEffect(() => {
    let live = true;
    void gagApi.load(factId).then((r) => {
      if (!live) return;
      if (r.ok) { setView(r.view); setError(null); onViewRef.current?.(r.view); } else setError(r.error);
    });
    return () => { live = false; };
  }, [factId, reloadKey, savedKey]);

  if (!view) {
    return error
      ? <p className="text-sm text-destructive flex items-center gap-1.5" data-testid="approved-renders-error"><AlertTriangle className="w-4 h-4 shrink-0" /> Couldn't load the approved renders: {error}</p>
      : <p className="text-sm text-muted-foreground flex items-center gap-1.5"><Loader2 className="w-4 h-4 animate-spin" /> Loading the approved renders…</p>;
  }

  const gags = view.gags.filter((g) => !g.draftRemoved).sort((a, b) => a.slot - b.slot);
  return (
    <div className="space-y-3" data-testid="approved-renders">
      <p className="text-sm font-bold text-foreground uppercase tracking-wide">Approved renders</p>
      {gags.length === 0 && <p className="text-xs text-muted-foreground">No visual gags yet.</p>}
      {gags.map((g) => {
        const picks = pickSet(g);
        const hero = picks.male;
        return (
          <div key={g.id} className="rounded-sm border-2 border-border bg-card p-3 space-y-2" data-testid="approved-gag" data-gag-slot={g.slot}>
            <p className="text-sm font-bold text-foreground">Gag {g.ordinal}</p>
            <p className="text-xs text-muted-foreground">{(g.pendingContent ?? g.approvedContent)?.coreSceneOverride ?? ""}</p>
            {!hero && (
              <p className="text-xs text-amber-700 dark:text-amber-400" data-testid="approved-gag-missing">
                No approved render yet — approve one on Gags and renders.
              </p>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {GAG_EXAMPLE_KINDS.map((k) => {
                const ex = picks[k];
                if (!ex) return null;
                return (
                  <figure key={k} className="space-y-1" data-testid="approved-example" data-kind={k}>
                    {ex.imageUrl
                      ? <img src={ex.imageUrl} alt={`${KIND_LABEL[k]} approved render`} className="w-full rounded-sm border border-border" />
                      : <div className="w-full aspect-square rounded-sm bg-muted" />}
                    <figcaption className="text-[11px] text-muted-foreground">{k === "male" ? "Hero render (male)" : KIND_LABEL[k]}</figcaption>
                  </figure>
                );
              })}
            </div>
            {/* The face cut-out placed here, in the moderation flow, on the hero render the public sees (Issue #1733). A fact cannot go live until it is placed. */}
            {hero?.imageUrl && (
              <div className="space-y-1 border-t border-border pt-2" data-testid="approved-gag-face-mask">
                <p className="text-xs font-semibold text-foreground">Face cut-out — hero render</p>
                <FaceMaskEditor attemptId={hero.attemptId} imageUrl={hero.imageUrl} onSaved={() => setSavedKey((k) => k + 1)} />
              </div>
            )}
            <p className="text-[11px] text-muted-foreground border-t border-border pt-2" data-testid="approved-gag-styled">
              Styled examples: not drawn yet. A later update adds them here.
            </p>
          </div>
        );
      })}
    </div>
  );
}
