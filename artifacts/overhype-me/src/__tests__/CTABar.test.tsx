import { describe, it, expect, vi } from "vitest";
import { render, fireEvent, screen } from "@testing-library/react";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import {
  CTABarAnonOther,
  CTABarLegendaryOther,
  CTABarOwn,
  CTABarRegisteredOther,
} from "@/pages/memePage/cta/CTABar";

function renderWithRouter(ui: React.ReactElement) {
  const { hook } = memoryLocation({ path: "/m/abc" });
  return render(<Router hook={hook}>{ui}</Router>);
}

// The loop's one button (launch Phase 6, increment 3; Q4: 1): a signed-out
// visitor's card is "Make your own" with the sign-up promise beneath, and no
// name form.
describe("CTABarAnonOther", () => {
  it("is the loop button with the browse button and tier ladder, and no name form", () => {
    renderWithRouter(<CTABarAnonOther makeHref="/login?from=%2Ffacts%2F42%2Fmeme" />);

    const make = screen.getByTestId("make-your-own");
    expect(make.textContent).toMatch(/make your own/i);
    expect(make.textContent).toMatch(/about you or a friend/i);
    expect(make.getAttribute("href")).toBe("/login?from=%2Ffacts%2F42%2Fmeme");
    expect(screen.getByText(/free to sign up/i)).toBeTruthy();
    expect(screen.getByTestId("browse-more-facts")).toBeTruthy();
    expect(screen.getByTestId("tier-ladder-signup")).toBeTruthy();
    expect(screen.getByTestId("tier-ladder-legendary")).toBeTruthy();
    expect(screen.queryByText(/see it with your name/i)).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("combobox")).toBeNull();
    // No own/legendary CTAs
    expect(screen.queryByTestId("turn-up-to-11")).toBeNull();
  });
});

describe("CTABarOwn", () => {
  it("offers download and custom share only: no merch (removal 4), no PuLID turn-up and no upsell (removal 3)", () => {
    const onDownload = vi.fn();
    const onCustomShare = vi.fn();
    renderWithRouter(
      <CTABarOwn
        onDownload={onDownload}
        onCustomShare={onCustomShare}
      />,
    );
    fireEvent.click(screen.getByTestId("own-download"));
    fireEvent.click(screen.getByTestId("own-custom-share"));
    expect(onDownload).toHaveBeenCalledOnce();
    expect(onCustomShare).toHaveBeenCalledOnce();
    expect(screen.queryByTestId("merch-wear")).toBeNull();
    expect(screen.queryByText(/wear this meme/i)).toBeNull();
    expect(screen.queryByTestId("turn-up-to-11")).toBeNull();
    expect(screen.queryByTestId("legendary-upsell")).toBeNull();
    expect(screen.queryByTestId("make-your-own")).toBeNull();
  });
});

describe.each([
  ["CTABarRegisteredOther", CTABarRegisteredOther],
  ["CTABarLegendaryOther", CTABarLegendaryOther],
] as const)("%s", (_name, Bar) => {
  it("primary is the loop button to its destination; secondary is browse; no upsell (removal 3)", () => {
    renderWithRouter(<Bar makeHref="/facts/42/meme" />);
    const make = screen.getByTestId("make-your-own");
    expect(make.getAttribute("href")).toBe("/facts/42/meme");
    expect(make.textContent).toMatch(/make your own/i);
    expect(screen.getByTestId("browse-more-facts")).toBeTruthy();
    expect(screen.queryByTestId("legendary-upsell")).toBeNull();
  });

  it("waits, going nowhere, until the fact is loaded", () => {
    renderWithRouter(<Bar makeHref={null} />);
    const cta = screen.getByTestId("make-your-own") as HTMLButtonElement;
    expect(cta.disabled).toBe(true);
    expect(cta.textContent).toMatch(/loading/i);
  });
});
