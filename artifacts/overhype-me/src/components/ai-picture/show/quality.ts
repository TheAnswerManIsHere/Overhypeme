/**
 * @purpose The quality ladder: steps a show down only when its frame rate is genuinely unusable, so a steady 30 fps phone keeps the animation (plan docs/plans/PLAN_DRAWING_SHOW_LIVE.md).
 * @subsystem visual-pipeline
 */

import type { QualityLevel } from "./types";

/** The animated levels, then 3: the still image. */
export type Level = QualityLevel | 3;

/** Below this sustained rate a level is unusable. 30 fps passes comfortably. */
const UNUSABLE_FPS = 20;
/** Seconds of sustained low rate before stepping down. */
const SUSTAIN_S = 2.5;
/** The most one frame can count for, so a lone stall is never a verdict but a phone this slow all the time is. */
const LONGEST_FRAME_S = 0.5;
/** Seconds to ignore after a start or a step (shader compiles, first-frame hitches). */
const SETTLE_S = 1.5;

export interface Ladder {
  level: Level;
  /** Feed one frame's duration in seconds; returns the new level when it steps, else null. */
  tick(dtSeconds: number): Level | null;
}

export function createLadder(): Ladder {
  let level: Level = 0;
  let settle = SETTLE_S;
  let low = 0;
  let avg = 1 / 60;
  return {
    get level() { return level; },
    tick(dt) {
      if (!(dt > 0)) return null;
      dt = Math.min(dt, LONGEST_FRAME_S);
      avg = avg * 0.9 + dt * 0.1;
      if (settle > 0) { settle -= dt; return null; }
      if (level >= 3) return null;
      if (1 / avg < UNUSABLE_FPS) low += dt; else low = Math.max(0, low - dt * 2);
      if (low < SUSTAIN_S) return null;
      level = (level + 1) as Level;
      low = 0;
      settle = SETTLE_S;
      avg = 1 / 60;
      return level;
    },
  };
}

/** Render scale for an animated level, multiplied into the capped device pixel ratio. */
export const LEVEL_SCALE: Record<QualityLevel, number> = { 0: 1, 1: 0.7, 2: 0.5 };
