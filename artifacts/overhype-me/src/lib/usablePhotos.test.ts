// Which stored photos a picker offers (walk item W13; plan docs/plans/PLAN_WALK_PAGE_CHANGES.md).
import { describe, it, expect } from "vitest";
import { isKnownUnusable, isOfferedForOverhype } from "./usablePhotos";

const size = (width: number, height: number) => ({ width, height });

describe("which stored photos are offered", () => {
  it("leaves out a photo under 512 on its shorter side, in either orientation, and keeps exactly 512", () => {
    for (const s of [size(900, 511), size(511, 900), size(1, 1)]) expect([isKnownUnusable(s), isOfferedForOverhype(s)]).toEqual([true, false]);
    for (const s of [size(512, 900), size(900, 512), size(512, 512)]) expect([isKnownUnusable(s), isOfferedForOverhype(s)]).toEqual([false, true]);
  });

  it("leaves out only a check that answered unusable: every other state is offered", () => {
    const big = size(800, 800);
    expect(isKnownUnusable({ ...big, subjectCheck: { state: "checked", subject: "unusable" } })).toBe(true);
    for (const subjectCheck of [undefined, { state: "checked", subject: "person" }, { state: "checked", subject: "pet" }, { state: "pending" }, { state: "failed" }, { state: "unchecked" }]) {
      expect([isKnownUnusable({ ...big, subjectCheck }), isOfferedForOverhype({ ...big, subjectCheck })]).toEqual([false, true]);
    }
  });

  it("a photo of unknown size is not known to be unusable, and is not offered for an Overhype", () => {
    for (const s of [size(0, 0), {}]) expect([isKnownUnusable(s), isOfferedForOverhype(s)]).toEqual([false, false]);
  });
});
