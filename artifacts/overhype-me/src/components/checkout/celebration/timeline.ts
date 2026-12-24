/**
 * @purpose The celebration's story clock (docs/plans/PLAN_PURCHASE_CELEBRATION.md): the finale comes by itself, or on the buyer's tap once it is near; touching never cuts the story short, and still playing near the end holds it open. Also the limit on full-screen flashes.
 * @subsystem membership
 */
/** The finale waits from `from` for a tap and comes anyway at `to`; `tail` is what follows it. Seconds. */
export interface Shape { from: number; to: number; tail: number }
/** Legendary's story is told this much slower than its scenes count (David, Q6: "maybe 20%"), so every cue keeps its place. */
export const PACE = 1.2;
export const LEGENDARY: Shape = { from: 5.2 * PACE, to: 6.7 * PACE, tail: 3.6 * PACE };
export const PACK: Shape = { from: 1.9, to: 2.6, tail: 2.7 };
/** How long it stays after the last touch, when that is later than its own end. */
export const LINGER = 3;

export interface Timeline {
  /** Seconds into the story. */
  readonly t: number;
  /** When the finale came, or null. */
  readonly finaleAt: number | null;
  /** A tap now would set it off. */
  readonly ready: boolean;
  readonly over: boolean;
  /** Advance; `touching` while a finger is down, `tapped` when one landed this frame. */
  tick(dt: number, touching: boolean, tapped: boolean): void;
}

export function createTimeline(shape: Shape): Timeline {
  let t = 0, finaleAt: number | null = null, lastTouch = -Infinity;
  return {
    get t() { return t; },
    get finaleAt() { return finaleAt; },
    get ready() { return finaleAt === null && t >= shape.from; },
    get over() { return finaleAt !== null && t >= Math.max(finaleAt + shape.tail, lastTouch + LINGER); },
    tick(dt, touching, tapped) {
      t += dt;
      if (touching || tapped) lastTouch = t;
      if (finaleAt === null && ((tapped && t >= shape.from) || t >= shape.to)) finaleAt = t;
    },
  };
}

/** Lets through at most three full-screen flashes in any second, however fast someone taps. */
export function createFlashLimit(): (t: number) => boolean {
  let past: number[] = [];
  return (t) => {
    past = past.filter((p) => t - p < 1);
    if (past.length >= 3) return false;
    past.push(t);
    return true;
  };
}
