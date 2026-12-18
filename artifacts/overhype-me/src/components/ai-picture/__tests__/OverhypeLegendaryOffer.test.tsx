// #1995: an Overhype's page shows one Legendary offer for its owner's locked
// controls, naming what each does, with one "Go Legendary" — never one per lock.
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { maxItFactorWords } from "@workspace/api-zod";
import { OverhypeLegendaryOffer, legendaryOfferLines } from "../OverhypeLegendaryOffer";

describe("the one Legendary offer on an Overhype's page", () => {
  it("names both locked features, says what Max it is, and has one Go Legendary", () => {
    render(<OverhypeLegendaryOffer maxIt redo />);
    const offer = screen.getByTestId("overhype-legendary-offer");
    expect(offer.textContent).toContain("Max it and Return come with Legendary.");
    expect(offer.textContent).toContain(`a sharper version of this picture, ${maxItFactorWords()} as wide and tall, for its full-screen view and download`);
    expect(offer.textContent).toContain("one Overhype each membership month");
    expect(screen.getAllByText("Go Legendary")).toHaveLength(1);
  });

  it("explains Private the same way; the help tips sit beside the buttons, not in the box (UAT of PR #1980)", () => {
    render(<OverhypeLegendaryOffer private maxIt redo />);
    const offer = screen.getByTestId("overhype-legendary-offer");
    expect(offer.textContent).toContain("Private, Max it and Return come with Legendary.");
    expect(offer.textContent).toContain("Private keeps this Overhype to you alone");
    expect(screen.queryAllByTestId("help-tip")).toHaveLength(0);
    expect(screen.getAllByText("Go Legendary")).toHaveLength(1);
  });

  it("names only what is locked", () => {
    expect(legendaryOfferLines({ maxIt: true, redo: false })[0]).toBe("Max it comes with Legendary.");
    expect(legendaryOfferLines({ maxIt: false, redo: true })).toHaveLength(2);
    expect(legendaryOfferLines({ maxIt: false, redo: true })[0]).toBe("Return comes with Legendary.");
    expect(legendaryOfferLines({ private: true, maxIt: false, redo: false })[0]).toBe("Private comes with Legendary.");
  });

  it("shows nothing when nothing is locked", () => {
    const { container } = render(<OverhypeLegendaryOffer maxIt={false} redo={false} />);
    expect(container.textContent).toBe("");
  });
});
