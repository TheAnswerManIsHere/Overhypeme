/**
 * @purpose The face cut-out's one drawing (Issue #1733; Issue #1817): its geometry (a placement relative to the picture turned into pixels, the label's box, the curved arrow from the label to the oval's rim) and the drawing of the dark hole with its stencilled rim, the "YOUR FACE HERE" label and the cartoon arrow, called by the site's overlay in the browser and by the server's Fact of the Day picture on `@napi-rs/canvas`, so the email draws exactly what the site draws.
 * @subsystem public-site
 *
 * Moved here from the site's `components/facts/example-mask/` (plan
 * docs/plans/PLAN_FOTD_PICTURE.md), the way `overhypeCanvas.ts` is shared. The
 * canvas is typed structurally (`CutoutContext`) so the same code runs on a
 * browser `CanvasRenderingContext2D` and on `@napi-rs/canvas`. Callers draw in
 * the picture's natural pixels under one canvas transform, never at reduced
 * dimensions: the stroke-width clamps and the label's fitting depend on them.
 */

/** A placement as stored and as the public reads return it (`exampleFaceMask.ts`, openapi ExampleFaceMask): boxes and points relative to the picture. */
export interface CutoutMask {
  oval: { x: number; y: number; w: number; h: number };
  label: { x: number; y: number; w: number; h: number } | null;
  bend: { x: number; y: number } | null;
  rotation?: number | null;
  tip?: number | null;
  labelColor?: string | null;
}

/** The part of a 2D canvas context the cut-out uses: a browser `CanvasRenderingContext2D` and an `@napi-rs/canvas` context both fit. */
export interface CutoutGradient { addColorStop(offset: number, color: string): void }
export interface CutoutContext {
  font: string;
  fillStyle: unknown;
  strokeStyle: unknown;
  lineWidth: number;
  lineJoin: "round" | "bevel" | "miter";
  textAlign: "left" | "right" | "center" | "start" | "end";
  textBaseline: "top" | "hanging" | "middle" | "alphabetic" | "ideographic" | "bottom";
  save(): void;
  restore(): void;
  beginPath(): void;
  closePath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  ellipse(x: number, y: number, rx: number, ry: number, rotation: number, start: number, end: number): void;
  fill(): void;
  stroke(): void;
  setLineDash(segments: number[]): void;
  createRadialGradient(x0: number, y0: number, r0: number, x1: number, y1: number, r1: number): CutoutGradient;
  measureText(text: string): { width: number };
  fillText(text: string, x: number, y: number): void;
  strokeText(text: string, x: number, y: number): void;
}

export type Pt = { x: number; y: number };
export type Box = { x: number; y: number; w: number; h: number };

/** A box relative to the picture, in the picture's pixels. */
export function boxToPixels(b: Box, width: number, height: number): Box {
  return { x: b.x * width, y: b.y * height, w: b.w * width, h: b.h * height };
}

/** The label's box when the moderator placed none: just under the oval, as wide as it, kept inside the picture. */
export function defaultLabelBox(oval: Box): Box {
  const w = Math.min(1, Math.max(oval.w * 1.4, 0.25));
  const h = Math.min(0.12, Math.max(oval.h * 0.22, 0.05));
  const x = Math.min(1 - w, Math.max(0, oval.x + oval.w / 2 - w / 2));
  const below = oval.y + oval.h + 0.03;
  const y = below + h <= 1 ? below : Math.max(0, oval.y - 0.03 - h);
  return { x, y, w, h };
}

/**
 * The label's words, the same for every visitor (Issue #1780): the fact text
 * carries the name, and a name on the label shrank it on a list card.
 */
export const LABEL_TEXT = "YOUR FACE HERE";

/** Degrees to radians. */
const rad = (deg: number | null | undefined) => ((deg ?? 0) * Math.PI) / 180;

/**
 * The point on an ellipse's rim in the direction of `toward` from its centre.
 * `rotationDeg` turns the ellipse clockwise about its centre (on screen, y down);
 * work in pixels when it is not zero, since a turn is only a turn in pixels.
 */
export function ellipseRimToward(oval: Box, toward: Pt, rotationDeg: number | null = 0): Pt {
  const cx = oval.x + oval.w / 2, cy = oval.y + oval.h / 2;
  const rx = oval.w / 2, ry = oval.h / 2;
  const a = rad(rotationDeg), cos = Math.cos(a), sin = Math.sin(a);
  const gx = toward.x - cx, gy = toward.y - cy;
  // Into the ellipse's own frame.
  const dx = gx * cos + gy * sin, dy = -gx * sin + gy * cos;
  if (dx === 0 && dy === 0) return ellipseRimAt(oval, -90, rotationDeg);
  const t = 1 / Math.sqrt((dx * dx) / (rx * rx) + (dy * dy) / (ry * ry));
  return { x: cx + gx * t, y: cy + gy * t };
}

/** The rim point at `angleDeg` round the ellipse in its own frame (0 = its right, -90 = its top), turned with it. */
export function ellipseRimAt(oval: Box, angleDeg: number, rotationDeg: number | null = 0): Pt {
  const cx = oval.x + oval.w / 2, cy = oval.y + oval.h / 2;
  const lx = (oval.w / 2) * Math.cos(rad(angleDeg)), ly = (oval.h / 2) * Math.sin(rad(angleDeg));
  const a = rad(rotationDeg), cos = Math.cos(a), sin = Math.sin(a);
  return { x: cx + lx * cos - ly * sin, y: cy + lx * sin + ly * cos };
}

/** The angle round the ellipse (its own frame, as `ellipseRimAt` reads it) of the rim point facing `p`. */
export function ellipseAngleOf(oval: Box, p: Pt, rotationDeg: number | null = 0): number {
  const cx = oval.x + oval.w / 2, cy = oval.y + oval.h / 2;
  const a = rad(rotationDeg), cos = Math.cos(a), sin = Math.sin(a);
  const gx = p.x - cx, gy = p.y - cy;
  const lx = gx * cos + gy * sin, ly = -gx * sin + gy * cos;
  return (Math.atan2(ly / (oval.h / 2), lx / (oval.w / 2)) * 180) / Math.PI;
}

/** The middle of the label box's edge nearest the oval: where the arrow starts. */
export function labelAnchor(label: Box, oval: Box): Pt {
  const c = { x: oval.x + oval.w / 2, y: oval.y + oval.h / 2 };
  const edges: Pt[] = [
    { x: label.x + label.w / 2, y: label.y },
    { x: label.x + label.w / 2, y: label.y + label.h },
    { x: label.x, y: label.y + label.h / 2 },
    { x: label.x + label.w, y: label.y + label.h / 2 },
  ];
  return edges.reduce((best, p) => (Math.hypot(p.x - c.x, p.y - c.y) < Math.hypot(best.x - c.x, best.y - c.y) ? p : best));
}

/** The arrow: its start, end (on the oval's rim), the curve's control point and the handle the moderator drags (the curve's middle). Works in any one unit. */
export interface ArrowPath { start: Pt; end: Pt; control: Pt; handle: Pt }

/** A gentle automatic bend: the chord's middle pushed sideways by a fifth of its length. */
export function defaultHandle(start: Pt, end: Pt): Pt {
  const mx = (start.x + end.x) / 2, my = (start.y + end.y) / 2;
  const dx = end.x - start.x, dy = end.y - start.y;
  return { x: mx - dy * 0.2, y: my + dx * 0.2 };
}

/**
 * The arrow from the label to the oval. `tipDeg`, when the moderator set it,
 * is where round the oval the arrow's head lands (`ellipseRimAt`); without it
 * the head meets the rim on the handle's side.
 */
export function arrowPath(label: Box, oval: Box, bend: Pt | null, rotationDeg: number | null = 0, tipDeg: number | null = null): ArrowPath {
  const start = labelAnchor(label, oval);
  const fixedEnd = tipDeg == null ? null : ellipseRimAt(oval, tipDeg, rotationDeg);
  const handle = bend ?? defaultHandle(start, fixedEnd ?? ellipseRimToward(oval, start, rotationDeg));
  const end = fixedEnd ?? ellipseRimToward(oval, handle, rotationDeg);
  // A quadratic curve passes through its control point's pull at t = 0.5:
  // P(0.5) = S/4 + C/2 + E/4, so C = 2H − (S + E)/2.
  const control = { x: 2 * handle.x - (start.x + end.x) / 2, y: 2 * handle.y - (start.y + end.y) / 2 };
  return { start, end, control, handle };
}

/** A point on the quadratic curve at t, and its direction there. */
export function quadAt(p: ArrowPath, t: number): { pt: Pt; tangent: Pt } {
  const u = 1 - t;
  const pt = {
    x: u * u * p.start.x + 2 * u * t * p.control.x + t * t * p.end.x,
    y: u * u * p.start.y + 2 * u * t * p.control.y + t * t * p.end.y,
  };
  const tangent = {
    x: 2 * u * (p.control.x - p.start.x) + 2 * t * (p.end.x - p.control.x),
    y: 2 * u * (p.control.y - p.start.y) + 2 * t * (p.end.y - p.control.y),
  };
  return { pt, tangent };
}

/** The placement in pixels of a picture `width` by `height`. */
export function maskToPixels(mask: CutoutMask, width: number, height: number): { oval: Box; rotation: number; label: Box; arrow: ArrowPath } {
  const oval = boxToPixels(mask.oval, width, height);
  const label = boxToPixels(mask.label ?? defaultLabelBox(mask.oval), width, height);
  const bend = mask.bend ? { x: mask.bend.x * width, y: mask.bend.y * height } : null;
  const rotation = mask.rotation ?? 0;
  return { oval, rotation, label, arrow: arrowPath(label, oval, bend, rotation, mask.tip ?? null) };
}

/**
 * The part of a picture a frame of `frameAspect` (width / height) shows when
 * it covers the frame, centred, in the picture's relative units. A card that
 * crops the picture shows only this; the whole picture when the aspects match.
 */
export function visibleRegion(imageWidth: number, imageHeight: number, frameAspect: number): Box {
  const imageAspect = imageWidth / imageHeight;
  if (frameAspect < imageAspect) {
    const w = frameAspect / imageAspect;
    return { x: (1 - w) / 2, y: 0, w, h: 1 };
  }
  const h = imageAspect / frameAspect;
  return { x: 0, y: (1 - h) / 2, w: 1, h };
}

/** `box` moved (and shrunk, keeping its proportions, where it is too big) to sit inside `region`, `margin` in from its edges. */
export function fitInside(box: Box, region: Box, margin = 0.02): Box {
  const room = { x: region.x + margin * region.w, y: region.y + margin * region.h, w: region.w * (1 - 2 * margin), h: region.h * (1 - 2 * margin) };
  const scale = Math.min(1, room.w / box.w, room.h / box.h);
  const w = box.w * scale, h = box.h * scale;
  const cx = box.x + box.w / 2, cy = box.y + box.h / 2;
  const x = Math.min(Math.max(cx - w / 2, room.x), room.x + room.w - w);
  const y = Math.min(Math.max(cy - h / 2, room.y), room.y + room.h - h);
  return { x, y, w, h };
}

/** A point held inside `region`. */
export function clampInside(p: Pt, region: Box): Pt {
  return { x: Math.min(Math.max(p.x, region.x), region.x + region.w), y: Math.min(Math.max(p.y, region.y), region.y + region.h) };
}

/**
 * The placement as a cropping frame should draw it: the label (its default
 * place included) and the arrow's bend kept inside what the frame shows, so
 * the words are never cut off. The oval stays where the moderator put it.
 */
export function maskForRegion<M extends CutoutMask>(mask: M, region: Box): M {
  if (region.w >= 0.999 && region.h >= 0.999) return mask;
  const label = fitInside(mask.label ?? defaultLabelBox(mask.oval), region);
  // The bend is held a little further in, so the arrow's thick body does not run off the edge.
  const bendRoom = { x: region.x + 0.08 * region.w, y: region.y + 0.08 * region.h, w: region.w * 0.84, h: region.h * 0.84 };
  return { ...mask, label, bend: mask.bend ? clampInside(mask.bend, bendRoom) : null };
}

/** The brand orange (hsl(24 100% 50%)), the arrow's fill and one of the label's swatches. */
export const ORANGE = "#ff6600";
const INK = "#0b0b0d";
const BOARD = "#f6ecd4";

/** The label's colour when the moderator picked none. */
export const DEFAULT_LABEL_COLOR = "#ffffff";

/** The colour a placement's label is drawn in: the one picked, else white. */
export function labelColorOf(mask: Pick<CutoutMask, "labelColor">): string {
  return mask.labelColor && /^#[0-9a-fA-F]{6}$/.test(mask.labelColor) ? mask.labelColor.toLowerCase() : DEFAULT_LABEL_COLOR;
}

/** WCAG relative luminance of a `#rrggbb` colour. */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two `#rrggbb` colours. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** The label's outline: whichever of the dark ink and the light board colour stands out more against its fill, the ink on a tie. */
export function labelOutlineFor(fill: string): string {
  return contrastRatio(fill, BOARD) > contrastRatio(fill, INK) ? BOARD : INK;
}

/** The display font the label is set in; loaded before drawing so the canvas does not fall back. */
export const LABEL_FONT_FAMILY = "Oswald";

function ellipse(ctx: CutoutContext, o: Box, rotationDeg: number): void {
  ctx.beginPath();
  ctx.ellipse(o.x + o.w / 2, o.y + o.h / 2, o.w / 2, o.h / 2, (rotationDeg * Math.PI) / 180, 0, Math.PI * 2);
}

/** The hole: near-black with a little depth, a thick board-coloured rim and a dark outline, like a painted photo board. */
export function drawHole(ctx: CutoutContext, o: Box, rotationDeg = 0): void {
  const rim = Math.max(4, Math.min(o.w, o.h) * 0.07);
  ctx.save();
  ellipse(ctx, o, rotationDeg);
  const g = ctx.createRadialGradient(o.x + o.w / 2, o.y + o.h * 0.42, 0, o.x + o.w / 2, o.y + o.h / 2, Math.max(o.w, o.h) / 2);
  g.addColorStop(0, "#1c1c22");
  g.addColorStop(1, INK);
  ctx.fillStyle = g;
  ctx.fill();
  ellipse(ctx, o, rotationDeg);
  ctx.lineWidth = rim + rim * 0.5;
  ctx.strokeStyle = INK;
  ctx.stroke();
  ellipse(ctx, o, rotationDeg);
  ctx.lineWidth = rim;
  ctx.strokeStyle = BOARD;
  ctx.stroke();
  // A dashed stencil line just inside the rim.
  ctx.setLineDash([rim * 0.9, rim * 0.7]);
  ellipse(ctx, { x: o.x + rim * 0.9, y: o.y + rim * 0.9, w: o.w - rim * 1.8, h: o.h - rim * 1.8 }, rotationDeg);
  ctx.lineWidth = Math.max(1.5, rim * 0.18);
  ctx.strokeStyle = "rgba(246,236,212,0.55)";
  ctx.stroke();
  ctx.restore();
}

/**
 * How far below the "middle" line Chromium puts the alphabetic baseline of the
 * label's Oswald 700, as a fraction of the font size: 0.3047 to 0.3051 across
 * 10 to 130 px (measured 2026-12-10 in Chromium with the site's @fontsource
 * file; Issue #1817). `@napi-rs/canvas` puts "middle" elsewhere (0.44 to 0.45
 * of the size), the same disagreement `overhypeCanvas.ts` records for captions, so
 * a server drawing sets the label on the alphabetic baseline this far down,
 * which lands where the browser's "middle" does.
 */
export const LABEL_MIDDLE_TO_ALPHABETIC_EM = 0.305;

/**
 * How the label's line is placed: `middle`, the site's own drawing, unchanged;
 * or `browser-matched`, for a canvas whose "middle" differs from Chromium's
 * (the server's), the alphabetic baseline at Chromium's offset.
 */
export type LabelBaseline = "middle" | "browser-matched";

/** The label, as large as fits its box, in one colour with a heavy outline that stands out against it. */
export function drawLabel(ctx: CutoutContext, box: Box, fill: string, baseline: LabelBaseline = "middle"): void {
  let size = box.h * 0.82;
  ctx.save();
  for (let i = 0; i < 40; i++) {
    ctx.font = `700 ${size}px ${LABEL_FONT_FAMILY}, "Arial Narrow", sans-serif`;
    if (ctx.measureText(LABEL_TEXT).width <= box.w * 0.94 || size < 6) break;
    size *= 0.92;
  }
  ctx.textAlign = "left";
  ctx.textBaseline = baseline === "middle" ? "middle" : "alphabetic";
  const left = box.x + box.w / 2 - ctx.measureText(LABEL_TEXT).width / 2;
  const cy = box.y + box.h / 2 + (baseline === "middle" ? 0 : LABEL_MIDDLE_TO_ALPHABETIC_EM * size);
  ctx.lineJoin = "round";
  ctx.lineWidth = Math.max(2, size * 0.2);
  ctx.strokeStyle = labelOutlineFor(fill);
  ctx.strokeText(LABEL_TEXT, left, cy);
  ctx.fillStyle = fill;
  ctx.fillText(LABEL_TEXT, left, cy);
  ctx.restore();
}

function norm(v: Pt): Pt {
  const l = Math.hypot(v.x, v.y) || 1;
  return { x: v.x / l, y: v.y / l };
}

/** The outline of a thick tapered cartoon arrow along the curve, its head at the end. */
export function arrowOutline(path: ArrowPath, thickness: number): Pt[] {
  const steps = 40;
  const samples = Array.from({ length: steps + 1 }, (_, i) => quadAt(path, i / steps));
  let total = 0;
  const lens = [0];
  for (let i = 1; i < samples.length; i++) {
    total += Math.hypot(samples[i].pt.x - samples[i - 1].pt.x, samples[i].pt.y - samples[i - 1].pt.y);
    lens.push(total);
  }
  const headLen = Math.min(thickness * 2.4, total * 0.45);
  const headW = thickness * 2.6;
  const bodyEnd = total - headLen;
  const left: Pt[] = [], right: Pt[] = [];
  let base = samples[0];
  for (let i = 0; i < samples.length; i++) {
    if (lens[i] > bodyEnd) break;
    base = samples[i];
    const f = bodyEnd > 0 ? lens[i] / bodyEnd : 1;
    const w = thickness * (0.5 + 0.5 * f);
    const n = norm({ x: -samples[i].tangent.y, y: samples[i].tangent.x });
    left.push({ x: samples[i].pt.x + (n.x * w) / 2, y: samples[i].pt.y + (n.y * w) / 2 });
    right.push({ x: samples[i].pt.x - (n.x * w) / 2, y: samples[i].pt.y - (n.y * w) / 2 });
  }
  const dir = norm({ x: path.end.x - base.pt.x, y: path.end.y - base.pt.y });
  const n = { x: -dir.y, y: dir.x };
  const head = [
    { x: base.pt.x + (n.x * headW) / 2, y: base.pt.y + (n.y * headW) / 2 },
    path.end,
    { x: base.pt.x - (n.x * headW) / 2, y: base.pt.y - (n.y * headW) / 2 },
  ];
  return [...left, ...head, ...right.reverse()];
}

export function drawArrow(ctx: CutoutContext, path: ArrowPath, thickness: number): void {
  const pts = arrowOutline(path, thickness);
  if (pts.length < 3) return;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (const p of pts.slice(1)) ctx.lineTo(p.x, p.y);
  ctx.closePath();
  ctx.lineJoin = "round";
  ctx.lineWidth = Math.max(3, thickness * 0.45);
  ctx.strokeStyle = INK;
  ctx.stroke();
  ctx.fillStyle = ORANGE;
  ctx.fill();
  ctx.restore();
}

/** The arrow's thickness for a picture of this size. */
export function arrowThickness(width: number, height: number): number {
  return Math.min(48, Math.max(8, Math.min(width, height) * 0.03));
}

/** The whole cut-out over a picture already drawn at `width` by `height`. */
export function drawCutout(ctx: CutoutContext, mask: CutoutMask, width: number, height: number, opts: { labelBaseline?: LabelBaseline } = {}): void {
  const { oval, rotation, label, arrow } = maskToPixels(mask, width, height);
  drawHole(ctx, oval, rotation);
  drawArrow(ctx, arrow, arrowThickness(width, height));
  drawLabel(ctx, label, labelColorOf(mask), opts.labelBaseline);
}
