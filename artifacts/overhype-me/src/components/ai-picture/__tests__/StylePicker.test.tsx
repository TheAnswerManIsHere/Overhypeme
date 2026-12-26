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
const names = () => screen.getAllByRole("radio").map((r) => r.textContent);
const theLook = (label: string) => screen.getByRole("radio", { name: new RegExp(`^${label}`) });
const props = { step: 3, who: "you", onChange: vi.fn() };

describe("Stylize it (#1352)", () => {
  it("lists one no-style entry, first, and every other style once", () => {
    render(<StylePicker {...props} looks={[look("none", "Default (no style)"), look("anime", "Anime"), look("photorealistic", "Photorealistic")]} value={null} />);
    expect(names()).toEqual(["No style (photoreal)", "Anime", "Photorealistic"]);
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
    expect(names()).toEqual(["No style (photoreal)", "Anime, comes with Legendary", "Caricature"]);
    expect(screen.queryByTestId("ai-picture-style-free-line")).toBeNull();
  });

  // The locked browser tests find a lock by this name (e2e/acceptance/looksKit.ts), so the name stays on the crown, and only there.
  it("the crown on a locked look, and no other icon, is named as the Legendary mark, with its words for a screen reader", () => {
    render(<StylePicker {...props} looks={looks} value="caricature" locked={new Set(["anime"])} />);
    const marks = [...document.querySelectorAll('[data-testid="legendary-mark"]')];
    expect(marks).toHaveLength(1);
    expect(marks[0]!.classList.contains("lucide-crown")).toBe(true);
    expect(marks[0]!.closest('[role="radio"]')).toBe(screen.getByRole("radio", { name: "Anime, comes with Legendary" }));
    expect(document.querySelectorAll("svg").length).toBeGreaterThan(1);
  });

  it("choosing a locked look opens the offer naming it, shows its sample to browse, and keeps the selection", () => {
    const onChange = vi.fn();
    const onLockedLook = vi.fn();
    render(<StylePicker {...props} onChange={onChange} looks={looks} value={null} locked={new Set(["anime"])} onLockedLook={onLockedLook} />);
    fireEvent.click(theLook("Anime"));
    expect(onLockedLook).toHaveBeenCalledWith(expect.objectContaining({ id: "anime", label: "Anime" }));
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByTestId("ai-picture-style-sample")).toBeTruthy();
    expect(screen.getByTestId("ai-picture-style-locked").textContent).toContain("Anime comes with Legendary. Your AI Image stays on No style.");
    fireEvent.click(screen.getByTestId("ai-picture-style-legendary"));
    expect(onLockedLook).toHaveBeenCalledTimes(2);
    // An open look is chosen as before, and the browse ends.
    fireEvent.click(theLook("Caricature"));
    expect(onChange).toHaveBeenCalledWith("caricature");
  });

  it("while the next AI Image is free nothing is locked and the line says so; Legendary sees no locks and no line", () => {
    const { rerender } = render(<StylePicker {...props} looks={looks} value={null} locked={new Set()} freePictureOpensLooks />);
    expect(screen.getByTestId("ai-picture-style-free-line").textContent).toBe("Your free AI Image can use any look. After that, looks come with Legendary.");
    expect(names()).toEqual(["No style (photoreal)", "AnimeFree this time", "CaricatureFree this time"]);
    rerender(<StylePicker {...props} looks={looks} value={null} locked={new Set()} freePictureOpensLooks={false} />);
    expect(screen.queryByTestId("ai-picture-style-free-line")).toBeNull();
    expect(names()).toEqual(["No style (photoreal)", "Anime", "Caricature"]);
  });

  it("a look whose picture cannot be shown, or that has none, is offered by its name", () => {
    render(<StylePicker {...props} looks={[sampled("anime", "Anime"), look("comic", "Comic")]} value={null} />);
    expect(theLook("Comic").querySelector("img")).toBeNull();
    fireEvent.error(theLook("Anime").querySelector("img")!);
    expect(theLook("Anime").querySelector("img")).toBeNull();
    expect(names()).toEqual(["No style (photoreal)", "Anime", "Comic"]);
  });

  it("arrow keys reach a locked look without opening its offer", () => {
    const onLockedLook = vi.fn();
    const onChange = vi.fn();
    render(<StylePicker {...props} onChange={onChange} looks={looks} value={null} locked={new Set(["anime"])} onLockedLook={onLockedLook} />);
    const first = theLook("No style");
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowRight" });
    expect(document.activeElement).toBe(theLook("Anime"));
    expect(onLockedLook).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("a selection that became locked says so, with the offer", () => {
    render(<StylePicker {...props} looks={looks} value="anime" locked={new Set(["anime"])} onLockedLook={vi.fn()} />);
    expect(screen.getByTestId("ai-picture-style-locked").textContent).toContain("Anime comes with Legendary. Pick another look to make this AI Image.");
  });
});
