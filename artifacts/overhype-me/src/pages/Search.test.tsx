/**
 * The search screen (launch Phase 6, increment 6; plan
 * docs/plans/PLAN_PHASE6_THE_LOOP.md §6): a member's recent searches show
 * there, each one tap from running again; results page with "Load more" to
 * the end; and a changed search starts again from its first page.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { cleanup, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import Search from "./Search";

vi.mock("@/components/layout/Layout", () => ({ Layout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/components/facts/FactCard", () => ({ FactCard: ({ fact }: { fact: { id: number } }) => <div data-testid="fact-card">{fact.id}</div> }));
const auth = { isAuthenticated: true };
vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => auth }));

const fact = (id: number) => ({ id, text: `fact ${id}`, hashtags: [] });
const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** The facts route, as the server answers it: `total` facts newest first, sliced by offset. */
function factsRoute(url: URL, totalFor: (search: string | null) => number): Response {
  const total = totalFor(url.searchParams.get("search"));
  const offset = Number(url.searchParams.get("offset") ?? 0);
  const limit = Number(url.searchParams.get("limit") ?? 20);
  const ids = Array.from({ length: total }, (_, i) => total - i).slice(offset, offset + limit);
  return ok({ facts: ids.map(fact), total });
}

let calls: string[] = [];
let failNext: ((url: URL) => boolean) | null = null;
function renderSearch(totalFor: (search: string | null) => number, history: string[]) {
  calls = [];
  failNext = null;
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    const url = new URL(input, "http://localhost");
    calls.push(url.pathname + url.search);
    if (url.pathname === "/api/users/me") return ok({ searchHistory: history });
    if (url.pathname === "/api/users/me/search-history") return new Response(null, { status: 204 });
    if (url.pathname === "/api/facts") {
      if (failNext?.(url)) { failNext = null; return new Response("{}", { status: 503, headers: { "content-type": "application/json" } }); }
      return factsRoute(url, totalFor);
    }
    return ok({}, 404);
  }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><Search /></QueryClientProvider>);
}

beforeEach(() => { auth.isAuthenticated = true; window.history.replaceState(null, "", "/search"); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("the search screen", () => {
  it("shows a member's recent searches, and tapping one runs it", async () => {
    renderSearch((s) => (s === "roundhouse" ? 3 : 25), ["roundhouse", "#ninja"]);
    const chips = await screen.findAllByTestId("recent-search");
    expect(chips.map((c) => c.textContent)).toEqual(["roundhouse", "#ninja"]);
    fireEvent.click(chips[0]!);
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(3));
    expect(calls.some((c) => c.startsWith("/api/facts") && c.includes("search=roundhouse"))).toBe(true);
    // The input holds the search, so the recent list steps aside for its results.
    expect(screen.queryByTestId("recent-searches")).toBeNull();
  });

  it("shows no recent searches to a signed-out visitor, and asks for none", async () => {
    auth.isAuthenticated = false;
    renderSearch(() => 2, ["roundhouse"]);
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(2));
    expect(screen.queryByTestId("recent-searches")).toBeNull();
    expect(calls.some((c) => c.startsWith("/api/users/me"))).toBe(false);
  });

  it("pages its results with Load more until every one is shown", async () => {
    renderSearch(() => 45, []);
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(20));
    expect(screen.getByText("Results (45)")).toBeTruthy();
    fireEvent.click(screen.getByTestId("load-more"));
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(40));
    fireEvent.click(screen.getByTestId("load-more"));
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(45));
    expect(screen.getByTestId("list-end")).toBeTruthy();
    expect(screen.queryByTestId("load-more")).toBeNull();
    const ids = screen.getAllByTestId("fact-card").map((c) => c.textContent);
    expect(new Set(ids).size).toBe(45);
  });

  it("starts a changed search again from its first page", async () => {
    renderSearch((s) => (s === "kick" ? 4 : 45), ["kick"]);
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(20));
    fireEvent.click(screen.getByTestId("load-more"));
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(40));
    fireEvent.click(screen.getByTestId("recent-search"));
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(4));
    expect(screen.getByTestId("list-end")).toBeTruthy();
  });

  // PR #1577 round 1: going back to a search paged before starts again from its first page.
  it("going back to a search paged before shows its first page", async () => {
    renderSearch((s) => (s === "kick" ? 4 : 45), ["kick"]);
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(20));
    fireEvent.click(screen.getByTestId("load-more"));
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(40));
    fireEvent.click(screen.getByTestId("recent-search"));
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(4));
    fireEvent.change(screen.getByPlaceholderText("Type to search..."), { target: { value: "" } });
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(20));
    expect(screen.getByTestId("load-more").textContent).toBe("Load more");
  });

  // PR #1577 round 1: a failed later page is said, not silent, and can be tried again.
  it("a failed Load more keeps the results, says so, and Try again loads the page", async () => {
    renderSearch(() => 30, []);
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(20));
    failNext = (u) => u.searchParams.get("offset") === "20";
    fireEvent.click(screen.getByTestId("load-more"));
    expect(await screen.findByTestId("load-more-failed")).toBeTruthy();
    expect(screen.getAllByTestId("fact-card")).toHaveLength(20);
    expect(screen.queryByTestId("search-error")).toBeNull();
    fireEvent.click(screen.getByTestId("load-more"));
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(30));
    expect(screen.queryByTestId("load-more-failed")).toBeNull();
  });
});

// A tag is a filter on the Facts list (plan PLAN_SEARCH_AND_FILTER.md §4).
describe("an old search for a tag", () => {
  it("goes to the Facts list filtered to that tag, and searches nothing", async () => {
    window.history.replaceState(null, "", "/search?q=%23ninja%20%23kicks");
    renderSearch(() => 0, []);
    await waitFor(() => expect(window.location.pathname + window.location.search).toBe("/?tags=ninja%2Ckicks"));
    expect(calls.filter((c) => c.startsWith("/api/facts"))).toEqual([]);
  });
});
