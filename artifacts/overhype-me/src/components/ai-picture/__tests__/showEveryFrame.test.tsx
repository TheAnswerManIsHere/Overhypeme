// The drawing screen's show advances on every frame (Issue #1896: "the frame
// rate is very slow"). Each animation is drawn from the bar and the reveal;
// both were recomputed only when the screen re-rendered, four times a second,
// so the canvas redrew the same picture for fifteen frames and then jumped.
// Here the screen is never re-rendered between frames: only frames pass.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render } from "@testing-library/react";
import type { MemberPictureState } from "../pictureApi";

const frames: Array<{ c: number; r: number }> = [];
vi.mock("../show/animations", async (orig) => ({
  ...(await orig<object>()),
  createShow: () => ({
    frame: (c: number, r: number) => { frames.push({ c, r }); },
    still() {}, finished() {}, setPicture() {}, resize() {},
  }),
}));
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
  HTMLCanvasElement.prototype.getContext = (() => ({})) as never;
});
afterEach(() => vi.useRealTimers());

/** Let `n` frames pass, 1/60 s apart, and return what each was drawn from. */
function play(n: number) {
  frames.length = 0;
  for (let i = 0; i < n; i++) vi.advanceTimersToNextFrame();
  return [...frames];
}
const strictlyRising = (xs: number[]) => xs.every((x, i) => i === 0 || x > xs[i - 1]!);

describe("the show is drawn from the moment of each frame, not from the screen's last render", () => {
  it("while drawing: every frame's bar is ahead of the frame before", () => {
    render(<DrawingProgress picture={drawing} readFailed={false} />);
    const seen = play(12);
    expect(seen).toHaveLength(12);
    expect(strictlyRising(seen.map((f) => f.c)), `bars: ${seen.map((f) => f.c.toFixed(5)).join(" ")}`).toBe(true);
    expect(seen.every((f) => f.r === 0)).toBe(true);
  });

  it("once done: the reveal advances on every frame of its 1.6 seconds, and the bar closes to full", () => {
    render(<DrawingProgress picture={done} readFailed={false} />);
    play(20); // the reveal's 0.3 s lead-in
    const seen = play(60);
    expect(strictlyRising(seen.map((f) => f.r)), `reveals: ${seen.map((f) => f.r.toFixed(3)).join(" ")}`).toBe(true);
    play(60);
    const end = play(1)[0]!;
    expect(end.r).toBe(1);
    expect(end.c).toBeGreaterThanOrEqual(1);
  });

  it("the bar a frame is drawn from never falls behind the bar the screen shows", () => {
    const { getByTestId } = render(<DrawingProgress picture={drawing} readFailed={false} />);
    const shown = parseFloat(getByTestId("ai-picture-bar").style.width) / 100;
    expect(play(1)[0]!.c * 0.97).toBeGreaterThanOrEqual(shown - 1e-4);
  });
});
