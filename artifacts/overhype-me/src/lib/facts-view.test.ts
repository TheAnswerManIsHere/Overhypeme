/**
 * The Facts page's filter as part of its address (plan PLAN_SEARCH_AND_FILTER.md
 * §5): read and written by one pair of functions, keeping every other
 * parameter, so every link to a filtered Facts list says the same thing.
 */
import { describe, it, expect } from "vitest";
import { factsTagsHref, readFactsFilter, tagHref, tagsOnlySearch, withFactsFilter } from "./facts-view";

describe("the Facts filter in the address", () => {
  it("round-trips a filter", () => {
    for (const f of [{ tags: [], q: "" }, { tags: [], q: "moon lifts" }, { tags: ["ninja", "kicks"], q: "110% effort" }]) {
      expect(readFactsFilter(withFactsFilter("", f).slice(1))).toEqual(f);
    }
  });

  it("keeps a share link's other parameters, and drops an empty filter", () => {
    const qs = withFactsFilter("displayName=Ana&pronouns=she%2Fher&q=old", { tags: ["ninja"], q: "" });
    const p = new URLSearchParams(qs.slice(1));
    expect(p.get("displayName")).toBe("Ana");
    expect(p.get("pronouns")).toBe("she/her");
    expect(p.get("tags")).toBe("ninja");
    expect(p.has("q")).toBe(false);
    expect(withFactsFilter("", { tags: [], q: "   " })).toBe("");
  });

  it("normalises tags as the catalogue stores them, and keeps every one picked (#1585)", () => {
    expect(readFactsFilter("tags=%23Ninja,ninja,KICKS!").tags).toEqual(["ninja", "kicks"]);
    expect(readFactsFilter(`tags=${Array.from({ length: 12 }, (_, i) => `t${i}`).join(",")}`).tags).toHaveLength(12);
  });

  it("links a tag to the Facts page filtered to it", () => {
    expect(tagHref("Ninja")).toBe("/?tags=ninja");
    expect(factsTagsHref(["ninja", "kicks"])).toBe("/?tags=ninja%2Ckicks");
  });

  it("reads an old search for tags as the tags, and a search for words as none", () => {
    expect(tagsOnlySearch("#ninja")).toEqual(["ninja"]);
    expect(tagsOnlySearch("#ninja #kicks")).toEqual(["ninja", "kicks"]);
    expect(tagsOnlySearch("#ninja moon")).toBeNull();
    expect(tagsOnlySearch("moon")).toBeNull();
    expect(tagsOnlySearch("  ")).toBeNull();
  });
});
