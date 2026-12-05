/**
 * The top navigation (David, 2026-12-02; Issue #1616): Facts, Library, then
 * Activity, which moved here from the Library's tab row; Top Facts became the
 * Facts page's G.O.A.T tab. Both renderings — the tablet+ row and the mobile
 * bottom bar — carry the same three links.
 */
import { describe, it, expect } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { PrimaryNav } from "./PrimaryNav";

function renderAt(path: string) {
  const { container } = render(<Router hook={memoryLocation({ path }).hook}><PrimaryNav /></Router>);
  return container;
}

describe("the top navigation", () => {
  it("lists Activity right after Library, in both the row and the bottom bar", () => {
    renderAt("/");
    const labels = screen.getAllByRole("link").map((a) => a.textContent?.trim());
    expect(labels).toEqual([
      "Facts", "Library", "Activity",
      "Facts", "Library", "Activity",
    ]);
    const bar = screen.getByRole("navigation");
    expect(within(bar).getByRole("link", { name: "Activity" }).getAttribute("href")).toBe("/activity");
  });

  it("marks Activity active on /activity and Library not", () => {
    renderAt("/activity");
    const bar = screen.getByRole("navigation");
    const activity = within(bar).getByRole("link", { name: "Activity" });
    const library = within(bar).getByRole("link", { name: "Library" });
    expect(activity.querySelector("span.bg-primary")).not.toBeNull();
    expect(library.querySelector("span.bg-primary")).toBeNull();
  });

  it.each(["/", "/hot", "/goat", "/fresh", "/discover"])("marks Facts active on %s", (path) => {
    renderAt(path);
    const facts = within(screen.getByRole("navigation")).getByRole("link", { name: "Facts" });
    expect(facts.querySelector("span.bg-primary")).not.toBeNull();
  });
});
