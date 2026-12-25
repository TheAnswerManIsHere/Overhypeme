/** Phase 17, increment 5 (F13): out of credits offers buying them, and Legendary only to a member who is not. */
import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { Router } from "wouter";

const auth = vi.hoisted(() => ({ tier: "registered" as string }));
vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ user: { membershipTier: auth.tier } }) }));

import { OutOfCreditsOffer } from "./OutOfCreditsOffer";

describe("OutOfCreditsOffer", () => {
  beforeEach(() => { auth.tier = "registered"; });

  it("a free member: named for the Overhype, with Buy credits and Go Legendary", () => {
    render(<Router><OutOfCreditsOffer /></Router>);
    expect(screen.getByTestId("out-of-credits-offer").textContent).toMatch(/this AI Image/);
    expect(screen.getByTestId("ai-picture-buy-credits").getAttribute("href")).toBe("/pricing?from=%2F#credits");
    expect(screen.getByTestId("out-of-credits-legendary").getAttribute("href")).toBe("/pricing?from=%2F");
  });

  it("a Legendary member: Buy credits only", () => {
    auth.tier = "legendary";
    render(<Router><OutOfCreditsOffer /></Router>);
    expect(screen.getByTestId("ai-picture-buy-credits")).toBeTruthy();
    expect(screen.queryByTestId("out-of-credits-legendary")).toBeNull();
  });
});
