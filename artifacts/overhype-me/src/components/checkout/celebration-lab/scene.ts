/**
 * @purpose What a celebration direction is given and what it implements (prototype, #2186).
 * @subsystem membership
 */
import type { ShowInput } from "@/components/ai-picture/show/types";
import type { GL } from "./gl";
import type { Sound } from "./audio";
import type { Purchase } from "./purchase";

export interface SceneContext {
  gl: GL;
  purchase: Purchase;
  name: string;
  sound: Sound;
  /** Light rendering, from the first frame or stepped down to. Ask each frame. */
  light(): boolean;
  /** Half the screen in story units: x, then y. 1 is the poster's width. */
  half(): [number, number];
  haptic(pattern: number | number[]): void;
  /** Shake the whole screen, 0 to 1. */
  shake(amount: number): void;
  /** Brighten the whole screen, if the flash limit allows it. */
  flash(amount: number): void;
  /** Big words over the picture (already said to screen readers elsewhere), or "" for none. */
  title(text: string, kind: "fact" | "count"): void;
}

export interface Moment {
  t: number;
  dt: number;
  /** Seconds since the finale, or null before it. */
  after: number | null;
  /** True on the one frame the finale comes. */
  finale: boolean;
  input: ShowInput;
  /** This frame's taps, in story units. */
  taps: Array<[number, number]>;
}

export interface Scene {
  frame(m: Moment): void;
  dispose(): void;
}
/** Each scene's Legendary beats; packs go straight to their finale. True on the frame `at` is passed. */
export const passed = (m: Moment, at: number): boolean => m.t >= at && m.t - m.dt < at;
