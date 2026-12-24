/**
 * @purpose The Facts list's bulk bar (the two mechanical fixes over the selected facts, with the cost stated and accepted before anything paid starts) and the tracked runs it starts, counted live.
 * @subsystem moderation
 *
 * Plan docs/plans/PLAN_FACT_LIFECYCLE_REBUILD.md, 3D; Issue #1018, increment
 * 3.3. The run panel follows the async-status pattern of the gag-fold panel
 * (overlay-declarations.md, *The reference implementation for async status*):
 * a count per state and a line per fact with its own state and reason, read
 * again every few seconds while work is in flight. A run stays shown from its start until
 * it has been shown finished, however many runs start after it.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, Play, X } from "lucide-react";
import { FACT_BULK_ACTIONS, FACT_BULK_MAX_FACTS, type FactBulkAction, type FactBulkEstimate, type FactBulkItemState, type FactBulkRunStatus, type FactBulkSkipReason } from "@workspace/api-zod";
import { Button } from "@/components/ui/Button";
import { BULK_ACTION_WORDS, SKIP_WORDS, estimateBulk, loadBulkRun, loadBulkRuns, runIsBusy, startBulk, usd } from "./factBulkApi";
import { Scroller } from "@/components/ui/Scroller";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function skippedWords(skipped: FactBulkEstimate["skipped"]): string {
  const by = new Map<FactBulkSkipReason, number>();
  for (const s of skipped) by.set(s.reason, (by.get(s.reason) ?? 0) + 1);
  return [...by].map(([reason, n]) => `${n} ${SKIP_WORDS[reason]}`).join(", ");
}

/** The bar under the strip while facts are selected. */
export function BulkBar({
  selected,
  onClear,
  onStarted,
}: {
  selected: number[];
  onClear: () => void;
  /** A run started (its id), or none was needed because every fact is still in an earlier run (null). */
  onStarted: (batchId: string | null, alreadyQueued: number[]) => void;
}) {
  const [action, setAction] = useState<FactBulkAction | null>(null);
  const [estimate, setEstimate] = useState<FactBulkEstimate | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const tooMany = selected.length > FACT_BULK_MAX_FACTS;

  // A changed selection makes the shown estimate wrong: ask again.
  useEffect(() => { setAction(null); setEstimate(null); setNote(""); setError(""); }, [selected]);

  const choose = async (a: FactBulkAction) => {
    setAction(a); setEstimate(null); setNote(""); setError(""); setBusy(true);
    try { setEstimate(await estimateBulk(a, selected)); } catch (e) { setError(e instanceof Error ? e.message : "Could not work out the cost."); } finally { setBusy(false); }
  };

  const confirm = async () => {
    if (!action || !estimate) return;
    setBusy(true); setError("");
    try {
      const answer = await startBulk(action, selected, estimate.worstCaseUsd);
      if (answer.kind === "cost_changed") { setEstimate(answer.estimate); setNote(answer.message); return; }
      onStarted(answer.kind === "started" ? answer.batchId : null, answer.alreadyQueued);
      setAction(null); setEstimate(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start the run. Nothing was started.");
    } finally { setBusy(false); }
  };

  return (
    <div className="px-4 py-3 border-b border-border bg-muted/30 space-y-3" data-testid="bulk-bar">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold text-foreground" data-testid="bulk-selected">{plural(selected.length, "fact")} selected</span>
        {FACT_BULK_ACTIONS.map((a) => (
          <Button key={a} size="sm" variant={action === a ? "primary" : "secondary"} disabled={busy || tooMany} onClick={() => void choose(a)} data-testid={`bulk-action-${a}`}>
            {BULK_ACTION_WORDS[a].label}
          </Button>
        ))}
        <Button size="sm" variant="ghost" onClick={onClear} disabled={busy}>Clear selection</Button>
      </div>
      {tooMany && <p className="text-xs text-destructive" role="alert">A bulk run takes at most {FACT_BULK_MAX_FACTS} facts. Narrow the selection.</p>}
      {action && (
        <div className="rounded-sm border border-border bg-card p-3 space-y-2" data-testid="bulk-confirm">
          <p className="text-sm text-foreground">{BULK_ACTION_WORDS[action].does}</p>
          {busy && !estimate && <p className="text-xs text-muted-foreground flex items-center gap-1.5"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Working out what it would do and cost…</p>}
          {estimate && (
            <>
              <p className="text-sm font-semibold text-foreground" data-testid="bulk-cost">
                {estimate.paidCalls === 0
                  ? "Nothing to do for these facts: it would make no paid call."
                  : `${plural(estimate.eligible, "fact")}: up to ${plural(estimate.paidCalls, "paid AI call")}, at most ${usd(estimate.worstCaseUsd)}.`}
              </p>
              {estimate.skipped.length > 0 && (
                <p className="text-xs text-muted-foreground" data-testid="bulk-skipped">Left out: {skippedWords(estimate.skipped)}.</p>
              )}
              {note && <p className="text-xs text-amber-600" role="status">{note}</p>}
              <div className="flex gap-2">
                <Button size="sm" onClick={() => void confirm()} disabled={busy || estimate.paidCalls === 0} data-testid="bulk-start">
                  <Play className="w-3.5 h-3.5" /> {estimate.paidCalls === 0 ? "Start" : `Start, up to ${usd(estimate.worstCaseUsd)}`}
                </Button>
                <Button size="sm" variant="outline" onClick={() => { setAction(null); setEstimate(null); }} disabled={busy}>Cancel</Button>
              </div>
            </>
          )}
        </div>
      )}
      {error && <p className="text-xs text-destructive" role="alert">{error}</p>}
    </div>
  );
}

const STATE_WORDS: Array<[keyof FactBulkRunStatus["facts"], string]> = [
  ["queued", "queued"], ["running", "running"], ["done", "done"], ["failed", "failed"], ["skipped", "skipped"],
];

/** The order a run's facts are listed in: what needs a look first, then what is still going, then what is settled. */
const ITEM_ORDER: Record<FactBulkItemState, number> = { failed: 0, running: 1, queued: 2, done: 3, skipped: 4 };

/** A run longer than this folds its done and skipped facts behind "Show all" (about a page of the list). */
export const RUN_ITEMS_SHOWN = 25;

type RunItem = FactBulkRunStatus["items"][number];

function itemWords(i: RunItem): string {
  if (i.state === "failed") return `failed: ${i.error ?? "no reason was recorded"}`;
  if (i.state === "skipped") return `skipped: ${i.reason ? SKIP_WORDS[i.reason] : "no reason was recorded"}`;
  return i.state;
}

function RunCard({ run, onOpenFact, onDismiss }: { run: FactBulkRunStatus; onOpenFact: (factId: number) => void; onDismiss: () => void }) {
  const [showAll, setShowAll] = useState(false);
  const busy = runIsBusy(run);
  const skippedBy = new Map<FactBulkSkipReason, number>();
  for (const i of run.items) if (i.state === "skipped" && i.reason) skippedBy.set(i.reason, (skippedBy.get(i.reason) ?? 0) + 1);
  // Every fact in the run gets its own line (PR #1364 round 4): failures first
  // and as prominent as before, then what is in flight, then what is settled.
  const items = [...run.items].sort((a, b) => ITEM_ORDER[a.state] - ITEM_ORDER[b.state] || a.factId - b.factId);
  const fold = items.length > RUN_ITEMS_SHOWN && !showAll;
  const listed = fold ? items.filter((i) => i.state !== "done" && i.state !== "skipped") : items;
  const folded = items.length - listed.length;
  return (
    <div className="rounded-sm border border-border p-3 space-y-2" data-testid={`bulk-run-${run.action}`}>
      <div className="flex items-center gap-2">
        {busy ? <Loader2 className="w-4 h-4 animate-spin text-primary" /> : null}
        <span className="text-sm font-bold text-foreground">{BULK_ACTION_WORDS[run.action].label}</span>
        <span className="font-mono text-xs text-muted-foreground">{new Date(run.startedAt).toLocaleString()}</span>
        <span className="text-xs font-semibold text-muted-foreground">{busy ? "In progress" : "Finished"}</span>
        <button type="button" onClick={onDismiss} className="ml-auto text-muted-foreground hover:text-foreground" aria-label="Hide this run"><X className="w-4 h-4" /></button>
      </div>
      <dl className="flex flex-wrap gap-x-4 gap-y-1 text-xs" data-testid="bulk-run-counts">
        {STATE_WORDS.map(([k, w]) => (
          <div key={k} className="flex gap-1"><dt className="text-muted-foreground">Facts {w}</dt><dd className="font-mono text-foreground" data-testid={`bulk-run-${k}`}>{run.facts[k]}</dd></div>
        ))}
      </dl>
      {run.pictures && (
        <p className="text-xs text-muted-foreground" data-testid="bulk-run-pictures">
          Pictures: <span className="font-mono text-foreground">{run.pictures.drawing}</span> drawing, <span className="font-mono text-foreground">{run.pictures.done}</span> drawn, <span className="font-mono text-foreground">{run.pictures.failed}</span> failed.
          {!busy && run.pictures.done > 0 && " Open each fact below to approve its new pictures, then Publish changes."}
        </p>
      )}
      {skippedBy.size > 0 && <p className="text-xs text-muted-foreground">Skipped: {[...skippedBy].map(([r, n]) => `${n} ${SKIP_WORDS[r]}`).join(", ")}.</p>}
      {items.length > 0 && (
        <Scroller axis="y" as="ul" frame="max-h-64" className="text-xs space-y-1" data-testid="bulk-run-items">
          {listed.map((i) => (
            <li key={i.factId} data-testid={`bulk-run-item-${i.factId}`} data-state={i.state}>
              <button type="button" className="font-mono text-primary hover:underline" onClick={() => onOpenFact(i.factId)}>#{i.factId}</button>
              <span className={i.state === "failed" ? "text-destructive" : "text-muted-foreground"}> — {itemWords(i)}</span>
            </li>
          ))}
        </Scroller>
      )}
      {folded > 0 && (
        <button type="button" className="text-xs text-primary hover:underline" onClick={() => setShowAll(true)} data-testid="bulk-run-show-all">
          Show all {run.items.length} facts ({folded} done or skipped not listed)
        </button>
      )}
    </div>
  );
}

/** The recent bulk runs, read again every few seconds while any has work in flight. */
export function BulkRuns({ started, onOpenFact, onRunFinished }: {
  /** The id of a run this page just started, so it shows at once. */
  started: string | null;
  onOpenFact: (factId: number) => void;
  /** A run went from in flight to finished: the list's counts may have moved. */
  onRunFinished: () => void;
}) {
  const [runs, setRuns] = useState<FactBulkRunStatus[]>([]);
  const runsRef = useRef<FactBulkRunStatus[]>([]);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const recent = await loadBulkRuns();
      const prev = runsRef.current;
      const listed = new Set(recent.map((r) => r.batchId));
      // A run stays on the panel from its start until it has been shown
      // finished (PR #1364 round 2): the one this page just started, and any it
      // was showing that the server no longer lists, are read back by id while
      // in flight, and a finished one is kept as last read.
      const kept = await Promise.all([
        ...(started && !listed.has(started) && !prev.some((p) => p.batchId === started) ? [loadBulkRun(started)] : []),
        ...prev.filter((p) => !listed.has(p.batchId)).map((p) => (runIsBusy(p) ? loadBulkRun(p.batchId) : Promise.resolve(p))),
      ]);
      const next = [...kept, ...recent].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
      runsRef.current = next;
      setRuns(next);
      if (prev.some((p) => runIsBusy(p) && next.some((n) => n.batchId === p.batchId && !runIsBusy(n)))) onRunFinished();
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not read the bulk runs.");
    }
  }, [started, onRunFinished]);

  useEffect(() => { void load(); }, [load]);
  const busy = runs.some(runIsBusy);
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => { void load(); }, 3000);
    return () => clearInterval(t);
  }, [busy, load]);

  const shown = runs.filter((r) => !hidden.has(r.batchId));
  if (!shown.length && !error) return null;
  return (
    <div className="px-4 py-3 border-b border-border space-y-2" data-testid="bulk-runs">
      <span className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Bulk runs</span>
      {error && <p className="text-xs text-destructive" role="alert">{error}</p>}
      {shown.map((run) => (
        <RunCard key={run.batchId} run={run} onOpenFact={onOpenFact} onDismiss={() => setHidden((h) => new Set(h).add(run.batchId))} />
      ))}
    </div>
  );
}
