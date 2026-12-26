import { describe, it, expect, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { LockedPreview, fitCanvas, nudgedFraming, photoMoves } from "../LockedPreview";

const baseProps = {
  factText: "FIREARMS CARRY {NAME} FOR PROTECTION.",
  name: "Legendary User",
  pronouns: "he/him",
  backgroundUrl: null,
  textOptions: {},
  aspectRatio: "landscape" as const,
  framingOffset: { x: 0, y: 0 },
  onFramingChange: () => {},
};

describe("LockedPreview", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  // Issue #850, amendment 2: the resize handle is gone, and a height the old
  // handle remembered is deleted so it can never decide the layout again.
  it("renders the canvas with no resize handle", () => {
    render(<LockedPreview {...baseProps} />);
    expect(screen.getByTestId("locked-preview")).toBeTruthy();
    expect(screen.queryByTestId("locked-preview-resize-handle")).toBeNull();
    expect(screen.queryByRole("separator")).toBeNull();
  });

  it("deletes a preview height the old resize handle remembered", () => {
    window.localStorage.setItem("mbfo_locked_preview_max_h", "400");
    render(<LockedPreview {...baseProps} />);
    expect(window.localStorage.getItem("mbfo_locked_preview_max_h")).toBeNull();
  });

  // #881: the preview must show the Overhype exactly as saved (#870), and the
  // saved Overhype's watermark can sit in any corner of it. So nothing may be
  // drawn over the preview: the only thing inside its frame is the canvas.
  it("draws nothing over the preview", () => {
    render(<LockedPreview {...baseProps} backgroundUrl="https://example.com/x.jpg" />);
    const frame = screen.getByTestId("locked-preview");
    const drawn = Array.from(frame.querySelectorAll("*")).filter(
      (el) => el.tagName !== "CANVAS" && (el.textContent ?? "").trim() !== "",
    );
    expect(drawn).toEqual([]);
  });

  it("shows the drag hint only once there is a photo to drag", () => {
    render(<LockedPreview {...baseProps} />);
    expect(screen.queryByText(/drag the photo to reposition/i)).toBeNull();
  });

});

// PI-9: the drag line, and the drag itself, follow the geometry that draws the photo.
describe("photoMoves", () => {
  const landscape = { w: 1280, h: 720 };
  it("is the way the photo overhangs the layout, and none when it fits", () => {
    expect(photoMoves({ w: 1280, h: 720 }, landscape)).toEqual({ x: false, y: false });
    expect(photoMoves({ w: 1000, h: 1000 }, landscape)).toEqual({ x: false, y: true });
    expect(photoMoves({ w: 1280, h: 720 }, { w: 1080, h: 1080 })).toEqual({ x: true, y: false });
    expect(photoMoves(null, landscape)).toEqual({ x: false, y: false });
  });
  it("a photo within 2% of the layout's shape has it, as every AI Image drawn for that layout does", () => {
    const portrait = { w: 720, h: 1280 };
    for (const [w, h] of [[768, 1360], [768, 1344]] as const) {
      expect(photoMoves({ w, h }, portrait), `${w} × ${h}`).toEqual({ x: false, y: false });
      expect(photoMoves({ w: h, h: w }, landscape), `${h} × ${w}`).toEqual({ x: false, y: false });
    }
    // 1280 × 740 is almost 3% too tall.
    expect(photoMoves({ w: 1280, h: 740 }, landscape)).toEqual({ x: false, y: true });
  });
});

// #2247: the photo moves without dragging, along the way it can, as far as a drag shows it.
describe("nudgedFraming", () => {
  const square = { w: 1080, h: 1080 };
  const sideways = { w: 1280, h: 720 }; // on a square, 1920 x 1080: 420 to spare each side
  it("goes from the centre to the edge in ten presses, and no further", () => {
    let at: { x: number; y: number } | null = { x: 0, y: 0 };
    let presses = 0;
    for (;;) {
      const next = nudgedFraming(sideways, square, at!, "x", 1);
      if (!next) break;
      at = next;
      presses++;
    }
    expect(presses).toBe(10);
    expect(at).toEqual({ x: 420, y: 0 });
  });
  // Each has little to spare, so a press is under a canvas pixel: 0.5, 0.5 and 0.3.
  it.each([
    [{ w: 1090, h: 1080 }, "x", 5],
    [{ w: 1080, h: 1090 }, "y", 5],
    [{ w: 1086, h: 1080 }, "x", 3],
  ] as const)("a photo with little to spare (%o) still takes ten presses, and presses back", (photo, axis, edge) => {
    for (const direction of [1, -1] as const) {
      let at = { x: 0, y: 0 };
      for (let i = 0; i < 10; i++) at = nudgedFraming(photo, square, at, axis, direction)!;
      expect(at[axis]).toBeCloseTo(direction * edge, 6);
      expect(nudgedFraming(photo, square, at, axis, direction), "an eleventh press").toBeNull();
      expect(nudgedFraming(photo, square, at, axis, -direction as 1 | -1)![axis]).toBeCloseTo(direction * edge * 0.9, 6);
    }
  });
  it("finishes a drag that stopped just short of the edge", () => {
    expect(nudgedFraming(sideways, square, { x: 419.5, y: 0 }, "x", 1)).toEqual({ x: 420, y: 0 });
  });
  it("starts from what is seen when a drag went past the edge", () => {
    expect(nudgedFraming(sideways, square, { x: 5000, y: 0 }, "x", 1)).toBeNull();
    expect(nudgedFraming(sideways, square, { x: 5000, y: 0 }, "x", -1)).toEqual({ x: 378, y: 0 });
  });
  it("moves up and down when that is the way the photo overhangs", () => {
    expect(nudgedFraming({ w: 1080, h: 1920 }, square, { x: 0, y: 0 }, "y", -1)).toEqual({ x: 0, y: -42 });
    expect(nudgedFraming({ w: 1080, h: 1920 }, square, { x: 0, y: 0 }, "x", -1)).toBeNull();
  });
});

describe("fitCanvas (Issue #850: the wide layout's preview fills its area)", () => {
  // Every aspect ratio, in a wide area and a tall one: the fitted canvas keeps
  // its ratio, never exceeds the area, and reaches the area's full width or
  // its full height (less the 1px border each side), so no usable space is left.
  const ratios = { landscape: 1280 / 720, square: 1, portrait: 720 / 1280 };
  const areas = [
    { w: 980, h: 760 },
    { w: 828, h: 1480 },
    { w: 300, h: 300 },
  ];
  for (const [name, ratio] of Object.entries(ratios)) {
    for (const a of areas) {
      it(`${name} in ${a.w}x${a.h}`, () => {
        const f = fitCanvas(a, ratio);
        expect(f.w).toBeLessThanOrEqual(a.w - 2);
        expect(f.h).toBeLessThanOrEqual(a.h - 2);
        expect(Math.abs(f.w / f.h - ratio)).toBeLessThan(0.02);
        const fillsWidth = a.w - 2 - f.w <= 1;
        const fillsHeight = a.h - 2 - f.h <= 1;
        expect(fillsWidth || fillsHeight).toBe(true);
      });
    }
  }

  it("never goes negative in an area smaller than the border", () => {
    expect(fitCanvas({ w: 1, h: 1 }, 1)).toEqual({ w: 0, h: 0 });
  });
});
