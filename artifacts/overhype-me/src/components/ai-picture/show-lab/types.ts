/**
 * @purpose The drawing show lab's one interface (prototype phase, #2046; plan docs/plans/PLAN_DRAWING_SHOW_LAB.md): what the shared harness gives every bake-off sample, and what a sample must implement. PROTOTYPE — throwaway until a winner is chosen.
 * @subsystem visual-pipeline
 *
 * The harness owns the clock, the bar, the controls, permissions, the audio
 * context and its mute, haptics, the quality ladder, the still image and the
 * stand-in picture. A sample owns its canvas drawing, its sound and its
 * hidden rewards. A sample can read progress; it can never change it.
 */

/** One finger (or mouse) on the canvas. Coordinates are 0–1 across the canvas, y down. */
export interface LabPointer {
  id: number;
  x: number;
  y: number;
  /** Velocity in canvas widths/heights per second. */
  vx: number;
  vy: number;
  /** Seconds since this pointer went down. */
  held: number;
}

export interface LabInput {
  /** Pointers currently down. */
  pointers: LabPointer[];
  /** Pointers that went down this frame (taps start here). */
  downs: Array<{ x: number; y: number }>;
  /** Pointers that lifted this frame. */
  ups: Array<{ x: number; y: number; held: number }>;
  /** A pointer held still for 0.6 s fires this once (the long press). */
  longPress: { x: number; y: number } | null;
  /**
   * The lean from however the phone is being held, amplified: about 20° of true lean reads as 1,
   * capped at ±1.6. x > 0 when the right edge dips, y > 0 when the bottom edge dips (top tipped
   * back toward you). Level (0, 0) is the pose at the show's start, drifting slowly to a new
   * holding pose over ~25 s. Both axes are live. Use this for play: it is what a person feels as "tilting".
   */
  tilt: { x: number; y: number };
  /**
   * Raw gravity in the phone's screen plane, smoothed: x −1 (left) to 1 (right), y −1 (up) to 1 (down).
   * Flat on a table or no sensor: { x: 0, y: 0 }. Upright in the hand: y ≈ 0.6–1. Small changes for
   * a real tilt; use it only where the true direction of "down" matters.
   */
  gravity: { x: number; y: number };
  /** Whether a real tilt sensor is feeding `tilt`. */
  tiltLive: boolean;
  /** A shake impulse, 0–1, decaying over about half a second; 1 on a hard shake. */
  shake: number;
}

export interface FrameState {
  /** The simulated picture's progress, 0–1, read-only. Reaches ~0.8 at the typical time and never 1 before done. */
  progress: number;
  /** The reveal, 0–1: 0 until the picture is ready, then rises over ~1.6 s. The decisive transformation belongs here. */
  reveal: number;
  /** True once the wait is past the 90th percentile ("taking longer than usual"): stay lively. */
  longWait: boolean;
  /** Seconds since the sample started. */
  t: number;
  /** Seconds since the last frame, clamped to 0.1. */
  dt: number;
  input: LabInput;
}

export interface LabPicture {
  /** The stand-in finished picture, already drawn, at its natural size. */
  image: HTMLCanvasElement;
  /** Its dominant colours, 0–1 RGB, most dominant first (5 entries). For the reveal's palette drift. */
  palette: Array<[number, number, number]>;
  /** "human" or "pet": the figure the picture shows, for stories that form it. */
  figure: "human" | "pet";
}

export interface LabContext {
  /** A fresh canvas for this sample; size it from `resize`. Make your own WebGL2 (or WebGL1) context on it. */
  canvas: HTMLCanvasElement;
  /** The shared, already-unlocked audio context. Connect everything to `out`, never to `audio.destination`. */
  audio: AudioContext;
  /** The master bus; the harness's mute is downstream of it. */
  out: AudioNode;
  /** Call every frame with whether a finger is drawing lightning: the electricity is heard only then. */
  zap(touching: boolean): void;
  /** Vibrate where supported (a pattern in ms, as navigator.vibrate). Silent where not. Keep it sparing. */
  haptic(pattern: number | number[]): void;
  /** Show a one-line wink in the phrase area for ~3 s (a hidden-reward message). */
  wink(text: string): void;
  picture: LabPicture;
}

/**
 * Quality levels the harness may set. 0: full. 1: render scale ~0.7. 2: render scale ~0.5 and
 * the sample's own lighter simulation (fewer particles, coarser grid). The still image (level 3)
 * is the harness's, not the sample's: the sample is disposed.
 */
export type QualityLevel = 0 | 1 | 2;

export interface Sample {
  init(ctx: LabContext): void;
  /** Canvas size in CSS pixels, and the device-pixel scale to render at (already capped and quality-scaled). */
  resize(cssWidth: number, cssHeight: number, pixelScale: number): void;
  setQuality(level: QualityLevel): void;
  frame(state: FrameState): void;
  /** Free GL resources and stop every sound node it started (fade out over ≤0.3 s). */
  dispose(): void;
}

export interface SampleEntry {
  /** Internal id; never shown to David before scoring. */
  id: string;
  story: "hero" | "forge" | "vessel";
  create(): Sample;
}
