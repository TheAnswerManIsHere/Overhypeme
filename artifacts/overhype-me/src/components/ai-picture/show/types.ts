/**
 * @purpose What the drawing screen's host gives an animation, and what an animation implements (plan docs/plans/PLAN_DRAWING_SHOW_LIVE.md). A show can read progress; it can never change it. Sound is attached when there is any, and is never needed to run.
 * @subsystem visual-pipeline
 */

/** One finger (or mouse) on the show. Coordinates are 0–1 across it, y down. */
export interface ShowPointer {
  id: number;
  x: number;
  y: number;
  /** Velocity in show widths/heights per second. */
  vx: number;
  vy: number;
}

export interface ShowInput {
  pointers: ShowPointer[];
  /** Pointers that went down this frame (taps start here). */
  downs: Array<{ x: number; y: number }>;
  /** Pointers that lifted this frame. */
  ups: Array<{ x: number; y: number }>;
  /** A pointer held still for 0.6 s fires this once. */
  longPress: { x: number; y: number } | null;
  /**
   * The lean from however the phone is being held, amplified: about 20° reads as 1, capped at ±1.6.
   * x > 0 when the right edge dips, y > 0 when the bottom edge dips. Level drifts slowly to a new holding pose.
   */
  tilt: { x: number; y: number };
  /** Gravity in the screen plane, smoothed; { 0, 0 } with no sensor. */
  gravity: { x: number; y: number };
  /** Whether a real tilt sensor is feeding `tilt`. */
  tiltLive: boolean;
  /** A shake impulse, 0–1, decaying over about half a second. */
  shake: number;
}

export interface FrameState {
  /** The bar, 0–1: about 0.8 at the typical time, and 1 only once the picture is ready. */
  progress: number;
  /** 0 until the picture is ready and loaded, then rises over ~1.6 s. */
  reveal: number;
  /** Past the 90th percentile ("taking longer than usual"): stay lively. */
  longWait: boolean;
  /** Seconds into the wait. */
  t: number;
  /** Seconds since the last frame, clamped to 0.1. */
  dt: number;
  input: ShowInput;
}

export type Rgb = [number, number, number];

/** The member's own finished picture, once it has loaded. */
export interface ShowPicture {
  image: TexImageSource;
  width: number;
  height: number;
  /** Its five dominant colours, 0–1, most frequent first. */
  palette: Rgb[];
}

/** Where a show's sounds go. */
export interface SoundPort {
  audio: AudioContext;
  out: AudioNode;
}

export interface ShowContext {
  canvas: HTMLCanvasElement;
  figure: "human" | "pet";
  /** The sound to play into right now, or null: muted, not yet allowed, failed, or over. Ask each time. */
  sound(): SoundPort | null;
  /** Call every frame with whether a finger is drawing lightning: the electricity is heard only then. */
  zap(touching: boolean): void;
  /** Vibrate where supported. */
  haptic(pattern: number | number[]): void;
  /** Show a hidden reward's line for a few seconds. */
  wink(text: string): void;
}

/** 0: full. 1: lower resolution. 2: lower still, with a lighter simulation. After that the host shows its still image. */
export type QualityLevel = 0 | 1 | 2;

export interface Show {
  init(ctx: ShowContext): void;
  /** Size in CSS pixels, and the device-pixel scale to render at (already capped and quality-scaled). */
  resize(cssWidth: number, cssHeight: number, pixelScale: number): void;
  setQuality(level: QualityLevel): void;
  /** The finished picture has loaded. Called at most once, always before a frame with `reveal` above 0. */
  setPicture(picture: ShowPicture): void;
  frame(state: FrameState): void;
  dispose(): void;
}
