import { describe, expect, it } from "vitest";
import { makeYourOwnDestination, makeYourOwnHref } from "./loop-journey";

describe("makeYourOwnDestination (Q3: 3)", () => {
  it("leads from a meme to the meme builder on its fact", () => {
    expect(makeYourOwnDestination("meme", 42)).toBe("/facts/42/meme");
  });
  it("leads from an Overhype to its fact's Overhype page", () => {
    expect(makeYourOwnDestination("overhype", "42")).toBe("/facts/42/overhype");
  });
});

describe("makeYourOwnHref", () => {
  it("goes straight to the destination when signed in", () => {
    expect(makeYourOwnHref("meme", 7, true)).toBe("/facts/7/meme");
    expect(makeYourOwnHref("overhype", 7, true)).toBe("/facts/7/overhype");
  });
  it("goes to sign-up, opened on Create account (Issue #1541), with the destination, not the shared page, as the return-to when signed out", () => {
    expect(makeYourOwnHref("meme", 7, false)).toBe(`/signup?from=${encodeURIComponent("/facts/7/meme")}`);
    expect(makeYourOwnHref("overhype", 7, false)).toBe(`/signup?from=${encodeURIComponent("/facts/7/overhype")}`);
  });
});
