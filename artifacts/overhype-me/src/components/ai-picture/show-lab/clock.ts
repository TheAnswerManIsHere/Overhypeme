/**
 * @purpose The drawing show lab's simulated clock (prototype phase, #2046; plan docs/plans/PLAN_DRAWING_SHOW_LAB.md): normal, slow and instant waits on the real pacing curve, with progress a function of time alone, never of play. PROTOTYPE.
 * @subsystem visual-pipeline
 */
import type { MemberPacing } from "../pictureApi";
import { barAt, isLongWait } from "../show/pacing";
import { clamp } from "../show/math";

/** The lab's pacing, passed explicitly so the long-wait line can show (isLongWait is silent without pacing). */
export const LAB_PACING: MemberPacing = { medianMs: 45_000, p90Ms: 90_000 };

export type WaitMode = "normal" | "slow" | "instant";

/** When the simulated picture is done, in ms after the start. */
export const DONE_AT: Record<WaitMode, number> = { normal: 45_000, slow: 120_000, instant: 0 };

/** How long the reveal takes once the picture is done (as the real screen: starts 0.3 s after done, over 1.6 s). */
const REVEAL_DELAY_MS = 300;
const REVEAL_MS = 1_600;

export interface ClockReading {
  progress: number;
  reveal: number;
  done: boolean;
  longWait: boolean;
  elapsedMs: number;
}

/**
 * The clock at `elapsedMs` since the start in `mode`. Pure: no input of any
 * kind reaches it, which is the lab's guarantee that play never moves progress.
 */
export function readClock(mode: WaitMode, elapsedMs: number): ClockReading {
  const doneAt = DONE_AT[mode];
  const t = Math.max(0, elapsedMs);
  const done = t >= doneAt;
  const held = barAt(Math.min(t, doneAt), LAB_PACING);
  if (!done) return { progress: held, reveal: 0, done, longWait: isLongWait(t, LAB_PACING), elapsedMs: t };
  const since = t - doneAt;
  // Instant starts complete: the bar is full and the reveal begins at once.
  if (mode === "instant") return { progress: 1, reveal: clamp(since / REVEAL_MS), done, longWait: false, elapsedMs: t };
  return {
    progress: held + (1 - held) * clamp(since / 600),
    reveal: clamp((since - REVEAL_DELAY_MS) / REVEAL_MS),
    done,
    longWait: false,
    elapsedMs: t,
  };
}

/** "Drawing…", "Taking longer than usual…" or "Ready": the stage line the harness shows. */
export function stageLine(r: ClockReading): string {
  if (r.done) return "Ready";
  return r.longWait ? "Taking a little longer than usual — still drawing" : "Drawing your picture…";
}
