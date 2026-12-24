/**
 * @purpose Where a wheel, trackpad or key gesture takes the Facts list on a desktop or tablet (Issue #1738; plan docs/plans/PLAN_FACTS_CARDS_EVERYWHERE.md): one card a gesture (a notched wheel: one card a click, Issue #1752), and the browser's at the list's ends and whenever the list is released. The gesture timing and the glide are the browser test's (e2e/factsPhone.spec.ts).
 * @subsystem public-site
 */
import { describe, expect, it } from "vitest";
import { pageTarget, wheelNotches, wheelPixels } from "./oneCardPerGesture";

const base = { idx: 2, count: 5, released: false, aboveStart: false, pastEnd: false };

describe("pageTarget", () => {
  it("moves exactly one card in the gesture's direction", () => {
    expect(pageTarget({ ...base, dir: 1 })).toBe(3);
    expect(pageTarget({ ...base, dir: -1 })).toBe(1);
    expect(pageTarget({ ...base, dir: 7 })).toBe(3);
  });

  it("leaves the list to the browser outward from its first and last cards", () => {
    expect(pageTarget({ ...base, idx: 0, dir: -1 })).toBe("free");
    expect(pageTarget({ ...base, idx: 4, dir: 1 })).toBe("free");
    expect(pageTarget({ ...base, idx: 0, dir: 1 })).toBe(1);
    expect(pageTarget({ ...base, idx: 4, dir: -1 })).toBe(3);
  });

  it("above the first resting place, is the browser's, save a move down with the first card whole on screen, which goes to the second", () => {
    expect(pageTarget({ ...base, dir: 1, aboveStart: true })).toBe("free");
    expect(pageTarget({ ...base, dir: 1, aboveStart: true, firstWhole: true })).toBe(1);
    expect(pageTarget({ ...base, count: 1, dir: 1, aboveStart: true, firstWhole: true })).toBe("free");
    expect(pageTarget({ ...base, dir: -1, aboveStart: true, firstWhole: true })).toBe("free");
    expect(pageTarget({ ...base, dir: 1, aboveStart: true, released: true })).toBe("free");
  });

  it("is the browser's below the last resting place, and while released", () => {
    expect(pageTarget({ ...base, dir: -1, pastEnd: true })).toBe("free");
    expect(pageTarget({ ...base, dir: 1, released: true })).toBe("free");
  });

  it("does nothing with no direction or no facts", () => {
    expect(pageTarget({ ...base, dir: 0 })).toBe("free");
    expect(pageTarget({ ...base, count: 0, dir: 1 })).toBe("free");
  });
});

describe("wheelPixels", () => {
  it("reads pixels, lines and pages as pixels", () => {
    expect(wheelPixels({ deltaY: 100, deltaMode: 0 }, 800)).toBe(100);
    expect(wheelPixels({ deltaY: 3, deltaMode: 1 }, 800)).toBe(48);
    expect(wheelPixels({ deltaY: -1, deltaMode: 2 }, 800)).toBe(-800);
  });
});

describe("wheelNotches (Issue #1752, Q5: each wheel click moves one card)", () => {
  it("counts a notched wheel's clicks: 120 of the legacy delta a click, or three lines a click", () => {
    expect(wheelNotches({ deltaY: 100, deltaMode: 0, wheelDeltaY: -120 })).toBe(1); // Chrome on Windows
    expect(wheelNotches({ deltaY: -100, deltaMode: 0, wheelDeltaY: 120 })).toBe(1);
    expect(wheelNotches({ deltaY: 200, deltaMode: 0, wheelDeltaY: -240 })).toBe(2); // two clicks in one event
    expect(wheelNotches({ deltaY: 4, deltaMode: 0, wheelDeltaY: -120 })).toBe(1); // a clicking wheel on a Mac
    expect(wheelNotches({ deltaY: 3, deltaMode: 1 })).toBe(1); // Firefox, in lines
    expect(wheelNotches({ deltaY: -6, deltaMode: 1 })).toBe(2);
    expect(wheelNotches({ deltaY: 1, deltaMode: 1 })).toBe(1);
    expect(wheelNotches({ deltaY: 1, deltaMode: 2 })).toBe(1);
  });

  it("reads a smooth device, whose legacy delta is three times its travel, as no clicks, a multiple of 120 included", () => {
    expect(wheelNotches({ deltaY: 13, deltaMode: 0, wheelDeltaY: -39 })).toBe(0); // a trackpad
    expect(wheelNotches({ deltaY: 40, deltaMode: 0, wheelDeltaY: -120 })).toBe(0);
    expect(wheelNotches({ deltaY: 80, deltaMode: 0, wheelDeltaY: -240 })).toBe(0);
    expect(wheelNotches({ deltaY: 7, deltaMode: 0 })).toBe(0); // no legacy delta at all
    expect(wheelNotches({ deltaY: 0, deltaMode: 0, wheelDeltaY: 0 })).toBe(0);
    expect(wheelNotches({ deltaY: 0, deltaMode: 1 })).toBe(0);
  });
});
