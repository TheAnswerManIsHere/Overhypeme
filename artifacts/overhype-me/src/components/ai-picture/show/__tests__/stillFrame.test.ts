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

  it("paints the finished picture once it loads, survives a re-lay, and schedules no frame (PR #1395 round 1)", () => {
    const raf = vi.spyOn(window, "requestAnimationFrame");
    const picture = { naturalWidth: 800, naturalHeight: 1000 } as HTMLImageElement;
    for (const anim of ["vortex", "sketch", "neon", "mist", "tuning"] as const) {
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
