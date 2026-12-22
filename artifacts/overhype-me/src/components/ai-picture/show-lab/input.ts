/**
 * @purpose The lab's inputs (prototype phase, #2046): touch and mouse on the canvas, tilt both as an amplified lean from however the phone is being held and as the raw gravity vector, and shake, gathered once per frame for whichever sample is playing. PROTOTYPE.
 * @subsystem visual-pipeline
 */
import type { LabInput, LabPointer } from "./types";

const LONG_PRESS_S = 0.6;
const LONG_PRESS_SLOP = 0.03;

interface Track { id: number; x: number; y: number; vx: number; vy: number; t0: number; tLast: number; x0: number; y0: number; fired: boolean }

export interface InputHub {
  /** The frame's input; clears the one-shot lists. */
  read(nowS: number): LabInput;
  /** Attach to a new canvas (each sample gets a fresh one). */
  attach(el: HTMLElement): void;
  /** Start listening to the tilt sensor (after permission on iPhone). */
  startMotion(): void;
  /** Take the phone's current pose as "level" (each show start). */
  recenter(): void;
  /**
   * The page's counter-rotation in degrees (0, 90 or −90): in landscape the lab
   * turns itself back upright on the phone, so pointers and tilt are read in the
   * phone's own frame rather than the browser's.
   */
  setRotation(deg: number): void;
  readonly motionLive: boolean;
  dispose(): void;
}

/** iPhone Safari needs a tap to grant motion; elsewhere it is just there. */
export function motionNeedsPermission(): boolean {
  const D = (globalThis as { DeviceOrientationEvent?: { requestPermission?: unknown } }).DeviceOrientationEvent;
  return typeof D?.requestPermission === "function";
}

/** Ask for motion inside a tap. Resolves true when granted (or not needed). */
export async function requestMotion(): Promise<boolean> {
  type P = { requestPermission?: () => Promise<string> };
  const O = (globalThis as { DeviceOrientationEvent?: P }).DeviceOrientationEvent;
  const M = (globalThis as { DeviceMotionEvent?: P }).DeviceMotionEvent;
  if (typeof O?.requestPermission !== "function") return true;
  try {
    // Both requests start inside the same tap; neither waits for the other.
    const [o, m] = await Promise.all([O.requestPermission(), M?.requestPermission?.() ?? Promise.resolve("granted")]);
    return o === "granted" || m === "granted";
  } catch {
    return false;
  }
}

/** Degrees of lean that read as a full tilt of 1 (a lean of 20° is plainly deliberate, and easy to hold). */
const FULL_TILT_DEG = 20;
/** How far past full a lean can read: a hard tip registers as more, not the same. */
const MAX_TILT = 1.6;
/** Seconds for "level" to drift toward a new holding pose, so shifting in your seat re-centres slowly. */
const RECENTER_S = 25;

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

export function createInputHub(): InputHub {
  const tracks = new Map<number, Track>();
  let downs: LabInput["downs"] = [];
  let ups: LabInput["ups"] = [];
  let longPress: LabInput["longPress"] = null;
  let el: HTMLElement | null = null;
  /** The phone's pose, in degrees, as the sensor reports it (device frame). */
  let pose: { beta: number; gamma: number } | null = null;
  /** The pose taken as level. */
  let rest: { beta: number; gamma: number } | null = null;
  let gravityRaw = { x: 0, y: 0 };
  const gravity = { x: 0, y: 0 };
  const tilt = { x: 0, y: 0 };
  let rotationDeg = 0;
  let shake = 0;
  let motionLive = false;
  let listening = false;
  let lastRead = performance.now() / 1000;

  const norm = (e: PointerEvent) => {
    // The bounding box is the rotated one; undo the page's counter-rotation about its centre,
    // then divide by the element's own (unrotated) size.
    const r = el!.getBoundingClientRect();
    const dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
    const a = (rotationDeg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
    const lx = dx * c + dy * s, ly = -dx * s + dy * c;
    const w = Math.max(1, el!.offsetWidth), h = Math.max(1, el!.offsetHeight);
    return { x: lx / w + 0.5, y: ly / h + 0.5 };
  };
  const now = () => performance.now() / 1000;

  const onDown = (e: PointerEvent) => {
    e.preventDefault();
    el?.setPointerCapture?.(e.pointerId);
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
    ups.push({ x: tr.x, y: tr.y, held: now() - tr.t0 });
    tracks.delete(e.pointerId);
  };

  const onOrient = (e: DeviceOrientationEvent) => {
    if (e.beta == null || e.gamma == null) return;
    motionLive = true;
    pose = { beta: e.beta, gamma: e.gamma };
    if (!rest) rest = { ...pose };
    const b = (e.beta * Math.PI) / 180, g = (e.gamma * Math.PI) / 180;
    // Gravity in the phone's frame (x right, y down its screen). The lab is always drawn
    // upright on the phone (counter-rotated in landscape), so the phone's frame is the screen's.
    gravityRaw = { x: Math.sin(g) * Math.cos(b), y: Math.sin(b) };
  };
  const onMotion = (e: DeviceMotionEvent) => {
    const a = e.acceleration;
    if (!a || a.x == null || a.y == null || a.z == null) return;
    const m = Math.hypot(a.x, a.y, a.z);
    if (m > 12) shake = Math.max(shake, Math.min(1, (m - 12) / 14));
  };

  return {
    attach(next) {
      if (el) for (const [k, f] of [["pointerdown", onDown], ["pointermove", onMove], ["pointerup", onUp], ["pointercancel", onUp]] as const) el.removeEventListener(k, f as EventListener);
      el = next;
      tracks.clear();
      el.style.touchAction = "none";
      for (const [k, f] of [["pointerdown", onDown], ["pointermove", onMove], ["pointerup", onUp], ["pointercancel", onUp]] as const) el.addEventListener(k, f as EventListener);
    },
    startMotion() {
      if (listening) return;
      listening = true;
      window.addEventListener("deviceorientation", onOrient);
      window.addEventListener("devicemotion", onMotion);
    },
    recenter() { rest = pose ? { ...pose } : null; },
    setRotation(deg) { rotationDeg = deg; },
    get motionLive() { return motionLive; },
    read(t) {
      const dt = Math.min(0.1, Math.max(0, t - lastRead));
      lastRead = t;
      const k = 1 - Math.exp(-dt * 8);
      gravity.x += (gravityRaw.x - gravity.x) * k;
      gravity.y += (gravityRaw.y - gravity.y) * k;
      // The lean from level, amplified: positive x when the right edge dips, positive y when
      // the bottom edge dips (the top tipped back toward you), so it points "downhill" like gravity.
      let lx = 0, ly = 0;
      if (pose && rest) {
        lx = clamp((pose.gamma - rest.gamma) / FULL_TILT_DEG, -MAX_TILT, MAX_TILT);
        ly = clamp((pose.beta - rest.beta) / FULL_TILT_DEG, -MAX_TILT, MAX_TILT);
        const d = 1 - Math.exp(-dt / RECENTER_S);
        rest.beta += (pose.beta - rest.beta) * d;
        rest.gamma += (pose.gamma - rest.gamma) * d;
      }
      const kt = 1 - Math.exp(-dt * 14);
      tilt.x += (lx - tilt.x) * kt;
      tilt.y += (ly - tilt.y) * kt;
      shake *= Math.exp(-dt * 4);
      const pointers: LabPointer[] = [];
      for (const tr of tracks.values()) {
        const held = t - tr.t0;
        if (!tr.fired && held > LONG_PRESS_S && Math.hypot(tr.x - tr.x0, tr.y - tr.y0) < LONG_PRESS_SLOP) {
          tr.fired = true;
          longPress = { x: tr.x, y: tr.y };
        }
        // Velocity decays when a finger rests.
        if (t - tr.tLast > 0.05) { tr.vx *= 0.8; tr.vy *= 0.8; }
        pointers.push({ id: tr.id, x: tr.x, y: tr.y, vx: tr.vx, vy: tr.vy, held });
      }
      const out: LabInput = { pointers, downs, ups, longPress, tilt: { x: tilt.x, y: tilt.y }, gravity: { x: gravity.x, y: gravity.y }, tiltLive: motionLive, shake };
      downs = []; ups = []; longPress = null;
      return out;
    },
    dispose() {
      window.removeEventListener("deviceorientation", onOrient);
      window.removeEventListener("devicemotion", onMotion);
    },
  };
}
