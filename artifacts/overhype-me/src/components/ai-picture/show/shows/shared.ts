/**
 * @purpose What the ink and liquid shows share: the figure's silhouette and where it sits in each frame shape, picture cover mapping, per-level resolutions and gesture detectors (plan docs/plans/PLAN_DRAWING_SHOW_LIVE.md).
 * @subsystem visual-pipeline
 */
import type { QualityLevel, ShowInput, ShowPicture } from "../types";

export const LEVELS: Record<QualityLevel, { sim: number; dye: number; iters: number; bloom: number }> = {
  0: { sim: 128, dye: 512, iters: 20, bloom: 6 },
  1: { sim: 96, dye: 384, iters: 14, bloom: 5 },
  2: { sim: 64, dye: 256, iters: 10, bloom: 4 },
};

/** The figure's silhouette on a 9:16 sheet, white on black, blurred by `blur` px, at width×height. */
export function figureMask(figure: "human" | "pet", width: number, height: number, blur: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = width; c.height = height;
  const g = c.getContext("2d")!;
  g.fillStyle = "#000"; g.fillRect(0, 0, width, height);
  g.filter = blur > 0 ? `blur(${blur}px)` : "none";
  g.fillStyle = "#fff"; g.strokeStyle = "#fff";
  const W = width, H = height;
  if (figure === "pet") {
    g.beginPath(); g.ellipse(W * 0.48, H * 0.66, W * 0.22, H * 0.07, 0, 0, Math.PI * 2); g.fill();
    g.beginPath(); g.arc(W * 0.7, H * 0.57, W * 0.08, 0, Math.PI * 2); g.fill();
    g.lineWidth = W * 0.05; g.lineCap = "round";
    for (const x of [0.34, 0.44, 0.54, 0.62]) { g.beginPath(); g.moveTo(W * x, H * 0.68); g.lineTo(W * x, H * 0.76); g.stroke(); }
    return c;
  }
  const cx = W * 0.42, base = H * 0.745;
  g.beginPath();
  g.moveTo(cx - W * 0.05, base - H * 0.25); g.bezierCurveTo(cx + W * 0.2, base - H * 0.28, cx + W * 0.3, base - H * 0.12, cx + W * 0.34, base - H * 0.05);
  g.bezierCurveTo(cx + W * 0.18, base - H * 0.07, cx + W * 0.08, base - H * 0.04, cx + W * 0.02, base - H * 0.02); g.closePath(); g.fill();
  g.fillRect(cx - W * 0.055, base - H * 0.255, W * 0.11, H * 0.14);
  g.beginPath(); g.moveTo(cx - W * 0.05, base - H * 0.12); g.lineTo(cx - W * 0.075, base); g.lineTo(cx - W * 0.035, base); g.lineTo(cx, base - H * 0.1); g.lineTo(cx + W * 0.035, base); g.lineTo(cx + W * 0.075, base); g.lineTo(cx + W * 0.05, base - H * 0.12); g.fill();
  g.beginPath(); g.arc(cx, base - H * 0.285, W * 0.045, 0, Math.PI * 2); g.fill();
  g.lineWidth = W * 0.032; g.lineCap = "round"; g.lineJoin = "round";
  g.beginPath(); g.moveTo(cx - W * 0.045, base - H * 0.24); g.lineTo(cx - W * 0.12, base - H * 0.33); g.lineTo(cx - W * 0.1, base - H * 0.4); g.stroke();
  g.beginPath(); g.moveTo(cx + W * 0.045, base - H * 0.24); g.lineTo(cx + W * 0.1, base - H * 0.17); g.stroke();
  return c;
}

/**
 * Where the figure's sheet sits in a frame: sheet = uv × [0..1] + [2..3]. A portrait frame shows the
 * whole sheet. A wider one zooms to the figure itself, unstretched, so it is neither cropped nor tiny.
 */
export function figureFit(aspect: number, box: { x0: number; x1: number; y0: number; y1: number }): [number, number, number, number] {
  const SHEET = 9 / 16;
  if (aspect <= SHEET * 1.05) { const [sx, sy] = coverScale(SHEET, aspect); return [sx, sy, (1 - sx) / 2, (1 - sy) / 2]; }
  // Sheet heights shown per frame height: the figure fills up to 72% of the height and 66% of the width.
  const sy = Math.max((box.y1 - box.y0) / 0.72, ((box.x1 - box.x0) * SHEET) / (0.66 * aspect));
  const sx = (sy * aspect) / SHEET;
  return [sx, sy, (box.x0 + box.x1) / 2 - sx / 2, (box.y0 + box.y1) / 2 - sy / 2];
}

/** Scale so the picture covers a canvas of aspect w/h: uv' = (uv − 0.5) × scale + 0.5. */
export function coverScale(pictureAspect: number, canvasAspect: number): [number, number] {
  return canvasAspect < pictureAspect ? [canvasAspect / pictureAspect, 1] : [1, pictureAspect / canvasAspect];
}

/** The picture's shape; portrait until it has loaded. */
export const pictureAspect = (p: ShowPicture | null) => (p ? p.width / Math.max(1, p.height) : 9 / 16);

/** Pointer velocity (canvas units/s) to fluid splat velocity (sim texels/s), y flipped up. */
export function pointerForce(vx: number, vy: number, simShort: number, gain = 1): [number, number] {
  return [vx * simShort * 1.6 * gain, -vy * simShort * 1.6 * gain];
}

/** Track a finger circling the centre: returns true once a full loop (2π) is drawn. */
export function createLoopDetector(): (input: ShowInput) => boolean {
  let last: number | null = null, acc = 0, id = -1;
  return (input) => {
    const p = input.pointers[0];
    if (!p) { last = null; acc = 0; return false; }
    if (p.id !== id) { id = p.id; last = null; acc = 0; }
    const a = Math.atan2(p.y - 0.5, p.x - 0.5);
    if (last !== null) { let d = a - last; if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; acc += d; }
    last = a;
    if (Math.abs(acc) > Math.PI * 2) { acc = 0; return true; }
    return false;
  };
}

/** Count quick taps: returns true when `n` land within `window` seconds. */
export function createTapCounter(n: number, windowS: number): (downs: number, t: number) => boolean {
  let times: number[] = [];
  return (downs, t) => {
    for (let i = 0; i < downs; i++) times.push(t);
    times = times.filter((x) => t - x < windowS);
    if (times.length >= n) { times = []; return true; }
    return false;
  };
}

/** Points on the figure's outline, 0–1 in picture space with y up, sampled from a blurred mask. */
export function outlinePoints(mask: HTMLCanvasElement, max = 600): Array<[number, number]> {
  const g = mask.getContext("2d")!;
  const { width: w, height: h } = mask;
  const d = g.getImageData(0, 0, w, h).data;
  const pts: Array<[number, number]> = [];
  for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) {
    const v = d[(y * w + x) * 4]! / 255;
    if (v > 0.35 && v < 0.65) pts.push([x / w, 1 - y / h]);
  }
  for (let i = pts.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [pts[i], pts[j]] = [pts[j]!, pts[i]!]; }
  return pts.slice(0, max);
}

/** What the picture's texture holds until the picture has loaded. */
export function blankPicture(): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = c.height = 1;
  return c;
}
