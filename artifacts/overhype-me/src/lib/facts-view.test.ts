/**
 * The Facts page's view as an address (plan PLAN_SEARCH_AND_FILTER.md §5):
 * read and written by one pair of functions, so every link to a filtered
 * Facts list says the same thing.
 */
import { describe, it, expect } from "vitest";
import { factsViewHref, readFactsView, tagHref, tagsOnlySearch } from "./facts-view";

describe("the Facts view address", () => {
  it("round-trips a view", () => {
    for (const v of [
      { trending: false, tags: [], q: "" },
      { trending: true, tags: [], q: "moon lifts" },
      { trending: false, tags: ["ninja", "kicks"], q: "110% effort" },
    ]) {
      expect(readFactsView(factsViewHref(v).replace(/^\/\??/, ""))).toEqual(v);
    }
  });

  it("writes the plain feed as /", () => {
    expect(factsViewHref({})).toBe("/");
    expect(factsViewHref({ q: "   " })).toBe("/");
  });

  it("normalises tags as the catalogue stores them, and keeps at most ten", () => {
    expect(readFactsView("tags=%23Ninja,ninja,KICKS!").tags).toEqual(["ninja", "kicks"]);
    expect(readFactsView(`tags=${Array.from({ length: 12 }, (_, i) => `t${i}`).join(",")}`).tags).toHaveLength(10);
  });

  it("links a tag to the Facts list filtered to it", () => {
    expect(tagHref("Ninja")).toBe("/?tags=ninja");
  });

  it("reads an old search for tags as the tags, and a search for words as none", () => {
    expect(tagsOnlySearch("#ninja")).toEqual(["ninja"]);
    expect(tagsOnlySearch("#ninja #kicks")).toEqual(["ninja", "kicks"]);
    expect(tagsOnlySearch("#ninja moon")).toBeNull();
    expect(tagsOnlySearch("moon")).toBeNull();
    expect(tagsOnlySearch("  ")).toBeNull();
  });
});
