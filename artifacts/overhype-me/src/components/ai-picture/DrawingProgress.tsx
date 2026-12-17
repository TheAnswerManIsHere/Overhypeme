/**
 * @purpose The Overhype's drawing screen as a show (plan docs/plans/PLAN_DRAWING_SHOW.md, superseding PLAN_OVERHYPE_WHO.md C6's example and clock): the measured "usually takes" line, a bar paced by the picture's stored typical time, the dealt animation and phrase set, the server's real Queued → Drawing → Ready, "taking longer than usual" past the picture's 90th percentile, and the reveal into the finished picture before the flow opens it.
 * @subsystem visual-pipeline
 *
 * Everything shown is a function of the picture's state and the elapsed time on
 * the server's clock, so leaving and returning resumes at the same point. Only
 * the server's `done` completes the bar or starts the reveal.
 *
 * The screen's own text re-renders four times a second; the canvas does not
 * wait for it. Each frame is drawn from the bar and the reveal at that frame's
 * own instant (Issue #1896), so the show moves at the display's rate.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Check } from "lucide-react";
import { Link } from "wouter";
import { useReducedMotion } from "framer-motion";
import type { MemberPictureState } from "./pictureApi";
import { barAt, DEFAULT_PACING, elapsedSince, isLongWait, typicalWords } from "./show/pacing";
import { dealCard } from "./show/deal";
import { PHRASE_SETS, phraseAt } from "./show/phrases";
import { ANIMATIONS, createShow, type ShowRenderer } from "./show/animations";
import { clamp, smooth } from "./show/math";

/** How long the reveal plays before Continue appears, whatever loaded. */
const REVEAL_MS = 2_400;
/**
 * Continue counts down from this many seconds, then moves on by itself (David,
 * Issue #1394): the member sees the finished picture here before its page opens.
 */
const CONTINUE_SECONDS = 10;
const STAGES: Array<{ key: "queued" | "drawing" | "done"; label: string }> = [
  { key: "queued", label: "Queued" },
  { key: "drawing", label: "Drawing" },
  { key: "done", label: "Ready" },
];
const FRAME: Record<MemberPictureState["aspectRatio"] & string, { ratio: string; max: string }> = {
  landscape: { ratio: "16 / 9", max: "100%" },
  square: { ratio: "1 / 1", max: "22rem" },
  portrait: { ratio: "9 / 16", max: "17rem" },
};

interface Props {
  picture: MemberPictureState;
  /** The last status read failed; the page is still retrying. */
  readFailed: boolean;
  /**
   * The member tapped Continue, or its countdown ran out: the flow may open the
   * picture. Never called before `done`; never called after this screen is gone.
   */
  onContinue?: () => void;
}

export function DrawingProgress({ picture, readFailed, onContinue }: Props) {
  const reduced = useReducedMotion() ?? false;
  const pacing = picture.pacing ?? null;
  const ordinal = picture.showOrdinal ?? null;
  const seed = picture.showSeed ?? 0;
  const { animation, set } = useMemo(() => ({
    animation: ANIMATIONS[dealCard(seed, "animation", ANIMATIONS.length, ordinal)]!,
    set: dealCard(seed, "phrases", PHRASE_SETS.length, ordinal),
  }), [seed, ordinal]);
  const figure = picture.figure ?? "human";
  const done = picture.status === "done";

  // Elapsed time on the server's clock: rebased on every read, advanced by this page's own monotonic clock.
  const read = useMemo(
    () => ({ serverNow: picture.serverNow ?? new Date().toISOString(), createdAt: picture.createdAt, readAtMono: performance.now() }),
    [picture.serverNow, picture.createdAt],
  );
  const [nowMono, setNowMono] = useState(() => performance.now());
  useEffect(() => {
    const t = setInterval(() => setNowMono(performance.now()), 250);
    return () => clearInterval(t);
  }, []);
  const elapsedRef = useRef(0);
  const doneAt = useRef<number | null>(null);
  if (done && doneAt.current === null) doneAt.current = performance.now();
  /**
   * The show at one instant of this page's monotonic clock: the one definition
   * the screen's text and every canvas frame are both drawn from. The bar never
   * moves backward: the elapsed time it is drawn from only grows, whoever asks.
   */
  const at = (mono: number) => {
    const elapsed = elapsedRef.current = Math.max(elapsedRef.current, elapsedSince(read, mono));
    const sinceDone = doneAt.current === null ? 0 : Math.max(0, (mono - doneAt.current) / 1000);
    const held = barAt(elapsed, pacing);
    return {
      elapsed, sinceDone,
      bar: done ? held + (1 - held) * smooth(sinceDone / 0.6) : held,
      reveal: done ? clamp((sinceDone - 0.3) / 1.6) : 0,
    };
  };
  const { elapsed, sinceDone, bar } = at(nowMono);

  // After the reveal, Continue counts down and then moves on by itself. Both
  // belong to this picture: the timer dies with this screen.
  const revealMs = reduced ? 0 : REVEAL_MS;
  const afterReveal = done ? sinceDone * 1000 - revealMs : -1;
  useEffect(() => {
    if (!done || !onContinue) return;
    const t = setTimeout(onContinue, revealMs + CONTINUE_SECONDS * 1000);
    return () => clearTimeout(t);
  }, [done, onContinue, revealMs]);

  const phrase = phraseAt({ set, subject: picture.subject ?? null, status: picture.status, bar, elapsedMs: elapsed, medianMs: (pacing ?? DEFAULT_PACING).medianMs });
  const reached = done ? 2 : picture.status === "drawing" ? 1 : 0;
  const frame = FRAME[picture.aspectRatio ?? "portrait"] ?? FRAME.portrait;

  return (
    <section className="space-y-4 rounded-md border border-white/10 p-4" role="status" aria-live="polite" data-testid="ai-picture-drawing-progress"
      data-animation={animation} data-phrase-set={set}>
      {/* What is happening and what comes next, from the first frame (plan PLAN_OVERHYPE_GUIDANCE.md). */}
      {!done && (
        <div className="space-y-1" data-testid="ai-picture-drawing-guide">
          <p className="text-sm font-medium">We're drawing your Overhype now.</p>
          <p className="text-sm text-muted-foreground">
            When it's done you'll see it here, then it opens on its own page. You can leave: it keeps drawing and will be waiting in{" "}
            <Link href="/library" className="underline" data-testid="ai-picture-drawing-library">Library → My Overhypes</Link>.
          </p>
        </div>
      )}
      {pacing && (
        <p className="text-sm text-muted-foreground" data-testid="ai-picture-typical">Usually takes {typicalWords(pacing.medianMs)}.</p>
      )}
      <div className="mx-auto w-full overflow-hidden rounded bg-black" style={{ aspectRatio: frame.ratio, maxWidth: frame.max }} aria-hidden>
        <ShowCanvas animation={animation} figure={figure} sample={at}
          imageUrl={done ? picture.imageUrl : null} still={reduced} />
      </div>
      <p className={`text-center font-display text-2xl ${done ? "text-primary" : ""}`} data-testid="ai-picture-phrase">{phrase}</p>
      <div className="h-2 w-full overflow-hidden rounded-full bg-white/10" aria-hidden>
        <div className="h-full rounded-full bg-primary" style={{ width: `${(bar * 100).toFixed(2)}%` }} data-testid="ai-picture-bar" />
      </div>
      {onContinue && afterReveal >= 0 && (
        <button type="button" onClick={onContinue} data-testid="ai-picture-continue"
          className="w-full rounded-md bg-primary px-4 py-3 font-display text-lg uppercase tracking-wide text-primary-foreground">
          Continue ({Math.max(1, CONTINUE_SECONDS - Math.floor(afterReveal / 1000))})
        </button>
      )}
      <ol className="flex justify-between text-sm" data-testid="ai-picture-drawing-stages">
        {STAGES.map((stage, i) => {
          const isDone = i < reached;
          const current = i === reached;
          return (
            <li key={stage.key} className={`flex items-center gap-1 ${current ? "font-semibold text-white" : isDone ? "text-white/80" : "text-white/40"}`}
              aria-current={current ? "step" : undefined} data-testid={`ai-picture-stage-${stage.key}`}>
              {isDone ? <Check className="h-4 w-4 text-primary" aria-label="done" /> : <span className={`h-2 w-2 rounded-full ${current ? "bg-primary" : "bg-white/30"}`} aria-hidden />}
              {stage.label}
            </li>
          );
        })}
      </ol>
      {!done && isLongWait(elapsed, pacing) && (
        <p className="text-sm text-muted-foreground" data-testid="ai-picture-long-wait">
          Taking longer than usual, but it'll keep going.
        </p>
      )}
      {readFailed && (
        <p className="text-sm text-amber-400" data-testid="ai-picture-read-failed">Couldn't check — retrying.</p>
      )}
    </section>
  );
}

interface CanvasProps {
  animation: (typeof ANIMATIONS)[number];
  figure: "human" | "pet";
  /** The bar and the reveal at an instant of the page's monotonic clock; asked once per frame. */
  sample: (mono: number) => { bar: number; reveal: number };
  imageUrl: string | null;
  /** Reduced motion: one still frame of the formed figure, no loop. */
  still: boolean;
}

/** The animation's canvas. Each frame asks for the bar and reveal at its own instant; paused while the page is hidden. */
function ShowCanvas({ animation, figure, sample, imageUrl, still }: CanvasProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const show = useRef<ShowRenderer | null>(null);
  // The latest render's sampler: it closes over the newest server read, and a frame never waits for a render to use it.
  const live = useRef(sample);
  live.current = sample;

  useEffect(() => {
    const cv = ref.current;
    if (!cv || typeof cv.getContext !== "function" || !cv.getContext("2d")) return;
    const s = createShow(cv, animation, figure);
    show.current = s;
    const start = performance.now();
    let last = start, raf = 0;
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (!document.hidden) {
        const { bar, reveal } = live.current(now);
        s.frame(bar / 0.97, reveal, (now - start) / 1000, dt);
      }
      raf = requestAnimationFrame(tick);
    };
    if (still) s.still();
    else raf = requestAnimationFrame(tick);
    // A burst of resizes (a phone's address bar, a rotation) re-lays the show once.
    let pending = 0;
    const onResize = () => { cancelAnimationFrame(pending); pending = requestAnimationFrame(() => s.resize()); };
    window.addEventListener("resize", onResize);
    return () => { cancelAnimationFrame(raf); cancelAnimationFrame(pending); window.removeEventListener("resize", onResize); show.current = null; };
  }, [animation, figure, still]);

  // Reduced motion has no frame loop to reveal the picture, so once it loads it
  // is painted finished, at full strength, in one static step; an image that
  // never loads leaves the still figure (Issue #1394; PR #1395 round 1).
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!imageUrl) return;
    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (cancelled || !show.current) return;
      show.current.setPicture(img);
      if (still) { show.current.finished(); setShown(true); }
    };
    img.src = imageUrl;
    return () => { cancelled = true; };
  }, [imageUrl, still]);

  return <canvas ref={ref} className="block h-full w-full" style={{ opacity: still && !shown ? 0.6 : 1 }}
    data-testid="ai-picture-show-canvas" data-finished={shown ? "1" : undefined} />;
}
