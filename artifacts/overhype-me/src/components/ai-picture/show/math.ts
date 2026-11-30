/**
 * @purpose The few easing helpers the drawing screen's show shares between its animations and its bar.
 * @subsystem visual-pipeline
 */
export const clamp = (x: number, a = 0, b = 1): number => Math.min(b, Math.max(a, x));
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
/** Smoothstep on [0, 1]. */
export const smooth = (t: number): number => { t = clamp(t); return t * t * (3 - 2 * t); };
