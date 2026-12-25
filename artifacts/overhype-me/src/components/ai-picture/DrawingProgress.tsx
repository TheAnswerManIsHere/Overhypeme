/**
 * @purpose The Overhype's drawing screen as a show (plan docs/plans/PLAN_DRAWING_SHOW.md, superseding PLAN_OVERHYPE_WHO.md C6's example and clock): the measured "usually takes" line, a bar paced by the picture's stored typical time, the dealt live animation (plan docs/plans/PLAN_DRAWING_SHOW_LIVE.md; LiveShow.tsx) and phrase set, the server's real Queued → Drawing → Ready, "taking longer than usual" past the picture's 90th percentile, and the reveal into the finished picture before the flow opens it.
 * @subsystem visual-pipeline
 *
 * Everything shown is a function of the picture's state and the elapsed time on
 * the server's clock, so leaving and returning resumes at the same point. Only
 * the server's `done` completes the bar or starts the reveal.
 *
 * The screen's own text re-renders four times a second; the show does not wait
 * for it. Each frame is drawn from the bar at that frame's own instant (Issue
 * #1896), so the show moves at the display's rate.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check } from "lucide-react";
import { Link } from "wouter";
import { useReducedMotion } from "framer-motion";
import type { MemberPictureState } from "./pictureApi";
import { barAt, DEFAULT_PACING, elapsedSince, isLongWait, typicalWords } from "./show/pacing";
import { dealCard, dealShow } from "./show/deal";
import { PHRASE_SETS, phraseAt } from "./show/phrases";
import { SHOWS } from "./show/roster";
import { smooth } from "./show/math";
import type { ShowMoment } from "./show/host";
import { useCelebrating } from "@/components/checkout/celebration/showing";
import { LiveShow } from "./LiveShow";

/** How long the reveal plays before Continue appears, whatever loaded. */
const REVEAL_MS = 2_400;
/**
 * Continue counts down from this many seconds, then moves on by itself (David,
 * Issue #1394): the member sees the finished picture here before the caption step opens on it.
 */
const CONTINUE_SECONDS = 10;
const STAGES: Array<{ key: "queued" | "drawing" | "done"; label: string }> = [
  { key: "queued", label: "Queued" },
  { key: "drawing", label: "Drawing" },
  { key: "done", label: "Ready" },
];
/** On a short screen the frame gives way, so the finished picture is seen above Continue (docs/plans/PLAN_BUTTONS_IN_VIEW.md, PI-8): what is around it takes about 20rem. */
const frameWidth = ({ ratio, max }: { ratio: string; max: string }) => `max(9rem, min(${max}, calc((100svh - 20rem) * ${ratio})))`;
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
  /** The making page's locked foot, where Continue goes. */
  foot?: HTMLElement | null;
}

export function DrawingProgress({ picture, readFailed, onContinue, foot }: Props) {
  const reduced = useReducedMotion() ?? false;
  const pacing = picture.pacing ?? null;
  const ordinal = picture.showOrdinal ?? null;
  const seed = picture.showSeed ?? 0;
  const { animation, set } = useMemo(() => ({
    animation: SHOWS[dealShow(seed, SHOWS.length, ordinal)]!,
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
  const at = (mono: number): ShowMoment => {
    const elapsedMs = elapsedRef.current = Math.max(elapsedRef.current, elapsedSince(read, mono));
    const sinceDoneMs = !done || doneAt.current === null ? null : Math.max(0, mono - doneAt.current);
    const held = barAt(elapsedMs, pacing);
    return {
      elapsedMs, sinceDoneMs, longWait: !done && isLongWait(elapsedMs, pacing),
      bar: sinceDoneMs === null ? held : held + (1 - held) * smooth(sinceDoneMs / 600),
    };
  };
  const { elapsedMs, sinceDoneMs, longWait, bar } = at(nowMono);

  // After the reveal, Continue counts down and then moves on by itself. Both
  // belong to this picture: the timer dies with this screen.
  const revealMs = reduced ? 0 : REVEAL_MS;
  // Under a purchase's celebration nobody is looking: the countdown starts, in full, once it has gone.
  const celebrating = useCelebrating();
  const [freeAt, setFreeAt] = useState<number | null>(null);
  useEffect(() => (celebrating ? () => setFreeAt(performance.now()) : undefined), [celebrating]);
  const waited = doneAt.current === null || freeAt === null ? 0 : Math.max(0, freeAt - doneAt.current - revealMs);
  const afterReveal = sinceDoneMs === null || celebrating ? -1 : sinceDoneMs - revealMs - waited;
  useEffect(() => {
    if (!done || !onContinue || celebrating || doneAt.current === null) return;
    const t = setTimeout(onContinue, Math.max(0, doneAt.current + revealMs + waited - performance.now()) + CONTINUE_SECONDS * 1000);
    return () => clearTimeout(t);
  }, [done, onContinue, revealMs, celebrating, waited]);

  const phrase = phraseAt({ set, subject: picture.subject ?? null, status: picture.status, bar, elapsedMs, medianMs: (pacing ?? DEFAULT_PACING).medianMs });
  const inFoot = (el: ReactNode) => (foot ? createPortal(el, foot) : el);
  const reached = done ? 2 : picture.status === "drawing" ? 1 : 0;
  const frame = FRAME[picture.aspectRatio ?? "portrait"] ?? FRAME.portrait;

  return (
    <section className="space-y-4 rounded-md border border-white/10 p-4" role="status" aria-live="polite" data-testid="ai-picture-drawing-progress"
      data-animation={animation} data-phrase-set={set}>
      {/* What is happening and what comes next, from the first frame (plan PLAN_OVERHYPE_GUIDANCE.md). */}
      {!done && (
        <div className="space-y-1" data-testid="ai-picture-drawing-guide">
          <p className="text-sm font-medium">We're drawing your AI Image now.</p>
          <p className="text-sm text-muted-foreground">
            When it's done you'll see it here, then you add the words. You can leave: it keeps drawing and will be waiting in{" "}
            <Link href="/library?tab=overhypes" className="underline" data-testid="ai-picture-drawing-library">your Library</Link>.
          </p>
        </div>
      )}
      {pacing && (
        <p className="text-sm text-muted-foreground" data-testid="ai-picture-typical">Usually takes {typicalWords(pacing.medianMs)}.</p>
      )}
      <LiveShow name={animation} figure={figure} still={reduced} frame={{ aspectRatio: frame.ratio, maxWidth: frameWidth(frame) }}
        done={done} imageUrl={done ? picture.imageUrl : null} moment={at} />
      <p className={`text-center font-display text-2xl ${done ? "text-primary" : ""}`} data-testid="ai-picture-phrase">{phrase}</p>
      <div className="h-2 w-full overflow-hidden rounded-full bg-white/10" aria-hidden>
        <div className="h-full rounded-full bg-primary" style={{ width: `${(bar * 100).toFixed(2)}%` }} data-testid="ai-picture-bar" />
      </div>
      {onContinue && afterReveal >= 0 && inFoot(
        <button type="button" onClick={onContinue} data-testid="ai-picture-continue"
          className="w-full rounded-md bg-primary px-4 py-3 font-display text-lg uppercase tracking-wide text-primary-foreground">
          Continue ({Math.max(1, CONTINUE_SECONDS - Math.floor(afterReveal / 1000))})
        </button>,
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
      {longWait && (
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
