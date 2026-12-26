/**
 * @purpose PROTOTYPE (Issue #2235; plan PLAN_FACT_GAG_WORKSPACE.md): every render or take of one gag in a strip, newest first, and any two of them side by side with the changed words marked. The same for a picture gag and a video gag. Looking never approves, chooses or pays.
 * @subsystem admin-console
 */
import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Columns2, X } from "lucide-react";
import { reelChanges, type ReelPartText } from "@workspace/api-zod/reelDirection";
import { FocusedDialog } from "@/components/FocusedDialog";
import { Scroller } from "@/components/ui/Scroller";
import { wordChanges } from "../wordChanges";

export interface Version {
  id: number;
  /** "Take 3", "Male". */
  label: string;
  when: string;
  /** Approved, chosen, failed: the one thing to know about it. */
  mark?: string | null;
  thumb: ReactNode;
  full: ReactNode;
  /** The words it was made from. */
  words: ReelPartText[];
}

export function VersionStrip({ versions, shown, onShow, empty, older }: {
  versions: Version[]; shown: number | null; onShow: (id: number) => void; empty: string; older?: ReactNode;
}) {
  const [comparing, setComparing] = useState(false);
  if (!versions.length) return <p className="text-xs text-muted-foreground" data-testid="versions-empty">{empty}</p>;
  return (
    <div className="space-y-1" data-testid="versions">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-semibold text-foreground">Versions, newest first</p>
        {versions.length > 1 && (
          <button type="button" onClick={() => setComparing(true)} data-testid="versions-compare" className="inline-flex min-h-8 items-center gap-1 rounded-sm px-2 text-xs text-primary hover:bg-primary/10">
            <Columns2 aria-hidden className="h-3.5 w-3.5" /> Compare
          </button>
        )}
      </div>
      <Scroller axis="x" className="flex items-start gap-2 pb-1" data-testid="versions-strip">
        {versions.map((v) => (
          <button key={v.id} type="button" onClick={() => onShow(v.id)} aria-pressed={v.id === shown} data-testid="version" data-version={v.id} className="w-[5.5rem] shrink-0 text-left">
            <span className={`flex h-16 w-full items-center justify-center overflow-hidden rounded-md border-2 bg-black ${v.id === shown ? "border-primary" : "border-border"}`}>{v.thumb}</span>
            <span className="block truncate text-[11px] text-foreground">{v.label}</span>
            <span className={`block truncate text-[11px] ${v.mark ? "text-green-700 dark:text-green-400" : "text-muted-foreground"}`}>{v.mark ?? v.when}</span>
          </button>
        ))}
        {older}
      </Scroller>
      {comparing && <Compare versions={versions} onClose={() => setComparing(false)} />}
    </div>
  );
}

function Side({ versions, id, onId, other, side }: { versions: Version[]; id: number; onId: (id: number) => void; other: number; side: string }) {
  const v = versions.find((x) => x.id === id)!;
  const against = versions.find((x) => x.id === other)!;
  const changed = reelChanges(v.words, against.words);
  return (
    <section className="space-y-3" data-testid={`compare-${side}`}>
      <select value={id} onChange={(e) => onId(Number(e.target.value))} aria-label={`The version on the ${side}`} className="min-h-10 w-full rounded-md border border-border bg-card px-2 text-sm text-foreground">
        {versions.map((x) => <option key={x.id} value={x.id}>{[x.label, x.when, x.mark].filter(Boolean).join(" · ")}</option>)}
      </select>
      <div className="flex h-[45dvh] items-center justify-center overflow-hidden rounded-md bg-black">{v.full}</div>
      {changed.length === 0
        ? <p className="text-sm text-muted-foreground">The same words.</p>
        : (
          <dl className="space-y-2 text-sm">
            {changed.map((c) => (
              <div key={c.key}>
                <dt className="text-xs font-semibold text-foreground">{c.label}</dt>
                <dd className="whitespace-pre-wrap text-muted-foreground">
                  {!c.text ? "Nothing" : wordChanges(c.text, c.before).map((r, i) => (r.changed
                    ? <mark key={i} className="rounded-sm bg-amber-500/30 text-foreground">{r.text}</mark>
                    : <span key={i}>{r.text}</span>))}
                </dd>
              </div>
            ))}
          </dl>
        )}
    </section>
  );
}

/** Starts with the newest beside the one before it; either side can be changed. */
function Compare({ versions, onClose }: { versions: Version[]; onClose: () => void }) {
  const [left, setLeft] = useState(versions[0]!.id);
  const [right, setRight] = useState(versions[1]!.id);
  return createPortal(
    <div data-workspace-overlay className="fixed inset-0 z-[60] bg-background">
      <FocusedDialog aria-label="Compare two versions" onEscape={onClose} className="flex h-full flex-col" data-testid="compare">
        <header className="flex shrink-0 items-center gap-2 border-b border-border bg-card px-2 py-1 lg:px-4">
          <button type="button" onClick={onClose} aria-label="Close" className="flex h-11 w-9 items-center justify-center text-muted-foreground hover:text-foreground"><X className="h-5 w-5" /></button>
          <h2 className="font-display text-base uppercase tracking-wide text-foreground">Compare</h2>
          <p className="text-xs text-muted-foreground">Only words that differ are listed.</p>
        </header>
        <Scroller axis="y" frame="min-h-0 flex-1" className="p-3 lg:p-6">
          <div className="mx-auto grid max-w-7xl grid-cols-2 gap-3 lg:gap-6">
            <Side versions={versions} id={left} onId={setLeft} other={right} side="left" />
            <Side versions={versions} id={right} onId={setRight} other={left} side="right" />
          </div>
        </Scroller>
      </FocusedDialog>
    </div>,
    document.body,
  );
}
