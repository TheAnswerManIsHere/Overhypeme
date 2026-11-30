/**
 * @purpose The drawing screen's clock and bar (plan docs/plans/PLAN_DRAWING_SHOW.md): elapsed time counted on the server's clock, a bar that reaches 80% at the picture's typical time and then approaches 97% without reaching it, the "usually takes" words, and when a wait counts as longer than usual.
 * @subsystem visual-pipeline
 */
import type { MemberPacing } from "../pictureApi";

/** The pace a picture with no measured engine runs at; never shown as a number. */
export const DEFAULT_PACING: MemberPacing = { medianMs: 45_000, p90Ms: 90_000 };

/** Where the bar stands at the typical time, and the ceiling it never reaches before the server says done. */
const BAR_AT_TYPICAL = 0.8;
export const BAR_CEILING = 0.97;

/**
 * The bar, a pure function of elapsed time and the picture's stored pacing:
 * linear to 0.80 at the median, then `0.80 + 0.17 × (1 − e^(−(t − median)/τ))`
 * with τ = p90 − median, floored so equal percentiles still give a curve.
 * Monotonic in elapsed time, and below 0.97 for every finite time.
 */
export function barAt(elapsedMs: number, pacing: MemberPacing | null): number {
  const p = pacing ?? DEFAULT_PACING;
  const median = Math.max(1, p.medianMs);
  const t = Math.max(0, elapsedMs);
  if (t <= median) return BAR_AT_TYPICAL * (t / median);
  const tau = Math.max(p.p90Ms - median, median * 0.2, 5_000);
  // Held strictly below the ceiling: in floating point the curve would reach it after long enough.
  return Math.min(BAR_CEILING - 1e-6, BAR_AT_TYPICAL + (BAR_CEILING - BAR_AT_TYPICAL) * (1 - Math.exp(-(t - median) / tau)));
}

/** "about 45 seconds", "about a minute", "about 1½ minutes": nearest 5 s under a minute, nearest half minute above. */
export function typicalWords(medianMs: number): string {
  const s = medianMs / 1000;
  if (s < 57.5) return `about ${Math.max(5, Math.round(s / 5) * 5)} seconds`;
  const halves = Math.max(2, Math.round(s / 30));
  if (halves === 2) return "about a minute";
  const whole = Math.floor(halves / 2);
  return `about ${whole}${halves % 2 ? "½" : ""} minutes`;
}

/** Longer than usual: past the picture's stored 90th percentile; never claimed when it has none (David, Q7: 2). */
export function isLongWait(elapsedMs: number, pacing: MemberPacing | null): boolean {
  return pacing !== null && elapsedMs > pacing.p90Ms;
}

/**
 * Elapsed time since the picture was asked for, on the server's clock: the
 * server's `serverNow` minus `createdAt` at the last read, plus the time this
 * page has measured since that read on its own monotonic clock. The device's
 * wall clock is never compared with a server time.
 */
export function elapsedSince(read: { serverNow: string; createdAt: string; readAtMono: number }, nowMono: number): number {
  const base = Date.parse(read.serverNow) - Date.parse(read.createdAt);
  return (Number.isFinite(base) ? Math.max(0, base) : 0) + Math.max(0, nowMono - read.readAtMono);
}
