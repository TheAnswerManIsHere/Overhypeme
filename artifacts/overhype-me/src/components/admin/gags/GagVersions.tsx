/**
 * A gag's earlier drawn versions, side by side (launch Phase 13, increment 2;
 * plan docs/plans/PLAN_PHASE13_ADMIN_CONSOLE.md, *Versions side by side*).
 *
 * A version is a scene that was drawn: each render stores the gag as it drew
 * it (the render history), so no version table exists and a version never
 * drawn is not kept. The strip shows each drawn content once, newest first,
 * with its male render when it has one. Picking two shows their scenes side by
 * side with the differences marked. "Use this version" puts an earlier scene
 * back in the editor as an unsaved change: restoring is a save away, so it
 * draws nothing.
 */
import { useEffect, useMemo, useState } from "react";
import { History, Loader2, RotateCcw } from "lucide-react";
import type { RenderHistoryEntry, VisualPromptStrategyOverride } from "@workspace/api-zod";
import { renderHistoryApi } from "./gagApi";
import { wordChanges, type WordRun } from "../wordChanges";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { Scroller } from "@/components/ui/Scroller";

export interface DrawnVersion {
  key: string;
  content: VisualPromptStrategyOverride;
  drawnAt: string;
  imageUrl: string | null;
}

function versionKey(c: VisualPromptStrategyOverride): string {
  return JSON.stringify({ scene: c.coreSceneOverride ?? "", bubbles: c.bubbles ?? [] });
}

/**
 * Each drawn content once, newest first. Its picture is its newest finished
 * male render with an image, else its newest finished render of any kind with
 * one, else none: a failed or unfinished attempt never hides a good picture
 * (it stays in History).
 */
export function drawnVersions(entries: RenderHistoryEntry[]): DrawnVersion[] {
  const byKey = new Map<string, DrawnVersion & { maleImage: string | null; anyImage: string | null }>();
  const newestFirst = [...entries].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  for (const e of newestFirst) {
    if (!e.gag) continue;
    const key = versionKey(e.gag);
    const v = byKey.get(key) ?? { key, content: e.gag, drawnAt: e.createdAt, imageUrl: null, maleImage: null, anyImage: null };
    const finished = e.status === "done" && !!e.imageUrl;
    if (finished && e.kind === "male" && !v.maleImage) v.maleImage = e.imageUrl;
    if (finished && !v.anyImage) v.anyImage = e.imageUrl;
    byKey.set(key, v);
  }
  return [...byKey.values()].map(({ maleImage, anyImage, ...v }) => ({ ...v, imageUrl: maleImage ?? anyImage }));
}

/** Two scenes' runs, each marked where its words are not in the other (the prompt tuner's word marking). */
export function diffWords(a: string, b: string): { left: WordRun[]; right: WordRun[] } {
  return { left: wordChanges(a, b), right: wordChanges(b, a) };
}

function Marked({ tokens }: { tokens: WordRun[] }) {
  return (
    <p className="text-xs text-foreground whitespace-pre-wrap">
      {tokens.map((t, i) => t.changed
        ? <mark key={i} className="bg-amber-300/50 dark:bg-amber-500/30 text-foreground rounded-sm" data-testid="version-diff-mark">{t.text}</mark>
        : <span key={i}>{t.text}</span>)}
    </p>
  );
}

export function GagVersions({ factId, gagId, refreshKey, disabled, onUse }: {
  factId: number;
  gagId: number;
  /** Changes when the gag's renders change, so a new drawn version appears. */
  refreshKey: string;
  disabled: boolean;
  /** Put this version's content in the editor as an unsaved change. */
  onUse: (content: VisualPromptStrategyOverride) => void;
}) {
  // The newest page, re-read whenever the gag's renders change, and any older
  // pages the moderator asked for ("Load older"), kept until the gag changes.
  const [entries, setEntries] = useState<RenderHistoryEntry[] | null>(null);
  const [older, setOlder] = useState<RenderHistoryEntry[]>([]);
  const [firstCursor, setFirstCursor] = useState<string | null>(null);
  const [olderCursor, setOlderCursor] = useState<string | null | undefined>(undefined);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string[]>([]);

  useEffect(() => { setOlder([]); setOlderCursor(undefined); }, [factId, gagId]);
  useEffect(() => {
    let live = true;
    void renderHistoryApi.page(factId, gagId).then((r) => {
      if (!live) return;
      if (r.ok) { setEntries(r.data.entries); setFirstCursor(r.data.nextBefore); setError(null); } else setError(r.error);
    });
    return () => { live = false; };
  }, [factId, gagId, refreshKey]);

  // Where the next older page starts: after the last older page loaded, else after the first page.
  const nextCursor = olderCursor === undefined ? firstCursor : olderCursor;
  const loadOlder = async () => {
    if (!nextCursor) return;
    setLoadingOlder(true);
    const r = await renderHistoryApi.page(factId, gagId, nextCursor);
    setLoadingOlder(false);
    if (r.ok) { setOlder((o) => [...o, ...r.data.entries]); setOlderCursor(r.data.nextBefore); } else setError(r.error);
  };

  const versions = useMemo(() => {
    const seen = new Set((entries ?? []).map((e) => e.attemptId));
    return drawnVersions([...(entries ?? []), ...older.filter((e) => !seen.has(e.attemptId))]);
  }, [entries, older]);
  const toggle = (key: string) => setPicked((p) => (p.includes(key) ? p.filter((k) => k !== key) : [...p.slice(-1), key]));
  const pair = picked.length === 2 ? picked.map((k) => versions.find((v) => v.key === k)).filter((v): v is DrawnVersion => !!v) : [];
  const diff = pair.length === 2 ? diffWords(pair[0]!.content.coreSceneOverride ?? "", pair[1]!.content.coreSceneOverride ?? "") : null;

  return (
    <div className="space-y-2" data-testid="gag-versions">
      <p className="text-xs font-semibold text-foreground flex items-center gap-1.5"><History className="w-3.5 h-3.5" /> Drawn versions</p>
      {entries == null && !error && <p className="text-[11px] text-muted-foreground flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin" /> Loading versions…</p>}
      {error && <p className="text-[11px] text-destructive" data-testid="gag-versions-error">Couldn't load the drawn versions: {error}</p>}
      {entries != null && versions.length === 0 && <p className="text-[11px] text-muted-foreground" data-testid="gag-versions-empty">No earlier drawn versions</p>}
      {versions.length > 0 && (
        <>
          <Scroller axis="x" className="flex gap-2 pb-1" data-testid="gag-versions-strip">
            {versions.map((v) => {
              const on = picked.includes(v.key);
              return (
                <div key={v.key} className={`shrink-0 w-28 rounded-sm border p-1 space-y-1 ${on ? "border-primary" : "border-border"}`} data-testid="gag-version">
                  <button type="button" onClick={() => toggle(v.key)} className="block w-full text-left" aria-pressed={on} title="Pick two to compare">
                    {v.imageUrl
                      ? <img src={v.imageUrl} alt="Drawn version" className="w-full rounded-sm border border-border" />
                      : <div className="w-full aspect-square rounded-sm bg-muted" />}
                    <p className="text-[10px] text-muted-foreground mt-0.5">{new Date(v.drawnAt).toLocaleString()}</p>
                  </button>
                  <button type="button" onClick={() => onUse(v.content)} disabled={disabled} data-testid="gag-version-use"
                    className="w-full inline-flex items-center justify-center gap-1 px-1 py-0.5 text-[10px] border border-border rounded-sm hover:bg-muted disabled:opacity-40">
                    <RotateCcw className="w-3 h-3" /> Use this version
                  </button>
                </div>
              );
            })}
          </Scroller>
          <p className="text-[10px] text-muted-foreground">Pick two to compare. Using a version puts it in the editor; saving it draws nothing.</p>
        </>
      )}
      {entries != null && nextCursor && (
        <button type="button" onClick={() => void loadOlder()} disabled={loadingOlder} data-testid="gag-versions-older"
          className="text-[11px] underline text-muted-foreground hover:text-foreground disabled:opacity-40">
          {loadingOlder ? <BusyLabel>Loading older versions…</BusyLabel> : "Load older versions"}
        </button>
      )}
      {pair.length === 2 && diff && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2" data-testid="gag-versions-compare">
          {[{ v: pair[0]!, tokens: diff.left }, { v: pair[1]!, tokens: diff.right }].map(({ v, tokens }) => (
            <div key={v.key} className="rounded-sm border border-border p-2 space-y-1">
              {v.imageUrl && <img src={v.imageUrl} alt="Drawn version" className="w-full rounded-sm border border-border" />}
              <Marked tokens={tokens} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
