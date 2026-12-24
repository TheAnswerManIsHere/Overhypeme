/**
 * @purpose The phone Facts list's swipe rules (Issue #1673; plan PLAN_FACTS_HERO_HARDENING.md; David, 2026-12-07: "each swipe is really a movement of one position up or down"): a swipe moves exactly one card, however fast; one too short and too slow to count stays put; from above the first card it reaches the first card or stays free; the page going down from the first card is the browser's.
 * @subsystem public-site
 */
import { describe, it, expect } from "vitest";
import { swipeIsBrowsers, swipeTarget } from "./oneCardPerGesture";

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
  it("from above the first card, a swipe up reaches the first card; one too small to count leaves the page free", () => {
    expect(swipeTarget({ startIdx: -1, count: 20, dy: 60, v: 0.1 })).toBe(0);
    expect(swipeTarget({ startIdx: -1, count: 20, dy: 10, v: 2 })).toBe(0);
    expect(swipeTarget({ startIdx: -1, count: 20, dy: 10, v: 0.1 })).toBeNull();
    expect(swipeTarget({ startIdx: -1, count: 20, dy: -80, v: -1 })).toBeNull();
  });
});

describe("whose swipe it is", () => {
  it("the page going down from the first card at or above its rest is the browser's (pull-to-refresh)", () => {
    expect(swipeIsBrowsers({ atOrAboveFirst: true, fingerDown: true })).toBe(true);
  });
  it("every other swipe is the list's", () => {
    expect(swipeIsBrowsers({ atOrAboveFirst: true, fingerDown: false })).toBe(false);
    expect(swipeIsBrowsers({ atOrAboveFirst: false, fingerDown: true })).toBe(false);
    expect(swipeIsBrowsers({ atOrAboveFirst: false, fingerDown: false })).toBe(false);
  });
});
