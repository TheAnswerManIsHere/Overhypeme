// The drawing screen's show advances on every frame (Issue #1896: "the frame
// rate is very slow"). Each animation is drawn from the bar and the reveal;
// both were recomputed only when the screen re-rendered, four times a second,
// so the canvas redrew the same picture for fifteen frames and then jumped.
// Here the screen is never re-rendered between frames: only frames pass.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, render } from "@testing-library/react";
import type { MemberPictureState } from "../pictureApi";

const frames: Array<{ c: number; r: number }> = [];
/** Whether the finished picture's image ever loads: jsdom loads none by itself. */
let loads = true;
vi.mock("../show/roster", async (orig) => ({
  ...(await orig<object>()),
  loadShow: () => Promise.resolve({
    init() {}, resize() {}, setQuality() {}, setPicture() {}, dispose() {},
    frame: (st: { progress: number; reveal: number }) => { frames.push({ c: st.progress, r: st.reveal }); },
  }),
}));
vi.mock("../show/picture", () => ({ readPicture: (image: HTMLImageElement) => ({ image, width: 16, height: 9, palette: [[1, 1, 1]] }) }));
import { DrawingProgress } from "../DrawingProgress";

const drawing: MemberPictureState = {
  attemptId: 5, factId: 3, status: "drawing", reason: null, creditReturned: false, aiImageId: null, imageUrl: null,
  aspectRatio: "landscape", caption: null, slug: null, createdAt: "2026-11-27T00:00:00Z", serverNow: "2026-11-27T00:00:10Z",
  pacing: { medianMs: 40_000, p90Ms: 70_000 }, showOrdinal: 0, showSeed: 1, figure: "human",
};
const done: MemberPictureState = { ...drawing, status: "done", aiImageId: 70, imageUrl: "/img/70", slug: "abc123", serverNow: "2026-11-27T00:00:40Z" };

beforeEach(() => {
  frames.length = 0;
  // The interval that re-renders the screen is left real and never fires: every change below comes from a frame alone.
  vi.useFakeTimers({ toFake: ["performance", "Date", "requestAnimationFrame", "cancelAnimationFrame"] });
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
  loads = true;
  vi.stubGlobal("Image", class { onload: (() => void) | null = null; set src(_: string) { if (loads) queueMicrotask(() => this.onload?.()); } });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
/** The show's code, and the picture, arrive. */
const arrived = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

/** Let `n` frames pass, 1/60 s apart, and return what each was drawn from. */
function play(n: number) {
  frames.length = 0;
  for (let i = 0; i < n; i++) vi.advanceTimersToNextFrame();
  return [...frames];
}
const strictlyRising = (xs: number[]) => xs.every((x, i) => i === 0 || x > xs[i - 1]!);

describe("the show is drawn from the moment of each frame, not from the screen's last render", () => {
  it("while drawing: every frame's bar is ahead of the frame before", async () => {
    render(<DrawingProgress picture={drawing} readFailed={false} />);
    await arrived();
    const seen = play(12);
    expect(seen).toHaveLength(12);
    expect(strictlyRising(seen.map((f) => f.c)), `bars: ${seen.map((f) => f.c.toFixed(5)).join(" ")}`).toBe(true);
    expect(seen.every((f) => f.r === 0)).toBe(true);
  });

  it("once done: the reveal advances on every frame of its 1.6 seconds, and the bar closes to full", async () => {
    render(<DrawingProgress picture={done} readFailed={false} />);
    await arrived();
    play(20); // the reveal's 0.3 s lead-in
    const seen = play(60);
    expect(strictlyRising(seen.map((f) => f.r)), `reveals: ${seen.map((f) => f.r.toFixed(3)).join(" ")}`).toBe(true);
    play(60);
    const end = play(1)[0]!;
    expect(end.r).toBe(1);
    expect(end.c).toBeGreaterThanOrEqual(1);
  });

  it("the reveal waits for the picture itself: done, with no picture yet, it stays closed", async () => {
    loads = false;
    render(<DrawingProgress picture={done} readFailed={false} />);
    await arrived();
    expect(play(200).every((f) => f.r === 0)).toBe(true);
  });

  it("the bar a frame is drawn from never falls behind the bar the screen shows", async () => {
    // Here the screen does re-render, and a frame then arrives carrying the time it began, a moment before that render.
    vi.useFakeTimers({ toFake: ["performance", "Date", "requestAnimationFrame", "cancelAnimationFrame", "setInterval", "clearInterval"] });
    const next = globalThis.requestAnimationFrame;
    vi.stubGlobal("requestAnimationFrame", (draw: FrameRequestCallback) => next((t) => draw(t - 200)));
    const { getByTestId } = render(<DrawingProgress picture={drawing} readFailed={false} />);
    await arrived();
    act(() => { vi.advanceTimersByTime(1000); });
    const shown = parseFloat(getByTestId("ai-picture-bar").style.width) / 100;
    expect(play(1)[0]!.c).toBeGreaterThanOrEqual(shown - 1e-4);
  });
});
