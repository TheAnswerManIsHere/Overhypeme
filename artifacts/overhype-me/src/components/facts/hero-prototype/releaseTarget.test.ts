/**
 * The hero list's release rule (Issue #1673, prototype version 5; David,
 * 2026-12-07: "You shouldn't be able to swipe up, release and have it go more
 * than one or two facts"): a release moves one fact from where the swipe began,
 * two on a hard flick, or settles in place when too slow.
 */
import { describe, it, expect } from "vitest";
import { releaseTarget } from "./HeroFactList";

const base = { idx: 3, across: 0, startIdx: 3, count: 20 };

describe("where a release ends", () => {
  it("too slow to count settles in place", () => {
    expect(releaseTarget({ ...base, v: 0.1 })).toBeNull();
    expect(releaseTarget({ ...base, v: -0.2 })).toBeNull();
  });
  it("a swipe up moves one fact; a hard flick two; never more, however fast", () => {
    expect(releaseTarget({ ...base, v: 0.6 })).toBe(4);
    expect(releaseTarget({ ...base, v: 1.5 })).toBe(5);
    expect(releaseTarget({ ...base, v: 40 })).toBe(5);
  });
  it("a swipe down moves back one, or two on a hard flick, and stops at the first fact", () => {
    expect(releaseTarget({ ...base, v: -0.6 })).toBe(2);
    expect(releaseTarget({ ...base, v: -3 })).toBe(1);
    expect(releaseTarget({ ...base, idx: 0, startIdx: 0, v: -3 })).toBe(0);
  });
  it("counts from where the swipe began, so a drag that already crossed a fact adds nothing more on a gentle release", () => {
    expect(releaseTarget({ ...base, idx: 4, across: 0.2, v: 0.6 })).toBe(4);
    // …but never goes back behind the nearest rest to where the finger let go.
    expect(releaseTarget({ ...base, idx: 4, across: 0.6, v: 0.6 })).toBe(5);
  });
  it("stops at the last loaded fact", () => {
    expect(releaseTarget({ ...base, idx: 18, startIdx: 18, v: 3 })).toBe(19);
  });
});
