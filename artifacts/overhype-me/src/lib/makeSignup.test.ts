import { describe, expect, it } from "vitest";
import { makeIntentOf, signupReasonFor } from "./makeSignup";

describe("why Create account is open (Issue #1731, version 3)", () => {
  it("knows an Overhype builder from an AI Image page", () => {
    expect(makeIntentOf("/facts/7/overhype")).toBe("overhype");
    expect(makeIntentOf("/facts/7/ai-image?gag=2")).toBe("ai-image");
    expect(makeIntentOf("/facts/7/picture")).toBe("ai-image");
    expect(makeIntentOf("/facts/7")).toBeNull();
    expect(makeIntentOf("/o/abc")).toBeNull();
    expect(makeIntentOf(null)).toBeNull();
  });
  it("says what the account is for", () => {
    expect(signupReasonFor("/facts/7/ai-image", "signup")).toBe("To create an Overhype, you'll need to create an account first.");
    expect(signupReasonFor("/facts/7/overhype", "signup")).toBe("To make your own Overhype, you'll need to create an account first.");
    expect(signupReasonFor("/profile", "signup")).toBeNull();
    expect(signupReasonFor("/facts/7/overhype", "login")).toBe("Sign in to make your own Overhype.");
  });
});
