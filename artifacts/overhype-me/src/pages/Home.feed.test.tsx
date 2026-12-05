/**
 * Home's fact feed (launch Phase 6, increment 6; plan
 * docs/plans/PLAN_PHASE6_THE_LOOP.md §6): "Load more" in every mode, and the
 * tag filter asked of the server — several picked tags in one request whose
 * pages and total are the filter's — so a fact past the first hundred under
 * the first tag is still reachable, and the list starts again when the
 * filter changes.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";
import Home from "./Home";

vi.mock("@/components/layout/Layout", () => ({ Layout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/components/facts/FactCard", () => ({ FactCard: ({ fact }: { fact: { id: number } }) => <div data-testid="fact-card">{fact.id}</div> }));
vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ isAuthenticated: false }) }));
vi.mock("@/hooks/use-hero-fact", () => ({ useHeroFact: () => ({ fact: null, isLoading: false, shuffle: () => {} }) }));
vi.mock("@/hooks/use-identity-gate", () => ({ useRenderIdentity: () => ({ name: "Chuck", pronouns: "he/him" }) }));

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

let factCalls: URLSearchParams[] = [];
let failNext: ((p: URLSearchParams) => boolean) | null = null;
function renderHome(totalFor: (p: URLSearchParams) => number, at = "/") {
  // The view lives in the address, so each test starts from its own.
  window.history.replaceState(null, "", at);
  factCalls = [];
  failNext = null;
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    const url = new URL(input, "http://localhost");
    if (url.pathname === "/api/hashtags") return ok({ hashtags: [{ name: "ninja", factCount: 300 }, { name: "kicks", factCount: 120 }] });
    if (url.pathname === "/api/facts") {
      factCalls.push(url.searchParams);
      if (failNext?.(url.searchParams)) { failNext = null; return new Response("{}", { status: 503, headers: { "content-type": "application/json" } }); }
      const total = totalFor(url.searchParams);
      const offset = Number(url.searchParams.get("offset") ?? 0);
      const limit = Number(url.searchParams.get("limit") ?? 20);
      const ids = Array.from({ length: total }, (_, i) => total - i).slice(offset, offset + limit);
      return ok({ facts: ids.map((id) => ({ id, text: `fact ${id}`, hashtags: [] })), total });
    }
    return ok({});
  }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><Router><Home /></Router></QueryClientProvider>);
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("Home's feed", () => {
  it("pages the default feed with Load more to its end", async () => {
    renderHome(() => 30);
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(20));
    fireEvent.click(screen.getByTestId("load-more"));
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(30));
    expect(screen.getByTestId("list-end")).toBeTruthy();
    expect(factCalls.map((p) => [p.get("sort"), p.get("offset")])).toEqual([["newest", "0"], ["newest", "20"]]);
  });

  it("asks the server for every picked tag at once, pages that filter, and starts again when it changes", async () => {
    renderHome((p) => (p.get("hashtag") === "ninja,kicks" ? 25 : p.get("hashtag") === "ninja" ? 300 : 30));
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(20));

    fireEvent.click((await screen.findAllByRole("button", { name: "#ninja" }))[0]!);
    await waitFor(() => expect(factCalls.at(-1)?.get("hashtag")).toBe("ninja"));
    fireEvent.click(screen.getAllByRole("button", { name: "#kicks" })[0]!);
    await waitFor(() => expect(factCalls.at(-1)?.get("hashtag")).toBe("ninja,kicks"));
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(20));

    fireEvent.click(screen.getByTestId("load-more"));
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(25));
    expect(screen.getByTestId("list-end")).toBeTruthy();
    expect(factCalls.filter((p) => p.get("hashtag") === "ninja,kicks").map((p) => p.get("offset"))).toEqual(["0", "20"]);

    // Dropping a tag is a different filter: its list starts from its first page.
    fireEvent.click(screen.getAllByRole("button", { name: "#kicks" })[0]!);
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(20));
    expect(screen.getByTestId("load-more")).toBeTruthy();
  });

  // PR #1577 round 1: a filter visited before starts again from its first page.
  it("going back to a mode paged before shows its first page, and Load more asks for the second again", async () => {
    renderHome(() => 50);
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(20));
    fireEvent.click(screen.getByTestId("load-more"));
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(40));

    fireEvent.click(screen.getAllByRole("button", { name: /Trending/ })[0]!);
    await waitFor(() => expect(factCalls.at(-1)?.get("sort")).toBe("trending"));
    fireEvent.click(screen.getAllByRole("button", { name: /For you/ })[0]!);
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(20));
    const before = factCalls.length;
    await new Promise((r) => setTimeout(r, 50));
    expect(factCalls.slice(before).filter((p) => p.get("sort") === "newest" && p.get("offset") !== "0")).toHaveLength(0);

    fireEvent.click(screen.getByTestId("load-more"));
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(40));
    expect(factCalls.at(-1)?.get("offset")).toBe("20");
  });

  // PR #1577 round 1: a failed later page keeps what is on screen and can be tried again.
  it("a failed Load more keeps the facts on screen, says so, and Try again loads the page", async () => {
    renderHome(() => 30);
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(20));
    failNext = (p) => p.get("offset") === "20";
    fireEvent.click(screen.getByTestId("load-more"));
    expect(await screen.findByTestId("load-more-failed")).toBeTruthy();
    expect(screen.getAllByTestId("fact-card")).toHaveLength(20);
    expect(screen.getByTestId("load-more").textContent).toBe("Try again");

    fireEvent.click(screen.getByTestId("load-more"));
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(30));
    expect(screen.queryByTestId("load-more-failed")).toBeNull();
    expect(screen.getByTestId("list-end")).toBeTruthy();
  });
});

// The Facts page's filter and its address (plan PLAN_SEARCH_AND_FILTER.md §1, §5).
describe("Home's filter", () => {
  it("narrows the list as the member types, asks the server, counts the matches and writes the address", async () => {
    renderHome((p) => (p.get("search") === "moon lifts" ? 3 : 30));
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(20));
    fireEvent.change(screen.getByRole("textbox", { name: "Filter these facts" }), { target: { value: "moon lifts" } });
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(3));
    expect(factCalls.at(-1)?.get("search")).toBe("moon lifts");
    expect(factCalls.at(-1)?.get("sort")).toBe("newest");
    expect(screen.getByTestId("list-filter-count").textContent).toBe("3 matches");
    expect(new URLSearchParams(window.location.search).get("q")).toBe("moon lifts");
  });

  it("combines with the mode and the tags, read from the address", async () => {
    renderHome(() => 4, "/?tags=ninja,kicks&q=moon");
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(4));
    expect(factCalls.at(-1)?.get("hashtag")).toBe("ninja,kicks");
    expect(factCalls.at(-1)?.get("search")).toBe("moon");
    expect((screen.getByRole("textbox", { name: "Filter these facts" }) as HTMLInputElement).value).toBe("moon");

    renderHome(() => 4, "/?view=trending&q=moon");
    await waitFor(() => expect(factCalls.at(-1)?.get("sort")).toBe("trending"));
    expect(factCalls.at(-1)?.get("search")).toBe("moon");
  });

  it("keeps the filter words when the mode changes", async () => {
    renderHome(() => 4, "/?q=moon");
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(4));
    fireEvent.click(screen.getAllByRole("button", { name: /Trending/ })[0]!);
    await waitFor(() => expect(factCalls.at(-1)?.get("sort")).toBe("trending"));
    expect(factCalls.at(-1)?.get("search")).toBe("moon");
    expect(new URLSearchParams(window.location.search).get("view")).toBe("trending");
  });

  it("says so when nothing matches, and clearing restores the whole list", async () => {
    renderHome((p) => (p.get("search") ? 0 : 30), "/?q=zzz");
    expect(await screen.findByTestId("filter-no-match")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear the filter" }));
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(20));
    expect(factCalls.at(-1)?.get("search")).toBeNull();
    expect(window.location.search).toBe("");
  });

  it("shows a picked tag outside the rail's top tags, so it can be removed", async () => {
    renderHome(() => 2, "/?tags=rare");
    const chip = (await screen.findAllByRole("button", { name: "#rare" }))[0]!;
    fireEvent.click(chip);
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("tags")).toBeNull());
  });
});


// PR #1643 round 1: Back and Forward restore a view from its address alone.
describe("Home's view after Back and Forward", () => {
  /** Real browser history, and wait for the popstate it fires. */
  const back = () => new Promise<void>((r) => { window.addEventListener("popstate", () => r(), { once: true }); window.history.back(); });
  const forward = () => new Promise<void>((r) => { window.addEventListener("popstate", () => r(), { once: true }); window.history.forward(); });

  it("picking a tag, removing it, then Back twice shows the feed, as reload would", async () => {
    renderHome(() => 30);
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(20));
    fireEvent.click((await screen.findAllByRole("button", { name: "#ninja" }))[0]!);
    await waitFor(() => expect(window.location.search).toBe("?tags=ninja"));
    fireEvent.click(screen.getAllByRole("button", { name: "#ninja" })[0]!);
    // Removing the last tag asks for one: the forward behaviour is unchanged.
    expect(await screen.findByText("Pick a hashtag above to filter facts.")).toBeTruthy();

    await back();
    await waitFor(() => expect(factCalls.at(-1)?.get("hashtag")).toBe("ninja"));
    await back();
    await waitFor(() => expect(window.location.search).toBe(""));
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(20));
    expect(screen.queryByText("Pick a hashtag above to filter facts.")).toBeNull();
  });

  it("opening the tag picker adds no history entry, and Back leaves no picker behind", async () => {
    renderHome(() => 30);
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(20));
    const before = window.history.length;
    fireEvent.click(screen.getByRole("button", { name: "# Tags" }));
    expect(await screen.findByText("Pick a hashtag above to filter facts.")).toBeTruthy();
    expect(window.history.length).toBe(before);

    fireEvent.click((await screen.findAllByRole("button", { name: "#kicks" }))[0]!);
    await waitFor(() => expect(window.location.search).toBe("?tags=kicks"));
    await back();
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(20));
    expect(screen.queryByText("Pick a hashtag above to filter facts.")).toBeNull();
  });

  it("Back and Forward restore a Trending view with filter words", async () => {
    renderHome((p) => (p.get("search") === "moon" ? 4 : 30), "/?q=moon");
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(4));
    fireEvent.click(screen.getAllByRole("button", { name: /Trending/ })[0]!);
    await waitFor(() => expect(factCalls.at(-1)?.get("sort")).toBe("trending"));
    fireEvent.click((await screen.findAllByRole("button", { name: "#ninja" }))[0]!);
    await waitFor(() => expect(factCalls.at(-1)?.get("hashtag")).toBe("ninja"));

    await back();
    await waitFor(() => expect(factCalls.at(-1)?.get("sort")).toBe("trending"));
    expect(factCalls.at(-1)?.get("hashtag")).toBeNull();
    expect(factCalls.at(-1)?.get("search")).toBe("moon");
    expect((screen.getByRole("textbox", { name: "Filter these facts" }) as HTMLInputElement).value).toBe("moon");

    await forward();
    await waitFor(() => expect(factCalls.at(-1)?.get("hashtag")).toBe("ninja"));
    expect(factCalls.at(-1)?.get("search")).toBe("moon");
  });
});
