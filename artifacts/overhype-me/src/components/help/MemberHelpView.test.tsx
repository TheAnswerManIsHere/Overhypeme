/**
 * @purpose Proves a member help page shows its loading and "help couldn't load" states, renders the page's text, moves within help on a help link, leaves for the site on a site link, finds sections by search, and ends with "Still stuck? Contact us" opening the contact page with that page's category (launch Phase 13, increment 5).
 * @subsystem public-site
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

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

const HTML = `<h1 id="signing-in">Signing in</h1><p>See <a href="/help/credits-and-membership#what-a-credit-buys" data-help-page="credits-and-membership" data-help-fragment="what-a-credit-buys">credits</a> or <a href="/pricing" data-app-link="/pricing">pricing</a>.</p>`;

beforeEach(() => {
  load.mockReset();
  setLocation.mockReset();
  Element.prototype.scrollIntoView = vi.fn();
});

function view(page = "signing-in") {
  const onHelpNavigate = vi.fn();
  const onLeave = vi.fn();
  render(<MemberHelpView surface="panel" page={page} section="" onHelpNavigate={onHelpNavigate} onLeave={onLeave} />);
  return { onHelpNavigate, onLeave };
}

describe("MemberHelpView", () => {
  it("shows loading, then the page", async () => {
    let resolve!: (v: { html: string }) => void;
    load.mockReturnValue(new Promise((r) => { resolve = r; }));
    view();
    expect(screen.getByText("Loading help…")).toBeTruthy();
    resolve({ html: HTML });
    await waitFor(() => expect(screen.getByRole("heading", { name: "Signing in" })).toBeTruthy());
  });

  it("says help couldn't load, and tries again", async () => {
    load.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({ html: HTML });
    view();
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/Help couldn't load/));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Signing in" })).toBeTruthy());
  });

  it("moves within help on a help link, and leaves for the site on a site link", async () => {
    load.mockResolvedValue({ html: HTML });
    const { onHelpNavigate, onLeave } = view();
    await waitFor(() => screen.getByText("credits"));
    fireEvent.click(screen.getByText("credits"));
    expect(onHelpNavigate).toHaveBeenCalledWith("credits-and-membership", "what-a-credit-buys");
    fireEvent.click(screen.getByText("pricing"));
    expect(onLeave).toHaveBeenCalled();
    expect(setLocation).toHaveBeenCalledWith("/pricing");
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
