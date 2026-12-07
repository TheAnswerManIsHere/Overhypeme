/**
 * The moderation queue's two batch views (launch Phase 13, increment 2; plan
 * docs/plans/PLAN_PHASE13_ADMIN_CONSOLE.md, *Batch render approval* and
 * *Batch publishing*).
 *
 *  - Renders to review: every finished render at Test Renders that is the
 *    newest of its gag's current content for its kind and not yet that kind's
 *    pick. "Approve selected" approves each through the single-render
 *    approval, server-side, with the pick shown here; approving examples
 *    never publishes a fact.
 *  - Ready to publish: facts whose every offered gag has its approved male
 *    example. "Publish selected" runs the unchanged production approval once
 *    per fact, with the revision shown here; a fact changed since is refused.
 *
 * Each result is shown per item and as one aggregate line; a partial batch is
 * a normal outcome. The results are a snapshot of what was submitted, kept
 * apart from the refreshed list: an item the batch approved, published or
 * found changed leaves the list, and its outcome and reason still show. Only
 * the refreshed list is selectable, so a refused item that is still eligible
 * can be selected again, and one that no longer is cannot.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, Loader2, Rocket, XCircle } from "lucide-react";
import { APPROVE_BATCH_MAX, KIND_LABEL, PUBLISH_BATCH_MAX, type GagExampleKind } from "@workspace/api-zod";
import { request } from "../gags/gagApi";

interface RenderToReview {
  reviewId: number;
  factId: number;
  factText: string;
  gagId: number;
  slot: number;
  /** Its name: place in the fact's current list (#1669). */
  ordinal: number;
  kind: GagExampleKind;
  attemptId: number;
  imageUrl: string | null;
  scene: string | null;
  pickAttemptId: number | null;
}

interface ReadyFact {
  reviewId: number;
  factId: number;
  factText: string;
  hashtags: string[];
  revision: string;
  gags: Array<{ gagId: number; slot: number; ordinal: number; examples: Record<GagExampleKind, string | null> }>;
}

type Outcome = { outcome: "approved" | "published" | "refused" | "failed"; reason?: string };

function OutcomeBadge({ o }: { o: Outcome | undefined }) {
  if (!o) return null;
  if (o.outcome === "approved" || o.outcome === "published") {
    return <span className="text-[11px] font-semibold text-green-700 dark:text-green-400 flex items-center gap-1" data-testid="batch-outcome" data-outcome={o.outcome}><CheckCircle2 className="w-3 h-3" /> {o.outcome === "approved" ? "Approved" : "Published"}</span>;
  }
  return (
    <span className={`text-[11px] font-semibold flex items-start gap-1 ${o.outcome === "failed" ? "text-destructive" : "text-amber-700 dark:text-amber-400"}`} data-testid="batch-outcome" data-outcome={o.outcome}>
      {o.outcome === "failed" ? <XCircle className="w-3 h-3 shrink-0 mt-0.5" /> : <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5" />}
      {o.outcome === "failed" ? "Failed" : "Refused"}: {o.reason}
    </span>
  );
}

interface SubmittedResult { key: number; label: string; outcome: Outcome }

/** The last batch's items as they were submitted, each with its outcome. */
function LastBatch({ summary, items }: { summary: string; items: SubmittedResult[] }) {
  return (
    <div className="rounded-sm border border-border bg-muted/30 p-2 space-y-1" data-testid="batch-results">
      <p className="text-sm font-medium text-foreground" data-testid="batch-summary">{summary}</p>
      <ul className="space-y-1">
        {items.map((i) => (
          <li key={i.key} className="text-xs text-foreground space-y-0.5" data-testid="batch-result">
            <span className="block">{i.label}</span>
            <OutcomeBadge o={i.outcome} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function aggregate(results: Outcome[], done: "approved" | "published"): string {
  const n = (o: Outcome["outcome"]) => results.filter((r) => r.outcome === o).length;
  return `${n(done)} ${done}, ${n("refused")} refused, ${n("failed")} failed.`;
}

function useSelection<K>() {
  const [picked, setPicked] = useState<Set<K>>(() => new Set());
  const toggle = useCallback((k: K) => setPicked((p) => { const n = new Set(p); if (n.has(k)) n.delete(k); else n.add(k); return n; }), []);
  return { picked, setPicked, toggle };
}

export function RendersToReview({ onChanged }: { onChanged?: () => void }) {
  const [data, setData] = useState<{ renders: RenderToReview[]; capped: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [lastBatch, setLastBatch] = useState<SubmittedResult[]>([]);
  const [summary, setSummary] = useState<string | null>(null);
  const { picked, setPicked, toggle } = useSelection<number>();

  const load = useCallback(async () => {
    const r = await request<{ renders: RenderToReview[]; capped: boolean }>("GET", "/api/admin/gags/renders-to-review");
    if (r.ok) { setData(r.data); setError(null); } else setError(r.error);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const rows = data?.renders ?? [];
  const selected = rows.filter((r) => picked.has(r.attemptId));
  const tooMany = selected.length > APPROVE_BATCH_MAX;

  const approve = async () => {
    setBusy(true); setSummary(null);
    const r = await request<{ results: Array<{ attemptId: number; ordinal: number | null } & Outcome> }>("POST", "/api/admin/gags/approve-batch", {
      renders: selected.map(({ reviewId, factId, gagId, attemptId, pickAttemptId }) => ({ reviewId, factId, gagId, attemptId, pickAttemptId })),
    });
    setBusy(false);
    if (!r.ok) { setSummary(r.error); setLastBatch([]); return; }
    const sent = new Map(selected.map((x) => [x.attemptId, x]));
    setLastBatch(r.data.results.map((x) => {
      const row = sent.get(x.attemptId);
      return { key: x.attemptId, // The gag is named as the server names it after the batch, the same list
      // the screen reloads beside this result; never as it was when selected (#1669).
      label: row ? `${row.factText} · ${x.ordinal != null ? `Gag ${x.ordinal}` : "a removed gag"} · ${KIND_LABEL[row.kind]}` : `Render ${x.attemptId}`, outcome: x };
    }));
    setSummary(aggregate(r.data.results, "approved"));
    // An approved render leaves the list; a refused one stays, selectable.
    setPicked(new Set(r.data.results.filter((x) => x.outcome !== "approved").map((x) => x.attemptId)));
    await load();
    onChanged?.();
  };

  if (!data) {
    return error
      ? <p className="text-sm text-destructive flex items-center gap-1.5" data-testid="renders-review-error"><AlertTriangle className="w-4 h-4" /> Couldn't load the renders to review: {error}</p>
      : <p className="text-sm text-muted-foreground flex items-center gap-1.5"><Loader2 className="w-4 h-4 animate-spin" /> Loading the renders to review…</p>;
  }

  return (
    <div className="space-y-3" data-testid="renders-to-review">
      {data.capped && <p className="text-xs text-amber-700 dark:text-amber-400">Showing the renders of the oldest 200 facts at Test Renders; more are waiting beyond them.</p>}
      {summary && (lastBatch.length ? <LastBatch summary={summary} items={lastBatch} /> : <p className="text-sm font-medium text-destructive" data-testid="batch-summary">{summary}</p>)}
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground" data-testid="renders-review-empty">No renders waiting for approval.</p>
      ) : (
        <>
          <div className="flex items-center gap-3 flex-wrap">
            <button type="button" onClick={() => setPicked(new Set(rows.slice(0, APPROVE_BATCH_MAX).map((r) => r.attemptId)))} className="text-xs underline text-muted-foreground hover:text-foreground">
              Select {rows.length > APPROVE_BATCH_MAX ? `the first ${APPROVE_BATCH_MAX}` : "all"}
            </button>
            <button type="button" onClick={() => setPicked(new Set())} className="text-xs underline text-muted-foreground hover:text-foreground">Clear</button>
            <button type="button" onClick={() => void approve()} disabled={busy || selected.length === 0 || tooMany} data-testid="approve-selected"
              className="ml-auto inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-bold rounded-sm bg-green-600 hover:bg-green-700 text-white disabled:opacity-40">
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />} Approve selected ({selected.length})
            </button>
          </div>
          {tooMany && <p className="text-xs text-destructive">At most {APPROVE_BATCH_MAX} renders at once.</p>}
          <p className="text-xs text-muted-foreground">Approving a render makes it that kind's example. It never publishes the fact.</p>
          <ul className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {rows.map((r) => (
              <li key={r.attemptId} className={`rounded-sm border p-2 space-y-1.5 ${picked.has(r.attemptId) ? "border-primary" : "border-border"}`} data-testid="render-to-review">
                <label className="flex items-start gap-2 cursor-pointer">
                  <input type="checkbox" checked={picked.has(r.attemptId)} onChange={() => toggle(r.attemptId)} disabled={busy} className="mt-1" aria-label={`Select ${KIND_LABEL[r.kind]} render of Gag ${r.ordinal}`} />
                  <span className="text-xs text-foreground font-semibold">{r.factText}</span>
                </label>
                {r.imageUrl ? <img src={r.imageUrl} alt={`${KIND_LABEL[r.kind]} render`} className="w-full rounded-sm border border-border" /> : null}
                <p className="text-[11px] text-muted-foreground">Gag {r.ordinal} · {KIND_LABEL[r.kind]}{r.pickAttemptId != null ? " · replaces the current pick" : ""}</p>
                {r.scene && <p className="text-[11px] text-foreground">{r.scene}</p>}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

export function ReadyToPublish({ onChanged }: { onChanged?: () => void }) {
  const [data, setData] = useState<{ facts: ReadyFact[]; capped: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [lastBatch, setLastBatch] = useState<SubmittedResult[]>([]);
  const [summary, setSummary] = useState<string | null>(null);
  const { picked, setPicked, toggle } = useSelection<number>();

  const load = useCallback(async () => {
    const r = await request<{ facts: ReadyFact[]; capped: boolean }>("GET", "/api/admin/reviews/ready-to-publish");
    if (r.ok) { setData(r.data); setError(null); } else setError(r.error);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const rows = useMemo(() => data?.facts ?? [], [data]);
  const selected = rows.filter((f) => picked.has(f.reviewId));
  const tooMany = selected.length > PUBLISH_BATCH_MAX;

  const publish = async () => {
    if (!window.confirm(`Publish ${selected.length} ${selected.length === 1 ? "fact" : "facts"}? Each goes live for members.`)) return;
    setBusy(true); setSummary(null);
    const r = await request<{ results: Array<{ reviewId: number } & Outcome> }>("POST", "/api/admin/reviews/publish-batch", {
      facts: selected.map((f) => ({ reviewId: f.reviewId, revision: f.revision })),
    });
    setBusy(false);
    if (!r.ok) { setSummary(r.error); setLastBatch([]); return; }
    const sent = new Map(selected.map((f) => [f.reviewId, f]));
    setLastBatch(r.data.results.map((x) => ({ key: x.reviewId, label: sent.get(x.reviewId)?.factText ?? `Review ${x.reviewId}`, outcome: x })));
    setSummary(aggregate(r.data.results, "published"));
    setPicked(new Set(r.data.results.filter((x) => x.outcome !== "published").map((x) => x.reviewId)));
    await load();
    onChanged?.();
  };

  if (!data) {
    return error
      ? <p className="text-sm text-destructive flex items-center gap-1.5" data-testid="ready-publish-error"><AlertTriangle className="w-4 h-4" /> Couldn't load the facts ready to publish: {error}</p>
      : <p className="text-sm text-muted-foreground flex items-center gap-1.5"><Loader2 className="w-4 h-4 animate-spin" /> Loading the facts ready to publish…</p>;
  }

  return (
    <div className="space-y-3" data-testid="ready-to-publish">
      {data.capped && <p className="text-xs text-amber-700 dark:text-amber-400">Showing the oldest 200 facts at Test Renders; more are waiting beyond them.</p>}
      {summary && (lastBatch.length ? <LastBatch summary={summary} items={lastBatch} /> : <p className="text-sm font-medium text-destructive" data-testid="batch-summary">{summary}</p>)}
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground" data-testid="ready-publish-empty">No facts ready to publish.</p>
      ) : (
        <>
          <div className="flex items-center gap-3 flex-wrap">
            <button type="button" onClick={() => setPicked(new Set(rows.slice(0, PUBLISH_BATCH_MAX).map((f) => f.reviewId)))} className="text-xs underline text-muted-foreground hover:text-foreground">
              Select {rows.length > PUBLISH_BATCH_MAX ? `the first ${PUBLISH_BATCH_MAX}` : "all"}
            </button>
            <button type="button" onClick={() => setPicked(new Set())} className="text-xs underline text-muted-foreground hover:text-foreground">Clear</button>
            <button type="button" onClick={() => void publish()} disabled={busy || selected.length === 0 || tooMany} data-testid="publish-selected"
              className="ml-auto inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-bold rounded-sm bg-green-600 hover:bg-green-700 text-white disabled:opacity-40">
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Rocket className="w-4 h-4" />} Publish selected ({selected.length})
            </button>
          </div>
          {tooMany && <p className="text-xs text-destructive">At most {PUBLISH_BATCH_MAX} facts at once.</p>}
          <ul className="space-y-3">
            {rows.map((f) => (
              <li key={f.reviewId} className={`rounded-sm border p-3 space-y-2 ${picked.has(f.reviewId) ? "border-primary" : "border-border"}`} data-testid="ready-fact">
                <label className="flex items-start gap-2 cursor-pointer">
                  <input type="checkbox" checked={picked.has(f.reviewId)} onChange={() => toggle(f.reviewId)} disabled={busy} className="mt-1" aria-label={`Select review ${f.reviewId}`} />
                  <span className="text-sm text-foreground font-semibold">{f.factText}</span>
                </label>
                <p className="text-[11px] text-muted-foreground">{f.hashtags.length ? f.hashtags.map((t) => `#${t}`).join(" ") : "No hashtags: publishing will be refused until one is added on Approved Renders."}</p>
                <div className="flex gap-2 flex-wrap">
                  {f.gags.flatMap((g) => (Object.entries(g.examples) as Array<[GagExampleKind, string | null]>)
                    .filter(([, url]) => !!url)
                    .map(([k, url]) => <img key={`${g.gagId}-${k}`} src={url!} alt={`Gag ${g.ordinal}, ${KIND_LABEL[k]}`} title={`Gag ${g.ordinal}, ${KIND_LABEL[k]}`} className="w-20 h-20 object-cover rounded-sm border border-border" />))}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
