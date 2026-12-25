import { describe, expect, it } from "vitest";
import { makeYourOwnHref } from "./loop-journey";

describe("makeYourOwnHref", () => {
  it("goes straight to the page that makes one when signed in, or when that is not known", () => {
    for (const signedIn of [true, null]) {
      expect(makeYourOwnHref("overhype", 7, signedIn)).toBe("/facts/7/overhype");
      expect(makeYourOwnHref("ai-image", 7, signedIn)).toBe("/facts/7/ai-image");
    }
  });
  it("goes to sign-up, opened on Create account (Issue #1541), with the destination, not the shared page, as the return-to when signed out", () => {
    expect(makeYourOwnHref("overhype", 7, false)).toBe(`/signup?from=${encodeURIComponent("/facts/7/overhype")}`);
    expect(makeYourOwnHref("ai-image", 7, false)).toBe(`/signup?from=${encodeURIComponent("/facts/7/ai-image")}`);
  });
});
