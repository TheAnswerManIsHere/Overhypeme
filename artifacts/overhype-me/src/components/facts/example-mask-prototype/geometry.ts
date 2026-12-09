/**
 * @purpose The face cut-out's geometry (prototype, Issue #1733; plan docs/plans/PLAN_EXAMPLE_MASK.md): a placement relative to the picture turned into pixels, the label's text, and the curved arrow's path from the label to the oval's rim with its middle handle.
 * @subsystem public-site
 */
import type { ExampleFaceMask } from "@workspace/api-client-react";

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

/** The label's words, upper case: the visitor's own name when they supplied one, else "your". */
/** The label in its two colours: the subject word ("YOUR", "SAM'S") drawn orange, then the rest. */
export function labelParts(text: string): { subject: string; rest: string } {
  const i = text.lastIndexOf(" FACE HERE");
  return i > 0 ? { subject: text.slice(0, i), rest: text.slice(i) } : { subject: "", rest: text };
}

export function labelText(suppliedName: string | null): string {
  const name = suppliedName?.trim();
  if (!name) return "YOUR FACE HERE";
  const possessive = /s$/i.test(name) ? `${name}'` : `${name}'s`;
  return `${possessive} face here`.toUpperCase();
}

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
export function maskToPixels(mask: ExampleFaceMask, width: number, height: number): { oval: Box; rotation: number; label: Box; arrow: ArrowPath } {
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
export function maskForRegion(mask: ExampleFaceMask, region: Box): ExampleFaceMask {
  if (region.w >= 0.999 && region.h >= 0.999) return mask;
  const label = fitInside(mask.label ?? defaultLabelBox(mask.oval), region);
  // The bend is held a little further in, so the arrow's thick body does not run off the edge.
  const bendRoom = { x: region.x + 0.08 * region.w, y: region.y + 0.08 * region.h, w: region.w * 0.84, h: region.h * 0.84 };
  return { ...mask, label, bend: mask.bend ? clampInside(mask.bend, bendRoom) : null };
}
