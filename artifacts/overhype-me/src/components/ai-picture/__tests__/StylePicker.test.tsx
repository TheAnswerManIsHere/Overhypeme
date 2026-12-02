/**
 * @purpose Proves "Stylize it" offers exactly one "no style" entry: the catalogue's own `none` row ("Default (no style)"), which the server draws exactly as no style, is not listed beside the picker's "No style (photoreal)" (#1352).
 * @subsystem studio
 */
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { StylePicker } from "../StylePicker";

const look = (id: string, label: string) => ({ id, label, description: "", previewImagePath: null });

describe("Stylize it (#1352)", () => {
  it("lists one no-style entry, first, and every other style once", () => {
    render(<StylePicker looks={[look("none", "Default (no style)"), look("anime", "Anime"), look("photorealistic", "Photorealistic")]} value={null} onChange={vi.fn()} />);
    const labels = Array.from((screen.getByTestId("ai-picture-style") as HTMLSelectElement).options).map((o) => o.textContent);
    expect(labels).toEqual(["No style (photoreal)", "Anime", "Photorealistic"]);
  });
});

describe("Stylize it shows the chosen look's sample (Phase 7, increment 6)", () => {
  it("shows a look's sample from its public object, and none for a look without one", () => {
    const anime = { id: "anime", label: "Anime", description: "", previewImagePath: "/objects/look-samples/anime-1.png" };
    const { rerender } = render(<StylePicker looks={[anime, look("caricature", "Caricature")]} value="anime" onChange={vi.fn()} />);
    const img = screen.getByTestId("ai-picture-style-sample").querySelector("img")!;
    expect(img.getAttribute("src")).toBe("/api/storage/objects/look-samples/anime-1.png");
    rerender(<StylePicker looks={[anime, look("caricature", "Caricature")]} value="caricature" onChange={vi.fn()} />);
    expect(screen.queryByTestId("ai-picture-style-sample")).toBeNull();
  });
});
