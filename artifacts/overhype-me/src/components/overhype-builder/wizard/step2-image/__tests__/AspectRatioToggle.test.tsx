import { describe, it, expect, vi } from "vitest";
import { useState } from "react";
import { render, screen, fireEvent, within } from "@testing-library/react";
import type { AspectRatio } from "../../../types";
import { AspectRatioToggle, LAYOUT_GOOD_FOR, LAYOUT_OPTIONS, layoutExamples } from "../AspectRatioToggle";

// The Layout choice (plan PLAN_LAYOUT_STEP.md, T-1 to T-3 and T-7's per-screen sets).

const IDS: AspectRatio[] = ["landscape", "square", "portrait"];

function Harness({ start = "landscape" as AspectRatio, set = "overhype" as "overhype" | "ai-image" }) {
  const [value, setValue] = useState<AspectRatio>(start);
  return (
    <>
      <p id="fixed-line">The fixed line</p>
      <AspectRatioToggle value={value} onChange={setValue} examples={layoutExamples(set)} descriptionId="fixed-line" />
    </>
  );
}

const checked = () => IDS.filter((id) => screen.getByTestId(`aspect-${id}`).getAttribute("aria-checked") === "true");

describe("AspectRatioToggle — the Layout choice", () => {
  it("is one radio group named Layout, each tile named by its visible name and ratio", () => {
    render(<Harness />);
    const group = screen.getByRole("radiogroup", { name: "Layout" });
    const radios = within(group).getAllByRole("radio");
    expect(radios.map((r) => r.getAttribute("aria-label"))).toEqual(["Horizontal 16:9", "Square 1:1", "Vertical 9:16"]);
    for (const r of radios) {
      const name = r.getAttribute("aria-label")!.split(" ");
      expect(r.textContent).toContain(name[0]);
      expect(r.textContent).toContain(name[1]);
    }
  });

  it("selects a tile when its picture, its radio circle or its name is tapped, and only ever one is chosen", () => {
    render(<Harness />);
    for (const id of IDS) {
      const tile = screen.getByTestId(`aspect-${id}`);
      for (const part of [
        within(tile).getByTestId("layout-example"),
        within(tile).getByTestId("layout-radio"),
        within(tile).getByTestId("layout-option-label"),
      ]) {
        fireEvent.click(part);
        expect(checked()).toEqual([id]);
      }
    }
  });

  it("is one Tab stop, and the arrow keys, Home and End move and select", () => {
    render(<Harness start="square" />);
    const tabStops = IDS.filter((id) => screen.getByTestId(`aspect-${id}`).tabIndex === 0);
    expect(tabStops).toEqual(["square"]);
    const at = (id: AspectRatio) => screen.getByTestId(`aspect-${id}`);
    fireEvent.keyDown(at("square"), { key: "ArrowRight" });
    expect(checked()).toEqual(["portrait"]);
    expect(document.activeElement).toBe(at("portrait"));
    fireEvent.keyDown(at("portrait"), { key: "Home" });
    expect(checked()).toEqual(["landscape"]);
    fireEvent.keyDown(at("landscape"), { key: "End" });
    expect(checked()).toEqual(["portrait"]);
    fireEvent.keyDown(at("portrait"), { key: "ArrowLeft" });
    expect(checked()).toEqual(["square"]);
  });

  it("says what the chosen shape is good for after every change, and the group is described by both lines", () => {
    render(<Harness />);
    for (const id of [...IDS, ...IDS.slice().reverse()]) {
      fireEvent.click(screen.getByTestId(`aspect-${id}`));
      expect(screen.getByTestId("layout-good-for").textContent).toBe(LAYOUT_GOOD_FOR[id]);
    }
    const describedBy = screen.getByRole("radiogroup").getAttribute("aria-describedby")!.split(" ");
    expect(describedBy[0]).toBe("fixed-line");
    expect(document.getElementById(describedBy[1]!)?.textContent).toBe(screen.getByTestId("layout-good-for").textContent);
  });

  it("shows each screen's own three examples, each under the EXAMPLE mark", () => {
    for (const set of ["ai-image", "overhype"] as const) {
      const { unmount } = render(<Harness set={set} />);
      for (const id of IDS) {
        const tile = screen.getByTestId(`aspect-${id}`);
        const img = tile.querySelector("img")!;
        expect(img.getAttribute("src")).toBe(layoutExamples(set)[id]);
        expect(img.getAttribute("src")).toMatch(new RegExp(`/layout-examples/${set}-`));
        expect(within(tile).getByTestId("ai-picture-example-mark")).toBeTruthy();
      }
      unmount();
    }
  });

  it("keeps the frame and the choice when a picture fails to load", () => {
    const onChange = vi.fn();
    render(<AspectRatioToggle value="landscape" onChange={onChange} examples={layoutExamples("overhype")} />);
    const tile = screen.getByTestId("aspect-square");
    fireEvent.error(tile.querySelector("img")!);
    expect(tile.querySelector("img")).toBeNull();
    expect(within(tile).getByTestId("layout-example")).toBeTruthy();
    fireEvent.click(tile);
    expect(onChange).toHaveBeenCalledWith("square");
  });

  it("draws every example at its true proportions and the same area", () => {
    const areas = LAYOUT_OPTIONS.map((o) => o.w * o.h);
    expect(new Set(areas).size).toBe(1);
    const ratios = { landscape: 16 / 9, square: 1, portrait: 9 / 16 };
    for (const o of LAYOUT_OPTIONS) expect(Math.abs(o.w / o.h - ratios[o.id]) / ratios[o.id]).toBeLessThan(0.02);
  });
});
