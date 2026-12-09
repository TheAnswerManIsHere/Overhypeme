import { describe, expect, it } from "vitest";
import { FALLBACK_NAME as renderFallbackName, isSharedItemPath, isWelcomePath, welcomeScreenState } from "@/lib/identity";
import { pronounsReady, suggestPronouns } from "./welcomeIdentity";

describe("who meets the welcome screen (Issue #1731)", () => {
  const base = { auth: "signedOut" as const, hasName: false, dismissed: false, location: "/" };
  it.each(["/", "/hot", "/goat", "/fresh", "/discover", "/goat/", "/discover?q=x"])("shows a nameless signed-out visitor on %s", (location) =>
    expect(welcomeScreenState({ ...base, location })).toBe("show"),
  );
  it.each(["/facts/7", "/m/abc", "/library", "/search", "/hot/x", "/pricing"])("never shows on %s", (location) =>
    expect(welcomeScreenState({ ...base, location })).toBe("hide"),
  );
  it("never shows to a signed-in member, a visitor with a name, or after a skip", () => {
    expect(welcomeScreenState({ ...base, auth: "signedIn" })).toBe("hide");
    expect(welcomeScreenState({ ...base, hasName: true })).toBe("hide");
    expect(welcomeScreenState({ ...base, dismissed: true })).toBe("hide");
  });
  it("waits while sign-in is unknown, so a member never sees it flash", () => {
    expect(welcomeScreenState({ ...base, auth: "loading" })).toBe("wait");
    expect(welcomeScreenState({ ...base, auth: "loading", hasName: true })).toBe("hide");
  });
  it("leaves the shared-arrival marker to memes and Overhypes", () => {
    expect(isSharedItemPath("/m/abc")).toBe(true);
    expect(isSharedItemPath("/facts/7")).toBe(false);
    expect(isWelcomePath("/facts")).toBe(false);
  });
  it("renders a nameless visitor as Your Name", () => {
    expect(renderFallbackName).toBe("Your Name");
  });
});

describe("the welcome screen's pronouns (David, 2026-12-08)", () => {
  it("picks from a recognised name and falls back to he/him", () => {
    expect(suggestPronouns("Amanda Jones")).toBe("she/her");
    expect(suggestPronouns("Andrew")).toBe("he/him");
    expect(suggestPronouns("Zxqv Blorp")).toBe("he/him");
    expect(suggestPronouns("")).toBe("he/him");
  });
  it("saves a preset at once and a custom set only when complete", () => {
    expect(pronounsReady("they/them")).toBe(true);
    expect(pronounsReady("")).toBe(false);
  });
});
