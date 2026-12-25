/**
 * Phase 17, increment 5: a limit Legendary raises shows an offer with a button whose words match the limit;
 * a limit Legendary does not raise (a Legendary member's own) shows none.
 */
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { LimitOffer, limitOfferFor } from "./LimitOffer";
import { failureOf } from "@/lib/failure-copy";

const overhypeCap = (limit: number) => failureOf(429, { error: "daily_cap_reached", code: "daily_cap_reached", limit });
const uploadCap = (limit: number) => failureOf(429, { code: "upload_limit_reached", limit });

describe("limitOfferFor", () => {
  it("offers Legendary for a free member's Overhype limit and photo limit", () => {
    expect(limitOfferFor(overhypeCap(30))?.context).toBe("overhype-limit");
    expect(limitOfferFor(uploadCap(20))?.context).toBe("upload-limit");
  });

  it("offers nothing at Legendary's own limit", () => {
    expect(limitOfferFor(overhypeCap(200))).toBeNull();
    expect(limitOfferFor(uploadCap(200))).toBeNull();
  });

  it("offers nothing for another refusal, a limit with no number, or no failure", () => {
    expect(limitOfferFor(failureOf(429, { code: "RATE_LIMITED" }))).toBeNull();
    expect(limitOfferFor(failureOf(429, { code: "daily_cap_reached" }))).toBeNull();
    expect(limitOfferFor(null)).toBeNull();
  });
});

describe("LimitOffer", () => {
  it.each([
    [overhypeCap(30), /save up to 200 Overhypes a day/i, /save more Overhypes today/i],
    [uploadCap(20), /upload up to 200 photos a day/i, /upload more photos today/i],
  ])("names the limit and its button opens the matching offer", (failure, line, headline) => {
    render(<LimitOffer failure={failure} />);
    expect(screen.getByText(line)).toBeTruthy();
    fireEvent.click(screen.getByTestId("limit-offer-cta"));
    expect(screen.getByRole("heading").textContent).toMatch(headline);
  });

  it("renders nothing for a Legendary member's limit", () => {
    const { container } = render(<LimitOffer failure={overhypeCap(200)} />);
    expect(container.textContent).toBe("");
  });
});
