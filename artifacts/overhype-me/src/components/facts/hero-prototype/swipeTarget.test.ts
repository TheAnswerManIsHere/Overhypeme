/**
 * The hero list's swipe rule (Issue #1673, prototype version 7; David,
 * 2026-12-07: "each swipe is really a movement of one position up or down"):
 * a swipe moves exactly one card, however fast; one too short and too slow to
 * count stays put.
 */
import { describe, it, expect } from "vitest";
import { swipeTarget } from "./HeroFactList";

const at = { startIdx: 3, count: 20 };

describe("where a swipe ends", () => {
  it("a swipe up moves one card on, a swipe down one back — never more, however fast or far", () => {
    expect(swipeTarget({ ...at, dy: 60, v: 0.1 })).toBe(4);
    expect(swipeTarget({ ...at, dy: 600, v: 40 })).toBe(4);
    expect(swipeTarget({ ...at, dy: -60, v: -0.1 })).toBe(2);
    expect(swipeTarget({ ...at, dy: -600, v: -40 })).toBe(2);
  });
  it("a short quick flick counts; a short slow drag does not", () => {
    expect(swipeTarget({ ...at, dy: 15, v: 0.5 })).toBe(4);
    expect(swipeTarget({ ...at, dy: 15, v: 0.1 })).toBe(3);
    expect(swipeTarget({ ...at, dy: -15, v: 0 })).toBe(3);
  });
  it("the finger's direction at release wins over where it wandered", () => {
    expect(swipeTarget({ ...at, dy: 80, v: -0.6 })).toBe(2);
  });
  it("stops at the first and the last card", () => {
    expect(swipeTarget({ startIdx: 0, count: 20, dy: -200, v: -2 })).toBe(0);
    expect(swipeTarget({ startIdx: 19, count: 20, dy: 200, v: 2 })).toBe(19);
  });
});
