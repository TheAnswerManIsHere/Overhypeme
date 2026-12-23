/**
 * @purpose Proves a member help page shows its loading and "help couldn't load" states, renders the page's text (in the panel under a pinned title and search, Issue #1623), shows where the member asked to go (a repeat search pick included, Issue #1507's gap), moves within help on a help link, leaves for the site on a site link, finds sections by search, and ends with "Still stuck? Contact us" opening the contact page with that page's category (launch Phase 13, increment 5).
 * @subsystem public-site
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";

const load = vi.fn();
vi.mock("@/generated/memberHelp/content", () => ({ loadMemberHelpContent: (slug: string) => load(slug) }));
vi.mock("@/generated/memberHelp/manifest", () => ({
  MEMBER_HELP_INDEX_TITLE: "Help",
  MEMBER_HELP_PAGES: [
    { slug: "signing-in", title: "Signing in", supportCategory: "account", sections: [] },
    { slug: "credits-and-membership", title: "Credits and membership", supportCategory: "billing", sections: [] },
  ],
  findMemberHelpPage: (slug: string) =>
    ({ "signing-in": { slug, title: "Signing in", supportCategory: "account", sections: [] },
       "credits-and-membership": { slug, title: "Credits and membership", supportCategory: "billing", sections: [] } } as Record<string, unknown>)[slug],
}));
vi.mock("@/generated/memberHelp/searchIndex", () => ({
  MEMBER_HELP_SEARCH_INDEX: [{ doc: "credits-and-membership", section: "what-a-credit-buys", sectionTitle: "What a credit buys", text: "What a credit buys A credit pays for one picture." }],
}));
const setLocation = vi.fn();
vi.mock("wouter", () => ({
  useLocation: () => ["/", setLocation],
  Link: ({ href, children, onClick, ...rest }: { href: string; children: React.ReactNode; onClick?: () => void }) => (
    <a href={href} onClick={(e) => { e.preventDefault(); onClick?.(); }} {...rest}>{children}</a>
  ),
}));

import { MemberHelpView } from "./MemberHelpView";

const HTML = `<h1 id="signing-in">Signing in</h1><p>Sign in with your email. See <a href="/help/credits-and-membership#what-a-credit-buys" data-help-page="credits-and-membership" data-help-fragment="what-a-credit-buys">credits</a> or <a href="/pricing" data-app-link="/pricing">pricing</a>.</p>`;

/** A long page with a section partway down, the search fixture's destination. */
const CREDITS = `<h1 id="credits-and-membership">Credits and membership</h1><p>Credits pay for pictures.</p><h2 id="what-a-credit-buys">What a credit buys</h2><p>One picture.</p>`;

let scrolledInto: Element[];
beforeEach(() => {
  load.mockReset();
  setLocation.mockReset();
  scrolledInto = [];
  Element.prototype.scrollIntoView = vi.fn(function (this: Element) { scrolledInto.push(this); });
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
});

function view(page = "signing-in", section = "", surface: "panel" | "page" = "panel") {
  const onHelpNavigate = vi.fn();
  const onLeave = vi.fn();
  const utils = render(<MemberHelpView surface={surface} page={page} section={section} onHelpNavigate={onHelpNavigate} onLeave={onLeave} />);
  const rerender = (nextSection: string, nextPage = page) =>
    utils.rerender(<MemberHelpView surface={surface} page={nextPage} section={nextSection} onHelpNavigate={onHelpNavigate} onLeave={onLeave} />);
  return { onHelpNavigate, onLeave, rerender };
}

/** Records every value the panel's scrolling region's scrollTop is set to (jsdom does not scroll). */
function watchScrollTop(): number[] {
  const set: number[] = [];
  Object.defineProperty(screen.getByTestId("member-help-scroll"), "scrollTop", { configurable: true, get: () => 0, set: (v: number) => { set.push(v); } });
  return set;
}

async function pickFromSearch(word: string, result: string) {
  fireEvent.change(screen.getByTestId("member-help-search"), { target: { value: word } });
  fireEvent.click(await screen.findByText(result));
}

describe("MemberHelpView", () => {
  it("shows loading, then the page", async () => {
    let resolve!: (v: { html: string }) => void;
    load.mockReturnValue(new Promise((r) => { resolve = r; }));
    view();
    expect(screen.getByText("Loading help…")).toBeTruthy();
    resolve({ html: HTML });
    // The article's own text, not the title: the pinned title comes from the manifest and shows before it.
    await screen.findByText(/Sign in with your email/);
  });

  it("says help couldn't load, and tries again", async () => {
    load.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({ html: HTML });
    view();
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/Help couldn't load/));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText(/Sign in with your email/);
  });

  it("pins the topic's title and search above the scrolling text in the panel, and the index under the panel's own title", async () => {
    load.mockResolvedValue({ html: HTML });
    view();
    const header = screen.getByTestId("member-help-header");
    expect(header.querySelector("h1")?.textContent).toBe("Signing in");
    expect(header.contains(screen.getByTestId("member-help-search"))).toBe(true);
    await screen.findByText(/Sign in with your email/);
    expect(screen.getByTestId("member-help-scroll").contains(screen.getByTestId("member-help-body"))).toBe(true);
    cleanup();
    view("");
    expect(screen.getByTestId("member-help-header").querySelector("h1")).toBeNull();
  });

  it("keeps the /help page as one flow, with no pinned header", async () => {
    load.mockResolvedValue({ html: HTML });
    view("signing-in", "", "page");
    await screen.findByText(/Sign in with your email/);
    expect(screen.queryByTestId("member-help-header")).toBeNull();
    expect(screen.queryByTestId("member-help-scroll")).toBeNull();
  });

  it("in the panel, brings a section into view, and starts at the top for no section, the page's title, or a missing anchor", async () => {
    load.mockResolvedValue({ html: CREDITS });
    const { rerender } = view("credits-and-membership", "what-a-credit-buys");
    await waitFor(() => expect(scrolledInto.map((e) => e.id)).toEqual(["what-a-credit-buys"]));
    for (const section of ["", "credits-and-membership", "no-such-anchor"]) {
      const tops = watchScrollTop();
      rerender(section);
      await waitFor(() => expect(tops).toContain(0));
    }
    expect(scrolledInto).toHaveLength(1);
  });

  it("brings the open section back into view when it is picked again from search, but not when a search is just cleared", async () => {
    load.mockResolvedValue({ html: CREDITS });
    const { onHelpNavigate } = view("credits-and-membership", "what-a-credit-buys");
    await waitFor(() => expect(scrolledInto).toHaveLength(1));
    fireEvent.change(screen.getByTestId("member-help-search"), { target: { value: "picture" } });
    await screen.findByTestId("member-help-results");
    fireEvent.change(screen.getByTestId("member-help-search"), { target: { value: "" } });
    await screen.findByText("One picture.");
    expect(scrolledInto).toHaveLength(1);
    await pickFromSearch("picture", "What a credit buys");
    expect(onHelpNavigate).toHaveBeenCalledWith("credits-and-membership", "what-a-credit-buys");
    await waitFor(() => expect(scrolledInto.map((e) => e.id)).toEqual(["what-a-credit-buys", "what-a-credit-buys"]));
  });

  it("finds the section in its own text when another help view of the same topic is on the page", async () => {
    load.mockResolvedValue({ html: CREDITS });
    // A /help page of the same topic, open under the panel (desktop, after Back), comes first in the document.
    render(<MemberHelpView surface="page" page="credits-and-membership" section="" onHelpNavigate={vi.fn()} />);
    await screen.findByText("One picture.");
    const page = screen.getByTestId("member-help-body");
    view("credits-and-membership", "what-a-credit-buys");
    await waitFor(() => expect(scrolledInto).toHaveLength(1));
    expect(scrolledInto[0].id).toBe("what-a-credit-buys");
    expect(page.contains(scrolledInto[0]), "the panel's own heading, not the page's").toBe(false);
  });

  it("shows a new search from its first result, wherever the text was scrolled to", async () => {
    load.mockResolvedValue({ html: CREDITS });
    view("credits-and-membership");
    await screen.findByText("One picture.");
    const tops = watchScrollTop();
    fireEvent.change(screen.getByTestId("member-help-search"), { target: { value: "picture" } });
    await screen.findByTestId("member-help-results");
    expect(tops).toContain(0);
  });

  it("on a /help page, pins search under the site's navigation and lands every answer clear of both, a repeat pick included", async () => {
    load.mockResolvedValue({ html: CREDITS });
    const { rerender } = view("credits-and-membership", "no-such-anchor", "page");
    await screen.findByText("One picture.");
    const bar = screen.getByTestId("member-help-page-bar");
    expect(bar.contains(screen.getByTestId("member-help-search"))).toBe(true);
    expect(bar.contains(screen.getByTestId("member-help-all-topics"))).toBe(true);
    expect(bar.hasAttribute("data-sticky-nav"), "a landing measures it as navigation").toBe(true);
    // An unknown fragment moves nothing.
    expect(window.scrollTo).not.toHaveBeenCalled();
    rerender("what-a-credit-buys");
    await waitFor(() => expect(window.scrollTo).toHaveBeenCalledTimes(1));
    await pickFromSearch("picture", "What a credit buys");
    await waitFor(() => expect(window.scrollTo).toHaveBeenCalledTimes(2));
    expect(scrolledInto).toHaveLength(0);
  });

  it("moves within help on a help link, and leaves for the site on a site link", async () => {
    load.mockResolvedValue({ html: HTML });
    const { onHelpNavigate, onLeave } = view();
    await waitFor(() => screen.getByText("credits"));
    fireEvent.click(screen.getByText("credits"));
    expect(onHelpNavigate).toHaveBeenCalledWith("credits-and-membership", "what-a-credit-buys");
    fireEvent.click(screen.getByText("pricing"));
    expect(onLeave).toHaveBeenCalled();
    expect(setLocation, "carrying the page help was opened on").toHaveBeenCalledWith("/pricing?from=%2F");
  });

  it("ends with Still stuck, opening the contact page with this page's category", async () => {
    load.mockResolvedValue({ html: HTML });
    const { onLeave } = view("credits-and-membership");
    const contact = screen.getByTestId("member-help-contact");
    expect(contact.getAttribute("href")).toBe("/support?category=billing");
    fireEvent.click(contact);
    expect(onLeave).toHaveBeenCalled();
  });

  it("finds a section by search and opens it", async () => {
    load.mockResolvedValue({ html: HTML });
    const { onHelpNavigate } = view();
    fireEvent.change(screen.getByTestId("member-help-search"), { target: { value: "picture" } });
    const hit = await screen.findByText("What a credit buys");
    fireEvent.click(hit);
    expect(onHelpNavigate).toHaveBeenCalledWith("credits-and-membership", "what-a-credit-buys");
  });
});
