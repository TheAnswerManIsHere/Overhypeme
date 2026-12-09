/**
 * @purpose Draws the carnival cut-out onto a canvas over an example picture (prototype, Issue #1733): a dark hole with a stencilled rim where the moderator put the oval, the "{Subj} face here" label fitted to its box (the subject word in orange), and a thick cartoon arrow from the label into the hole.
 * @subsystem public-site
 */
import type { ExampleFaceMask } from "@workspace/api-client-react";
import { labelParts, maskToPixels, quadAt, type ArrowPath, type Box, type Pt } from "./geometry";

const ORANGE = "hsl(24 100% 50%)";
const INK = "#0b0b0d";
const BOARD = "#f6ecd4";

/** The display font the label is set in; loaded before drawing so the canvas does not fall back. */
export const LABEL_FONT_FAMILY = "Oswald";

function ellipse(ctx: CanvasRenderingContext2D, o: Box, rotationDeg: number): void {
  ctx.beginPath();
  ctx.ellipse(o.x + o.w / 2, o.y + o.h / 2, o.w / 2, o.h / 2, (rotationDeg * Math.PI) / 180, 0, Math.PI * 2);
}

/** The hole: near-black with a little depth, a thick board-coloured rim and a dark outline, like a painted photo board. */
export function drawHole(ctx: CanvasRenderingContext2D, o: Box, rotationDeg = 0): void {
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

/** The label, as large as fits its box, with a heavy dark outline: the subject word ("YOUR", "SAM'S") orange, the rest white. */
export function drawLabel(ctx: CanvasRenderingContext2D, box: Box, text: string): void {
  let size = box.h * 0.82;
  ctx.save();
  for (let i = 0; i < 40; i++) {
    ctx.font = `700 ${size}px ${LABEL_FONT_FAMILY}, "Arial Narrow", sans-serif`;
    if (ctx.measureText(text).width <= box.w * 0.94 || size < 6) break;
    size *= 0.92;
  }
  const { subject, rest } = labelParts(text);
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  const left = box.x + box.w / 2 - ctx.measureText(text).width / 2, cy = box.y + box.h / 2;
  const restX = left + ctx.measureText(subject).width;
  ctx.lineJoin = "round";
  ctx.lineWidth = Math.max(2, size * 0.2);
  ctx.strokeStyle = INK;
  ctx.strokeText(text, left, cy);
  ctx.fillStyle = ORANGE;
  if (subject) ctx.fillText(subject, left, cy);
  ctx.fillStyle = "#ffffff";
  ctx.fillText(rest, restX, cy);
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

export function drawArrow(ctx: CanvasRenderingContext2D, path: ArrowPath, thickness: number): void {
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
export function drawCutout(ctx: CanvasRenderingContext2D, mask: ExampleFaceMask, width: number, height: number, text: string): void {
  const { oval, rotation, label, arrow } = maskToPixels(mask, width, height);
  drawHole(ctx, oval, rotation);
  drawArrow(ctx, arrow, arrowThickness(width, height));
  drawLabel(ctx, label, text);
}
