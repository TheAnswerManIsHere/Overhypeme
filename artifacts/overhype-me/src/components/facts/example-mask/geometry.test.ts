/**
 * The face cut-out's geometry (Issue #1733; plan PLAN_EXAMPLE_MASK_HARDENING.md, the ci lane): a placement maps to the right pixels at any picture size, the arrow ends on the oval's rim and passes through its handle, the label says the supplied name or "your", and the editor's boxes move, resize from a fixed corner and stay inside the picture.
 */
import { describe, expect, it } from "vitest";
import { arrowPath, boxToPixels, defaultLabelBox, ellipseAngleOf, ellipseRimAt, ellipseRimToward, fitInside, labelParts, labelText, maskForRegion, maskToPixels, quadAt, visibleRegion } from "./geometry";
import { dragLimit, EDGE_SLACK, furthestInside, gripInside, movedBox, movedOval, ovalOverflow, resizedBox, resizedOval, resizeStep, rotationFor, turnStep } from "./FaceMaskEditor";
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

describe("version 2: the turned oval, the arrow's tip and the two-colour label", () => {
  const onTurnedRim = (o: { x: number; y: number; w: number; h: number }, p: { x: number; y: number }, deg: number) => {
    const cx = o.x + o.w / 2, cy = o.y + o.h / 2, a = (deg * Math.PI) / 180;
    const lx = (p.x - cx) * Math.cos(a) + (p.y - cy) * Math.sin(a), ly = -(p.x - cx) * Math.sin(a) + (p.y - cy) * Math.cos(a);
    return (lx / (o.w / 2)) ** 2 + (ly / (o.h / 2)) ** 2;
  };

  it("lands the arrow on a turned oval's rim", () => {
    const turned = { ...mask, rotation: 35 };
    const { oval, arrow, rotation } = maskToPixels(turned, 1200, 800);
    expect(rotation).toBe(35);
    expect(onTurnedRim(oval, arrow.end, 35)).toBeCloseTo(1, 6);
    expect(onTurnedRim(oval, ellipseRimToward(oval, { x: 0, y: 0 }, -70), -70)).toBeCloseTo(1, 6);
  });

  it("puts the arrow's head where the moderator swung the tip, and reads the angle back", () => {
    const oval = { x: 100, y: 100, w: 200, h: 400 };
    for (const [rot, tip] of [[0, 0], [0, -90], [30, 45], [-60, 170]] as const) {
      const p = ellipseRimAt(oval, tip, rot);
      expect(onTurnedRim(oval, p, rot)).toBeCloseTo(1, 6);
      expect(ellipseAngleOf(oval, p, rot)).toBeCloseTo(tip, 6);
    }
    expect(ellipseRimAt(oval, -90, 0)).toEqual({ x: 200, y: 100 }); // the top
    const a = arrowPath({ x: 0, y: 700, w: 300, h: 60 }, oval, null, 0, 0);
    expect(a.end.x).toBeCloseTo(300, 6); // the oval's right side, not the side facing the label
    expect(a.end.y).toBeCloseTo(300, 6);
  });

  it("keeps an old placement (no turn, no tip) drawing exactly as before", () => {
    const before = maskToPixels(mask, 1000, 1000).arrow;
    const after = maskToPixels({ ...mask, rotation: null, tip: null }, 1000, 1000).arrow;
    expect(after).toEqual(before);
  });

  it("splits the label so the subject word can be orange", () => {
    expect(labelParts("YOUR FACE HERE")).toEqual({ subject: "YOUR", rest: " FACE HERE" });
    expect(labelParts("SAM'S FACE HERE")).toEqual({ subject: "SAM'S", rest: " FACE HERE" });
    expect(labelParts("ODD")).toEqual({ subject: "", rest: "ODD" });
  });

  it("resizes a turned oval from a corner, keeping the opposite corner put", () => {
    const W = 1000, H = 500, rot = 30;
    const fixed = { x: 400, y: 200 };
    const b = resizedOval(fixed, { x: 600, y: 400 }, rot, W, H);
    const cx = (b.x + b.w / 2) * W, cy = (b.y + b.h / 2) * H, a = (rot * Math.PI) / 180;
    const hw = (b.w * W) / 2, hh = (b.h * H) / 2;
    // The corner opposite the dragged one, turned with the oval, is still where it was.
    const corner = { x: cx - hw * Math.cos(a) + hh * Math.sin(a), y: cy - hw * Math.sin(a) - hh * Math.cos(a) };
    expect(corner.x).toBeCloseTo(fixed.x, 6);
    expect(corner.y).toBeCloseTo(fixed.y, 6);
    // Upright, it is the plain box between the two points.
    const up = resizedOval({ x: 100, y: 100 }, { x: 300, y: 400 }, 0, W, H);
    expect(up.x).toBeCloseTo(0.1); expect(up.y).toBeCloseTo(0.2); expect(up.w).toBeCloseTo(0.2); expect(up.h).toBeCloseTo(0.6);
  });

  it("turns with the knob and snaps upright near zero", () => {
    expect(rotationFor(0, -50, false)).toBe(0);
    expect(rotationFor(50, 0, false)).toBe(90);
    expect(rotationFor(2, -50, false)).toBe(0); // within the snap
    expect(rotationFor(30, -50, false)).toBeCloseTo(31, 0);
    expect(rotationFor(0, 50, true)).toBe(0); // the knob below the oval
  });
});

describe("hardening: new edits keep the turned oval inside the picture (Issue #1733)", () => {
  const W = 1000, H = 1500;
  /** A repeatable pseudo-random sequence. */
  function rng(seed: number) { return () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648); }

  it("a move keeps the turned outline and the stored box inside, however far it is dragged", () => {
    const r = rng(7);
    for (let i = 0; i < 300; i++) {
      const oval = { x: 0.3, y: 0.3, w: 0.05 + r() * 0.4, h: 0.05 + r() * 0.4 };
      const rot = r() * 360 - 180;
      const moved = movedOval(oval, rot, (r() - 0.5) * 3, (r() - 0.5) * 3, W, H);
      expect(ovalOverflow(moved, rot, W, H)).toBeLessThan(1e-6);
      expect(moved.w).toBe(oval.w);
    }
  });

  it("a resize or a turn stops at the edge instead of crossing it", () => {
    const r = rng(11);
    for (let i = 0; i < 200; i++) {
      const oval = movedOval({ x: 0.4, y: 0.4, w: 0.1 + r() * 0.2, h: 0.1 + r() * 0.2 }, 0, (r() - 0.5) * 0.6, (r() - 0.5) * 0.6, W, H);
      const rot0 = 0;
      const want = r() * 360 - 180;
      const turned = furthestInside((t) => rot0 + want * t, (d) => ovalOverflow(oval, d, W, H), dragLimit(oval, rot0, W, H))!;
      expect(ovalOverflow(oval, turned, W, H)).toBeLessThanOrEqual(EDGE_SLACK + 1e-9);
      const px = { x: oval.x * W, y: oval.y * H, w: oval.w * W, h: oval.h * H };
      const fixed = { x: px.x, y: px.y };
      const from = { x: px.x + px.w, y: px.y + px.h };
      const to = { x: r() * W * 1.5, y: r() * H * 1.5 };
      const limit = ovalOverflow(resizedOval(fixed, from, 30, W, H), 30, W, H) + EDGE_SLACK;
      const resized = furthestInside((t) => resizedOval(fixed, { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t }, 30, W, H), (o) => ovalOverflow(o, 30, W, H), limit);
      if (resized) expect(ovalOverflow(resized, 30, W, H)).toBeLessThanOrEqual(limit + 1e-9);
    }
  });

  it("a placement already past the edge can be dragged back in, never further out", () => {
    const out = { x: 0.8, y: 0.3, w: 0.2, h: 0.3 };
    const before = ovalOverflow(out, 45, W, H);
    expect(before).toBeGreaterThan(0);
    const further = furthestInside((t) => 45 + 40 * t, (d) => ovalOverflow(out, d, W, H), dragLimit(out, 45, W, H))!;
    expect(ovalOverflow(out, further, W, H)).toBeLessThanOrEqual(before + 1e-9);
    const backIn = movedOval(out, 45, -0.1, 0, W, H);
    expect(ovalOverflow(backIn, 45, W, H)).toBeLessThan(1e-6);
  });

  // Codex round 1 on PR #1769: the limit was re-measured from each event's
  // result, so a long drag crept out half a pixel at a time.
  it("a long turn drag past the edge stops there and does not creep out (Codex's example)", () => {
    const oval = { x: 0.02, y: 0.2, w: 0.2, h: 0.5 };
    const limit = dragLimit(oval, 0, W, H);
    let rot = 0;
    for (let i = 0; i < 200; i++) {
      rot = turnStep(oval, rot, 70, limit, W, H);
      expect(ovalOverflow(oval, rot, W, H)).toBeLessThanOrEqual(limit + 1e-9);
    }
    expect(ovalOverflow(oval, rot, W, H)).toBeLessThanOrEqual(EDGE_SLACK + 1e-9);
  });

  it("seeded turn and turned-resize drags of hundreds of events never pass the limit fixed at the press, re-grab after re-grab", () => {
    const r = rng(23);
    for (let drag = 0; drag < 300; drag++) {
      let oval = movedOval({ x: 0.4, y: 0.4, w: 0.1 + r() * 0.3, h: 0.1 + r() * 0.3 }, 0, (r() - 0.5) * 0.9, (r() - 0.5) * 0.9, W, H);
      let rot = Math.round((r() * 360 - 180) * 10) / 10;
      const start = ovalOverflow(oval, rot, W, H);
      // Three presses in a row, each starting where the last let go.
      for (let press = 0; press < 3; press++) {
        if (r() < 0.5) {
          const limit = dragLimit(oval, rot, W, H);
          for (let i = 0; i < 150; i++) {
            rot = turnStep(oval, rot, r() * 360 - 180, limit, W, H);
            expect(ovalOverflow(oval, rot, W, H)).toBeLessThanOrEqual(limit + 1e-9);
          }
        } else {
          const px = { x: oval.x * W, y: oval.y * H, w: oval.w * W, h: oval.h * H };
          const c = { x: px.x + px.w / 2, y: px.y + px.h / 2 };
          const corner = { x: c.x + (px.w / 2) * Math.cos((rot * Math.PI) / 180) - (px.h / 2) * Math.sin((rot * Math.PI) / 180), y: c.y + (px.w / 2) * Math.sin((rot * Math.PI) / 180) + (px.h / 2) * Math.cos((rot * Math.PI) / 180) };
          const fixed = { x: 2 * c.x - corner.x, y: 2 * c.y - corner.y };
          const limit = dragLimit(oval, rot, W, H);
          let last = corner;
          for (let i = 0; i < 150; i++) {
            const step = resizeStep(fixed, last, { x: (r() * 1.6 - 0.3) * W, y: (r() * 1.6 - 0.3) * H }, rot, limit, W, H);
            if (!step) continue;
            oval = step.oval; last = step.last;
            expect(ovalOverflow(oval, rot, W, H)).toBeLessThanOrEqual(limit + 1e-9);
          }
        }
      }
      // However many presses, no further out than where the first began, or the slack.
      expect(ovalOverflow(oval, rot, W, H)).toBeLessThanOrEqual(Math.max(start, EDGE_SLACK) + 1e-9);
    }
  });

  it("a handle's whole 44px touch target stays in the frame", () => {
    for (const p of [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 1.2, y: -0.3 }, { x: 0.5, y: 0.5 }]) {
      const q = gripInside(p, 400, 600);
      expect(q.x * 400).toBeGreaterThanOrEqual(22);
      expect(q.x * 400).toBeLessThanOrEqual(400 - 22);
      expect(q.y * 600).toBeGreaterThanOrEqual(22);
      expect(q.y * 600).toBeLessThanOrEqual(600 - 22);
    }
    expect(gripInside({ x: 0.5, y: 0.5 }, 400, 600)).toEqual({ x: 0.5, y: 0.5 });
  });
});
