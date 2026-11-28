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
