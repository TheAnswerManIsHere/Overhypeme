/**
 * @purpose Proves "Stylize it" offers exactly one "no style" entry: the catalogue's own `none` row ("Default (no style)"), which the server draws exactly as no style, is not listed beside the picker's "No style (photoreal)" (#1352); and that a look's sample reads as an example wherever it shows: the red rising EXAMPLE mark, inline and enlarged, the "Tap to enlarge" cue, and the line saying it is the style and not a preview of this fact (plan PLAN_OVERHYPE_GUIDANCE.md).
 * @subsystem studio
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { StylePicker, sampleCaption } from "../StylePicker";
import { risingDiagonalDegrees } from "../ExampleMark";

const look = (id: string, label: string) => ({ id, label, description: "", previewImagePath: null });
const sampled = (id: string, label: string) => ({ id, label, description: "", previewImagePath: `/objects/look-samples/${id}-1.png` });
const props = { step: 3, who: "you", onChange: vi.fn() };

describe("Stylize it (#1352)", () => {
  it("lists one no-style entry, first, and every other style once", () => {
    render(<StylePicker {...props} looks={[look("none", "Default (no style)"), look("anime", "Anime"), look("photorealistic", "Photorealistic")]} value={null} />);
    const labels = Array.from((screen.getByTestId("ai-picture-style") as HTMLSelectElement).options).map((o) => o.textContent);
    expect(labels).toEqual(["No style (photoreal)", "Anime", "Photorealistic"]);
  });

  it("is numbered as the step it is given", () => {
    render(<StylePicker {...props} step={2} looks={[look("anime", "Anime")]} value={null} />);
    expect(screen.getByTestId("ai-picture-step-number").textContent).toBe("Step 2");
  });
});

describe("Stylize it shows the chosen look's sample (Phase 7, increment 6)", () => {
  it("shows a look's sample from its public object, and none for a look without one", () => {
    const anime = sampled("anime", "Anime");
    const { rerender } = render(<StylePicker {...props} looks={[anime, look("caricature", "Caricature")]} value="anime" />);
    const img = screen.getByTestId("ai-picture-style-sample").querySelector("img")!;
    expect(img.getAttribute("src")).toBe("/api/storage/objects/look-samples/anime-1.png");
    rerender(<StylePicker {...props} looks={[anime, look("caricature", "Caricature")]} value="caricature" />);
    expect(screen.queryByTestId("ai-picture-style-sample")).toBeNull();
  });
});

describe("A look's sample reads as an example, never a preview of this fact (plan PLAN_OVERHYPE_GUIDANCE.md)", () => {
  const looks = [sampled("anime", "Anime"), sampled("watercolour", "Watercolour"), look("caricature", "Caricature")];

  it.each(["anime", "watercolour"])("every sampled look (%s) carries the EXAMPLE mark, the cue and the caption, inline and enlarged", (id) => {
    const label = looks.find((l) => l.id === id)!.label;
    render(<StylePicker {...props} who="Sam" looks={looks} value={id} />);
    const inline = screen.getByTestId("ai-picture-style-sample");
    expect(within(inline).getByTestId("ai-picture-example-mark").textContent).toBe("EXAMPLE");
    expect(within(inline).getByTestId("ai-picture-style-sample-cue").textContent).toContain("Tap to enlarge");
    const caption = sampleCaption(label, "Sam");
    expect(caption).toContain("not a preview of this fact");
    expect(caption).toContain("Sam acting out this fact");
    expect(screen.getByTestId("ai-picture-style-sample-caption").textContent).toBe(caption);

    fireEvent.click(inline);
    const enlarged = screen.getByTestId("ai-picture-style-sample-enlarged");
    expect(within(enlarged).getByTestId("ai-picture-example-mark").textContent).toBe("EXAMPLE");
    expect(screen.getByRole("dialog").textContent).toContain(caption);
  });

  it("the mark rises from the lower left to the upper right, along the sample's own diagonal", () => {
    // SVG's y runs downward, so rising is a negative angle: 45° for a square, steeper for a tall sample, shallower for a wide one.
    expect(risingDiagonalDegrees(100, 100)).toBeCloseTo(-45);
    expect(risingDiagonalDegrees(2, 3)).toBeLessThan(-45);
    expect(risingDiagonalDegrees(3, 2)).toBeGreaterThan(-45);
    expect(risingDiagonalDegrees(3, 2)).toBeLessThan(0);
  });

  it("a look without a sample, and no style at all, show no sample and no mark", () => {
    const { rerender } = render(<StylePicker {...props} looks={looks} value="caricature" />);
    expect(screen.queryByTestId("ai-picture-example-mark")).toBeNull();
    expect(screen.queryByTestId("ai-picture-style-sample-caption")).toBeNull();
    rerender(<StylePicker {...props} looks={looks} value={null} />);
    expect(screen.queryByTestId("ai-picture-example-mark")).toBeNull();
  });
});

describe("Members-only looks (Phase 17 plan 3, L5; Q80: 3)", () => {
  const looks = [sampled("anime", "Anime"), sampled("caricature", "Caricature")];

  it("lists every look, marks the locked ones Legendary, and shows no line when nothing is free", () => {
    render(<StylePicker {...props} looks={looks} value={null} locked={new Set(["anime"])} />);
    const options = [...screen.getByTestId("ai-picture-style").querySelectorAll("option")].map((o) => o.textContent);
    expect(options).toEqual(["No style (photoreal)", "Anime (Legendary)", "Caricature"]);
    expect(screen.queryByTestId("ai-picture-style-free-line")).toBeNull();
  });

  it("choosing a locked look opens the offer naming it, shows its sample to browse, and keeps the selection", () => {
    const onChange = vi.fn();
    const onLockedLook = vi.fn();
    render(<StylePicker {...props} onChange={onChange} looks={looks} value={null} locked={new Set(["anime"])} onLockedLook={onLockedLook} />);
    fireEvent.change(screen.getByTestId("ai-picture-style"), { target: { value: "anime" } });
    expect(onLockedLook).toHaveBeenCalledWith(expect.objectContaining({ id: "anime", label: "Anime" }));
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByTestId("ai-picture-style-sample")).toBeTruthy();
    expect(screen.getByTestId("ai-picture-style-locked").textContent).toContain("Anime comes with Legendary. Your AI Image stays on No style.");
    fireEvent.click(screen.getByTestId("ai-picture-style-legendary"));
    expect(onLockedLook).toHaveBeenCalledTimes(2);
    // An open look is chosen as before, and the browse ends.
    fireEvent.change(screen.getByTestId("ai-picture-style"), { target: { value: "caricature" } });
    expect(onChange).toHaveBeenCalledWith("caricature");
  });

  it("while the next AI Image is free nothing is locked and the line says so; Legendary sees no locks and no line", () => {
    const { rerender } = render(<StylePicker {...props} looks={looks} value={null} locked={new Set()} freePictureOpensLooks />);
    expect(screen.getByTestId("ai-picture-style-free-line").textContent).toBe("Your free AI Image can use any look. After that, looks come with Legendary.");
    expect([...screen.getByTestId("ai-picture-style").querySelectorAll("option")].some((o) => /Legendary/.test(o.textContent ?? ""))).toBe(false);
    rerender(<StylePicker {...props} looks={looks} value={null} locked={new Set()} freePictureOpensLooks={false} />);
    expect(screen.queryByTestId("ai-picture-style-free-line")).toBeNull();
  });

  it("a selection that became locked says so, with the offer", () => {
    render(<StylePicker {...props} looks={looks} value="anime" locked={new Set(["anime"])} onLockedLook={vi.fn()} />);
    expect(screen.getByTestId("ai-picture-style-locked").textContent).toContain("Anime comes with Legendary. Pick another look to make this AI Image.");
  });
});
