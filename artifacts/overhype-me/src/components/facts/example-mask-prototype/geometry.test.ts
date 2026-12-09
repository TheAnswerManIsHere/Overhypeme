/**
 * The face cut-out's geometry (prototype, Issue #1733; plan PLAN_EXAMPLE_MASK.md, the ci lane): a placement maps to the right pixels at any picture size, the arrow ends on the oval's rim and passes through its handle, the label says the supplied name or "your", and the editor's boxes move, resize from a fixed corner and stay inside the picture.
 */
import { describe, expect, it } from "vitest";
import { arrowPath, boxToPixels, defaultLabelBox, ellipseRimToward, fitInside, labelText, maskForRegion, maskToPixels, quadAt, visibleRegion } from "./geometry";
import { movedBox, resizedBox } from "./FaceMaskEditor";
import { suppliedNameFor } from "@/hooks/use-identity-gate";

const mask = { oval: { x: 0.4, y: 0.2, w: 0.2, h: 0.3 }, label: { x: 0.1, y: 0.7, w: 0.5, h: 0.1 }, bend: { x: 0.3, y: 0.55 } };

describe("placement to pixels", () => {
  it("scales with the picture, so a smaller copy keeps the same place", () => {
    const big = maskToPixels(mask, 2000, 1000);
    const small = maskToPixels(mask, 200, 100);
    expect(big.oval).toEqual({ x: 800, y: 200, w: 400, h: 300 });
    expect(small.oval.x * 10).toBeCloseTo(big.oval.x);
    expect(small.label.w * 10).toBeCloseTo(big.label.w);
    expect(small.arrow.handle.x * 10).toBeCloseTo(big.arrow.handle.x);
    expect(boxToPixels({ x: 0.5, y: 0.5, w: 0.25, h: 0.5 }, 800, 600)).toEqual({ x: 400, y: 300, w: 200, h: 300 });
  });

  it("puts a missing label just under the oval, inside the picture", () => {
    const b = defaultLabelBox({ x: 0.7, y: 0.85, w: 0.3, h: 0.14 });
    expect(b.x).toBeGreaterThanOrEqual(0);
    expect(b.x + b.w).toBeLessThanOrEqual(1);
    expect(b.y + b.h).toBeLessThanOrEqual(1);
  });
});

describe("the arrow", () => {
  it("ends on the oval's rim, and its middle is the moderator's handle", () => {
    const { oval, label, arrow } = maskToPixels(mask, 1000, 1000);
    const cx = oval.x + oval.w / 2, cy = oval.y + oval.h / 2;
    const onRim = ((arrow.end.x - cx) / (oval.w / 2)) ** 2 + ((arrow.end.y - cy) / (oval.h / 2)) ** 2;
    expect(onRim).toBeCloseTo(1, 6);
    const mid = quadAt(arrow, 0.5).pt;
    expect(mid.x).toBeCloseTo(300, 6);
    expect(mid.y).toBeCloseTo(550, 6);
    expect(arrow.start.y).toBeCloseTo(label.y, 6); // the label's top edge faces the oval above it
  });

  it("bends gently by itself when nobody has bent it", () => {
    const a = arrowPath({ x: 0, y: 0.8, w: 0.4, h: 0.1 }, { x: 0.4, y: 0.2, w: 0.2, h: 0.3 }, null);
    const chordMid = { x: (a.start.x + a.end.x) / 2, y: (a.start.y + a.end.y) / 2 };
    expect(Math.hypot(a.handle.x - chordMid.x, a.handle.y - chordMid.y)).toBeGreaterThan(0.01);
  });

  it("finds the rim of a tall, skinny oval", () => {
    const p = ellipseRimToward({ x: 0, y: 0, w: 0.2, h: 0.8 }, { x: 0.1, y: 2 });
    expect(p).toEqual({ x: 0.1, y: 0.8 });
  });
});

describe("the label's words", () => {
  it("says your face for a visitor who supplied no name, and their name when they did", () => {
    expect(labelText(null)).toBe("YOUR FACE HERE");
    expect(labelText("  ")).toBe("YOUR FACE HERE");
    expect(labelText("Sam")).toBe("SAM'S FACE HERE");
    expect(labelText("Chris")).toBe("CHRIS' FACE HERE");
  });

  it("never uses the fallback name for a visitor who skipped the name prompt", () => {
    expect(suppliedNameFor(true, "signedOut", null, "")).toBeNull();
    expect(suppliedNameFor(false, "signedOut", null, "")).toBeNull();
    expect(suppliedNameFor(true, "signedOut", null, "Sam")).toBe("Sam");
    expect(suppliedNameFor(true, "signedIn", { displayName: "Alex" }, "Sam")).toBe("Alex");
    expect(suppliedNameFor(true, "signedIn", { displayName: "" }, "")).toBeNull();
  });
});

describe("the editor's boxes", () => {
  it("move by the drag and stay inside the picture", () => {
    expect(movedBox({ x: 0.1, y: 0.1, w: 0.2, h: 0.2 }, 0.05, 0.1)).toEqual({ x: expect.closeTo(0.15), y: expect.closeTo(0.2), w: 0.2, h: 0.2 });
    expect(movedBox({ x: 0.1, y: 0.1, w: 0.2, h: 0.2 }, 5, -5)).toEqual({ x: 0.8, y: 0, w: 0.2, h: 0.2 });
  });

  it("resize from the opposite corner with no fixed aspect ratio, flipping past it", () => {
    expect(resizedBox({ x: 0.2, y: 0.2 }, { x: 0.3, y: 0.7 })).toEqual({ x: 0.2, y: 0.2, w: expect.closeTo(0.1), h: expect.closeTo(0.5) });
    expect(resizedBox({ x: 0.5, y: 0.5 }, { x: 0.1, y: 0.4 })).toEqual({ x: 0.1, y: 0.4, w: expect.closeTo(0.4), h: expect.closeTo(0.1) });
    const tiny = resizedBox({ x: 0.5, y: 0.5 }, { x: 0.5, y: 0.5 });
    expect(tiny.w).toBeGreaterThanOrEqual(0.03 - 1e-9);
    expect(resizedBox({ x: 0.5, y: 0.5 }, { x: 3, y: -2 })).toEqual({ x: 0.5, y: 0, w: 0.5, h: 0.5 });
  });
});

describe("a cropped frame keeps the label in view (the phone card)", () => {
  it("the part a covering frame shows, centred", () => {
    // A 3:4 portrait in a 0.6-wide frame: the full height, the middle 80% of the width.
    const r = visibleRegion(768, 1024, 0.6);
    expect(r.y).toBe(0); expect(r.h).toBe(1);
    expect(r.w).toBeCloseTo(0.8); expect(r.x).toBeCloseTo(0.1);
    // A 16:9 picture in a square frame: the middle columns.
    expect(visibleRegion(1600, 900, 1).w).toBeCloseTo(0.5625);
    // A frame wider than the picture: the middle rows.
    expect(visibleRegion(800, 800, 2)).toEqual({ x: 0, y: 0.25, w: 1, h: 0.5 });
  });

  it("a label hanging off the shown part moves in; one wider than it shrinks, keeping its proportions", () => {
    const region = { x: 0.2, y: 0, w: 0.6, h: 1 };
    const moved = fitInside({ x: 0.05, y: 0.6, w: 0.3, h: 0.1 }, region, 0);
    expect(moved).toEqual({ x: 0.2, y: 0.6, w: 0.3, h: 0.1 });
    const shrunk = fitInside({ x: 0, y: 0.5, w: 0.9, h: 0.1 }, region, 0);
    expect(shrunk.w).toBeCloseTo(0.6); expect(shrunk.h).toBeCloseTo(0.1 * 0.6 / 0.9);
    expect(shrunk.x).toBeCloseTo(0.2);
  });

  it("the whole picture leaves the placement as it is; a crop keeps the oval and pulls the bend in", () => {
    const mask = { oval: { x: 0.4, y: 0.1, w: 0.2, h: 0.25 }, label: { x: 0.02, y: 0.6, w: 0.5, h: 0.08 }, bend: { x: 0.05, y: 0.4 } };
    expect(maskForRegion(mask, { x: 0, y: 0, w: 1, h: 1 })).toBe(mask);
    const region = { x: 0.2, y: 0, w: 0.6, h: 1 };
    const out = maskForRegion(mask, region);
    expect(out.oval).toEqual(mask.oval);
    expect(out.label!.x).toBeGreaterThanOrEqual(region.x);
    expect(out.label!.x + out.label!.w).toBeLessThanOrEqual(region.x + region.w + 1e-9);
    expect(out.bend!.x).toBeCloseTo(0.2 + 0.08 * 0.6);
    // No label placed: its default place is brought in too.
    const none = maskForRegion({ ...mask, label: null, bend: null }, region);
    expect(none.label!.x).toBeGreaterThanOrEqual(region.x);
  });
});
