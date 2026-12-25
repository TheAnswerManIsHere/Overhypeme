/**
 * @purpose Proves the item pages' one decision (plan docs/plans/PLAN_ITEM_PAGES.md) over its whole input space: the approved matrix, exactly one primary, no maker's controls for anyone but the maker, and no Share for a non-maker on a non-public item.
 * @subsystem public-site
 */
import { describe, it, expect } from "vitest";
import { itemActions, makeYourOwnKind, overhypeKind, type ItemKind, type ItemViewer } from "./itemActions";

const KINDS: ItemKind[] = ["ai_image", "overhype-on-photo", "overhype-on-ai-image"];
const VIEWERS: ItemViewer[] = ["maker", "signed-in", "signed-out"];

describe("itemActions — the approved matrix", () => {
  it.each([
    ["overhype-on-photo", "overhype-it"],
    ["overhype-on-ai-image", null],
  ] as const)("its maker shares a public %s, with %s as the next step", (kind, next) => {
    expect(itemActions({ kind, viewer: "maker", isPublic: true })).toEqual({ primary: "share", nextStep: next, makerExtras: true, visibilitySwitch: true, signUpLine: false, report: false });
  });

  it.each(["overhype-on-photo", "overhype-on-ai-image"] as const)("its maker is asked to make a private %s public to share it", (kind) => {
    expect(itemActions({ kind, viewer: "maker", isPublic: false }).primary).toBe("make-public");
  });

  it.each([[true, "share"], [false, "make-public"]] as const)("an AI Image's maker turns it into an Overhype first (public %s), with %s under it (PLAN_ONE_BUILDER.md, PI-9)", (isPublic, next) => {
    expect(itemActions({ kind: "ai_image", viewer: "maker", isPublic })).toEqual({ primary: "turn-into-overhype", nextStep: next, makerExtras: true, visibilitySwitch: true, signUpLine: false, report: false });
  });

  it.each(KINDS)("anyone else makes their own from a public %s, then shares", (kind) => {
    expect(itemActions({ kind, viewer: "signed-in", isPublic: true })).toEqual({ primary: "make-your-own", nextStep: "share", makerExtras: false, visibilitySwitch: false, signUpLine: false, report: true });
    expect(itemActions({ kind, viewer: "signed-out", isPublic: true })).toEqual({ primary: "make-your-own", nextStep: "share", makerExtras: false, visibilitySwitch: false, signUpLine: true, report: true });
  });
});

describe("itemActions — an AI Image whose fact is off the site (Phase 17 plan 1, Amendment 1)", () => {
  it.each([true, false])("its maker gets a notice, Download and Delete, and nothing that shows it to anyone else (stored public %s)", (isPublic) => {
    expect(itemActions({ kind: "ai_image", viewer: "maker", isPublic, retained: true }))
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
  it("an Overhype built on an AI Image is told by its stored recipe; anything else, or none, is an Overhype on a photo", () => {
    expect(overhypeKind({ type: "ai_picture" })).toBe("overhype-on-ai-image");
    expect(overhypeKind({ type: "upload" })).toBe("overhype-on-photo");
    expect(overhypeKind({ type: "identity" })).toBe("overhype-on-photo");
    expect(overhypeKind(null)).toBe("overhype-on-photo");
  });

  it("Make your own on an Overhype built on an AI Image leads to the AI Image page (Q4: 1)", () => {
    expect(makeYourOwnKind("overhype-on-photo")).toBe("overhype");
    expect(makeYourOwnKind("overhype-on-ai-image")).toBe("ai-image");
    expect(makeYourOwnKind("ai_image")).toBe("ai-image");
  });
});
