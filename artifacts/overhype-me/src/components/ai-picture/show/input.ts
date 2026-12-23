/**
 * @purpose The show's inputs: touch and mouse on the show, tilt both as an amplified lean from however the phone is being held and as raw gravity, and shake, gathered once per frame (plan docs/plans/PLAN_DRAWING_SHOW_LIVE.md).
 * @subsystem visual-pipeline
 */
import { clamp } from "./math";
import type { ShowInput, ShowPointer } from "./types";

const LONG_PRESS_S = 0.6;
const LONG_PRESS_SLOP = 0.03;

interface Track { id: number; x: number; y: number; vx: number; vy: number; t0: number; tLast: number; x0: number; y0: number; fired: boolean }

export interface InputHub {
  /** The frame's input; clears the one-shot lists. */
  read(nowS: number): ShowInput;
  /** Start listening to the tilt sensor (after permission on iPhone). */
  startMotion(): void;
  dispose(): void;
}

type Asks = { requestPermission?: () => Promise<string> };
const sensors = globalThis as { DeviceOrientationEvent?: Asks; DeviceMotionEvent?: Asks };

/** The phone's answer about tilt, kept for as long as the page is: a refusal is not asked again. */
let motionAnswer: "ready" | "refused" | null = null;

/** Whether tilt can be read now. iPhone Safari needs a tap to grant it; elsewhere it is just there. */
export function motionAccess(): "ready" | "ask" | "refused" {
  return motionAnswer ?? (typeof sensors.DeviceOrientationEvent?.requestPermission === "function" ? "ask" : "ready");
}

/** Ask for tilt inside a tap. `motionAccess` has the answer once this resolves. */
export async function requestMotion(): Promise<void> {
  try {
    // Both requests start inside the same tap; neither waits for the other.
    const answers = await Promise.all([sensors.DeviceOrientationEvent?.requestPermission?.(), sensors.DeviceMotionEvent?.requestPermission?.() ?? "granted"]);
    motionAnswer = answers.includes("granted") ? "ready" : "refused";
  } catch {
    motionAnswer = "refused";
  }
}

/** Degrees of true side-to-side roll, and of front-back tip, that read as a full tilt of 1. */
const FULL_ROLL_DEG = 18;
const FULL_TIP_DEG = 22;
/** How far past full a lean can read: a hard tip registers as more, not the same. */
const MAX_TILT = 1.6;
/** Seconds for "level" to drift toward a new holding pose, so shifting in your seat re-centres slowly. */
const RECENTER_S = 25;

/** Roll (right edge dipping is positive) and tip (bottom edge dipping is positive) of a down vector, in degrees. */
export function lean(d: { x: number; y: number; z: number }): { roll: number; tip: number } {
  return { roll: (Math.asin(Math.max(-1, Math.min(1, d.x))) * 180) / Math.PI, tip: (Math.atan2(d.y, d.z) * 180) / Math.PI };
}

/** Listens on `el`, which must outlive the hub: a finger already down is never forgotten. */
export function createInputHub(el: HTMLElement): InputHub {
  const tracks = new Map<number, Track>();
  let downs: ShowInput["downs"] = [];
  let ups: ShowInput["ups"] = [];
  let longPress: ShowInput["longPress"] = null;
  /** Which way is down, as a unit vector on the screen's own axes (x right, y down, z into the screen). */
  let down: { x: number; y: number; z: number } | null = null;
  /** The lean taken as level, in degrees. */
  let rest: { roll: number; tip: number } | null = null;
  let angle = 0;
  const gravity = { x: 0, y: 0 };
  const tilt = { x: 0, y: 0 };
  let shake = 0;
  let motionLive = false;
  let listening = false;
  let lastRead = performance.now() / 1000;

  const norm = (e: PointerEvent) => {
    const r = el.getBoundingClientRect();
    return { x: (e.clientX - r.left) / Math.max(1, r.width), y: (e.clientY - r.top) / Math.max(1, r.height) };
  };
  const now = () => performance.now() / 1000;

  const onDown = (e: PointerEvent) => {
    e.preventDefault();
    el.setPointerCapture?.(e.pointerId);
    const p = norm(e), t = now();
    tracks.set(e.pointerId, { id: e.pointerId, ...p, vx: 0, vy: 0, t0: t, tLast: t, x0: p.x, y0: p.y, fired: false });
    downs.push(p);
  };
  const onMove = (e: PointerEvent) => {
    const tr = tracks.get(e.pointerId);
    if (!tr) return;
    const p = norm(e), t = now(), dt = Math.max(1 / 240, t - tr.tLast);
    const k = 0.5;
    tr.vx = tr.vx * (1 - k) + ((p.x - tr.x) / dt) * k;
    tr.vy = tr.vy * (1 - k) + ((p.y - tr.y) / dt) * k;
    tr.x = p.x; tr.y = p.y; tr.tLast = t;
  };
  const onUp = (e: PointerEvent) => {
    const tr = tracks.get(e.pointerId);
    if (!tr) return;
    ups.push({ x: tr.x, y: tr.y });
    tracks.delete(e.pointerId);
  };

  const onOrient = (e: DeviceOrientationEvent) => {
    if (e.beta == null || e.gamma == null) return;
    motionLive = true;
    const b = (e.beta * Math.PI) / 180, g = (e.gamma * Math.PI) / 180;
    // Down on the phone's axes, then turned onto the screen's (which the browser may have rotated).
    // Working from this vector, not from beta and gamma, keeps the lean true when the phone is held
    // upright: there gamma swings wildly for a small roll, which read as far too sensitive (version 2).
    const px = Math.sin(g) * Math.cos(b), py = Math.sin(b), z = Math.cos(b) * Math.cos(g);
    const turned = ((((screen.orientation?.angle ?? (window as { orientation?: number }).orientation ?? 0) as number) % 360) + 360) % 360;
    if (turned !== angle) { angle = turned; rest = null; }
    down = turned === 90 ? { x: py, y: -px, z } : turned === 270 ? { x: -py, y: px, z } : turned === 180 ? { x: -px, y: -py, z } : { x: px, y: py, z };
    if (!rest) rest = lean(down);
  };
  const onMotion = (e: DeviceMotionEvent) => {
    const a = e.acceleration;
    if (!a || a.x == null || a.y == null || a.z == null) return;
    const m = Math.hypot(a.x, a.y, a.z);
    if (m > 12) shake = Math.max(shake, Math.min(1, (m - 12) / 14));
  };

  const listeners = [["pointerdown", onDown], ["pointermove", onMove], ["pointerup", onUp], ["pointercancel", onUp]] as const;
  el.style.touchAction = "none";
  for (const [type, fn] of listeners) el.addEventListener(type, fn);

  return {
    startMotion() {
      if (listening) return;
      listening = true;
      window.addEventListener("deviceorientation", onOrient);
      window.addEventListener("devicemotion", onMotion);
    },
    read(t) {
      const dt = Math.min(0.1, Math.max(0, t - lastRead));
      lastRead = t;
      const k = 1 - Math.exp(-dt * 8);
      gravity.x += ((down?.x ?? 0) - gravity.x) * k;
      gravity.y += ((down?.y ?? 0) - gravity.y) * k;
      // The lean from level, amplified: positive x when the right edge dips, positive y when
      // the bottom edge dips (the top tipped back toward you), so it points "downhill" like gravity.
      let lx = 0, ly = 0;
      if (down && rest) {
        const at = lean(down);
        // Rolled right onto its side, the phone has no front-back tip to speak of: let it fade out there.
        const sure = Math.min(1, Math.hypot(down.y, down.z) * 2);
        const tip = (((at.tip - rest.tip + 540) % 360) - 180) * sure;
        lx = clamp((at.roll - rest.roll) / FULL_ROLL_DEG, -MAX_TILT, MAX_TILT);
        ly = clamp(tip / FULL_TIP_DEG, -MAX_TILT, MAX_TILT);
        const d = 1 - Math.exp(-dt / RECENTER_S);
        rest.roll += (at.roll - rest.roll) * d;
        rest.tip += tip * d;
      }
      const kt = 1 - Math.exp(-dt * 14);
      tilt.x += (lx - tilt.x) * kt;
      tilt.y += (ly - tilt.y) * kt;
      shake *= Math.exp(-dt * 4);
      const pointers: ShowPointer[] = [];
      for (const tr of tracks.values()) {
        if (!tr.fired && t - tr.t0 > LONG_PRESS_S && Math.hypot(tr.x - tr.x0, tr.y - tr.y0) < LONG_PRESS_SLOP) {
          tr.fired = true;
          longPress = { x: tr.x, y: tr.y };
        }
        // Velocity decays when a finger rests.
        if (t - tr.tLast > 0.05) { tr.vx *= 0.8; tr.vy *= 0.8; }
        pointers.push({ id: tr.id, x: tr.x, y: tr.y, vx: tr.vx, vy: tr.vy });
      }
      const out: ShowInput = { pointers, downs, ups, longPress, tilt: { x: tilt.x, y: tilt.y }, gravity: { x: gravity.x, y: gravity.y }, tiltLive: motionLive, shake };
      downs = []; ups = []; longPress = null;
      return out;
    },
    dispose() {
      for (const [type, fn] of listeners) el.removeEventListener(type, fn);
      window.removeEventListener("deviceorientation", onOrient);
      window.removeEventListener("devicemotion", onMotion);
    },
  };
}
