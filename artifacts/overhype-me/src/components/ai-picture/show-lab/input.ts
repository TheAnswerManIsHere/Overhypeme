/**
 * @purpose The lab's inputs (prototype phase, #2046): touch and mouse on the canvas, tilt as a smoothed gravity vector in the screen's plane, and shake, gathered once per frame for whichever sample is playing. PROTOTYPE.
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

function screenAngle(): number {
  const a = (screen.orientation?.angle ?? (window as { orientation?: number }).orientation ?? 0) as number;
  return ((a % 360) + 360) % 360;
}

export function createInputHub(): InputHub {
  const tracks = new Map<number, Track>();
  let downs: LabInput["downs"] = [];
  let ups: LabInput["ups"] = [];
  let longPress: LabInput["longPress"] = null;
  let el: HTMLElement | null = null;
  let tiltRaw = { x: 0, y: 0 };
  const tilt = { x: 0, y: 0 };
  let shake = 0;
  let motionLive = false;
  let listening = false;
  let lastRead = performance.now() / 1000;

  const norm = (e: PointerEvent) => {
    const r = el!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / Math.max(1, r.width), y: (e.clientY - r.top) / Math.max(1, r.height) };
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
    const b = (e.beta * Math.PI) / 180, g = (e.gamma * Math.PI) / 180;
    // Gravity in device coordinates (x right, y down the screen).
    const dx = Math.sin(g) * Math.cos(b), dy = Math.sin(b);
    const a = (screenAngle() * Math.PI) / 180;
    tiltRaw = { x: dx * Math.cos(a) + dy * Math.sin(a), y: -dx * Math.sin(a) + dy * Math.cos(a) };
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
    get motionLive() { return motionLive; },
    read(t) {
      const dt = Math.min(0.1, Math.max(0, t - lastRead));
      lastRead = t;
      const k = 1 - Math.exp(-dt * 8);
      tilt.x += (tiltRaw.x - tilt.x) * k;
      tilt.y += (tiltRaw.y - tilt.y) * k;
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
      const out: LabInput = { pointers, downs, ups, longPress, tilt: { x: tilt.x, y: tilt.y }, tiltLive: motionLive, shake };
      downs = []; ups = []; longPress = null;
      return out;
    },
    dispose() {
      window.removeEventListener("deviceorientation", onOrient);
      window.removeEventListener("devicemotion", onMotion);
    },
  };
}
