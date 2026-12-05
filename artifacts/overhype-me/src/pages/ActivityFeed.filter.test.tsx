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
const entry = { id: 1, actionType: "review_approved", message: "Your fact about the moon is live", metadata: null, read: true, createdAt: "2026-12-01T00:00:00Z" };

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
    expect(await screen.findByText(entry.message)).toBeTruthy();
    await waitFor(() => expect(location.history.at(-1)).toBe("/activity"));
  });
});
