/**
 * The Activity page's filter (plan docs/plans/PLAN_SEARCH_AND_FILTER.md §2,
 * increment 3): the shared control, its words in the address, the server asked
 * with them from page one, the total as the match count, and a filter that
 * matches nothing saying so with a way back.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import ActivityFeed from "./ActivityFeed";

vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ isAuthenticated: true, isLoading: false }) }));
vi.mock("@/components/layout/Layout", () => ({ Layout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
const entry = {
  id: 1, kind: "review_approved", read: true, createdAt: "2026-12-01T00:00:00Z", label: "Fact approved",
  text: "Your fact about the moon is live", excerpt: null, details: [], link: null,
};

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("the Activity filter", () => {
  it("asks the server with the address's words, counts the matches, and clears to the whole feed", async () => {
    const fetchMock = vi.fn(async (url: string) => (url.includes("q=")
      ? ok({ entries: [], total: 0, unread: 0, page: 1, limit: 20 })
      : ok({ entries: [entry], total: 1, unread: 0, page: 1, limit: 20 })));
    vi.stubGlobal("fetch", fetchMock);
    const location = memoryLocation({ path: "/activity?q=zebra", record: true });
    render(<Router hook={location.hook}><ActivityFeed /></Router>);

    expect(await screen.findByText('Nothing here matches "zebra".')).toBeTruthy();
    expect(String(fetchMock.mock.calls[0]![0])).toBe("/api/activity-feed?page=1&limit=20&q=zebra");
    expect(screen.getByTestId("list-filter-count").textContent).toBe("0 matches");

    fireEvent.click(within(screen.getByTestId("list-filter-empty")).getByRole("button", { name: "Clear filter" }));
    expect(await screen.findByText(entry.text)).toBeTruthy();
    await waitFor(() => expect(location.history.at(-1)).toBe("/activity"));
  });
});

describe("an Activity entry (Phase 17 plan 1, increment 6)", () => {
  it("shows the server's words as given: label, text, excerpt, each detail, and where it opens", async () => {
    const worded = {
      id: 2, kind: "review_rejected", read: false, createdAt: "2026-12-01T00:00:00Z", label: "Fact not added",
      text: "Your fact was reviewed and couldn't be added.", excerpt: "{NAME} quotes poems",
      details: [{ label: "Reason", value: "Already on the site" }, { label: "Note", value: "Seen before" }],
      link: { href: "/facts/9", text: "View fact" },
    };
    vi.stubGlobal("fetch", vi.fn(async () => ok({ entries: [worded], total: 1, unread: 1, page: 1, limit: 20 })));
    const location = memoryLocation({ path: "/activity", record: true });
    render(<Router hook={location.hook}><ActivityFeed /></Router>);

    const card = await screen.findByTestId("activity-entry");
    expect(within(card).getByText("Fact not added")).toBeTruthy();
    expect(within(card).getByText(worded.text)).toBeTruthy();
    expect(within(card).getByText('"{NAME} quotes poems"')).toBeTruthy();
    expect(card.textContent).toContain("Reason: Already on the site");
    expect(card.textContent).toContain("Note: Seen before");
    expect(within(card).getByRole("link").getAttribute("href")).toBe("/facts/9");
  });
});
