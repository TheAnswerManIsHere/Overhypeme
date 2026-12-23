/**
 * The Facts page's tab addresses (Issue #1616): the router's tab route
 * answers exactly these, so a tab added here and not to the route (or the
 * reverse) fails here rather than as a silent not-found page.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { FACT_TAB_PATHS, isFactsPagePath } from "./factTabs";

const APP = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "..", "App.tsx"), "utf8");

describe("the Facts page's tab addresses", () => {
  it("are exactly what the router's tab route answers", () => {
    const literal = /<Route path=\{(\/\^\\\/\(\?:[a-z|]+\)\\\/\?\$\/)\} component=\{FactsRoute\} \/>/.exec(APP)?.[1];
    expect(literal, "App.tsx routes the tabs to the Facts page with one pattern").toBeTruthy();
    const route = new RegExp(literal!.slice(1, -1));
    for (const path of Object.values(FACT_TAB_PATHS)) expect(route.test(path), path).toBe(true);
    const named = /\(\?:([a-z|]+)\)/.exec(literal!)![1]!.split("|").map((t) => `/${t}`);
    expect(named.sort()).toEqual(Object.values(FACT_TAB_PATHS).sort());
  });

  it("isFactsPagePath knows the bare address and each tab, nothing else", () => {
    for (const path of ["/", ...Object.values(FACT_TAB_PATHS)]) expect(isFactsPagePath(path)).toBe(true);
    for (const path of ["/top-facts", "/library", "/hotter", "/facts/1"]) expect(isFactsPagePath(path)).toBe(false);
  });
});
