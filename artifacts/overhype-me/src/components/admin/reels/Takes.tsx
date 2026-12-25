/** PROTOTYPE (Issue #2235): a fact's takes side by side, each with its clip, what changed since the take before, its score and its notes. */
import { useState } from "react";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { Button } from "@/components/ui/Button";
import { Scroller } from "@/components/ui/Scroller";
import { wordChanges } from "@/components/admin/wordChanges";
import { reelChanges, reelPartTexts, type ReelOutfitOption, type ReelPartText, type ReelTakeView } from "@workspace/api-zod/reelDirection";
import { inputClass } from "./fields";
import { messageOf, reelsApi } from "./api";

export const takePending = (t: ReelTakeView): boolean => t.status === "saved" || t.status === "sending" || t.status === "rendering";
/** After this long a render is offered another look; most take about a minute. */
const SLOW_MS = 5 * 60_000;

function Marked({ text, before }: { text: string; before: string }) {
  return (
    <>{wordChanges(text, before).map((r, i) => (r.changed
      ? <mark key={i} className="rounded-sm bg-amber-500/30 text-foreground">{r.text}</mark>
      : <span key={i}>{r.text}</span>))}</>
  );
}

function Changes({ now, before }: { now: ReelPartText[]; before: ReelPartText[] | null }) {
  if (!before) return <p className="text-xs text-muted-foreground">The first take.</p>;
  const changed = reelChanges(now, before);
  if (!changed.length) return <p className="text-xs text-muted-foreground">Same direction as the take before.</p>;
  return (
    <div className="space-y-1" data-testid="reel-take-changes">
      <p className="text-xs font-semibold text-foreground">Changed since the take before</p>
      <ul className="space-y-1 text-xs text-muted-foreground">
        {changed.map((c) => (
          <li key={c.key}><span className="font-semibold text-foreground">{c.label}: </span>{c.text ? <Marked text={c.text} before={c.before} /> : "removed"}</li>
        ))}
      </ul>
    </div>
  );
}

function Take({ take, number, before, outfits, onChanged, onStartFrom }: {
  take: ReelTakeView; number: number; before: ReelTakeView | null; outfits: ReelOutfitOption[]; onChanged: (t: ReelTakeView) => void; onStartFrom: (t: ReelTakeView) => void;
}) {
  const [notes, setNotes] = useState(take.notes);
  const [error, setError] = useState<string | null>(null);
  const label = (t: ReelTakeView) => outfits.find((o) => o.id === t.direction.outfit.id)?.label ?? null;
  const texts = (t: ReelTakeView) => reelPartTexts(t.direction, t.star, label(t));
  const run = (work: Promise<ReelTakeView>) => work.then((t) => { setError(null); onChanged(t); }, (err: unknown) => setError(messageOf(err)));
  const tall = take.direction.shape === "tall";
  return (
    <article className="flex w-[19rem] shrink-0 flex-col gap-3 rounded-lg border border-border bg-card p-3" data-testid="reel-take" aria-label={`Take ${number}`}>
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="font-display text-base uppercase text-foreground">Take {number}</h3>
        <span className="text-xs text-muted-foreground">{take.seconds} s · ${take.priceUsd.toFixed(2)}</span>
      </div>
      <div className={`flex items-center justify-center overflow-hidden rounded-md bg-black ${tall ? "aspect-[9/16]" : "aspect-video"}`}>
        {take.hasVideo
          ? <video controls playsInline preload="metadata" src={`/api/admin/reels/takes/${take.id}/video`} className="h-full w-full" aria-label={`The clip of take ${number}`} />
          : takePending(take)
            ? <span className="p-3 text-center text-sm text-white" role="status"><BusyLabel>Rendering…</BusyLabel><br />Usually about a minute. You can leave this page.</span>
            : <span className="p-3 text-center text-sm text-white">{take.status === "unresolved" ? "Unresolved" : "No clip"}</span>}
      </div>
      {take.error && <p className="text-xs text-destructive" role="alert">{take.error}</p>}
      {takePending(take) && Date.now() - Date.parse(take.createdAt) > SLOW_MS && (
        <button type="button" onClick={() => void run(reelsApi.collect(take.id))} className="min-h-[36px] text-left text-sm text-primary hover:underline">Look for the clip again (free)</button>
      )}
      <div role="group" aria-label={`Score take ${number}`} className="flex gap-1">
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n} type="button" aria-pressed={take.score === n} aria-label={`${n} out of 5`} onClick={() => void run(reelsApi.judge(take.id, { score: take.score === n ? null : n }))}
            className={`h-9 flex-1 rounded-md border text-sm ${take.score === n ? "border-primary bg-primary/10 text-foreground" : "border-border text-muted-foreground"}`}
          >{n}</button>
        ))}
      </div>
      <label className="text-xs text-muted-foreground">
        Notes
        <textarea value={notes} rows={3} maxLength={4000} className={`${inputClass} mt-1`} onChange={(e) => setNotes(e.target.value)} onBlur={() => { if (notes !== take.notes) void run(reelsApi.judge(take.id, { notes })); }} />
      </label>
      {error && <p className="text-xs text-destructive" role="alert">{error}</p>}
      <Changes now={texts(take)} before={before ? texts(before) : null} />
      <details className="text-xs text-muted-foreground">
        <summary className="cursor-pointer text-primary">The exact prompt</summary>
        <p className="mt-2 whitespace-pre-wrap break-words">{take.prompt}</p>
      </details>
      <Button variant="outline" size="sm" className="mt-auto" onClick={() => onStartFrom(take)}>Start from this take</Button>
    </article>
  );
}

/** `takes` newest first, as the server lists them. */
export function Takes({ takes, outfits, onChanged, onStartFrom }: { takes: ReelTakeView[]; outfits: ReelOutfitOption[]; onChanged: (t: ReelTakeView) => void; onStartFrom: (t: ReelTakeView) => void }) {
  if (!takes.length) return <p className="text-sm text-muted-foreground">No takes of this fact yet.</p>;
  return (
    <Scroller axis="x" className="flex items-stretch gap-3 pb-2">
      {takes.map((t, i) => (
        <Take key={t.id} take={t} number={takes.length - i} before={takes[i + 1] ?? null} outfits={outfits} onChanged={onChanged} onStartFrom={onStartFrom} />
      ))}
    </Scroller>
  );
}
