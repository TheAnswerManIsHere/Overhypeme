import { describe, expect, it } from "vitest";
import { MEMBER_HELP_PAGES } from "@/generated/memberHelp/manifest";
import { MOVED_HELP_PAGES, MOVED_HELP_SECTIONS, currentHelpAddress } from "./memberHelpMoved";

describe("help addresses renamed with the currency (Phase 17 plan 2, increment 1, A2)", () => {
  it("an old page and an old passage open the current ones", () => {
    expect(currentHelpAddress("credits-and-membership", "what-are-credits")).toEqual({ page: "hypium-and-membership", section: "what-is-hypium" });
    expect(currentHelpAddress("credits-and-membership", "")).toEqual({ page: "hypium-and-membership", section: "" });
    expect(currentHelpAddress("overhypes", "do-i-get-my-credit-back-if-my-overhype-is-removed"))
      .toEqual({ page: "overhypes", section: "do-i-get-my-hypium-back-if-my-overhype-is-removed" });
  });

  it("an address that did not move is returned as it is", () => {
    expect(currentHelpAddress("overhypes", "who-can-see-my-overhype")).toEqual({ page: "overhypes", section: "who-can-see-my-overhype" });
    expect(currentHelpAddress("signing-in", "")).toEqual({ page: "signing-in", section: "" });
  });

  it("every target exists, and no old page is still a page", () => {
    const pages = new Map(MEMBER_HELP_PAGES.map((p) => [p.slug, p]));
    for (const [old, to] of Object.entries(MOVED_HELP_PAGES)) {
      expect(pages.has(old)).toBe(false);
      expect(pages.has(to)).toBe(true);
    }
    for (const [page, sections] of Object.entries(MOVED_HELP_SECTIONS)) {
      const ids = (pages.get(page)?.sections ?? []).map((s) => s.id);
      for (const [old, to] of Object.entries(sections)) {
        expect(ids).not.toContain(old);
        expect(ids).toContain(to);
      }
    }
  });
});
