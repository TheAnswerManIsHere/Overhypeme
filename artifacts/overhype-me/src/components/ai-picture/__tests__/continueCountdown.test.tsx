// The drawing screen's Continue (David, Issue #1394): after the reveal it counts
// down from 10, a second at a time, and at zero moves on by itself, exactly
// once; leaving the screen first moves nothing on.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, act } from "@testing-library/react";
import { DrawingProgress } from "../DrawingProgress";
import type { MemberPictureState } from "../pictureApi";

const done: MemberPictureState = {
  attemptId: 5, factId: 3, status: "done", reason: null, creditReturned: false, aiImageId: 70, imageUrl: "/img/70",
  aspectRatio: "portrait", caption: null, slug: "abc123", createdAt: "2026-11-27T00:00:00Z", serverNow: "2026-11-27T00:00:40Z",
  pacing: null, showOrdinal: 0, showSeed: 1, figure: "human",
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "performance", "Date", "requestAnimationFrame", "cancelAnimationFrame"] });
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
});
afterEach(() => vi.useRealTimers());

const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

describe("Continue after the reveal", () => {
  it("appears once the reveal has played, counts 10 down to 1, then moves on by itself once", () => {
    const onContinue = vi.fn();
    render(<DrawingProgress picture={done} readFailed={false} onContinue={onContinue} />);
    advance(1_000);
    expect(screen.queryByTestId("ai-picture-continue")).toBeNull();
    advance(1_500);
    expect(screen.getByTestId("ai-picture-continue").textContent).toBe("Continue (10)");
    advance(1_000);
    expect(screen.getByTestId("ai-picture-continue").textContent).toBe("Continue (9)");
    advance(8_000);
    expect(screen.getByTestId("ai-picture-continue").textContent).toBe("Continue (1)");
    expect(onContinue).not.toHaveBeenCalled();
    advance(1_000);
    expect(onContinue).toHaveBeenCalledTimes(1);
    advance(20_000);
    expect(onContinue).toHaveBeenCalledTimes(1);
  });

  it("leaving the screen before zero moves nothing on", () => {
    const onContinue = vi.fn();
    const { unmount } = render(<DrawingProgress picture={done} readFailed={false} onContinue={onContinue} />);
    advance(5_000);
    unmount();
    advance(20_000);
    expect(onContinue).not.toHaveBeenCalled();
  });

  it("shows no Continue while the picture is still drawing", () => {
    render(<DrawingProgress picture={{ ...done, status: "drawing", aiImageId: null, imageUrl: null, slug: null }} readFailed={false} onContinue={vi.fn()} />);
    advance(30_000);
    expect(screen.queryByTestId("ai-picture-continue")).toBeNull();
  });
});

describe("the drawing screen says what is happening and what comes next (plan PLAN_OVERHYPE_GUIDANCE.md)", () => {
  const drawing = { ...done, status: "drawing" as const, aiImageId: null, imageUrl: null, slug: null, serverNow: "2026-11-27T00:00:02Z" };

  it.each([["unmeasured", null], ["measured", { medianMs: 40_000, p90Ms: 70_000 }]] as const)(
    "from the first frame, %s: drawing now, it opens on its own page, and leaving is fine because it will be in Library → My Overhypes",
    (_label, pacing) => {
      render(<DrawingProgress picture={{ ...drawing, pacing }} readFailed={false} onContinue={vi.fn()} />);
      const guide = screen.getByTestId("ai-picture-drawing-guide");
      expect(guide.textContent).toContain("We're drawing your Overhype now.");
      expect(guide.textContent).toContain("opens on its own page");
      expect(screen.getByTestId("ai-picture-drawing-library").getAttribute("href")).toBe("/library");
      expect(screen.queryByTestId("ai-picture-long-wait")).toBeNull();
    },
  );

  it("is replaced by the finished picture once it is done", () => {
    render(<DrawingProgress picture={done} readFailed={false} onContinue={vi.fn()} />);
    expect(screen.queryByTestId("ai-picture-drawing-guide")).toBeNull();
  });
});
