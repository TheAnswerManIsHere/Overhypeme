/**
 * @purpose The drawing screen's eight animations (plan docs/plans/PLAN_DRAWING_SHOW.md; visual reference docs/plans/assets/drawing-show-demo.html, which still shows Shards where Power-up replaced it, Issue #1898): a canvas renderer per animation, each a function of the bar, the reveal and time, forming a human or pet figure where it forms one and revealing the finished picture at the end.
 * @subsystem visual-pipeline
 *
 * Particle layouts are random per mount: returning mid-draw shows the same
 * animation at the right point, not the same particles. The figure is drawn
 * in a 4:5 box centred in the frame, so a landscape or square picture keeps
 * its proportions.
 */

import { clamp, lerp, smooth } from "./math";

export const ANIMATIONS = ["vortex", "mist", "sketch", "constellation", "powerup", "neon", "tuning", "dust"] as const;
type AnimationId = (typeof ANIMATIONS)[number];
type Figure = "human" | "pet";

type Pt = [number, number];
interface Shape {
  head: [number, number, number];
  torso: Pt[];
  limbs: Array<{ pts: Pt[]; w: number }>;
}

/** The figures, in unit coordinates of a 4:5 box. */
const HERO: Shape = {
  head: [0.5, 0.25, 0.075],
  torso: [[0.29, 0.36], [0.71, 0.36], [0.585, 0.63], [0.415, 0.63]],
  limbs: [
    { pts: [[0.29, 0.38], [0.15, 0.4], [0.21, 0.23]], w: 0.075 },
    { pts: [[0.71, 0.38], [0.85, 0.4], [0.79, 0.23]], w: 0.075 },
    { pts: [[0.44, 0.63], [0.36, 0.92]], w: 0.085 },
    { pts: [[0.56, 0.63], [0.64, 0.92]], w: 0.085 },
  ],
};
const PET: Shape = {
  head: [0.7, 0.4, 0.085],
  torso: [[0.26, 0.5], [0.64, 0.47], [0.66, 0.66], [0.28, 0.68]],
  limbs: [
    { pts: [[0.645, 0.36], [0.62, 0.3], [0.6, 0.36]], w: 0.045 },
    { pts: [[0.755, 0.36], [0.78, 0.3], [0.8, 0.36]], w: 0.045 },
    { pts: [[0.33, 0.66], [0.31, 0.9]], w: 0.075 },
    { pts: [[0.43, 0.67], [0.45, 0.9]], w: 0.075 },
    { pts: [[0.55, 0.66], [0.53, 0.9]], w: 0.075 },
    { pts: [[0.63, 0.65], [0.66, 0.9]], w: 0.075 },
    { pts: [[0.27, 0.53], [0.17, 0.42], [0.15, 0.3]], w: 0.045 },
  ],
};
const HERO_STICK: Shape = {
  head: [0.5, 0.29, 0.06],
  torso: [],
  limbs: [
    { pts: [[0.5, 0.35], [0.5, 0.6]], w: 0 }, { pts: [[0.5, 0.43], [0.33, 0.53]], w: 0 }, { pts: [[0.5, 0.43], [0.67, 0.53]], w: 0 },
    { pts: [[0.5, 0.6], [0.39, 0.84]], w: 0 }, { pts: [[0.5, 0.6], [0.61, 0.84]], w: 0 },
  ],
};
const PET_STICK: Shape = {
  head: [0.68, 0.43, 0.06],
  torso: [],
  limbs: [
    { pts: [[0.3, 0.56], [0.62, 0.54]], w: 0 }, { pts: [[0.33, 0.56], [0.31, 0.82]], w: 0 }, { pts: [[0.43, 0.56], [0.45, 0.82]], w: 0 },
    { pts: [[0.52, 0.55], [0.51, 0.82]], w: 0 }, { pts: [[0.6, 0.55], [0.63, 0.82]], w: 0 }, { pts: [[0.3, 0.56], [0.2, 0.42]], w: 0 },
  ],
};


const PERM = new Uint8Array(512);
{ let s = 7; for (let i = 0; i < 256; i++) { s = (s * 1103515245 + 12345) & 0x7fffffff; PERM[i] = PERM[i + 256] = (s >> 16) & 255; } }
function vnoise(x: number, y: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, X = xi & 255, Y = yi & 255;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = PERM[PERM[X]! + Y]!, b = PERM[PERM[X + 1]! + Y]!, c = PERM[PERM[X]! + Y + 1]!, d = PERM[PERM[X + 1]! + Y + 1]!;
  return (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v) / 255;
}

function canvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  return c;
}
function sprite(r: number, g: number, b: number): HTMLCanvasElement {
  const s = canvas(64, 64);
  const c = s.getContext("2d")!, gr = c.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, `rgba(${r},${g},${b},1)`); gr.addColorStop(0.45, `rgba(${r},${g},${b},.35)`); gr.addColorStop(1, `rgba(${r},${g},${b},0)`);
  c.fillStyle = gr; c.fillRect(0, 0, 64, 64);
  return s;
}

function along(pts: Pt[], n: number, jit: number): Pt[] {
  const seg: number[] = [], out: Pt[] = []; let L = 0;
  for (let i = 1; i < pts.length; i++) { const l = Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]); seg.push(l); L += l; }
  for (let k = 0; k < n; k++) {
    let d = Math.random() * L, i = 0;
    while (d > seg[i]! && i < seg.length - 1) { d -= seg[i]!; i++; }
    const f = seg[i]! ? d / seg[i]! : 0;
    out.push([lerp(pts[i]![0], pts[i + 1]![0], f) + (Math.random() - 0.5) * jit, lerp(pts[i]![1], pts[i + 1]![1], f) + (Math.random() - 0.5) * jit]);
  }
  return out;
}
function ring(h: [number, number, number], n: number, jit: number): Pt[] {
  const o: Pt[] = [];
  for (let k = 0; k < n; k++) { const a = Math.random() * 6.283; o.push([h[0] + Math.cos(a) * h[2] + (Math.random() - 0.5) * jit, h[1] + Math.sin(a) * h[2] * 0.8 + (Math.random() - 0.5) * jit]); }
  return o;
}
function strokes(s: Shape): Pt[][] {
  const hd: Pt[] = [];
  for (let i = 0; i <= 18; i++) { const a = (i / 18) * 6.283; hd.push([s.head[0] + Math.cos(a) * s.head[2], s.head[1] + Math.sin(a) * s.head[2] * 0.8]); }
  return [hd, ...(s.torso.length ? [[...s.torso, s.torso[0]!]] : []), ...s.limbs.map((l) => l.pts)];
}

export interface ShowRenderer {
  /** Draw one frame: `c` the bar (0–1), `r` the reveal (0–1), `t` seconds, `dt` seconds since the last frame. */
  frame(c: number, r: number, t: number, dt: number): void;
  /** Reduced motion: the formed figure, once, with nothing left for a later frame to finish. */
  still(): void;
  /**
   * Reduced motion, once the finished picture has loaded: the frame with its
   * reveal complete, drawn once. A re-lay repaints it. Draws nothing until
   * `setPicture` has a loaded picture (Issue #1394; PR #1395 round 1).
   */
  finished(): void;
  /** The finished picture, once loaded; the reveal draws into it. */
  setPicture(img: HTMLImageElement | null): void;
  /** Re-lay the show for the canvas's new size, and repaint the last frame drawn, which the re-lay clears. */
  resize(): void;
}

/** A renderer for one animation and figure on one canvas. */
export function createShow(cv: HTMLCanvasElement, animation: AnimationId, figure: Figure): ShowRenderer {
  const ctx = cv.getContext("2d")!;
  const shape = figure === "pet" ? PET : HERO;
  const stick = figure === "pet" ? PET_STICK : HERO_STICK;
  const SP = [sprite(190, 195, 210), sprite(255, 107, 53), sprite(255, 214, 160)];
  let W = 400, H = 500, DPR = 1;
  let bx = 0, by = 0, bw = 400, bh = 500;
  const X = (u: number) => bx + u * bw, Y = (v: number) => by + v * bh;
  const target = canvas(1, 1);
  let picture: HTMLImageElement | null = null;
  let hasTarget = false;

  // ── shared drawing ──
  function puff(x: number, y: number, d: number, a: number, heat: number) {
    if (a <= 0.003) return;
    const i = Math.min(1, Math.floor(heat)), f = clamp(heat - i);
    ctx.globalAlpha = a * (1 - f); ctx.drawImage(SP[i]!, x - d / 2, y - d / 2, d, d);
    if (f > 0.02) { ctx.globalAlpha = a * f; ctx.drawImage(SP[i + 1]!, x - d / 2, y - d / 2, d, d); }
  }
  function clear(col: string) { ctx.shadowBlur = 0; ctx.globalCompositeOperation = "source-over"; ctx.globalAlpha = 1; ctx.fillStyle = col; ctx.fillRect(0, 0, W, H); }
  function shapePath(c: CanvasRenderingContext2D, s: Shape, x: (u: number) => number, y: (v: number) => number, scale: number) {
    c.beginPath(); c.arc(x(s.head[0]), y(s.head[1]), s.head[2] * scale, 0, 7);
    if (s.torso.length) { c.moveTo(x(s.torso[0]![0]), y(s.torso[0]![1])); s.torso.slice(1).forEach((p) => c.lineTo(x(p[0]), y(p[1]))); c.closePath(); }
  }
  function solid(c: CanvasRenderingContext2D, x: (u: number) => number, y: (v: number) => number, scale: number) {
    c.lineCap = "round"; c.lineJoin = "round"; shapePath(c, shape, x, y, scale); c.fill();
    for (const l of shape.limbs) { c.lineWidth = scale * l.w; c.beginPath(); c.moveTo(x(l.pts[0]![0]), y(l.pts[0]![1])); l.pts.slice(1).forEach((p) => c.lineTo(x(p[0]), y(p[1]))); c.stroke(); }
  }
  function figureGlow(a: number) {
    if (a <= 0) return;
    ctx.globalCompositeOperation = "lighter"; ctx.globalAlpha = a; ctx.fillStyle = ctx.strokeStyle = "#ff6b35"; solid(ctx, X, Y, bw);
  }
  function drawTarget(alpha: number) {
    if (alpha <= 0 || !hasTarget) return;
    ctx.globalCompositeOperation = "source-over"; ctx.globalAlpha = clamp(alpha); ctx.drawImage(target, 0, 0, W, H);
  }
  function flash(r: number) {
    const k = Math.sin(clamp(r / 0.45) * Math.PI);
    if (k <= 0) return;
    ctx.globalCompositeOperation = "lighter"; ctx.globalAlpha = k * 0.6;
    const g = ctx.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, H * 0.75);
    g.addColorStop(0, "rgba(255,235,200,1)"); g.addColorStop(0.5, "rgba(255,107,53,.5)"); g.addColorStop(1, "rgba(255,107,53,0)");
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  }

  // ── the figure as a mask, for fills and the tuning-in picture ──
  const MW = 80, MH = 100;
  let mask: Uint8ClampedArray | null = null;
  function buildMask() {
    const m = canvas(MW, MH), c = m.getContext("2d")!;
    c.fillStyle = "#000"; c.fillRect(0, 0, MW, MH); c.fillStyle = c.strokeStyle = "#fff";
    solid(c, (u) => u * MW, (v) => v * MH, MW);
    mask = c.getImageData(0, 0, MW, MH).data;
  }
  const inside = (u: number, v: number) => {
    const x = Math.floor(u * MW), y = Math.floor(v * MH);
    return !!mask && x >= 0 && y >= 0 && x < MW && y < MH && mask[(y * MW + x) * 4]! > 127;
  };
  function fill(n: number): Pt[] {
    const o: Pt[] = [];
    for (let guard = 0; o.length < n && guard < n * 200; guard++) { const u = Math.random(), v = Math.random(); if (inside(u, v)) o.push([u, v]); }
    return o;
  }

  // ── low-resolution buffer for mist and tuning in ──
  const BW = 72, BH = 90;
  const buf = canvas(BW, BH), bctx = buf.getContext("2d")!, bimg = bctx.createImageData(BW, BH);
  let tpix: Uint8ClampedArray | null = null;
  function sampleTarget() {
    if (!hasTarget) { tpix = null; return; }
    const c = canvas(BW, BH), x = c.getContext("2d")!; x.drawImage(target, 0, 0, BW, BH); tpix = x.getImageData(0, 0, BW, BH).data;
  }

  // ── 1 · Vortex ──
  type VP = { hx: number; hy: number; a: number; r: number; w: number; s: number; z: number };
  let V: VP[] = [];
  function initVortex() {
    V = [];
    for (let i = 0; i < 640; i++) V.push({ hx: Math.random(), hy: Math.random(), a: Math.random() * 6.283, r: 0.35 + Math.random() * 0.75, w: (0.25 + Math.random() * 0.5) * (Math.random() < 0.5 ? 1 : 0.8), s: Math.random(), z: 0.6 + Math.random() * 0.8 });
  }
  function drawVortex(c: number, r: number, t: number) {
    clear("#0a0a0a"); ctx.globalCompositeOperation = "lighter";
    const fade = 1 - smooth(r / 0.6), M = Math.max(W, H);
    for (const p of V) {
      const k = smooth((c - 0.38 - p.s * 0.3) / 0.32), k2 = k * k;
      const ang = p.a + t * p.w * (0.35 + c * 2.2), rad = p.r * M * (1 - 0.68 * smooth(c));
      const x = lerp(W / 2 + Math.cos(ang) * rad * 0.8, p.hx * W, k2), y = lerp(H / 2 + Math.sin(ang) * rad, p.hy * H, k2);
      puff(x, y, lerp(95, 58, k) * p.z * (W / 400), lerp(0.04, 0.075, k) * fade, c * 0.9 + k * 0.75);
    }
    flash(r); drawTarget(smooth((r - 0.25) / 0.6));
  }

  // ── 2 · Mist ──
  function drawMist(c: number, r: number, t: number) {
    const d = bimg.data, soft = lerp(0.8, 0.35, smooth(c)), reach = lerp(1.3, 1.12, smooth(c)), gain = lerp(0.6, 0.95, c), heat = smooth((c - 0.25) / 0.6);
    for (let y = 0, i = 0; y < BH; y++) for (let x = 0; x < BW; x++, i += 4) {
      const nx = x / BW, ny = y / BH;
      const wx = vnoise(nx * 2.2 + t * 0.05, ny * 2.2 - t * 0.04), wy = vnoise(nx * 2.2 - t * 0.03 + 9, ny * 2.2 + t * 0.05 + 4);
      const qx = nx * 3.2 + wx * 1.6, qy = ny * 4 + wy * 1.6 - t * 0.07;
      const n = vnoise(qx, qy) * 0.55 + vnoise(qx * 2.1 + t * 0.09, qy * 2.1) * 0.3 + vnoise(qx * 4.3, qy * 4.3 - t * 0.12) * 0.15;
      const e = Math.max(Math.abs(nx - 0.5), Math.abs(ny - 0.5)) * 2;
      const m = 1 - smooth((e - (reach - soft)) / soft);
      const den = clamp(Math.pow(n, lerp(1.7, 1.0, c)) * gain * m * lerp(1.5, 1.0, c) * lerp(1, 1.35 - e * 0.7, c));
      const m1 = clamp(den / 0.6), m2 = clamp((den - 0.6) / 0.4);
      const hr = lerp(lerp(0, 255, m1), 255, m2), hg = lerp(lerp(0, 107, m1 * m1), 225, m2 * m2), hb = lerp(lerp(0, 53, m1 * m1), 170, m2 * m2 * m2);
      let R = lerp(175 * den, hr, heat), G = lerp(180 * den, hg, heat), B = lerp(195 * den, hb, heat);
      if (r > 0 && tpix) { const a = smooth((r * 1.5 - n * 0.9) / 0.3); R = lerp(R, tpix[i]!, a); G = lerp(G, tpix[i + 1]!, a); B = lerp(B, tpix[i + 2]!, a); }
      d[i] = R; d[i + 1] = G; d[i + 2] = B; d[i + 3] = 255;
    }
    bctx.putImageData(bimg, 0, 0);
    clear("#0a0a0a"); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high"; ctx.drawImage(buf, 0, 0, W, H);
    flash(r * (tpix ? 0 : 1)); drawTarget(smooth((r - 0.45) / 0.5));
  }

  // ── 3 · Smoke sketch ──
  type KP = { x: number; y: number; vx: number; vy: number; s: Pt; h: Pt; ph: number };
  let K: KP[] = [];
  function initSketch() {
    const stickPts = ring(stick.head, 70, 0.008);
    stick.limbs.forEach((l) => stickPts.push(...along(l.pts, 78, 0.008)));
    const heroPts = ring(shape.head, 60, 0.03);
    heroPts.push(...along([...shape.torso, shape.torso[0]!], 130, 0.03), ...fill(70));
    shape.limbs.forEach((l) => heroPts.push(...along(l.pts, 50, 0.05)));
    K = [];
    for (let i = 0; i < 420; i++) K.push({ x: Math.random() * W, y: Math.random() * H, vx: 0, vy: 0, s: stickPts[i % stickPts.length]!, h: heroPts[i % heroPts.length]!, ph: Math.random() * 6.283 });
    clear("#0a0a0a");
  }
  function drawSketch(c: number, r: number, t: number, dt: number) {
    ctx.shadowBlur = 0; ctx.globalCompositeOperation = "source-over"; ctx.globalAlpha = lerp(0.1, 0.2, c); ctx.fillStyle = "#0a0a0a"; ctx.fillRect(0, 0, W, H);
    const pull = smooth((c - 0.12) / 0.25), morph = smooth((c - 0.5) / 0.25), glow = smooth((c - 0.78) / 0.2), fade = 1 - smooth(r / 0.6);
    if (glow > 0) {
      ctx.globalCompositeOperation = "lighter"; ctx.save(); ctx.translate(W / 2, H * 0.5); ctx.rotate(t * 0.08);
      ctx.globalAlpha = glow * 0.022 * fade; ctx.fillStyle = "#ff8a3d";
      for (let i = 0; i < 14; i++) { ctx.rotate(6.283 / 14); ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-W * 0.06, -H); ctx.lineTo(W * 0.06, -H); ctx.fill(); }
      ctx.restore();
    }
    ctx.globalCompositeOperation = "lighter";
    const step = Math.min(2, dt * 60), k = bw / 400;
    for (const p of K) {
      const tx = X(lerp(p.s[0], p.h[0], morph)), ty = Y(lerp(p.s[1], p.h[1], morph));
      // A frame with no duration (the reduced-motion still) has no time to carry
      // a particle anywhere: it is drawn where the motion would have taken it.
      if (dt === 0 && pull > 0) { p.x = tx; p.y = ty; p.vx = 0; p.vy = 0; }
      const a = vnoise(p.x * 0.008 + t * 0.12, p.y * 0.008 + p.ph) * 12.566, wander = lerp(0.5, 0.06, pull);
      p.vx += (Math.cos(a) * wander + (tx - p.x) * 0.012 * pull) * step; p.vy += (Math.sin(a) * wander - 0.05 * (1 - pull) + (ty - p.y) * 0.012 * pull) * step;
      p.vx *= 0.9; p.vy *= 0.9; p.x += p.vx * step; p.y += p.vy * step;
      if (pull < 0.05) { if (p.x < -20) p.x = W + 20; if (p.x > W + 20) p.x = -20; if (p.y < -20) p.y = H + 20; if (p.y > H + 20) p.y = -20; }
      puff(p.x, p.y, lerp(30, 11, pull) * lerp(1, 1.9, morph) * k, lerp(0.1, 0.3, pull) * fade, morph * 1.1 + glow * 0.9);
    }
    flash(r); drawTarget(smooth((r - 0.25) / 0.6));
  }

  // ── 4 · Constellation ──
  type Star = { x: number; y: number; p: number; z: number };
  type Node = { hx: number; hy: number; sx: number; sy: number; p: number };
  let stars: Star[] = [], nodes: Node[] = [], edges: Array<[number, number]> = [];
  function initConst() {
    stars = Array.from({ length: 150 }, () => ({ x: Math.random(), y: Math.random(), p: Math.random() * 6.283, z: 0.4 + Math.random() }));
    nodes = []; edges = [];
    strokes(shape).forEach((st, si) => {
      const closed = si === 0 || (si === 1 && shape.torso.length > 0);
      const pts = si === 0 ? st.filter((_, i) => i % 3 === 0 && i < 18) : closed ? st.slice(0, -1) : st;
      let first = -1, prev = -1;
      pts.forEach((p) => {
        const idx = nodes.length;
        nodes.push({ hx: p[0], hy: p[1], sx: Math.random(), sy: Math.random(), p: Math.random() * 6.283 });
        if (first < 0) first = idx;
        if (prev >= 0) edges.push([prev, idx]);
        prev = idx;
      });
      if (closed) edges.push([prev, first]);
    });
  }
  function drawConst(c: number, r: number, t: number) {
    clear("#080a14"); ctx.globalCompositeOperation = "lighter";
    const fade = 1 - smooth(r / 0.6), k = bw / 400, gather = smooth((c - 0.04) / 0.36);
    for (const s of stars) puff(s.x * W, s.y * H, 7 * s.z * k + 3, (0.22 + 0.4 * (0.5 + 0.5 * Math.sin(t * 1.7 * s.z + s.p))) * lerp(1, 0.5, c) * fade, 0);
    const pos = nodes.map((n) => [
      lerp(n.sx * W, X(n.hx), gather) + Math.sin(t * 0.6 + n.p) * 14 * (1 - gather),
      lerp(n.sy * H, Y(n.hy), gather) + Math.cos(t * 0.5 + n.p) * 14 * (1 - gather),
    ] as const);
    const prog = clamp((c - 0.36) / 0.42) * edges.length;
    ctx.strokeStyle = "rgba(255,226,185,.95)"; ctx.lineWidth = 1.6 * k; ctx.lineCap = "round"; ctx.shadowColor = "#ff6b35"; ctx.shadowBlur = 12;
    edges.forEach((e, j) => {
      const f = clamp(prog - j); if (f <= 0) return;
      const A = pos[e[0]]!, B = pos[e[1]]!;
      ctx.globalAlpha = 0.85 * fade; ctx.beginPath(); ctx.moveTo(A[0], A[1]); ctx.lineTo(lerp(A[0], B[0], f), lerp(A[1], B[1], f)); ctx.stroke();
    });
    ctx.shadowBlur = 0;
    nodes.forEach((n, i) => puff(pos[i]![0], pos[i]![1], lerp(14, 24, gather) * k, lerp(0.55, 1, gather) * (0.8 + 0.2 * Math.sin(t * 2 + n.p)) * fade, 2));
    figureGlow(smooth((c - 0.8) / 0.2) * 0.4 * fade);
    flash(r); drawTarget(smooth((r - 0.25) / 0.6));
  }

  // ── 5 · Power-up ──
  // The figure as one solid silhouette, charging: smoke off its outline turns to
  // flame, the body fills with heat from the feet up, embers rise and rings
  // pulse out. Every moving part is a function of time alone and only its
  // strength follows the bar, so it never stands still and never jumps.
  type Flame = { u: number; v: number; ph: number; sp: number; sway: number; z: number };
  type Ember = { u: number; ph: number; sp: number; sway: number; z: number };
  let FL: Flame[] = [], EM: Ember[] = [];
  const frac = (x: number) => x - Math.floor(x);
  function initPower() {
    const pts = ring(shape.head, 70, 0.02);
    if (shape.torso.length) pts.push(...along([...shape.torso, shape.torso[0]!], 110, 0.03));
    shape.limbs.forEach((l) => pts.push(...along(l.pts, 44, l.w * 0.8)));
    FL = pts.map((p) => ({ u: p[0], v: p[1], ph: Math.random(), sp: 0.45 + Math.random() * 0.5, sway: (Math.random() - 0.5) * 0.09, z: 0.6 + Math.random() * 0.8 }));
    EM = Array.from({ length: 80 }, () => ({ u: 0.5 + (Math.random() - 0.5) * 1.5, ph: Math.random(), sp: 0.12 + Math.random() * 0.2, sway: (Math.random() - 0.5) * 0.12, z: 0.5 + Math.random() }));
  }
  function drawPower(c: number, r: number, t: number) {
    clear("#0a0807");
    const fade = 1 - smooth(r / 0.6), k = bw / 400, cx = X(0.5), cy = Y(0.56), M = Math.max(W, H);
    const fire = smooth(c / 0.45), surge = smooth((c - 0.55) / 0.4);
    ctx.globalCompositeOperation = "lighter";
    // The glow behind the figure: it is what the silhouette is read against.
    const gr = bh * (0.42 + 0.4 * c) * (1 + 0.04 * Math.sin(t * 2.3));
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, gr);
    g.addColorStop(0, "rgba(255,170,90,1)"); g.addColorStop(0.45, "rgba(255,107,53,.55)"); g.addColorStop(1, "rgba(255,107,53,0)");
    ctx.globalAlpha = (0.22 + 0.5 * c) * fade; ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    if (surge > 0) {
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(t * 0.12);
      ctx.globalAlpha = surge * 0.035 * fade; ctx.fillStyle = "#ff8a3d";
      for (let i = 0; i < 16; i++) { ctx.rotate(6.283 / 16); ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-M * 0.05, -M); ctx.lineTo(M * 0.05, -M); ctx.fill(); }
      ctx.restore();
      ctx.strokeStyle = "#ffc48a";
      for (let i = 0; i < 3; i++) {
        const life = frac(t * 0.45 + i / 3), rad = life * M * 0.62;
        ctx.globalAlpha = surge * (1 - life) * (1 - life) * 0.5 * fade; ctx.lineWidth = lerp(5, 1.5, life) * k;
        ctx.beginPath(); ctx.ellipse(cx, cy, rad, rad * 0.86, 0, 0, 6.283); ctx.stroke();
      }
    }
    // Smoke off the outline, turning to flame as the charge builds.
    const reach = bh * (0.09 + 0.26 * c);
    for (const p of FL) {
      const life = frac(t * p.sp + p.ph), wave = Math.sin(t * 2.6 + p.ph * 20 + life * 5);
      puff(X(p.u + (p.sway * life + wave * 0.012 * life)), Y(p.v) - life * reach * p.z, lerp(40, 9, life) * p.z * k * (0.7 + 0.5 * c),
        Math.sin(Math.min(1, life * 6) * 1.571) * (1 - life) * (0.1 + 0.3 * c) * fade, (2 - life * 1.7) * fire);
    }
    // The figure itself: a halo, then the solid body, dark above the charge line and molten below it.
    const at = (lerp(1.15, -0.12, smooth(c)) + 0.2) / 1.4;
    const body = ctx.createLinearGradient(0, Y(-0.2), 0, Y(1.2));
    body.addColorStop(0, "#1b1210"); body.addColorStop(clamp(at - 0.06), "#1b1210"); body.addColorStop(clamp(at + 0.06), "#ff8a3d"); body.addColorStop(1, "#ffd9a0");
    ctx.globalCompositeOperation = "source-over"; ctx.globalAlpha = fade;
    ctx.shadowColor = "#ff9a50"; ctx.shadowBlur = (10 + 26 * c) * k * DPR * (1 + 0.12 * Math.sin(t * 5.1));
    ctx.fillStyle = ctx.strokeStyle = "#1b1210"; solid(ctx, X, Y, bw);
    ctx.shadowBlur = 0;
    ctx.fillStyle = ctx.strokeStyle = body; solid(ctx, X, Y, bw);
    // Embers rising past it.
    ctx.globalCompositeOperation = "lighter";
    for (const p of EM) {
      const life = frac(t * p.sp + p.ph);
      puff(X(p.u + p.sway * life + Math.sin(t * 1.7 + p.ph * 30) * 0.015), Y(1.02) - life * bh * (0.55 + 0.6 * p.z * 0.5), (4 + 5 * p.z) * k,
        Math.min(1, life * 8) * (1 - life) * (0.25 + 0.6 * c) * fade, 1.2 + 0.8 * (1 - life));
    }
    flash(r); drawTarget(smooth((r - 0.25) / 0.6));
  }

  // ── 6 · Neon sign ──
  type Tube = { pts: Pt[]; col: string; th: number; frame: boolean };
  let tubes: Tube[] = [];
  function initNeon() {
    const st = strokes(shape);
    tubes = st.map((pts, i) => ({ pts, col: "#ff6b35", th: 0.1 + (((i * 0.37) % 1) * 0.58), frame: false }));
    tubes[0]!.th = 0.66;
    const m = 0.06;
    tubes.push({ pts: [[m, m * 0.8], [1 - m, m * 0.8], [1 - m, 1 - m * 0.8], [m, 1 - m * 0.8], [m, m * 0.8]], col: "#ffd9a0", th: 0.8, frame: true });
  }
  function drawNeon(c: number, r: number, t: number) {
    clear("#0b0a0c");
    const fade = 1 - smooth(r / 0.6), k = bw / 400;
    let lit = 0;
    const state = tubes.map((n, j) => {
      const d = c - n.th;
      if (d < 0) return 0;
      const on = d > 0.07 ? 1 : vnoise(t * 14 + j * 13.7, j * 3.1) > lerp(0.62, 0.28, d / 0.07) ? 1 : 0;
      lit += on;
      return on * (0.9 + 0.1 * Math.sin(t * 40 + j));
    });
    ctx.globalCompositeOperation = "lighter"; ctx.globalAlpha = 0.16 * (lit / tubes.length) * fade;
    const g = ctx.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, H * 0.7);
    g.addColorStop(0, "#ff6b35"); g.addColorStop(1, "rgba(255,107,53,0)"); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    ctx.lineCap = "round"; ctx.lineJoin = "round";
    tubes.forEach((n, j) => {
      const px = (u: number) => (n.frame ? u * W : X(u)), py = (v: number) => (n.frame ? v * H : Y(v));
      const path = () => { ctx.beginPath(); n.pts.forEach((p, i) => (i ? ctx.lineTo(px(p[0]), py(p[1])) : ctx.moveTo(px(p[0]), py(p[1])))); ctx.stroke(); };
      if (!state[j]) { ctx.globalCompositeOperation = "source-over"; ctx.shadowBlur = 0; ctx.globalAlpha = fade; ctx.strokeStyle = "rgba(255,255,255,.09)"; ctx.lineWidth = 4 * k; path(); return; }
      ctx.globalCompositeOperation = "lighter"; ctx.globalAlpha = state[j]! * fade;
      ctx.shadowColor = n.col; ctx.shadowBlur = 30; ctx.strokeStyle = n.col; ctx.lineWidth = 6 * k; path();
      ctx.shadowBlur = 8; ctx.strokeStyle = "#fff3e0"; ctx.lineWidth = 2 * k; path();
    });
    ctx.shadowBlur = 0;
    flash(r); drawTarget(smooth((r - 0.25) / 0.6));
  }

  // ── 7 · Tuning in ──
  let tmask: Uint8Array = new Uint8Array(BW * BH);
  let seed = 1;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  function initTune() {
    tmask = new Uint8Array(BW * BH);
    for (let y = 0; y < BH; y++) for (let x = 0; x < BW; x++) {
      const u = (((x + 0.5) / BW) * W - bx) / bw, v = (((y + 0.5) / BH) * H - by) / bh;
      tmask[y * BW + x] = inside(u, v) ? 1 : 0;
    }
  }
  function drawTune(c: number, r: number, t: number) {
    const d = bimg.data, a = Math.pow(smooth((c - 0.05) / 0.85), 1.4), sat = smooth((c - 0.45) / 0.4), roll = (1 - smooth(c / 0.5)) * t * 0.3, tear = (1 - c) * (1 - c) * 0.28;
    const gy = vnoise(t * 1.3, 5) < 0.4 * (1 - c) ? Math.floor(vnoise(t * 3, 9) * BH) : -99, rr = smooth(r / 0.6);
    for (let y = 0, i = 0; y < BH; y++) {
      const shift = tear * (vnoise(y * 0.12, t * 2.2) - 0.5) * 2 + (Math.abs(y - gy) < 4 ? 0.22 : 0);
      for (let x = 0; x < BW; x++, i += 4) {
        let u = (x + 0.5) / BW + shift; u -= Math.floor(u);
        let v = (y + 0.5) / BH + roll; v -= Math.floor(v);
        const g = clamp(1.15 - Math.hypot(u - 0.5, (v - 0.6) * 1.25) * 1.5);
        let R: number, G: number, B: number;
        if (tmask[Math.floor(v * BH) * BW + Math.floor(u * BW)]) { R = 22; G = 10; B = 12; } else { R = 255 * g; G = (70 + 120 * g) * g; B = (30 + 70 * g) * g; }
        const lum = R * 0.5 + G * 0.4 + B * 0.1; R = lerp(lum, R, sat); G = lerp(lum, G, sat); B = lerp(lum, B, sat);
        const n = rnd() * 230 * lerp(0.8, 0.3, c);
        R = lerp(n, R, a); G = lerp(n, G, a); B = lerp(n, B, a);
        if (rr > 0 && tpix) { R = lerp(R, tpix[i]!, rr); G = lerp(G, tpix[i + 1]!, rr); B = lerp(B, tpix[i + 2]!, rr); }
        d[i] = R; d[i + 1] = G; d[i + 2] = B; d[i + 3] = 255;
      }
    }
    bctx.putImageData(bimg, 0, 0);
    clear("#000"); ctx.imageSmoothingEnabled = false; ctx.drawImage(buf, 0, 0, W, H); ctx.imageSmoothingEnabled = true;
    ctx.globalAlpha = 0.22 * (1 - rr); ctx.fillStyle = "#000";
    for (let y = 0; y < H; y += 4) ctx.fillRect(0, y, W, 1.5);
    if (!tpix) flash(r);
    drawTarget(smooth((r - 0.3) / 0.6));
  }

  // ── 8 · Gold dust ──
  type Grain = { x: number; y: number; th: number; sx: number; top: number; ph: number };
  let GD: Grain[] = [];
  function initDust() {
    const pts = fill(900).sort((a, b) => b[1] - a[1]);
    GD = pts.map((p, i) => ({ x: p[0], y: p[1], th: (i / pts.length) * 0.8 + Math.random() * 0.03, sx: (Math.random() - 0.5) * 0.5, top: -0.05 - Math.random() * 0.25, ph: Math.random() * 6.283 }));
  }
  function drawDust(c: number, r: number, t: number) {
    clear("#0b0908"); ctx.globalCompositeOperation = "lighter";
    const fade = 1 - smooth(r / 0.6), k = bw / 400;
    for (let i = 0; i < 70; i++) puff(vnoise(i * 3.1, t * 0.06) * W * 1.2 - W * 0.1, vnoise(t * 0.05, i * 5.7) * H * 1.2 - H * 0.1, 6 * k, lerp(0.35, 0.08, c) * (0.5 + 0.5 * Math.sin(t + i)) * fade, 2);
    for (const p of GD) {
      const f = clamp((c - p.th) / 0.1);
      if (f <= 0) continue;
      const landed = f >= 1;
      const x = X(p.x + p.sx * (1 - f) * (1 - f) + Math.sin(t * 3 + p.ph) * 0.012 * (1 - f)), y = lerp(p.top * H, Y(p.y), f * f);
      puff(x, y, (landed ? 10 : 7) * k, (landed ? 0.42 + 0.16 * Math.sin(t * 2 + p.ph) : 0.75) * fade, landed ? 1.55 + 0.4 * Math.sin(t * 1.3 + p.ph) : 2);
    }
    figureGlow(smooth((c - 0.85) / 0.15) * 0.3 * fade);
    flash(r); drawTarget(smooth((r - 0.25) / 0.6));
  }

  const inits: Record<AnimationId, () => void> = { vortex: initVortex, mist: () => {}, sketch: initSketch, constellation: initConst, powerup: initPower, neon: initNeon, tuning: initTune, dust: initDust };
  const draws: Record<AnimationId, (c: number, r: number, t: number, dt: number) => void> = {
    vortex: drawVortex, mist: drawMist, sketch: drawSketch, constellation: drawConst, powerup: drawPower, neon: drawNeon, tuning: drawTune, dust: drawDust,
  };

  function paintTarget() {
    target.width = Math.max(1, Math.round(W)); target.height = Math.max(1, Math.round(H));
    hasTarget = false;
    if (picture && picture.naturalWidth > 0) {
      const tc = target.getContext("2d")!;
      const s = Math.max(W / picture.naturalWidth, H / picture.naturalHeight);
      const w = picture.naturalWidth * s, h = picture.naturalHeight * s;
      tc.drawImage(picture, (W - w) / 2, (H - h) / 2, w, h);
      hasTarget = true;
    }
    sampleTarget();
  }

  // The two per-pixel animations are drawn at about 30 frames a second: the eye cannot tell at their resolution.
  const perPixel = animation === "mist" || animation === "tuning";
  let lastDrawn = -1;
  let last: [number, number, number, number] | null = null;
  function draw(c: number, r: number, t: number, dt: number, force = false) {
    if (!force && perPixel && lastDrawn >= 0 && t - lastDrawn < 1 / 30 && t >= lastDrawn) return;
    lastDrawn = t;
    last = [c, r, t, dt];
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    draws[animation](clamp(c), clamp(r), t, dt);
  }

  function resize() {
    const rect = cv.getBoundingClientRect();
    DPR = Math.min(1.5, window.devicePixelRatio || 1);
    W = Math.max(160, Math.round(rect.width)); H = Math.max(160, Math.round(rect.height));
    cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
    bh = Math.min(H, (W * 5) / 4) * 0.94; bw = (bh * 4) / 5; bx = (W - bw) / 2; by = (H - bh) / 2;
    buildMask();
    paintTarget();
    inits[animation]();
    // The canvas was just cleared: what was on it is drawn again now, never left to a next frame that may not come.
    if (last) draw(last[0], last[1], last[2], last[3], true);
  }
  resize();

  return {
    frame(c, r, t, dt) { draw(c, r, t, dt); },
    still() { draw(0.85, 0, 0, 0, true); },
    finished() { if (hasTarget) draw(1, 1, 0, 0, true); },
    setPicture(img) { picture = img; paintTarget(); },
    resize,
  };
}
