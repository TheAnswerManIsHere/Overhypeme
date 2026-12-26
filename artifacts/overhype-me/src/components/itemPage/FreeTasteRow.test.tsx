/**
 * @purpose Proves the row under Share (Issue #2429) shows looks and outfits together, offers a look without a picture by its name, and opens the offer for the one pressed.
 * @subsystem membership
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { FreeTasteRow } from "./FreeTasteRow";

vi.mock("@/components/upgrade/UnifiedUpgradeModal", () => ({
  lookOfferHeadline: (l: string) => `look ${l}`,
  outfitOfferHeadline: (l: string) => `outfit ${l}`,
  UnifiedUpgradeModal: (p: { open: boolean; context: string; headline?: string }) => (p.open ? <div role="dialog">{p.context}: {p.headline ?? "none"}</div> : null),
}));

const look = (label: string, previewImagePath: string | null = `/objects/look-samples/${label}.png`) => ({ id: label, label, previewImagePath });
const outfit = (label: string) => ({ id: label, label, imagePath: `/images/outfits/${label}.webp` });
const shown = () => within(screen.getByTestId("overhype-free-taste")).getAllByRole("button").map((b) => b.textContent);

describe("the looks and outfits not tried yet", () => {
  it("puts an outfit after every two looks, then the rest, then Go Legendary", () => {
    render(<FreeTasteRow taste={{ looks: ["A", "B", "C", "D", "E"].map((l) => look(l)), outfits: ["x", "y"].map(outfit) }} />);
    expect(shown()).toEqual(["A", "B", "x", "C", "D", "y", "E", "Go Legendary"]);
  });

  it("shows outfits alone when every look was used", () => {
    render(<FreeTasteRow taste={{ looks: [], outfits: ["x", "y"].map(outfit) }} />);
    expect(shown()).toEqual(["x", "y", "Go Legendary"]);
  });

  it("offers a look without a picture by its name, and names the one pressed", () => {
    render(<FreeTasteRow taste={{ looks: [look("Plain", null)], outfits: [outfit("x")] }} />);
    const plain = screen.getByRole("button", { name: "Plain" });
    expect(plain.querySelector("img")).toBeNull();
    fireEvent.click(plain);
    expect(screen.getByRole("dialog").textContent).toBe("look-ai-image: look Plain");
    fireEvent.click(screen.getByRole("button", { name: "x" }));
    expect(screen.getByRole("dialog").textContent).toBe("outfit-ai-image: outfit x");
    fireEvent.click(screen.getByTestId("overhype-free-taste-legendary"));
    expect(screen.getByRole("dialog").textContent).toBe("look-ai-image: none");
  });
});
