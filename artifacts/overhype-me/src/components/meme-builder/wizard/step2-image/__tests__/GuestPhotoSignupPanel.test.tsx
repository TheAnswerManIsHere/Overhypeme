// The sign-up gate a guest meets where their photo would go names what is made
// there: a meme in the builder, an Overhype on the Overhype page (Issue #2002).
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { GuestPhotoSignupPanel } from "../GuestPhotoSignupPanel";

describe("GuestPhotoSignupPanel", () => {
  it("names a meme by default, for the meme builder", () => {
    render(<GuestPhotoSignupPanel />);
    expect(screen.getByText("Sign up or sign in to make a meme with your photo")).toBeTruthy();
  });

  it("names an Overhype on the Overhype page", () => {
    render(<GuestPhotoSignupPanel making="overhype" />);
    expect(screen.getByText("Sign up or sign in to make an Overhype with your photo")).toBeTruthy();
  });
});
