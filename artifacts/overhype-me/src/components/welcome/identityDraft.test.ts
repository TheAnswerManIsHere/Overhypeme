import { describe, expect, it } from "vitest";
import { FALLBACK_NAME as renderFallbackName, isSharedItemPath, isWelcomePath, suppliedIdentity, welcomeScreenState } from "@/lib/identity";
import { pronounsReady } from "@/lib/pronouns";
import { resolveDraft, suggestPronouns } from "./identityDraft";

describe("who meets the welcome screen (Issue #1731)", () => {
  const base = { auth: "signedOut" as const, hasName: false, dismissed: false, location: "/" };
  it.each(["/", "/hot", "/goat", "/fresh", "/discover", "/goat/", "/discover?q=x"])("shows a nameless signed-out visitor on %s", (location) =>
    expect(welcomeScreenState({ ...base, location })).toBe("show"),
  );
  it.each(["/facts/7", "/o/abc", "/library", "/search", "/hot/x", "/pricing"])("never shows on %s", (location) =>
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
  it("leaves the shared-arrival marker to Overhypes and AI Images", () => {
    expect(isSharedItemPath("/o/abc")).toBe(true);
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

describe("the draft: the visitor's own answer, then what is supplied, then what the name suggests", () => {
  const none = { name: null, pronouns: null };
  it.each([
    // supplied, touched, shown
    [none, none, { name: "", pronouns: "he/him" }],
    [none, { name: "Amanda", pronouns: null }, { name: "Amanda", pronouns: "she/her" }],
    [none, { name: "Amanda", pronouns: "they/them" }, { name: "Amanda", pronouns: "they/them" }],
    // Supplied pronouns count as chosen with or without a name.
    [{ name: null, pronouns: "they/them" }, { name: "Andrew", pronouns: null }, { name: "Andrew", pronouns: "they/them" }],
    [{ name: null, pronouns: "they/them" }, { name: "Andrew", pronouns: "she/her" }, { name: "Andrew", pronouns: "she/her" }],
    // A name another tab saves fills only an untouched box, and suggests only when nothing was picked.
    [{ name: "Amanda", pronouns: null }, none, { name: "Amanda", pronouns: "she/her" }],
    [{ name: "Amanda", pronouns: null }, { name: null, pronouns: "they/them" }, { name: "Amanda", pronouns: "they/them" }],
    [{ name: "Alex", pronouns: null }, { name: "Andr", pronouns: null }, { name: "Andr", pronouns: "he/him" }],
    // A box the visitor emptied stays empty.
    [{ name: "Alex", pronouns: "they/them" }, { name: "", pronouns: null }, { name: "", pronouns: "they/them" }],
  ])("supplied %j, touched %j, shows %j", (supplied, touched, shown) => {
    expect(resolveDraft(supplied, touched)).toEqual(shown);
  });

  it("takes each half from the account first, and never the browser's rendering fallback", () => {
    const browser = { name: "David", pronouns: "he/him", pronounsSupplied: true };
    expect(suppliedIdentity({ displayName: null, pronouns: "she/her" }, browser)).toEqual({ name: "David", pronouns: "she/her" });
    expect(suppliedIdentity({ displayName: "Raena", pronouns: null }, browser)).toEqual({ name: "Raena", pronouns: "he/him" });
    expect(suppliedIdentity(null, { name: "", pronouns: "he/him", pronounsSupplied: false })).toEqual({ name: null, pronouns: null });
  });
});
