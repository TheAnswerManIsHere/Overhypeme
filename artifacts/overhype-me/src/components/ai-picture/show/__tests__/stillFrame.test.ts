// The reduced-motion still (plan docs/plans/PLAN_DRAWING_SHOW.md: "a still
// frame of the animation's formed figure"; PR #1375 round 1, Codex finding
// 4735472275 and both assessments): the still is drawn, survives a re-lay of
// the canvas (which clears it), is not discarded by the per-pixel animations'
// frame throttle, and shows Smoke sketch's figure rather than scattered dots.
// The renderer runs against a recording canvas: what is drawn, not how it looks.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createShow } from "../animations";

const DRAWS = new Set(["drawImage", "putImageData", "fill", "stroke", "fillRect"]);
let calls: Array<{ name: string; args: unknown[] }> = [];

function recordingContext(canvas: HTMLCanvasElement) {
  const state: Record<string | symbol, unknown> = {};
  return new Proxy(state, {
    get(target, key) {
      if (key in target) return target[key];
      if (key === "canvas") return canvas;
      if (key === "getImageData") return (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h });
      if (key === "createImageData") return (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h });
      if (key === "createRadialGradient" || key === "createLinearGradient") return () => ({ addColorStop() {} });
      return (...args: unknown[]) => { if (canvas.dataset.main === "1") calls.push({ name: String(key), args }); };
    },
    set(target, key, value) { target[key] = value; return true; },
  });
}

let original: typeof HTMLCanvasElement.prototype.getContext;
beforeEach(() => {
  calls = [];
  original = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement) { return recordingContext(this) as never; } as never;
});
afterEach(() => { HTMLCanvasElement.prototype.getContext = original; vi.restoreAllMocks(); });

const W = 272, H = 483;
function mainCanvas(): HTMLCanvasElement {
  const cv = document.createElement("canvas");
  cv.dataset.main = "1";
  cv.getBoundingClientRect = () => ({ width: W, height: H, x: 0, y: 0, top: 0, left: 0, right: W, bottom: H, toJSON() {} });
  return cv;
}
const drawn = () => calls.filter((c) => DRAWS.has(c.name)).length;

describe("the reduced-motion still", () => {
  it("is drawn again after a re-lay and a second still, including by the two throttled per-pixel animations", () => {
    const raf = vi.spyOn(window, "requestAnimationFrame");
    for (const anim of ["mist", "tuning", "vortex"] as const) {
      const s = createShow(mainCanvas(), anim, "human");
      calls = []; s.still();
      expect(drawn(), `${anim}: the still`).toBeGreaterThan(0);
      calls = []; s.still();
      expect(drawn(), `${anim}: a second still at the same instant`).toBeGreaterThan(0);
      calls = []; s.resize();
      expect(drawn(), `${anim}: repainted after the re-lay cleared it`).toBeGreaterThan(0);
    }
    expect(raf, "the renderer schedules no frame of its own").not.toHaveBeenCalled();
  });

  it("shows Smoke sketch's figure, not a scatter, at mount and after a re-lay", () => {
    for (const figure of ["human", "pet"] as const) {
      const s = createShow(mainCanvas(), "sketch", figure);
      // The figure's 4:5 box, centred in the frame, as the renderer lays it out.
      const bh = Math.min(H, (W * 5) / 4) * 0.94, bw = (bh * 4) / 5, bx = (W - bw) / 2, by = (H - bh) / 2;
      const onFigure = () => {
        const marks = calls.filter((c) => c.name === "drawImage" && c.args.length === 5).map((c) => {
          const [, x, y, d] = c.args as [unknown, number, number, number];
          return [x + d / 2, y + d / 2] as const;
        });
        expect(marks.length).toBeGreaterThan(100);
        return marks.filter(([x, y]) => x >= bx - 4 && x <= bx + bw + 4 && y >= by - 4 && y <= by + bh + 4).length / marks.length;
      };
      calls = []; s.still();
      expect(onFigure(), `${figure}: at mount`).toBeGreaterThan(0.97);
      calls = []; s.resize();
      expect(onFigure(), `${figure}: after a re-lay`).toBeGreaterThan(0.97);
    }
  });

  it("shows Power-up's figure as one solid silhouette in every frame shape, moving or still (Issue #1898)", () => {
    // Shards, which Power-up replaced, drew the figure with a few dozen frame-wide triangles: nothing in it was the figure's own outline.
    for (const [w, h] of [[880, 495], [352, 352], [272, 483]] as const) for (const figure of ["human", "pet"] as const) {
      const cv = mainCanvas();
      cv.getBoundingClientRect = () => ({ width: w, height: h, x: 0, y: 0, top: 0, left: 0, right: w, bottom: h, toJSON() {} });
      const s = createShow(cv, "powerup", figure);
      const bh = Math.min(h, (w * 5) / 4) * 0.94, bw = (bh * 4) / 5, bx = (w - bw) / 2, by = (h - bh) / 2;
      const head = figure === "pet" ? [0.7, 0.4, 0.085] : [0.5, 0.25, 0.075];
      const heads = () => calls.filter((c) => c.name === "arc").filter((c) => {
        const [x, y, r] = c.args as number[];
        return Math.abs(x! - (bx + head[0]! * bw)) < 0.01 && Math.abs(y! - (by + head[1]! * bh)) < 0.01 && Math.abs(r! - head[2]! * bw) < 0.01;
      }).length;
      const label = `${figure} ${w}x${h}`;
      calls = []; s.still();
      expect(heads(), `${label}: the still`).toBeGreaterThan(0);
      expect(calls.filter((c) => c.name === "fill").length, `${label}: the body is filled`).toBeGreaterThan(0);
      for (const c of [0, 0.5, 1]) { calls = []; s.frame(c, 0, 12.3, 1 / 60); expect(heads(), `${label}: bar ${c}`).toBeGreaterThan(0); }
    }
  });

  it("keeps Power-up moving at a held bar: two frames a sixtieth apart are not the same picture (Issue #1898)", () => {
    const s = createShow(mainCanvas(), "powerup", "human");
    const marks = (t: number) => { calls = []; s.frame(0.9, 0, t, 1 / 60); return JSON.stringify(calls.filter((c) => c.name === "drawImage").map((c) => c.args.slice(1))); };
    expect(marks(20)).not.toBe(marks(20 + 1 / 60));
  });

  it("paints the finished picture once it loads, survives a re-lay, and schedules no frame (PR #1395 round 1)", () => {
    const raf = vi.spyOn(window, "requestAnimationFrame");
    const picture = { naturalWidth: 800, naturalHeight: 1000 } as HTMLImageElement;
    for (const anim of ["vortex", "sketch", "neon", "mist", "tuning", "powerup"] as const) {
      const s = createShow(mainCanvas(), anim, "human");
      s.still();
      calls = []; s.finished();
      expect(drawn(), `${anim}: nothing to paint before the picture loads`).toBe(0);
      s.setPicture(picture);
      calls = []; s.finished();
      const fullFrame = () => calls.filter((c) => c.name === "drawImage" && c.args.length === 5 && c.args[1] === 0 && c.args[2] === 0 && c.args[3] === W && c.args[4] === H).length;
      expect(fullFrame(), `${anim}: the finished picture is drawn across the frame`).toBeGreaterThan(0);
      calls = []; s.resize();
      expect(fullFrame(), `${anim}: and repainted after a re-lay`).toBeGreaterThan(0);
    }
    expect(raf).not.toHaveBeenCalled();
  });
});
