/**
 * Admin Help as a page (the generated Manual itself is helpContent.test.ts):
 * the chapter list, moving between chapters without a page load, the section
 * each link and search result asks for, what a result says, and an address
 * that names no chapter. Where a landing puts the reader is layout, so that
 * stays in e2e/adminHelp.spec.ts. Moved here by the test proof (Issue #1971).
 *
 * A link the page leaves to the browser goes nowhere in jsdom, so an address
 * that moved shows the page handled the click itself.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

vi.mock("@/components/admin/AdminLayout", () => ({
  AdminLayout: ({ children, title }: { children: React.ReactNode; title: string }) => <main><h1>{title}</h1>{children}</main>,
}));

import { HELP_CHAPTERS, findHelpDoc } from "@/generated/help/manifest";
import AdminHelp from "./help";

let landed: string[];
beforeEach(() => {
  landed = [];
  Element.prototype.scrollIntoView = vi.fn(function (this: Element) { landed.push(this.id); });
});
afterEach(() => { cleanup(); window.history.replaceState(null, "", "/"); });

const LOAD = { timeout: 10_000 };
function open(address: string) {
  window.history.replaceState(null, "", address);
  render(<AdminHelp />);
}
/** The chapter list is drawn twice, for a wide and a narrow screen; the first is the wide one. */
const chapters = () => within(screen.getAllByRole("navigation", { name: "Manual chapters" })[0]!);
const body = () => document.querySelector("article")!;
const address = () => window.location.pathname + window.location.hash;

describe("Admin Help", () => {
  it("lists every chapter, and opens one in place at its own address, from its top", async () => {
    open("/admin/help");
    await waitFor(() => expect(body().querySelector("table")).not.toBeNull(), LOAD);
    expect(body().querySelector("h1")!.textContent).toMatch(/The Overhype\.me Manual/);
    const links = chapters().getAllByRole("link").slice(1); // the first is the Manual's front page
    expect(links.map((a) => a.getAttribute("href"))).toEqual(HELP_CHAPTERS.map((c) => `/admin/help/${c.slug}`));
    expect(links.map((a) => a.textContent)).toEqual(HELP_CHAPTERS.map((c) => `${c.number}${c.title}`));
    fireEvent.click(links[2]!);
    expect(address()).toBe(`/admin/help/${HELP_CHAPTERS[2]!.slug}`);
    await waitFor(() => expect(body().querySelector("h1")?.textContent).toContain(HELP_CHAPTERS[2]!.title), LOAD);
  });

  it("a link in a chapter to another chapter's section opens it there, and a link out opens a new tab", async () => {
    open("/admin/help/5-visual-pipeline");
    const find = () => body().querySelector<HTMLAnchorElement>('a[data-help-internal*="#"]:not([data-help-internal^="/admin/help/5-visual-pipeline"])');
    await waitFor(() => expect(find()).not.toBeNull(), LOAD);
    const target = find()!.dataset["helpInternal"]!;
    fireEvent.click(find()!);
    expect(address()).toBe(target);
    await waitFor(() => expect(landed).toContain(target.split("#")[1]), LOAD);
    for (const a of body().querySelectorAll('a[href^="https://github.com/"]')) expect(a.getAttribute("target")).toBe("_blank");
    expect(within(body()).getByText(/Edit this chapter on GitHub/).getAttribute("target")).toBe("_blank");
  });

  it("each search result names its section and its chapter and opens there, a second one in the same chapter too", async () => {
    open("/admin/help/3-moderation");
    fireEvent.change(screen.getByTestId("help-search-input"), { target: { value: "moderation" } });
    const results = screen.getByTestId("help-search-results");
    const rows = await waitFor(() => {
      const found = within(results).getAllByRole("link");
      return found;
    }, LOAD);
    for (const row of rows) {
      const [path, fragment] = row.getAttribute("href")!.split("#");
      const [section, chapter] = [...row.querySelectorAll("span")].map((s) => s.textContent);
      expect(fragment, row.textContent!).toBeTruthy();
      expect(section, row.textContent!).toBeTruthy();
      expect(chapter).toBe(findHelpDoc(path!.split("/").pop()!)!.title);
      expect(row.textContent!.toLowerCase()).toContain("moderation");
    }
    const own = rows.filter((r) => r.getAttribute("href")!.startsWith("/admin/help/3-moderation#")).slice(0, 2);
    expect(own).toHaveLength(2);
    for (const row of own) {
      fireEvent.click(row);
      expect(address()).toBe(row.getAttribute("href"));
      await waitFor(() => expect(landed.at(-1)).toBe(row.getAttribute("href")!.split("#")[1]), LOAD);
    }
    const elsewhere = rows.find((r) => !r.getAttribute("href")!.startsWith("/admin/help/3-moderation#"))!;
    fireEvent.click(elsewhere);
    expect(address()).toBe(elsewhere.getAttribute("href"));

    fireEvent.change(screen.getByTestId("help-search-input"), { target: { value: "Chapter quality bar" } });
    expect(results.textContent).toBe("No matches for “Chapter quality bar”.");
  });

  it("an address that names no chapter says so inside the console, with a way back", async () => {
    open("/admin/help/99-no-such-chapter");
    const panel = screen.getByTestId("help-not-found");
    expect(panel.textContent).toContain("No such chapter");
    expect(screen.getByRole("heading", { level: 1, name: "Help" })).toBeTruthy();
    fireEvent.click(within(panel).getByRole("link", { name: /Back to the manual/ }));
    expect(address()).toBe("/admin/help");
    await waitFor(() => expect(body().querySelector("h1")?.textContent).toMatch(/The Overhype\.me Manual/), LOAD);
  });
});
