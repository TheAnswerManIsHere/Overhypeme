/**
 * @purpose PROTOTYPE (Issue #2235): plays a Reel's clip with the announcer over it and the captions on it, as the finished video will be, with nothing rendered: the clip's own sound steps back while the voice speaks.
 * @subsystem visual-pipeline
 */
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { Pause, Play } from "lucide-react";
import { captionFontById, captionFontStack } from "@workspace/api-zod";
import { cueAt, quietSpans, type ReelCaptions, type ReelCue, type ReelPlaced } from "@workspace/api-zod/reelVoice";
import { useCaptionFont } from "@/lib/captionFontLoader";

export const REEL_ORANGE = "#ff6600";
/** How far the clip's own sound is turned down under the voice. */
const DUCKED = 0.3;
/** The voice may drift this far from the picture before it is set right. */
const DRIFT_S = 0.08;

export interface VoiceTrack { samples: Float32Array; rate: number; placed: ReelPlaced[] }

interface Desk { ctx: AudioContext; bed: GainNode; voice: AudioBufferSourceNode | null; startedAt: number; from: number }

const clock = (s: number) => `0:${String(Math.floor(s)).padStart(2, "0")}`;

export function ReelPlayer({ src, tall, seconds, track, cues, captions, label }: {
  src: string; tall: boolean; seconds: number; track: VoiceTrack | null; cues: ReelCue[]; captions: ReelCaptions; label: string;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const desk = useRef<Desk | null>(null);
  const [playing, setPlaying] = useState(false);
  const [at, setAt] = useState(0);
  /** The clip's own shape, once it is known. */
  const [shape, setShape] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const now = useRef(track);
  now.current = track;

  const hush = useCallback(() => {
    const d = desk.current;
    if (!d?.voice) return;
    d.voice.onended = null;
    try { d.voice.stop(); } catch { /* it had already ended */ }
    d.voice.disconnect();
    d.voice = null;
  }, []);

  /** Start the voice from where the picture is. */
  const speak = useCallback(() => {
    const d = desk.current;
    const v = video.current;
    const t = now.current;
    hush();
    if (!d || !v || v.paused) return;
    const from = v.currentTime;
    const g = d.bed.gain;
    g.cancelScheduledValues(0);
    const spans = t ? quietSpans(t.placed) : [];
    g.setValueAtTime(spans.some((s) => from >= s.from && from < s.to) ? DUCKED : 1, d.ctx.currentTime);
    for (const s of spans) {
      const start = d.ctx.currentTime + s.from - from;
      const stop = d.ctx.currentTime + s.to - from;
      if (s.from > from) g.setTargetAtTime(DUCKED, Math.max(d.ctx.currentTime, start - 0.12), 0.04);
      if (s.to > from) g.setTargetAtTime(1, stop + 0.05, 0.15);
    }
    if (!t || from >= t.samples.length / t.rate) return;
    const buffer = d.ctx.createBuffer(1, t.samples.length, t.rate);
    buffer.getChannelData(0).set(t.samples);
    const source = d.ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(d.ctx.destination);
    source.onended = () => { if (desk.current?.voice === source) desk.current.voice = null; };
    source.start(0, from);
    d.voice = source;
    d.startedAt = d.ctx.currentTime;
    d.from = from;
  }, [hush]);

  useEffect(() => { if (playing) speak(); }, [track, playing, speak]);
  useEffect(() => () => { hush(); void desk.current?.ctx.close(); desk.current = null; }, [hush]);

  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    const tick = () => {
      const v = video.current;
      const d = desk.current;
      if (v) {
        setAt(v.currentTime);
        if (d?.voice && !v.seeking && Math.abs(d.from + d.ctx.currentTime - d.startedAt - v.currentTime) > DRIFT_S) speak();
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, speak]);

  const toggle = async () => {
    const v = video.current;
    if (!v) return;
    if (!v.paused) { v.pause(); return; }
    // Sound may only be opened by a press, and a clip's sound can be taken over only once.
    if (!desk.current && typeof AudioContext !== "undefined") {
      const ctx = new AudioContext();
      const bed = ctx.createGain();
      ctx.createMediaElementSource(v).connect(bed).connect(ctx.destination);
      desk.current = { ctx, bed, voice: null, startedAt: 0, from: 0 };
    }
    try {
      await desk.current?.ctx.resume();
      if (v.ended || v.currentTime >= seconds - 0.05) v.currentTime = 0;
      await v.play();
      setFailed(false);
    } catch { setFailed(true); }
  };

  // Standing still, there is always a caption to look at while its look is changed.
  const cue = cueAt(cues, at) ?? (playing ? null : cues.find((c) => c.from >= at) ?? cues[cues.length - 1] ?? null);
  const ratio = shape ?? (tall ? 9 / 16 : 16 / 9);

  return (
    <div className="flex h-full w-full flex-col">
      <div className="flex min-h-0 flex-1 items-center justify-center" style={{ containerType: "size" }}>
        <div className="relative overflow-hidden" style={{ width: `min(100cqw, calc(100cqh * ${ratio}))`, aspectRatio: String(ratio), containerType: "size" }} data-testid="reel-frame">
          <video
            ref={video} playsInline preload="auto" src={src} aria-label={label} className="h-full w-full" onClick={() => void toggle()}
            onPlaying={() => { setPlaying(true); speak(); }} onPause={() => { setPlaying(false); hush(); }} onWaiting={hush}
            onLoadedMetadata={(e) => { const v = e.currentTarget; if (v.videoWidth && v.videoHeight) setShape(v.videoWidth / v.videoHeight); }}
            onSeeked={() => { setAt(video.current?.currentTime ?? 0); speak(); }} onError={() => setFailed(true)}
          />
          {captions.on && cue && <ReelCaption cue={cue} look={captions} />}
        </div>
      </div>
      {failed && <p className="bg-black px-3 py-1 text-xs text-red-300" role="alert">The clip did not play. Press play to try again.</p>}
      <div className="flex shrink-0 items-center gap-2 bg-black px-2 text-white">
        <button type="button" onClick={() => void toggle()} aria-label={playing ? "Pause" : "Play"} data-testid="reel-play" className="flex h-11 w-11 items-center justify-center">
          {playing ? <Pause className="h-5 w-5" /> : <Play className="h-5 w-5" />}
        </button>
        <input
          type="range" min={0} max={seconds} step={0.05} value={Math.min(at, seconds)} aria-label="Place in the clip" className="min-w-0 flex-1 accent-primary"
          onChange={(e) => { const t = Number(e.target.value); setAt(t); if (video.current) video.current.currentTime = t; }}
        />
        <span className="text-xs tabular-nums">{clock(at)} / {clock(seconds)}</span>
      </div>
    </div>
  );
}

/** One caption, sized to the frame it sits in. */
export function ReelCaption({ cue, look }: { cue: ReelCue; look: ReelCaptions }) {
  const { status } = useCaptionFont(look.font);
  if (status !== "ready") return null;
  const font = captionFontById(look.font);
  const size = ((cue.big ? 17 : 6.5) * look.size) / 100;
  const style: CSSProperties = {
    top: `${look.y}%`, fontFamily: captionFontStack(font), fontWeight: font.weight, fontSize: `${size}cqmin`, color: look.color, lineHeight: 1.15, textWrap: "balance",
    ...(look.effect === "outline" ? { WebkitTextStroke: `${size * 0.16}cqmin ${look.outline}`, paintOrder: "stroke fill", strokeLinejoin: "round" } : {}),
    ...(look.effect === "shadow" ? { textShadow: `${size * 0.06}cqmin ${size * 0.06}cqmin ${size * 0.18}cqmin rgba(0,0,0,.85)` } : {}),
  };
  return (
    <p className={`pointer-events-none absolute inset-x-[5%] -translate-y-1/2 break-words text-center ${look.allCaps ? "uppercase" : ""}`} style={style} data-testid="reel-caption">
      {cue.words.map((w, i) => <span key={i}>{i > 0 && " "}<span style={w.orange ? { color: REEL_ORANGE } : undefined}>{w.text}</span></span>)}
    </p>
  );
}
