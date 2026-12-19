/**
 * @purpose The lab's quality ladder (prototype phase, #2046): steps a sample down only when its frame rate is genuinely unusable, so a steady 30 fps phone (iPhone Low Power Mode) keeps the animation. PROTOTYPE.
 * @subsystem visual-pipeline
 */

/** 0–2 are animated levels; 3 is the harness's still image. */
export type Level = 0 | 1 | 2 | 3;

/** Below this sustained rate a level is unusable. 30 fps passes comfortably. */
export const UNUSABLE_FPS = 20;
/** Seconds of sustained low rate before stepping down. */
export const SUSTAIN_S = 2.5;
/** Seconds to ignore after a start or a step (shader compiles, first-frame hitches). */
export const SETTLE_S = 1.5;

export interface Ladder {
  level: Level;
  /** Feed one frame's duration in seconds; returns the new level when it steps, else null. */
  tick(dtSeconds: number): Level | null;
  /** The recent frame rate, for the debug line. */
  fps(): number;
}

export function createLadder(start: Level = 0): Ladder {
  let level: Level = start;
  let settle = SETTLE_S;
  let low = 0;
  let avg = 1 / 60;
  return {
    get level() { return level; },
    tick(dt) {
      // Background tabs and long stalls are not the renderer's fault: ignore frames over 0.5 s.
      if (!(dt > 0) || dt > 0.5) return null;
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
    fps() { return 1 / avg; },
  };
}

/** Render scale for an animated level, multiplied into the capped device pixel ratio. */
export const LEVEL_SCALE: Record<0 | 1 | 2, number> = { 0: 1, 1: 0.7, 2: 0.5 };
