/**
 * @purpose Proves the item pages' one decision (plan docs/plans/PLAN_ITEM_PAGES.md) over its whole input space: the approved matrix, exactly one primary, no maker's controls for anyone but the maker, and no Share for a non-maker on a non-public item.
 * @subsystem public-site
 */
import { describe, it, expect } from "vitest";
import { itemActions, makeYourOwnKind, memeKind, type ItemKind, type ItemViewer } from "./itemActions";

const KINDS: ItemKind[] = ["overhype", "meme-on-photo", "meme-on-overhype"];
const VIEWERS: ItemViewer[] = ["maker", "signed-in", "signed-out"];

describe("itemActions — the approved matrix", () => {
  it.each([
    ["meme-on-photo", "overhype-it"],
    ["meme-on-overhype", null],
  ] as const)("its maker shares a public %s, with %s as the next step", (kind, next) => {
    expect(itemActions({ kind, viewer: "maker", isPublic: true })).toEqual({ primary: "share", nextStep: next, makerExtras: true, visibilitySwitch: true, signUpLine: false, report: false });
  });

  it.each(["meme-on-photo", "meme-on-overhype"] as const)("its maker is asked to make a private %s public to share it", (kind) => {
    expect(itemActions({ kind, viewer: "maker", isPublic: false }).primary).toBe("make-public");
  });

  it.each([[true, "share"], [false, "make-public"]] as const)("an AI Image's maker turns it into an Overhype first (public %s), with %s under it (PLAN_ONE_BUILDER.md, PI-9)", (isPublic, next) => {
    expect(itemActions({ kind: "overhype", viewer: "maker", isPublic })).toEqual({ primary: "turn-into-overhype", nextStep: next, makerExtras: true, visibilitySwitch: true, signUpLine: false, report: false });
  });

  it.each(KINDS)("anyone else makes their own from a public %s, then shares", (kind) => {
    expect(itemActions({ kind, viewer: "signed-in", isPublic: true })).toEqual({ primary: "make-your-own", nextStep: "share", makerExtras: false, visibilitySwitch: false, signUpLine: false, report: true });
    expect(itemActions({ kind, viewer: "signed-out", isPublic: true })).toEqual({ primary: "make-your-own", nextStep: "share", makerExtras: false, visibilitySwitch: false, signUpLine: true, report: true });
  });
});

describe("itemActions — an Overhype whose fact is off the site (Phase 17 plan 1, Amendment 1)", () => {
  it.each([true, false])("its maker gets a notice, Download and Delete, and nothing that shows it to anyone else (stored public %s)", (isPublic) => {
    expect(itemActions({ kind: "overhype", viewer: "maker", isPublic, retained: true }))
      .toEqual({ primary: "retained", nextStep: null, makerExtras: true, visibilitySwitch: false, signUpLine: false, report: false });
  });
});

describe("itemActions — invariants over every input", () => {
  const all = KINDS.flatMap((kind) => VIEWERS.flatMap((viewer) => [true, false].map((isPublic) => ({ kind, viewer, isPublic }))));

  it.each(all)("$kind / $viewer / public $isPublic", ({ kind, viewer, isPublic }) => {
    const a = itemActions({ kind, viewer, isPublic });
    expect(a.primary).toBeTruthy();
    expect(a.nextStep).not.toBe(a.primary);
    if (viewer !== "maker") {
      expect(a.makerExtras).toBe(false);
      expect(a.primary).toBe("make-your-own");
      if (!isPublic) expect(a.nextStep).toBeNull();
    }
    if (viewer === "maker") expect(a.signUpLine).toBe(false);
  });
});

describe("what the item is", () => {
  it("a meme built on an Overhype is told by its stored recipe; anything else, or none, is a meme on a photo", () => {
    expect(memeKind({ type: "ai_picture" })).toBe("meme-on-overhype");
    expect(memeKind({ type: "upload" })).toBe("meme-on-photo");
    expect(memeKind({ type: "identity" })).toBe("meme-on-photo");
    expect(memeKind(null)).toBe("meme-on-photo");
  });

  it("Make your own on a meme built on an Overhype leads to the Overhype page (Q4: 1)", () => {
    expect(makeYourOwnKind("meme-on-photo")).toBe("meme");
    expect(makeYourOwnKind("meme-on-overhype")).toBe("overhype");
    expect(makeYourOwnKind("overhype")).toBe("overhype");
  });
});
