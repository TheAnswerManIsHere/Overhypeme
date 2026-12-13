/**
 * The Facts page (Issue #1616, increment 2; plan
 * docs/plans/PLAN_FACTS_PAGE_FOUR_TABS.md): four tabs at their own
 * addresses, each asking the server for its own order; the bare address
 * opening Hot Now or G.O.A.T as the server says and a named tab never moved;
 * ranks drawn only on Hot Now and G.O.A.T, from the server, never from the
 * position; one Discover seed for the visit; one filter that narrows every
 * tab and stays across tabs; Load more on every tab, starting again when the
 * filter changes; empty states in words.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { act, cleanup, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import Home from "./Home";

vi.mock("@/components/layout/Layout", () => ({ Layout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
// The list, reduced to one element per fact: these tests read which facts,
// in what order, with what rank (the cards are Home.phone.test.tsx's and the
// browser test's).
vi.mock("@/components/facts/hero/HeroFactList", () => ({
  HeroFactList: ({ facts, ranked }: { facts: { id: number; rank?: number }[]; ranked: boolean }) => (
    <>{facts.map((fact) => <div key={fact.id} data-testid="fact-card" data-rank={ranked ? String(fact.rank) : ""}>{fact.id}</div>)}</>
  ),
}));
vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ isAuthenticated: false }) }));
vi.mock("@/hooks/use-identity-gate", () => ({ useIdentityGate: () => ({ welcomeScreen: "hide" }), useRenderIdentity: () => ({ name: "Chuck", pronouns: "he/him" }) }));

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

let factCalls: URLSearchParams[] = [];
let failNext: ((p: URLSearchParams) => boolean) | null = null;
let openingCalls = 0;

function renderAt(path: string, totalFor: (p: URLSearchParams) => number, opening: "hot" | "goat" = "goat") {
  factCalls = [];
  failNext = null;
  openingCalls = 0;
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    const url = new URL(input, "http://localhost");
    if (url.pathname === "/api/hashtags") return ok({ hashtags: [{ name: "ninja", factCount: 300 }, { name: "kicks", factCount: 120 }] });
    if (url.pathname === "/api/facts/opening-tab") { openingCalls++; return ok({ tab: opening, hotCount: opening === "hot" ? 10 : 9 }); }
    if (url.pathname === "/api/facts") {
      factCalls.push(url.searchParams);
      if (failNext?.(url.searchParams)) { failNext = null; return new Response("{}", { status: 503, headers: { "content-type": "application/json" } }); }
      const total = totalFor(url.searchParams);
      const offset = Number(url.searchParams.get("offset") ?? 0);
      const limit = Number(url.searchParams.get("limit") ?? 20);
      const ranked = ["top", "trending"].includes(url.searchParams.get("sort") ?? "");
      const ids = Array.from({ length: total }, (_, i) => total - i).slice(offset, offset + limit);
      // A rank unlike the position, as a filtered list's would be.
      return ok({ facts: ids.map((id) => ({ id, text: `fact ${id}`, hashtags: [], ...(ranked ? { rank: id * 3 } : {}) })), total });
    }
    return ok({});
  }));
  const memory = memoryLocation({ path, record: true });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><Router hook={memory.hook} searchHook={memory.searchHook}><Home /></Router></QueryClientProvider>);
  return memory;
}

const tabLink = (name: string) => screen.getByRole("link", { name });

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("the Facts page's tabs", () => {
  it.each([["/hot", "trending"], ["/goat", "top"], ["/fresh", "newest"], ["/discover", "discover"]])("%s asks for %s and marks its tab", async (path, sort) => {
    renderAt(path, () => 5);
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(5));
    expect(factCalls.map((p) => p.get("sort"))).toEqual([sort]);
    const current = screen.getAllByRole("link").filter((a) => a.getAttribute("aria-current") === "page");
    expect(current.map((a) => a.getAttribute("href"))).toEqual([path]);
    expect(openingCalls).toBe(0);
  });

  it.each([["hot", "/hot"], ["goat", "/goat"]] as const)("the bare address opens %s as the server says, replacing the address", async (opening, to) => {
    const memory = renderAt("/", () => 5, opening);
    await waitFor(() => expect(memory.history?.at(-1)).toBe(to));
    expect(memory.history).toEqual([to]);
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(5));
  });

  // A share link's name rides on the bare address: the opening tab keeps it.
  it("the bare address keeps a share link's query when it opens a tab", async () => {
    const memory = renderAt("/?displayName=Raena&pronouns=she%2Fher", () => 2);
    await waitFor(() => expect(memory.history?.at(-1)).toBe("/goat?displayName=Raena&pronouns=she%2Fher"));
  });

  it("ranks come from the server and only Hot Now and G.O.A.T draw them", async () => {
    renderAt("/goat", () => 3);
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(3));
    expect(screen.getAllByTestId("fact-card").map((c) => c.getAttribute("data-rank"))).toEqual(["9", "6", "3"]);
    fireEvent.click(tabLink("Freshly Minted"));
    await waitFor(() => expect(factCalls.at(-1)?.get("sort")).toBe("newest"));
    await waitFor(() => expect(screen.getAllByTestId("fact-card").map((c) => c.getAttribute("data-rank"))).toEqual(["", "", ""]));
  });

  it("Discover sends one seed for the visit: across Load more, a filter change and a return to the tab", async () => {
    renderAt("/discover", () => 30);
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(20));
    fireEvent.click(screen.getByTestId("load-more"));
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(30));
    fireEvent.click(screen.getAllByRole("button", { name: "#ninja" })[0]!);
    await waitFor(() => expect(factCalls.at(-1)?.get("hashtag")).toBe("ninja"));
    fireEvent.click(tabLink("G.O.A.T"));
    await waitFor(() => expect(factCalls.at(-1)?.get("sort")).toBe("top"));
    fireEvent.click(tabLink("Discover"));
    await waitFor(() => expect(screen.getAllByTestId("fact-card").length).toBeGreaterThan(0));
    const seeds = factCalls.filter((p) => p.get("sort") === "discover").map((p) => p.get("seed"));
    expect(seeds.length).toBeGreaterThan(2);
    expect(new Set(seeds).size).toBe(1);
    expect(Number(seeds[0])).toBeGreaterThanOrEqual(1);
    expect(factCalls.filter((p) => p.get("sort") !== "discover").every((p) => !p.has("seed"))).toBe(true);
  });

  // PR #1640 round 1: opening a fact unmounts the page; back must keep the order.
  it("Discover keeps its seed when the page is left and opened again in the same page load", async () => {
    renderAt("/discover", () => 3);
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(3));
    const first = factCalls.find((p) => p.get("sort") === "discover")!.get("seed");
    cleanup();
    renderAt("/discover", () => 3);
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(3));
    expect(factCalls.filter((p) => p.get("sort") === "discover").map((p) => p.get("seed"))).toEqual([first]);
  });

  it("the filter box and the tags narrow every tab and stay as the visitor moves between them", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      renderAt("/hot", () => 4);
      await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(4));
      fireEvent.change(screen.getByRole("textbox", { name: "Filter these facts" }), { target: { value: "  roundhouse " } });
      await act(async () => { vi.advanceTimersByTime(350); });
      await waitFor(() => expect(factCalls.at(-1)?.get("search")).toBe("roundhouse"));
      fireEvent.click(screen.getAllByRole("button", { name: "#kicks" })[0]!);
      await waitFor(() => expect(factCalls.at(-1)?.get("hashtag")).toBe("kicks"));
      for (const [name, sort] of [["G.O.A.T", "top"], ["Freshly Minted", "newest"], ["Discover", "discover"]]) {
        fireEvent.click(tabLink(name!));
        await waitFor(() => expect(factCalls.at(-1)?.get("sort")).toBe(sort));
        expect(factCalls.at(-1)?.get("search")).toBe("roundhouse");
        expect(factCalls.at(-1)?.get("hashtag")).toBe("kicks");
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it("several picked tags go to the server at once, page as one filter, and start again when the filter changes", async () => {
    renderAt("/fresh", (p) => (p.get("hashtag") === "ninja,kicks" ? 25 : p.get("hashtag") === "ninja" ? 300 : 30));
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(20));
    fireEvent.click(screen.getAllByRole("button", { name: "#ninja" })[0]!);
    await waitFor(() => expect(factCalls.at(-1)?.get("hashtag")).toBe("ninja"));
    fireEvent.click(screen.getAllByRole("button", { name: "#kicks" })[0]!);
    await waitFor(() => expect(factCalls.at(-1)?.get("hashtag")).toBe("ninja,kicks"));
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(20));
    fireEvent.click(screen.getByTestId("load-more"));
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(25));
    expect(screen.getByTestId("list-end")).toBeTruthy();
    expect(factCalls.filter((p) => p.get("hashtag") === "ninja,kicks").map((p) => p.get("offset"))).toEqual(["0", "20"]);
    fireEvent.click(screen.getAllByRole("button", { name: "#kicks" })[0]!);
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(20));
    expect(screen.getByTestId("load-more")).toBeTruthy();
  });

  // PR #1577 round 1: a list visited before starts again from its first page.
  it("going back to a tab paged before shows its first page, and Load more asks for the second again", async () => {
    renderAt("/fresh", () => 50);
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(20));
    fireEvent.click(screen.getByTestId("load-more"));
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(40));
    fireEvent.click(tabLink("Hot Now"));
    await waitFor(() => expect(factCalls.at(-1)?.get("sort")).toBe("trending"));
    fireEvent.click(tabLink("Freshly Minted"));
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
    renderAt("/goat", () => 30);
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(20));
    failNext = (p) => p.get("offset") === "20";
    fireEvent.click(screen.getByTestId("load-more"));
    expect(await screen.findByTestId("load-more-failed")).toBeTruthy();
    expect(screen.getAllByTestId("fact-card")).toHaveLength(20);
    fireEvent.click(screen.getByTestId("load-more"));
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(30));
    expect(screen.getByTestId("list-end")).toBeTruthy();
  });

  it("says in words why a tab is empty: nothing hot yet, or nothing matching the filter", async () => {
    renderAt("/hot", (p) => (p.get("hashtag") ? 0 : 0));
    expect((await screen.findByTestId("fact-list-empty")).textContent).toMatch(/Nothing's hot yet/);
    fireEvent.click(screen.getAllByRole("button", { name: "#ninja" })[0]!);
    // A hashtag alone gets David's hashtag lines (Phase 17, increment 2).
    await waitFor(() => expect(screen.getByTestId("fact-list-empty").textContent).toMatch(/^No facts (under this hashtag|here) yet\./));
    expect(screen.getByTestId("fact-tabs")).toBeTruthy();
  });
});
