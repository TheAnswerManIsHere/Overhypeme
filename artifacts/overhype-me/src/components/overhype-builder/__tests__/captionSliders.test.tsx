/**
 * #1260: the position sliders stopped at limits worked out from a guess, so in
 * portrait the top slider's limit read 51% and the bottom's 72% while the two
 * blocks were drawn over each other. The sliders now take their range and
 * their number from the layout the preview draws.
 */
import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { captionFontSize, captionLayout, madeWithAiGeometry, overhypeCaption, OVERHYPE_CANVAS_DIMS, type CaptionLayout } from "@workspace/api-zod";
import { madeWithAiReserve, sliderRange, smallestOnPicture } from "../captionLayout";
import { AdjustTextSheet } from "../wizard/step2-image/AdjustTextSheet";
import { FontSizeSlider } from "../wizard/step2-image/sliders/FontSizeSlider";

// Radix's slider measures its thumb with ResizeObserver, which jsdom lacks.
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;

const measure = (text: string, size: number) => text.length * size * 0.5;
const topText = "When David Franklin does pushups, he doesn't push himself up –";
const bottomText = "He pushes the Earth down.";
const layoutAt = (topY: number, bottomY: number, fontSize?: number, top = topText): CaptionLayout =>
  captionLayout(measure, {
    aspectRatio: "portrait",
    caption: overhypeCaption("", { topText: top, bottomText }, "David Franklin", "he/him"),
    style: { topY, bottomY, fontSize },
  });

describe("sliderRange", () => {
  it("is null for a block that is not drawn", () => {
    expect(sliderRange(undefined)).toBeNull();
  });

  it("offers only positions the drawing leaves exactly where they are", () => {
    const layout = layoutAt(17, 88);
    const top = sliderRange(layout.blocks[0])!;
    const bottom = sliderRange(layout.blocks[1])!;
    expect(top.min).toBeGreaterThan(17); // the five-line block cannot sit at the 17% default: it is drawn lower, and the slider says so
    expect(top.value).toBe(top.min);
    for (const v of [top.min, top.max]) {
      expect(layoutAt(v, layout.blocks[1]!.yPct).blocks[0]!.yPct).toBeCloseTo(v, 9);
    }
    for (const v of [bottom.min, bottom.max]) {
      expect(layoutAt(layout.blocks[0]!.yPct, v).blocks[1]!.yPct).toBeCloseTo(v, 9);
    }
  });

  it("stops the top slider where the top block meets the bottom block", () => {
    const layout = layoutAt(17, 72);
    const top = sliderRange(layout.blocks[0])!;
    const atLimit = layoutAt(top.max, layout.blocks[1]!.yPct);
    expect(atLimit.blocks[0]!.inkBottom).toBeLessThan(atLimit.blocks[1]!.inkTop);
    // One more step would touch the bottom block, which is why the slider ends here.
    const past = top.max + 1;
    expect(past).toBeGreaterThan(layout.blocks[0]!.maxPct);
  });

  it("collapses to where the block is when it has no whole-number room to move", () => {
    const block = { ...layoutAt(17, 88).blocks[0]!, minPct: 40.2, maxPct: 40.8, yPct: 40.5 };
    expect(sliderRange(block)).toEqual({ min: 41, max: 41, value: 41 });
  });
});

describe("AdjustTextSheet position sliders", () => {
  const open = (
    layout: CaptionLayout | null,
    onTextOptionsChange = vi.fn(),
    textOptions: { topY: number; bottomY: number; fontSize?: number } = { topY: 51, bottomY: 72 },
  ) => {
    render(
      <AdjustTextSheet
        factText={`${topText} ${bottomText}`}
        defaultSplitIndex={10}
        splitIndex={10}
        onSplitChange={() => {}}
        textOptions={textOptions}
        aspectRatio="portrait"
        onTextOptionsChange={onTextOptionsChange}
        captionLayout={layout}
      />,
    );
    fireEvent.click(screen.getByTestId("adjust-text-trigger"));
    return screen.getAllByRole("slider");
  };

  it("runs each slider over the range the layout gives and shows where the block is drawn", () => {
    const layout = layoutAt(51, 72);
    const [, , top, bottom] = open(layout);
    const t = sliderRange(layout.blocks[0])!;
    const b = sliderRange(layout.blocks[1])!;
    expect(top!.getAttribute("aria-valuemin")).toBe(String(t.min));
    expect(top!.getAttribute("aria-valuemax")).toBe(String(t.max));
    expect(top!.getAttribute("aria-valuenow")).toBe(String(t.value));
    expect(bottom!.getAttribute("aria-valuemin")).toBe(String(b.min));
    expect(bottom!.getAttribute("aria-valuemax")).toBe(String(b.max));
    expect(bottom!.getAttribute("aria-valuenow")).toBe(String(b.value));
    // David's screenshot: stored 51% and 72% overlap, so neither is where its block is drawn.
    expect(layout.blocks[0]!.yPct).toBeLessThan(51);
    expect(layout.blocks[1]!.yPct).toBeGreaterThan(72);
  });

  it("a step on either slider moves that block by one and leaves the other where it is drawn", () => {
    const layout = layoutAt(51, 72);
    const [t, b] = [sliderRange(layout.blocks[0])!, sliderRange(layout.blocks[1])!];
    const onTextOptionsChange = vi.fn();
    const [, , top, bottom] = open(layout, onTextOptionsChange);
    fireEvent.keyDown(top!, { key: "ArrowLeft" });
    expect(onTextOptionsChange).toHaveBeenLastCalledWith(expect.objectContaining({ topY: t.value - 1, bottomY: layout.blocks[1]!.yPct }));
    fireEvent.keyDown(bottom!, { key: "ArrowRight" });
    expect(onTextOptionsChange).toHaveBeenLastCalledWith(expect.objectContaining({ bottomY: b.value + 1, topY: layout.blocks[0]!.yPct }));
  });

  it("falls back to the whole track before the caption face has loaded", () => {
    const [, , top, bottom] = open(null);
    expect(top!.getAttribute("aria-valuemin")).toBe("0");
    expect(top!.getAttribute("aria-valuemax")).toBe("100");
    expect(top!.getAttribute("aria-valuenow")).toBe("51");
    expect(bottom!.getAttribute("aria-valuenow")).toBe("72");
  });

  it("orders its controls split, font size, top position, bottom position, and the font size slider sets the font size", () => {
    const onTextOptionsChange = vi.fn();
    const sliders = open(null, onTextOptionsChange);
    expect(sliders).toHaveLength(4);
    const labels = [...document.querySelectorAll("span.uppercase.tracking-wider")].map((el) => el.textContent?.trim().toUpperCase());
    expect(labels.filter((l) => /SPLIT|FONT SIZE|TOP POSITION|BOTTOM POSITION/.test(l ?? ""))).toEqual(["SPLIT POSITION", "FONT SIZE", "TOP POSITION", "BOTTOM POSITION"]);
    const font = sliders[1]!;
    expect(font.getAttribute("aria-valuemin")).toBe("32");
    expect(font.getAttribute("aria-valuemax")).toBe("120");
    fireEvent.keyDown(font, { key: "End" });
    expect(onTextOptionsChange).toHaveBeenLastCalledWith(expect.objectContaining({ fontSize: 120, topY: 51, bottomY: 72 }));
  });

  // #1271: before it was touched the number read 64 px, a size the caption is drawn at in no aspect ratio.
  it("shows the size the caption is drawn at before the font size has been chosen", () => {
    const layout = layoutAt(51, 72);
    const font = open(layout)[1]!;
    expect(font.getAttribute("aria-valuenow")).toBe(String(layout.fontSize));
    expect(screen.getByTestId("font-size-control").textContent).toContain(`${layout.fontSize}px`);
  });

  it("shows the size the caption will be drawn at while the caption face is still loading", () => {
    const font = open(null)[1]!;
    const drawn = captionFontSize({}, "portrait");
    expect(drawn).not.toBe(64);
    expect(font.getAttribute("aria-valuenow")).toBe(String(drawn));
  });

  it("shows the size that was chosen once the font size has been moved, when the caption fits at it", () => {
    const layout = layoutAt(51, 72, 40);
    expect(layout.fontSize).toBe(40);
    const font = open(layout, vi.fn(), { topY: 51, bottomY: 72, fontSize: 40 })[1]!;
    expect(font.getAttribute("aria-valuenow")).toBe("40");
    expect(font.getAttribute("aria-valuemax"), "the track ends at the largest size it fits at").toBe(String(layout.largestFit));
  });

  // #1380 (David, Q20): a chosen size the caption is too tall for read as the chosen size while it was drawn smaller.
  it("ends the slider at the largest size that fits and sits the thumb there when the caption is too tall for the size chosen", () => {
    const long = Array.from({ length: 3 }, () => topText).join(" ");
    const layout = layoutAt(51, 72, 120, long);
    expect(layout.fontSize, "the caption is too tall at 120").toBeLessThan(120);
    const onTextOptionsChange = vi.fn();
    const [, font, top, bottom] = open(layout, onTextOptionsChange, { topY: 51, bottomY: 72, fontSize: 120 }) as [HTMLElement, HTMLElement, HTMLElement, HTMLElement];
    // At the largest size that fits the blocks fill the picture: each position slider shows where its block is, disabled.
    for (const [slider, block] of [[top, layout.blocks[0]!], [bottom, layout.blocks[1]!]] as const) {
      expect(slider.hasAttribute("data-disabled")).toBe(true);
      expect(slider.getAttribute("aria-valuenow")).toBe(String(sliderRange(block)!.value));
    }
    expect(font.getAttribute("aria-valuemax")).toBe(String(layout.largestFit));
    expect(font.getAttribute("aria-valuenow")).toBe(String(layout.fontSize));
    expect(layout.fontSize).toBe(layout.largestFit);
    expect(screen.getByTestId("font-size-control").textContent).toContain(`${layout.fontSize}px`);
    expect(screen.getByTestId("font-size-control").textContent).not.toContain("120px");
    fireEvent.keyDown(font, { key: "Home" });
    expect(onTextOptionsChange).toHaveBeenLastCalledWith(expect.objectContaining({ fontSize: 32 }));
  });
});

describe("Issue #1399: an AI Image's sliders keep the caption clear of Made with AI", () => {
  it("reserves exactly what the shared drawing reserves, whatever the mark's text measures", () => {
    for (const ar of ["portrait", "square", "landscape"] as const) {
      const dims = OVERHYPE_CANVAS_DIMS[ar];
      const drawn = dims.h - madeWithAiGeometry(dims, () => 123).box.y0;
      expect(madeWithAiReserve(ar)).toBe(drawn);
      expect(madeWithAiReserve(ar)).toBeGreaterThan(0);
    }
  });

  it("the bottom block cannot be slid into the mark", () => {
    const measure = (t: string, size: number) => t.length * size * 0.5;
    const caption = overhypeCaption("{NAME} lifts cars. {Subj} lifts trucks.", { topText: "{NAME} lifts cars.", bottomText: "{Subj} lifts trucks." }, "Rex", "he/him");
    const plain = captionLayout(measure, { aspectRatio: "square", caption, style: {} });
    const marked = captionLayout(measure, { aspectRatio: "square", caption, style: {}, reserveBottom: madeWithAiReserve("square") });
    expect(sliderRange(marked.blocks[1])!.max).toBeLessThan(sliderRange(plain.blocks[1])!.max);
  });
});


// PLAN_ONE_BUILDER.md, increment 7: a caption that opened small to come clear of a head can be made larger and brought back.
describe("the size control on an AI Image", () => {
  it("reaches the smallest size automatic placement allows, the same however large the words are made, and a photo's still starts at 32", () => {
    const usual = captionFontSize({}, "landscape");
    const at = (fontSize?: number) => smallestOnPicture(captionLayout(measure, {
      aspectRatio: "landscape", caption: overhypeCaption("", { topText: "David naps.", bottomText: "The world naps." }, "David", "he/him"), style: { fontSize },
    }), "landscape");
    expect(at()).toBe(Math.ceil(usual * 0.6));
    expect(at()).toBeLessThan(32);
    expect(at(90)).toBe(at());
    expect(smallestOnPicture(null, "portrait"), "never above its usual start").toBe(32);
    const { rerender } = render(<FontSizeSlider value={at()} min={at()} max={80} onChange={() => undefined} />);
    expect(screen.getByRole("slider").getAttribute("aria-valuemin")).toBe(String(at()));
    expect(screen.getByRole("slider").getAttribute("aria-valuenow")).toBe(String(at()));
    rerender(<FontSizeSlider value={50} max={80} onChange={() => undefined} />);
    expect(screen.getByRole("slider").getAttribute("aria-valuemin")).toBe("32");
  });
});
