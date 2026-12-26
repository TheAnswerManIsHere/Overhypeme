/**
 * @purpose The admin's face cut-out placement on one male gag example (Issue #1733; plan docs/plans/PLAN_EXAMPLE_MASK_HARDENING.md): an oval in a free bounding box (drag the middle to move, a corner to resize, no fixed aspect ratio, a knob on a stalk to turn it), the "YOUR FACE HERE" label in its own box, in one colour picked from swatches or a colour picker (Issue #1780), and the cartoon arrow bent by its middle handle with its tip swung round the oval's rim, every handle finger-sized, previewed as the public will see it, then saved or cleared. New edits keep the turned oval inside the picture and every handle's touch target on screen; a saved placement is shown as saved.
 * @subsystem public-site
 */
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import type { ExampleFaceMask } from "@workspace/api-client-react";
import { Loader2, RotateCw } from "lucide-react";
import { DEFAULT_LABEL_COLOR, drawCutout, LABEL_FONT_FAMILY, labelColorOf, ORANGE } from "./drawCutout";
import { defaultLabelBox, ellipseAngleOf, maskToPixels, type Box, type Pt } from "./geometry";

type Corner = "nw" | "ne" | "sw" | "se";
/** A drag in progress; `grab` is the handle's true place minus the pointer's at the press, so a handle drawn moved in from the edge does not jump. */
type Drag = { grab: Pt } & (
  | { kind: "move"; target: "oval" | "label"; from: Pt; box: Box }
  | { kind: "resize"; target: "label"; fixed: Pt }
  | { kind: "resize-oval"; fixed: Pt; last: Pt; limit: number }
  | { kind: "rotate"; below: boolean; limit: number }
  | { kind: "bend" }
  | { kind: "tip" });

/** The clear edge round a picture that fills its box, in CSS pixels. */
const ROOM_EDGE = 10;
/** Half a handle's touch target (44px), in CSS pixels. */
const GRIP_HALF = 22;

const MIN = 0.03;
const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const rad = (deg: number) => (deg * Math.PI) / 180;
const turn = (v: Pt, deg: number): Pt => ({ x: v.x * Math.cos(rad(deg)) - v.y * Math.sin(rad(deg)), y: v.x * Math.sin(rad(deg)) + v.y * Math.cos(rad(deg)) });

/** A new placement: an upright oval in the upper middle, the label well under it so the arrow and its handles have room, the automatic arrow. */
export function startingPlacement(): ExampleFaceMask {
  const oval = { x: 0.4, y: 0.18, w: 0.2, h: 0.28 };
  return { oval, label: { x: 0.3, y: 0.62, w: 0.4, h: 0.07 }, bend: null, rotation: null, tip: null };
}

/** The first oval on a picture of this size: a face's shape, whatever the picture's own. */
export function startingPlacementFor(width: number, height: number): ExampleFaceMask {
  const start = startingPlacement();
  const w = width < height ? 0.3 : 0.16;
  return { ...start, oval: { x: 0.5 - w / 2, y: 0.12, w, h: Math.min(0.45, (w * 1.35 * width) / height) } };
}

/** A box moved by (dx, dy), kept inside the picture. */
export function movedBox(b: Box, dx: number, dy: number): Box {
  return { ...b, x: clamp(b.x + dx, 0, 1 - b.w), y: clamp(b.y + dy, 0, 1 - b.h) };
}

/** The box between a fixed corner and the pointer, inside the picture, never smaller than the minimum. */
export function resizedBox(fixed: Pt, p: Pt): Box {
  const px = clamp(p.x), py = clamp(p.y);
  let x0 = Math.min(fixed.x, px), x1 = Math.max(fixed.x, px);
  let y0 = Math.min(fixed.y, py), y1 = Math.max(fixed.y, py);
  if (x1 - x0 < MIN) { if (px < fixed.x) x0 = Math.max(0, x1 - MIN); else x1 = Math.min(1, x0 + MIN); }
  if (y1 - y0 < MIN) { if (py < fixed.y) y0 = Math.max(0, y1 - MIN); else y1 = Math.min(1, y0 + MIN); }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/**
 * The oval's box when a corner is dragged while it is turned: worked in the
 * picture's pixels (`width` by `height`) in the oval's own frame, so the
 * opposite corner `fixedPx` stays put and the sides stay along the turn.
 * Returned relative to the picture, its unturned box kept inside it.
 */
export function resizedOval(fixedPx: Pt, pointerPx: Pt, rotationDeg: number, width: number, height: number): Box {
  const d = turn({ x: pointerPx.x - fixedPx.x, y: pointerPx.y - fixedPx.y }, -rotationDeg);
  const w = Math.min(width, Math.max(Math.abs(d.x), MIN * width));
  const h = Math.min(height, Math.max(Math.abs(d.y), MIN * height));
  const half = turn({ x: (Math.sign(d.x) || 1) * w / 2, y: (Math.sign(d.y) || 1) * h / 2 }, rotationDeg);
  const cx = fixedPx.x + half.x, cy = fixedPx.y + half.y;
  const rw = w / width, rh = h / height;
  return { x: clamp((cx - w / 2) / width, 0, 1 - rw), y: clamp((cy - h / 2) / height, 0, 1 - rh), w: rw, h: rh };
}

/** The oval's turn for a pointer at (dx, dy) pixels from its centre: the knob stands above it (or below, near the picture's top), and snaps upright and to quarter turns within 4 degrees. */
export function rotationFor(dx: number, dy: number, below: boolean): number {
  let deg = (Math.atan2(below ? -dx : dx, below ? dy : -dy) * 180) / Math.PI;
  for (const q of [-180, -90, 0, 90, 180]) if (Math.abs(deg - q) < 4) deg = q;
  return Math.round(deg * 10) / 10;
}

/** Half the width and height of a turned oval's outline, in pixels. */
function turnedExtent(w: number, h: number, rotationDeg: number): { ex: number; ey: number } {
  const a = rad(rotationDeg), c = Math.cos(a), s = Math.sin(a);
  const rx = w / 2, ry = h / 2;
  return { ex: Math.sqrt(rx * rx * c * c + ry * ry * s * s), ey: Math.sqrt(rx * rx * s * s + ry * ry * c * c) };
}

/**
 * How far (pixels) the oval runs past the picture's edge: its turned outline,
 * and its unturned box (the stored shape keeps that inside the picture); 0
 * when both are inside.
 */
export function ovalOverflow(oval: Box, rotationDeg: number, width: number, height: number): number {
  const px = { x: oval.x * width, y: oval.y * height, w: oval.w * width, h: oval.h * height };
  const t = turnedExtent(px.w, px.h, rotationDeg);
  const ex = Math.max(t.ex, px.w / 2), ey = Math.max(t.ey, px.h / 2);
  const cx = px.x + px.w / 2, cy = px.y + px.h / 2;
  return Math.max(0, ex - cx, cx + ex - width, ey - cy, cy + ey - height);
}

/** The oval moved by (dx, dy), its turned outline and its box kept inside the picture (centred where it is wider than the picture). */
export function movedOval(b: Box, rotationDeg: number, dx: number, dy: number, width: number, height: number): Box {
  const t = turnedExtent(b.w * width, b.h * height, rotationDeg);
  const ex = Math.max(t.ex, (b.w * width) / 2), ey = Math.max(t.ey, (b.h * height) / 2);
  const hold = (c: number, e: number, size: number) => (2 * e >= size ? size / 2 : clamp(c, e, size - e));
  const cx = hold((b.x + b.w / 2 + dx) * width, ex, width), cy = hold((b.y + b.h / 2 + dy) * height, ey, height);
  return { ...b, x: cx / width - b.w / 2, y: cy / height - b.h / 2 };
}

/** The slack (pixels) a turn or resize may run past the edge, for rounding. */
export const EDGE_SLACK = 0.5;

/**
 * The limit for a turn or resize drag, fixed once at the press: the slack, or
 * the oval's overflow then when a saved placement is already further out.
 * Fixed for the whole drag and never more than where the press began, so
 * neither a long drag nor a run of re-grabs can creep out, and a placement
 * already past the edge can be dragged back in but not further out.
 */
export function dragLimit(oval: Box, rotationDeg: number, width: number, height: number): number {
  return Math.max(ovalOverflow(oval, rotationDeg, width, height), EDGE_SLACK);
}

/**
 * The furthest step towards `make(1)` (0..1 of the way) whose result runs no
 * further past the picture's edge than `limit`: a resize or a turn stops at
 * the edge instead of crossing it. Null when not even the start is within the
 * limit; the caller then leaves the oval as it is.
 */
export function furthestInside<T>(make: (t: number) => T, overflow: (v: T) => number, limit: number): T | null {
  const end = make(1);
  if (overflow(end) <= limit) return end;
  let lo = 0, hi = 1;
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2;
    if (overflow(make(mid)) <= limit) lo = mid; else hi = mid;
  }
  const best = make(lo);
  return overflow(best) <= limit ? best : null;
}

/** A turn's angle, to a tenth of a degree, in -180..180. */
const tenth = (deg: number) => Math.round((((deg + 540) % 360) - 180) * 10) / 10;

/** One turn-drag event: the oval turned the short way from `rot` towards `want`, stopping where its outline would pass `limit`. */
export function turnStep(oval: Box, rot: number, want: number, limit: number, width: number, height: number): number {
  const delta = ((want - rot + 540) % 360) - 180;
  return furthestInside((t) => tenth(rot + delta * t), (deg) => ovalOverflow(oval, deg, width, height), limit) ?? rot;
}

/**
 * One resize-drag event on a turned oval: the corner moved from `last`
 * towards `pointer` (pixels), the opposite corner `fixed`, stopping where the
 * outline would pass `limit`. Returns the oval and where the dragged corner
 * now is; null when no step fits, the oval then left as it is.
 */
export function resizeStep(fixed: Pt, last: Pt, pointer: Pt, rot: number, limit: number, width: number, height: number): { oval: Box; last: Pt } | null {
  const oval = furthestInside(
    (t) => resizedOval(fixed, { x: last.x + (pointer.x - last.x) * t, y: last.y + (pointer.y - last.y) * t }, rot, width, height),
    (o) => ovalOverflow(o, rot, width, height),
    limit,
  );
  if (!oval) return null;
  const c = { x: (oval.x + oval.w / 2) * width, y: (oval.y + oval.h / 2) * height };
  return { oval, last: { x: 2 * c.x - fixed.x, y: 2 * c.y - fixed.y } };
}

/** A handle's place in the frame (relative), moved in so its whole touch target is on screen in a frame `frameW` × `frameH` CSS pixels. */
export function gripInside(p: Pt, frameW: number, frameH: number): Pt {
  if (frameW <= 2 * GRIP_HALF || frameH <= 2 * GRIP_HALF) return p;
  return { x: clamp(p.x, GRIP_HALF / frameW, 1 - GRIP_HALF / frameW), y: clamp(p.y, GRIP_HALF / frameH, 1 - GRIP_HALF / frameH) };
}

/** The oval's corner in its own frame, as a sign pair. */
const CORNER_SIGN: Record<Corner, Pt> = { nw: { x: -1, y: -1 }, ne: { x: 1, y: -1 }, sw: { x: -1, y: 1 }, se: { x: 1, y: 1 } };

async function call(method: "GET" | "PUT" | "DELETE", attemptId: number, body?: ExampleFaceMask): Promise<{ ok: true; faceMask: ExampleFaceMask | null } | { ok: false; error: string }> {
  try {
    const r = await fetch(`/api/admin/example-face-masks/${attemptId}`, {
      method,
      credentials: "include",
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = (await r.json().catch(() => null)) as { faceMask?: ExampleFaceMask | null; error?: string } | null;
    if (!r.ok || !data) return { ok: false, error: data?.error ?? `Request failed (${r.status}).` };
    return { ok: true, faceMask: data.faceMask ?? null };
  } catch {
    return { ok: false, error: "Network error: could not reach the server." };
  }
}

const pct = (v: number) => `${v * 100}%`;

/**
 * One draggable handle: a finger-sized (44px) invisible target around a
 * smaller visible mark, so it is easy to catch on an iPad.
 */
function Grip({ at, onDown, testId, cursor, title, children }: { at: Pt; onDown: (e: ReactPointerEvent) => void; testId: string; cursor: string; title?: string; children: ReactNode }) {
  return (
    <div
      className="absolute z-10 flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center touch-none"
      style={{ left: pct(at.x), top: pct(at.y), cursor }}
      onPointerDown={onDown}
      data-testid={testId}
      title={title}
    >
      {children}
    </div>
  );
}

const SQUARE = "h-[22px] w-[22px] rounded-[3px] border-2 border-black bg-white shadow";
const DOT = "h-[22px] w-[22px] rounded-full border-2 border-black shadow";

/** The label colour's one-tap choices: white (the default), black for a light picture, and the brand orange. */
const LABEL_SWATCHES = [
  { name: "white", color: DEFAULT_LABEL_COLOR },
  { name: "black", color: "#000000" },
  { name: "orange", color: ORANGE },
] as const;

/** The editor's parts, for a page that lays them out itself. */
export interface FaceMaskParts {
  /** The picture with its handles: as large as its box allows, never cropped. */
  picture: ReactNode;
  /** What to drag, the label's colour, and starting over. */
  tools: ReactNode;
  status: ReactNode;
  /** A placement is saved, and what is on screen is it. */
  placed: boolean;
  canSave: boolean;
  busy: boolean;
  save: () => Promise<boolean>;
}

/**
 * The editor itself: picture, live preview, the handles, the label colour,
 * Save and Clear. With `children`, the page places the parts, and the picture
 * fills the box it is put in (David, 2026-12-26: all of it, at full height).
 */
export function FaceMaskEditor({ attemptId, imageUrl, onSaved, children }: {
  attemptId: number;
  imageUrl: string;
  /** Called after a placement is saved or cleared, so a page that shows whether the fact may go live can re-read it. */
  onSaved?: () => void;
  children?: (parts: FaceMaskParts) => ReactNode;
}) {
  const fills = children != null;
  const [saved, setSaved] = useState<ExampleFaceMask | null | undefined>(undefined);
  const [mask, setMask] = useState<ExampleFaceMask>(startingPlacement);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const frame = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const img = useRef<HTMLImageElement | null>(null);
  const drag = useRef<Drag | null>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [frameSize, setFrameSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [room, setRoom] = useState<{ w: number; h: number } | null>(null);
  const roomRef = useRef<HTMLDivElement>(null);

  // The box a page gave the picture, less a finger's width all round for the handles at its edges.
  useEffect(() => {
    const el = roomRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const read = () => setRoom((r) => (r?.w === el.clientWidth && r.h === el.clientHeight ? r : { w: el.clientWidth, h: el.clientHeight }));
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const scale = fills && size && room ? Math.min((room.w - 2 * ROOM_EDGE) / size.w, (room.h - 2 * ROOM_EDGE) / size.h) : 0;
  const fitted = scale > 0 ? { width: size!.w * scale, height: size!.h * scale } : undefined;

  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const read = () => { const r = el.getBoundingClientRect(); setFrameSize((f) => (f.w === r.width && f.h === r.height ? f : { w: r.width, h: r.height })); };
    read();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [size]);

  useEffect(() => {
    let off = false;
    void call("GET", attemptId).then((r) => {
      if (off) return;
      if (r.ok) { setSaved(r.faceMask); if (r.faceMask) setMask(r.faceMask); }
      else setStatus(r.error);
    });
    const i = new Image();
    i.src = imageUrl;
    const decoded = typeof i.decode === "function" ? i.decode() : new Promise<void>((ok, fail) => { i.onload = () => ok(); i.onerror = () => fail(new Error("image")); });
    void Promise.all([decoded, document.fonts?.load(`700 40px ${LABEL_FONT_FAMILY}`).catch(() => undefined)])
      .then(() => { if (!off) { img.current = i; setSize({ w: i.naturalWidth, h: i.naturalHeight }); } })
      .catch(() => { if (!off) setStatus("The picture could not be loaded."); });
    return () => { off = true; };
  }, [attemptId, imageUrl]);

  // Nothing saved and nothing moved yet: the oval starts in a face's shape.
  const untouched = useRef(true);
  useEffect(() => { if (size && saved === null && untouched.current) setMask(startingPlacementFor(size.w, size.h)); }, [size, saved]);

  // The preview: the cut-out exactly as the public draws it, at the picture's own size.
  useEffect(() => {
    const c = canvas.current, i = img.current;
    if (!size || !c || !i) return;
    c.width = size.w;
    c.height = size.h;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(i, 0, 0);
    drawCutout(ctx, mask, c.width, c.height);
  }, [mask, size]);

  const at = useCallback((e: { clientX: number; clientY: number }): Pt => {
    const r = frame.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  }, []);

  const label = mask.label ?? defaultLabelBox(mask.oval);
  const rotation = mask.rotation ?? 0;
  const W = size?.w ?? 1, H = size?.h ?? 1;
  const px = maskToPixels({ ...mask, label }, W, H);
  const rel = (p: Pt): Pt => ({ x: p.x / W, y: p.y / H });
  const centre = { x: px.oval.x + px.oval.w / 2, y: px.oval.y + px.oval.h / 2 };
  const ovalCorner = (c: Corner): Pt => {
    const v = turn({ x: (CORNER_SIGN[c].x * px.oval.w) / 2, y: (CORNER_SIGN[c].y * px.oval.h) / 2 }, rotation);
    return { x: centre.x + v.x, y: centre.y + v.y };
  };
  // The rotate knob on a stalk off the oval's top (its bottom when the top would leave the picture), turning with it.
  const stalk = px.oval.h / 2 + Math.max(px.oval.h * 0.18, Math.min(W, H) * 0.07);
  const knobAbove = turn({ x: 0, y: -stalk }, rotation);
  const knobBelow = knobAbove.y + centre.y < 0 || knobAbove.x + centre.x < 0 || knobAbove.x + centre.x > W;
  const knob = { x: centre.x + (knobBelow ? -knobAbove.x : knobAbove.x), y: centre.y + (knobBelow ? -knobAbove.y : knobAbove.y) };

  /** A handle drawn where it belongs, or moved in so its touch target stays on screen. */
  const shownAt = (p: Pt): Pt => gripInside(p, frameSize.w, frameSize.h);

  /** `truePos` is where the handle really is (relative): the drag follows the pointer's movement from there. */
  function down(e: ReactPointerEvent, d: { kind: "rotate"; below: boolean } | { kind: "bend" } | { kind: "tip" } | { kind: "grab"; target: "oval" | "label" } | { kind: "corner"; target: "oval" | "label"; corner: Corner }, truePos?: Pt) {
    e.preventDefault();
    e.stopPropagation();
    untouched.current = false;
    frame.current?.setPointerCapture(e.pointerId);
    const p = at(e);
    const grab = truePos ? { x: truePos.x - p.x, y: truePos.y - p.y } : { x: 0, y: 0 };
    if (d.kind === "grab") drag.current = { grab, kind: "move", target: d.target, from: p, box: d.target === "oval" ? mask.oval : label };
    else if (d.kind === "corner") {
      const opp: Corner = (({ nw: "se", ne: "sw", sw: "ne", se: "nw" }) as const)[d.corner];
      drag.current = d.target === "oval"
        ? { grab, kind: "resize-oval", fixed: ovalCorner(opp), last: ovalCorner(d.corner), limit: dragLimit(mask.oval, rotation, W, H) }
        : { grab, kind: "resize", target: "label", fixed: { x: opp.includes("w") ? label.x : label.x + label.w, y: opp.includes("n") ? label.y : label.y + label.h } };
    } else if (d.kind === "rotate") drag.current = { grab, ...d, limit: dragLimit(mask.oval, rotation, W, H) };
    else drag.current = { grab, ...d };
  }

  function move(e: ReactPointerEvent) {
    const d = drag.current;
    if (!d) return;
    const raw = at(e);
    const p = { x: raw.x + d.grab.x, y: raw.y + d.grab.y };
    const pp = { x: p.x * W, y: p.y * H };
    setMask((m) => {
      const lab = m.label ?? defaultLabelBox(m.oval);
      const rot = m.rotation ?? 0;
      const ovalPx = { x: m.oval.x * W, y: m.oval.y * H, w: m.oval.w * W, h: m.oval.h * H };
      switch (d.kind) {
        case "bend": return { ...m, label: lab, bend: { x: clamp(p.x), y: clamp(p.y) } };
        case "tip": return { ...m, label: lab, tip: Math.round(ellipseAngleOf(ovalPx, pp, rot) * 10) / 10 };
        case "rotate": {
          const c = { x: ovalPx.x + ovalPx.w / 2, y: ovalPx.y + ovalPx.h / 2 };
          const want = rotationFor(pp.x - c.x, pp.y - c.y, d.below);
          return { ...m, label: lab, rotation: turnStep(m.oval, rot, want, d.limit, W, H) };
        }
        case "resize-oval": {
          const step = resizeStep(d.fixed, d.last, pp, rot, d.limit, W, H);
          if (!step) return m;
          d.last = step.last;
          return { ...m, label: lab, oval: step.oval };
        }
        case "resize": return { ...m, label: resizedBox(d.fixed, p) };
        case "move": {
          if (d.target === "label") return { ...m, label: movedBox(d.box, p.x - d.from.x, p.y - d.from.y) };
          return { ...m, label: lab, oval: movedOval(d.box, rot, p.x - d.from.x, p.y - d.from.y, W, H) };
        }
      }
    });
  }

  function up(e: ReactPointerEvent) {
    drag.current = null;
    if (frame.current?.hasPointerCapture(e.pointerId)) frame.current.releasePointerCapture(e.pointerId);
  }

  const full = (m: ExampleFaceMask | null | undefined): ExampleFaceMask | null =>
    m ? { oval: m.oval, label: m.label ?? defaultLabelBox(m.oval), bend: m.bend ?? null, rotation: m.rotation ?? null, tip: m.tip ?? null, ...(m.labelColor ? { labelColor: m.labelColor } : {}) } : null;
  const labelColor = labelColorOf(mask);
  // White is the default, so picking it leaves the colour out: absent and white are one value, and an old placement opens with nothing to save.
  const pickColor = (c: string) => setMask((m) => {
    const { labelColor: _old, ...rest } = m;
    const color = c.toLowerCase();
    return color === DEFAULT_LABEL_COLOR ? rest : { ...rest, labelColor: color };
  });

  async function save() {
    setBusy(true);
    const r = await call("PUT", attemptId, full(mask)!);
    setBusy(false);
    if (r.ok) { setSaved(r.faceMask); setStatus("Saved. The public pictures show it now."); onSaved?.(); } else setStatus(r.error);
    return r.ok;
  }

  async function clear() {
    setBusy(true);
    const r = await call("DELETE", attemptId);
    setBusy(false);
    if (r.ok) { untouched.current = true; setSaved(null); setMask(size ? startingPlacementFor(size.w, size.h) : startingPlacement()); setStatus("Cleared. A fact needs this placed again before it next goes live."); onSaved?.(); } else setStatus(r.error);
  }

  const dirty = JSON.stringify(full(saved)) !== JSON.stringify(full(mask));
  const corners: Corner[] = ["nw", "ne", "sw", "se"];
  const cursorFor = (c: Corner) => (c === "nw" || c === "se" ? "nwse-resize" : "nesw-resize");

  const how = (
      <p className="text-xs text-muted-foreground">
        Drag the oval over the star&apos;s face and the label to a clear spot; resize either from its corners, and turn the oval with the round knob on its stalk. Drag the white dot on the arrow to bend it, and the orange dot on the oval&apos;s rim to swing where the arrow points in.
      </p>
  );
  const picture = (
      <div
        ref={frame}
        className={`relative select-none touch-none ${fills ? "shrink-0" : "w-full max-w-[560px]"}`}
        style={fitted ?? (fills || !size ? undefined : { maxWidth: `min(560px, ${((size.w / size.h) * 70).toFixed(1)}dvh)` })}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
      >
        <canvas ref={canvas} className="block h-auto w-full rounded-sm" data-testid="face-mask-preview" />
        {size && (
          <>
            {/* The oval's body: drag to move. Turned with the oval. */}
            <div
              className="absolute cursor-move border-2 border-dashed border-white/90 outline outline-1 outline-black/60"
              style={{ left: pct(mask.oval.x), top: pct(mask.oval.y), width: pct(mask.oval.w), height: pct(mask.oval.h), borderRadius: "50%", transform: `rotate(${rotation}deg)` }}
              onPointerDown={(e) => down(e, { kind: "grab", target: "oval" })}
              data-testid="face-mask-oval"
              data-rotation={rotation}
            />
            <div
              className="absolute cursor-move border-2 border-dashed border-white/90 outline outline-1 outline-black/60"
              style={{ left: pct(label.x), top: pct(label.y), width: pct(label.w), height: pct(label.h), borderRadius: 4 }}
              onPointerDown={(e) => down(e, { kind: "grab", target: "label" })}
              data-testid="face-mask-label"
            />
            {/* The stalk from the oval's centre to the rotate knob. */}
            <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden>
              <line x1={centre.x} y1={centre.y} x2={knob.x} y2={knob.y} stroke="white" strokeWidth={Math.max(2, W / 300)} strokeDasharray={`${W / 120} ${W / 160}`} />
            </svg>
            <Grip at={shownAt(rel(px.arrow.handle))} cursor="grab" testId="face-mask-bend" title="Drag to bend the arrow" onDown={(e) => down(e, { kind: "bend" }, rel(px.arrow.handle))}>
              <div className={`${DOT} bg-white`} />
            </Grip>
            <Grip at={shownAt(rel(px.arrow.end))} cursor="grab" testId="face-mask-tip" title="Drag round the oval to swing where the arrow points in" onDown={(e) => down(e, { kind: "tip" }, rel(px.arrow.end))}>
              <div className={`${DOT} bg-orange-500`} />
            </Grip>
            {corners.map((c) => (
              <Grip key={`oval-${c}`} at={shownAt(rel(ovalCorner(c)))} cursor={cursorFor(c)} testId={`face-mask-oval-${c}`} onDown={(e) => down(e, { kind: "corner", target: "oval", corner: c }, rel(ovalCorner(c)))}>
                <div className={SQUARE} style={{ transform: `rotate(${rotation}deg)` }} />
              </Grip>
            ))}
            {corners.map((c) => {
              const corner = { x: c.includes("w") ? label.x : label.x + label.w, y: c.includes("n") ? label.y : label.y + label.h };
              return (
              <Grip key={`label-${c}`} cursor={cursorFor(c)} testId={`face-mask-label-${c}`}
                at={shownAt(corner)}
                onDown={(e) => down(e, { kind: "corner", target: "label", corner: c }, corner)}>
                <div className={SQUARE} />
              </Grip>
              );
            })}
            <Grip at={shownAt(rel(knob))} cursor="grab" testId="face-mask-rotate" title="Drag to turn the oval" onDown={(e) => down(e, { kind: "rotate", below: knobBelow }, rel(knob))}>
              <div className="flex h-7 w-7 items-center justify-center rounded-full border-2 border-black bg-white shadow">
                <RotateCw className="h-4 w-4 text-black" aria-hidden />
              </div>
            </Grip>
          </>
        )}
      </div>
  );
  const saveButton = (
        <button type="button" onClick={() => void save()} disabled={busy || !size || !dirty} data-testid="face-mask-save"
          className="px-3 py-1.5 text-sm font-medium border border-primary/50 text-primary rounded-sm hover:bg-primary/10 disabled:opacity-40">
          Save placement
        </button>
  );
  const tools = (
    <>
        {saved && (
          <button type="button" onClick={() => void clear()} disabled={busy} data-testid="face-mask-clear"
            className="px-3 py-1.5 text-sm border border-border rounded-sm hover:bg-muted disabled:opacity-40">
            Clear
          </button>
        )}
        <button type="button" onClick={() => setMask((m) => ({ ...m, rotation: null }))} disabled={!size || rotation === 0} data-testid="face-mask-straighten"
          className="px-3 py-1.5 text-sm border border-border rounded-sm hover:bg-muted disabled:opacity-40">
          Straighten ({Math.round(rotation)}°)
        </button>
        <button type="button" onClick={() => setMask((m) => ({ ...m, bend: null, tip: null }))} disabled={!size || (mask.bend == null && mask.tip == null)} data-testid="face-mask-arrow-reset"
          className="px-3 py-1.5 text-sm border border-border rounded-sm hover:bg-muted disabled:opacity-40">
          Reset arrow
        </button>
        <span className="inline-flex items-center gap-1.5" role="group" aria-label="Label colour" data-testid="face-mask-color">
          <span className="text-xs text-muted-foreground">Label colour</span>
          {LABEL_SWATCHES.map((s) => (
            <button key={s.color} type="button" onClick={() => pickColor(s.color)} disabled={!size} title={s.name} aria-label={`Label colour ${s.name}`}
              aria-pressed={labelColor === s.color} data-testid={`face-mask-color-${s.name}`}
              className={`h-8 w-8 rounded-full border-2 disabled:opacity-40 ${labelColor === s.color ? "border-primary ring-2 ring-primary/60" : "border-border"}`}
              style={{ backgroundColor: s.color }} />
          ))}
          <input type="color" value={labelColor} onChange={(e) => pickColor(e.target.value)} disabled={!size} aria-label="Any label colour"
            data-testid="face-mask-color-input" className="h-8 w-10 cursor-pointer rounded-sm border border-border bg-transparent p-0.5 disabled:opacity-40" />
        </span>
    </>
  );
  const statusLine = (
        <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground" data-testid="face-mask-status">
          {status ?? (saved === undefined ? <><Loader2 className="h-3 w-3 animate-spin" aria-hidden /> Loading…</> : saved ? "Placed." : "No placement yet: the fact cannot go live until one is saved.")}
        </span>
  );
  if (children) {
    return children({
      picture: <div ref={roomRef} className="absolute inset-0 flex items-center justify-center overflow-hidden" data-testid="face-mask-editor" data-attempt-id={attemptId}>{picture}</div>,
      tools: <div className="space-y-3">{how}<div className="flex flex-wrap items-center gap-2">{tools}</div></div>,
      status: statusLine, placed: !!saved && !dirty, canSave: !!size && dirty && saved !== undefined, busy, save,
    });
  }
  return (
    <div className="space-y-2 rounded-sm border border-border p-2" data-testid="face-mask-editor" data-attempt-id={attemptId}>
      {how}
      {picture}
      <div className="flex flex-wrap items-center gap-2">{saveButton}{tools}{statusLine}</div>
    </div>
  );
}

/** The placement saved on an example: undefined until it is read, null when there is none. */
export function useFaceMask(attemptId: number | null, reread = 0): ExampleFaceMask | null | undefined {
  const [read, setRead] = useState<{ id: number; mask: ExampleFaceMask | null } | null>(null);
  useEffect(() => {
    if (attemptId == null) return;
    let off = false;
    void call("GET", attemptId).then((r) => { if (!off && r.ok) setRead({ id: attemptId, mask: r.faceMask }); });
    return () => { off = true; };
  }, [attemptId, reread]);
  return read && read.id === attemptId ? read.mask : undefined;
}
