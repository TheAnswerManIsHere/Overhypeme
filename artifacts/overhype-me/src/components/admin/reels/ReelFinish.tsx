/** PROTOTYPE (Issue #2235): the announcer and the captions of a video gag's chosen clip: which words the voice leans on and which are orange, its readings and their pace, and the captions' place and look, played together as the finished video. */
import { useState, type ReactNode } from "react";
import { AlertTriangle, Mic, RotateCcw } from "lucide-react";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import type { ReelTakeView } from "@workspace/api-zod/reelDirection";
import { captionFontIdFromStored } from "@workspace/api-zod";
import { REEL_CAPTION_PLACE, REEL_CAPTION_SIZE, REEL_SPEED, REEL_WAIT, markAt, reelReadingPriceUsd, reelScript, withMark, type ReelCaptions, type ReelMark } from "@workspace/api-zod/reelVoice";
import { AdvancedOptionsSheet } from "@/components/overhype-builder/wizard/step2-image/AdvancedOptionsSheet";
import { VerticalPositionSlider } from "@/components/overhype-builder/wizard/step2-image/sliders/VerticalPositionSlider";
import { BarButton, GagFrame, Stage } from "../workspace/GagFrame";
import { Choices, Section } from "./fields";
import { REEL_ORANGE, ReelPlayer } from "./ReelPlayer";
import type { ReelFinishing } from "./useReelFinish";

const PAUSES = [{ value: "none", label: "No wait" }, { value: "short", label: "Short wait" }, { value: "long", label: "Long wait" }] as const;
const amber = "text-amber-700 dark:text-amber-400";
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const cents = (usd: number) => `${Math.max(1, Math.round(usd * 100))}¢`;

export function ReelFinish({ active, steps, next, take, src, finish: x, readOnly }: {
  active: boolean; steps: ReactNode; next?: ReactNode; take: ReelTakeView; src: string; finish: ReelFinishing; readOnly: boolean;
}) {
  const { f, change, words, readings, reading, phrases, pacing, cues } = x;
  const [picked, setPicked] = useState<number | null>(null);
  const mark = (i: number, c: Partial<ReelMark>) => change((d) => ({ ...d, marks: withMark(d.marks, i, c) }));
  const look = (c: Partial<ReelCaptions>) => change((d) => ({ ...d, captions: { ...d.captions, ...c } }));
  const on = picked === null ? null : markAt(f.marks, picked);
  const last = phrases[phrases.length - 1];
  const over = last ? last.end - take.seconds : 0;
  const nudge = (kind: "waits" | "speeds", i: number, by: number, r: { min: number; max: number }) =>
    x.setPacing({ ...pacing, [kind]: pacing[kind].map((n, k) => (k === i ? Math.round(Math.min(r.max, Math.max(r.min, n + by)) * 100) / 100 : n)) });
  const price = cents(reelReadingPriceUsd(reelScript(words, f.marks).text));

  return (
    <GagFrame
      active={active} steps={steps} next={next} data-testid="reel-finish" data-reel-gag={take.gagId}
      words={
        <div className="space-y-5">
          <section className="space-y-3" aria-label="The words" data-testid="reel-words">
            <div>
              <h2 className="font-display text-base uppercase tracking-wide text-foreground">The words</h2>
              <p className="text-xs text-muted-foreground">Tap a word to stress it, wait after it, or turn it orange. Marks stay with the fact, so every name is read the same way.</p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {words.map((w, i) => {
                const m = markAt(f.marks, i);
                return (
                  <button
                    key={i} type="button" aria-pressed={picked === i} onClick={() => setPicked(picked === i ? null : i)} data-testid="reel-word"
                    aria-label={`${w}${m.stress ? ", stressed" : ""}${m.orange ? ", orange" : ""}${m.pause === "none" ? "" : `, ${m.pause} wait after`}`}
                    className={`min-h-11 rounded-md border px-2.5 text-base ${picked === i ? "border-primary ring-2 ring-primary/40" : "border-border"} ${m.stress ? "font-black uppercase" : ""}`}
                  >
                    <span className={m.orange ? "border-b-4" : ""} style={m.orange ? { borderColor: REEL_ORANGE } : undefined}>{w}</span>
                    {m.pause !== "none" && <span aria-hidden className="ml-1 text-primary">{m.pause === "long" ? "···" : "·"}</span>}
                  </button>
                );
              })}
            </div>
            {picked !== null && on && (
              <div className="flex flex-wrap items-center gap-x-5 gap-y-3 rounded-md border border-primary/40 bg-primary/5 p-3" data-testid="reel-word-marks">
                <span className="text-sm font-bold text-foreground">{words[picked]}</span>
                <label className="flex min-h-9 items-center gap-2 text-sm"><Switch checked={on.stress} onCheckedChange={(v) => mark(picked, { stress: v })} data-testid="mark-stress" /> Stress it</label>
                <label className="flex min-h-9 items-center gap-2 text-sm"><Switch checked={on.orange} onCheckedChange={(v) => mark(picked, { orange: v })} data-testid="mark-orange" /> Orange</label>
                {picked < words.length - 1 && <Choices label="Wait after this word" value={on.pause} options={PAUSES} onChange={(pause) => mark(picked, { pause })} />}
              </div>
            )}
          </section>

          <Section title="The announcer's pace" line={reading ? "Changes here are free: they move the reading you have." : "Ask for a reading first."} testId="reel-pace"
            action={x.paced ? <BarButton onClick={() => x.setPacing(null)} data-testid="reel-pace-reset"><RotateCcw className="h-4 w-4" /> As it was read</BarButton> : undefined}>
            {phrases.length > 0 && (
              <ul className="space-y-2">
                {phrases.map((p, i) => {
                  const said = p.words.map((w) => w.text).join(" ");
                  return (
                    <li key={i} className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md border border-border p-2" data-testid="reel-phrase">
                      <span className="min-w-40 flex-1 text-sm text-foreground">{said}<span className="block text-xs tabular-nums text-muted-foreground">at {p.at.toFixed(1)} s</span></span>
                      <Stepper label={i === 0 ? "Comes in after" : "Wait before"} of={said} value={`${pacing.waits[i]!.toFixed(1)} s`} onStep={(d) => nudge("waits", i, d * REEL_WAIT.step, REEL_WAIT)} />
                      <Stepper label="Speed" of={said} value={`${Math.round(pacing.speeds[i]! * 100)}%`} onStep={(d) => nudge("speeds", i, d * REEL_SPEED.step, REEL_SPEED)} />
                    </li>
                  );
                })}
              </ul>
            )}
            {over > 0 && <p className={`text-sm ${amber}`} role="status" data-testid="reel-voice-long">The voice runs {over.toFixed(1)} s past the end of the clip. Shorten the waits, speed it up, or render a longer clip.</p>}
          </Section>

          <Section title="Captions" testId="reel-captions"
            action={<label className="flex min-h-9 items-center gap-2 text-sm">Show them <Switch checked={f.captions.on} onCheckedChange={(v) => look({ on: v })} data-testid="captions-on" /></label>}>
            {f.captions.on && (
              <div className="space-y-5">
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs uppercase tracking-wider text-muted-foreground"><span>Font size</span><span className="tabular-nums">{f.captions.size}%</span></div>
                  <Slider aria-label="Font size" value={[f.captions.size]} min={REEL_CAPTION_SIZE.min} max={REEL_CAPTION_SIZE.max} step={5} onValueChange={([n]) => { if (n !== undefined) look({ size: n }); }} />
                </div>
                <VerticalPositionSlider label="Position" value={f.captions.y} min={REEL_CAPTION_PLACE.min} max={REEL_CAPTION_PLACE.max} onChange={(y) => look({ y })} />
                <AdvancedOptionsSheet
                  value={{ fontFamily: f.captions.font, textColor: f.captions.color, outlineColor: f.captions.outline, textEffect: f.captions.effect, allCaps: f.captions.allCaps }}
                  onChange={(o) => look({ font: captionFontIdFromStored(o.fontFamily), color: o.textColor ?? "#ffffff", outline: o.outlineColor ?? "#000000", effect: o.textEffect ?? "outline", allCaps: o.allCaps !== false })}
                />
              </div>
            )}
          </Section>
        </div>
      }
      stage={<Stage tall="part"><ReelPlayer src={src} tall={take.direction.shape === "tall"} seconds={take.seconds} track={x.track} cues={cues} captions={f.captions} label="The chosen clip with the announcer and captions" /></Stage>}
      note={
        <>
          {readings !== null && !reading && <p className="text-muted-foreground">No announcer yet. Mark the words, then press Read it aloud.</p>}
          {reading && !x.track && <p><BusyLabel>Loading the announcer…</BusyLabel></p>}
          {x.stale && <p className={amber} data-testid="reel-voice-stale">You have changed the stress or waits since this reading. Read it aloud again to hear them.</p>}
        </>
      }
      details={readings && readings.length > 0 && (
        <div className="space-y-2" data-testid="reel-readings">
          <p className="text-xs font-semibold text-foreground">Readings</p>
          <ul className="space-y-1">
            {readings.map((r, i) => (
              <li key={r.id} className="flex flex-wrap items-center gap-2 text-xs">
                <span className="min-w-40 flex-1 text-foreground">Reading {readings.length - i}<span className="text-muted-foreground"> · {when(r.createdAt)}</span>{r.error && <span className="block text-destructive">{r.error}</span>}</span>
                {r.status === "asking" ? <BusyLabel>Reading…</BusyLabel> : r.status === "done" && (
                  <BarButton aria-pressed={r.id === f.readingId} onClick={() => change((d) => ({ ...d, readingId: r.id, marks: r.marks.length ? r.marks.map((m, k) => ({ ...m, orange: markAt(d.marks, k).orange })) : d.marks }))} disabled={r.id === f.readingId}>
                    {r.id === f.readingId ? "In use" : "Use it"}
                  </BarButton>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      message={x.error && <p className="flex items-start gap-1.5 text-sm text-destructive" role="alert"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /><span>{x.error}</span></p>}
      bar={
        <>
          <span className="text-xs text-muted-foreground" role="status" data-testid="finish-saved">{x.saved === "saved" ? "Saved" : x.saved === "saving" ? <BusyLabel>Saving…</BusyLabel> : "Not saved"}</span>
          {x.saved === "failed" && <BarButton onClick={() => void x.save()}>Save again</BarButton>}
          <BarButton strong onClick={() => void x.read()} disabled={x.sending || readOnly || words.length === 0} data-testid="reel-read-aloud">
            {x.sending ? <BusyLabel>Reading…</BusyLabel> : <><Mic aria-hidden className="h-4 w-4" /> {readings?.length ? "Read it again" : "Read it aloud"} · {price}</>}
          </BarButton>
        </>
      }
    />
  );
}

function Stepper({ label, of, value, onStep }: { label: string; of: string; value: string; onStep: (by: 1 | -1) => void }) {
  const button = "h-9 w-9 rounded-sm border border-border text-lg leading-none text-foreground hover:bg-muted";
  return (
    <div role="group" aria-label={`${label}: ${of}`} className="flex items-center gap-1 text-xs text-muted-foreground">
      <span className="mr-1">{label}</span>
      <button type="button" className={button} aria-label={`${label}, less`} onClick={() => onStep(-1)}>−</button>
      <span className="w-12 text-center tabular-nums text-foreground">{value}</span>
      <button type="button" className={button} aria-label={`${label}, more`} onClick={() => onStep(1)}>+</button>
    </div>
  );
}
