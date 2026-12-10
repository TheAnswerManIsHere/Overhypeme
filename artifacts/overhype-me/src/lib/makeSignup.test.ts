import { describe, expect, it } from "vitest";
import { makeIntentOf, signupReasonFor } from "./makeSignup";

describe("why Create account is open (Issue #1731, version 3)", () => {
  it("knows a meme builder from an Overhype page", () => {
    expect(makeIntentOf("/facts/7/meme")).toBe("meme");
    expect(makeIntentOf("/facts/7/overhype?gag=2")).toBe("overhype");
    expect(makeIntentOf("/facts/7/picture")).toBe("overhype");
    expect(makeIntentOf("/facts/7")).toBeNull();
    expect(makeIntentOf("/m/abc")).toBeNull();
    expect(makeIntentOf(null)).toBeNull();
  });
  it("says what the account is for", () => {
    expect(signupReasonFor("/facts/7/overhype", "signup")).toBe("To create an Overhype, you'll need to create an account first.");
    expect(signupReasonFor("/facts/7/meme", "signup")).toBe("To make your own meme, you'll need to create an account first.");
    expect(signupReasonFor("/profile", "signup")).toBeNull();
    expect(signupReasonFor("/facts/7/meme", "login")).toBe("Sign in to make your own meme.");
  });
});
