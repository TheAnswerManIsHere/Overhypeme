/**
 * Global search (plan docs/plans/PLAN_SEARCH_AND_FILTER.md §4, increment 4):
 *   - `/search` with no query shows the box, a member's recent searches and a
 *     prompt; choosing a recent search is a submit, so it is recorded;
 *   - a results address loads grouped results from the one search read and
 *     records nothing;
 *   - "See all" pages one type to the end; a failed page keeps what loaded;
 *   - no matches names the query and offers the Facts list;
 *   - the nav box: suggestions from two characters, a leading # asks for
 *     tags only, typing and choosing a suggestion record nothing, Enter
 *     records once for a member and never for a visitor.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { cleanup, render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import Search from "./Search";
import { GlobalSearchBox, pickSuggestions } from "@/components/search/GlobalSearchBox";

vi.mock("@/components/layout/Layout", () => ({ Layout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/components/facts/hero/FactCardList", () => ({ FactCardList: ({ facts }: { facts: Array<{ id: number }> }) => <>{facts.map((f, i) => <div key={i} data-testid="fact-card">{f.id}</div>)}</> }));
vi.mock("@/hooks/use-identity-gate", () => ({ useRenderIdentity: () => ({ name: "Alex", pronouns: "he/him", isFallback: false }) }));
const auth = { isAuthenticated: true };
vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => auth }));

const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const fact = (id: number) => ({ id, text: `{NAME} fact ${id}`, hashtags: [] });
const TYPES = ["facts", "creators", "tags", "overhypes", "ai-images"] as const;

/** The search route, as the server answers it: `totals[type]` matches per type, sliced by offset and limit. */
function searchRoute(url: URL, totals: Partial<Record<(typeof TYPES)[number], number>>): Response {
  const type = url.searchParams.get("type");
  const offset = Number(url.searchParams.get("offset") ?? 0);
  const limit = Number(url.searchParams.get("limit") ?? (type ? 24 : 5));
  const groups: Record<string, unknown> = {};
  for (const t of type ? [type as (typeof TYPES)[number]] : TYPES) {
    const total = totals[t] ?? 0;
    const ids = Array.from({ length: total }, (_, i) => i + 1).slice(offset, offset + limit);
    const items = ids.map((id) =>
      t === "facts" ? fact(id)
        : t === "creators" ? { handle: `maker${id}`, displayName: `Maker ${id}`, avatarUrl: null }
          : t === "tags" ? { name: `tag${id}`, factCount: id }
            : t === "overhypes" ? { id, permalinkSlug: `m${id}`, imageUrl: `/m${id}.jpg`, factId: 1, aspectRatio: "square", createdAt: "2026-12-01T00:00:00Z", reactionCounts: {}, reactionTotal: 0 }
              : { id, slug: `o${id}`, imageUrl: `/o${id}.jpg`, factId: 1, createdAt: "2026-12-01T00:00:00Z", reactionCounts: {}, reactionTotal: 0 });
    groups[t] = { items, total, next: offset + items.length < total ? offset + items.length : null };
  }
  return ok({ q: url.searchParams.get("q"), groups });
}

let calls: string[] = [];
let posts: unknown[] = [];
let failNext: ((url: URL) => boolean) | null = null;
function stub(totals: Partial<Record<(typeof TYPES)[number], number>>, history: string[]) {
  calls = [];
  posts = [];
  failNext = null;
  vi.stubGlobal("fetch", vi.fn(async (input: string | Request, init?: RequestInit) => {
    const raw = typeof input === "string" ? input : input.url;
    const url = new URL(raw, "http://localhost");
    calls.push(url.pathname + url.search);
    if (url.pathname === "/api/users/me") return ok({ searchHistory: history });
    if (url.pathname === "/api/users/me/search-history") {
      const body = typeof input === "string" ? init?.body : await input.text();
      posts.push(JSON.parse(String(body)));
      return new Response(null, { status: 204 });
    }
    if (url.pathname === "/api/search") {
      if (failNext?.(url)) { failNext = null; return new Response("{}", { status: 503, headers: { "content-type": "application/json" } }); }
      return searchRoute(url, totals);
    }
    return ok({}, 404);
  }));
}
function client() { return new QueryClient({ defaultOptions: { queries: { retry: false } } }); }
function renderSearch(totals: Partial<Record<(typeof TYPES)[number], number>>, history: string[] = []) {
  stub(totals, history);
  render(<QueryClientProvider client={client()}><Search /></QueryClientProvider>);
}
const searchCalls = () => calls.filter((c) => c.startsWith("/api/search"));

beforeEach(() => { auth.isAuthenticated = true; window.history.replaceState(null, "", "/search"); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

describe("the search page", () => {
  it("with no query shows the box, a member's recent searches and a prompt; choosing one records it and runs it", async () => {
    renderSearch({ facts: 3 }, ["roundhouse", "kick"]);
    expect(screen.getByTestId("search-prompt")).toBeTruthy();
    const chips = await screen.findAllByTestId("recent-search");
    expect(chips.map((c) => c.textContent)).toEqual(["roundhouse", "kick"]);
    fireEvent.click(chips[0]!);
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(3));
    expect(window.location.search).toBe("?q=roundhouse");
    await waitFor(() => expect(posts).toEqual([{ query: "roundhouse" }]));
  });

  it("shows no recent searches to a signed-out visitor, and asks for none", async () => {
    auth.isAuthenticated = false;
    renderSearch({}, ["roundhouse"]);
    expect(screen.getByTestId("search-prompt")).toBeTruthy();
    expect(screen.queryByTestId("recent-searches")).toBeNull();
    expect(calls.some((c) => c.startsWith("/api/users/me"))).toBe(false);
  });

  it("loads a results address as grouped results with totals, and records nothing", async () => {
    window.history.replaceState(null, "", "/search?q=kick");
    renderSearch({ facts: 9, creators: 2, tags: 1, overhypes: 0, "ai-images": 7 });
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(6));
    expect(screen.getByTestId("search-group-creators")).toBeTruthy();
    expect(screen.getByTestId("search-group-tags")).toBeTruthy();
    expect(screen.queryByTestId("search-group-overhypes")).toBeNull();
    expect(screen.getAllByTestId("search-ai-image")).toHaveLength(6);
    expect(screen.getByTestId("search-see-all-facts").textContent).toBe("See all 9");
    expect(screen.queryByTestId("search-see-all-creators")).toBeNull();
    expect(searchCalls()).toEqual(["/api/search?q=kick&limit=6"]);
    expect(posts).toEqual([]);
  });

  it("See all pages one type to the end", async () => {
    window.history.replaceState(null, "", "/search?q=kick");
    renderSearch({ facts: 50 });
    fireEvent.click(await screen.findByTestId("search-see-all-facts"));
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(24));
    expect(window.location.search).toBe("?q=kick&type=facts");
    fireEvent.click(screen.getByTestId("load-more"));
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(48));
    fireEvent.click(screen.getByTestId("load-more"));
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(50));
    expect(screen.getByTestId("list-end")).toBeTruthy();
    expect(new Set(screen.getAllByTestId("fact-card").map((c) => c.textContent)).size).toBe(50);
    expect(posts).toEqual([]);
  });

  it("a failed Load more keeps the results, says so, and Try again loads the page", async () => {
    window.history.replaceState(null, "", "/search?q=kick&type=facts");
    renderSearch({ facts: 30 });
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(24));
    failNext = (u) => u.searchParams.get("offset") === "24";
    fireEvent.click(screen.getByTestId("load-more"));
    expect(await screen.findByTestId("load-more-failed")).toBeTruthy();
    expect(screen.getAllByTestId("fact-card")).toHaveLength(24);
    fireEvent.click(screen.getByTestId("load-more"));
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(30));
  });

  it("names the query when nothing matches and offers the Facts list", async () => {
    window.history.replaceState(null, "", "/search?q=zzz");
    renderSearch({});
    const none = await screen.findByTestId("search-no-matches");
    expect(none.textContent).toContain("“zzz”");
    expect(screen.getByTestId("search-browse-facts").getAttribute("href")).toBe("/");
  });

  it("says a failed search failed, and tries again", async () => {
    window.history.replaceState(null, "", "/search?q=kick");
    stub({ facts: 2 }, []);
    failNext = () => true;
    render(<QueryClientProvider client={client()}><Search /></QueryClientProvider>);
    fireEvent.click(await screen.findByText("Try again"));
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(2));
  });
});

describe("the search box", () => {
  function renderBox(totals: Partial<Record<(typeof TYPES)[number], number>>, history: string[] = []) {
    stub(totals, history);
    render(<QueryClientProvider client={client()}><GlobalSearchBox variant="nav" /></QueryClientProvider>);
    return screen.getByTestId("global-search-input") as HTMLInputElement;
  }
  const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 250)); });
  /** A search is recorded a moment after the press, so "nothing recorded" waits for one that should not come. */
  const nothingRecorded = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 50)); }); expect(posts).toEqual([]); };

  it("shows a member's recent searches in the empty box; choosing one records it", async () => {
    const input = renderBox({}, ["roundhouse"]);
    fireEvent.focus(input);
    const recent = await screen.findByTestId("recent-search");
    fireEvent.click(recent);
    await waitFor(() => expect(posts).toEqual([{ query: "roundhouse" }]));
    expect(window.location.search).toBe("?q=roundhouse");
  });

  it("asks for suggestions from two characters, and typing records nothing", async () => {
    const input = renderBox({ facts: 3, creators: 1 });
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "k" } });
    await settle();
    expect(searchCalls()).toEqual([]);
    fireEvent.change(input, { target: { value: "ki" } });
    await settle();
    await waitFor(() => expect(screen.getAllByTestId("suggestion-facts")).toHaveLength(3));
    expect(screen.getAllByTestId("suggestion-creators")).toHaveLength(1);
    expect(screen.getAllByTestId("suggestion-facts")[0]!.textContent).toBe("Alex fact 1");
    expect(searchCalls()).toEqual(["/api/search?q=ki&limit=10"]);
    expect(posts).toEqual([]);
  });

  it("keeps suggestions to tags for a leading #", async () => {
    const input = renderBox({ tags: 2, facts: 4 });
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "#ni" } });
    await settle();
    await waitFor(() => expect(screen.getAllByTestId("suggestion-tags")).toHaveLength(2));
    expect(screen.queryByTestId("suggestion-facts")).toBeNull();
    expect(searchCalls()[0]).toContain("type=tags");
  });

  it("choosing a suggestion goes to the item and records nothing", async () => {
    const input = renderBox({ creators: 1 });
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "maker" } });
    await settle();
    fireEvent.click(await screen.findByTestId("suggestion-creators"));
    expect(window.location.pathname).toBe("/@maker1");
    await nothingRecorded();
  });

  it("Enter records the search once for a member and opens the results", async () => {
    const input = renderBox({ facts: 1 });
    fireEvent.change(input, { target: { value: "  roundhouse kick " } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(window.location.search).toBe("?q=roundhouse+kick");
    await waitFor(() => expect(posts).toEqual([{ query: "roundhouse kick" }]));
  });

  it("Enter records nothing for a visitor", async () => {
    auth.isAuthenticated = false;
    const input = renderBox({ facts: 1 });
    fireEvent.change(input, { target: { value: "roundhouse" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(window.location.search).toBe("?q=roundhouse");
    await nothingRecorded();
  });

  // PR #1665 round 2: a keystroke an input method uses to compose text is never a shortcut.
  it("ignores Enter and arrows while an input method composes, then submits the typed search once", async () => {
    const input = renderBox({ tags: 2 });
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "tag" } });
    await settle();
    await screen.findAllByTestId("suggestion-tags");
    fireEvent.keyDown(input, { key: "ArrowDown", isComposing: true });
    expect(input.getAttribute("aria-activedescendant")).toBeNull();
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });
    expect(window.location.search).toBe("");
    await nothingRecorded();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(window.location.search).toBe("?q=tag");
    await waitFor(() => expect(posts).toEqual([{ query: "tag" }]));
  });

  it("arrows and Enter take the highlighted suggestion", async () => {
    const input = renderBox({ tags: 2 });
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "tag" } });
    await settle();
    await screen.findAllByTestId("suggestion-tags");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(window.location.search).toBe("?tags=tag2");
    await nothingRecorded();
  });
});

describe("suggestion rows", () => {
  const g = (n: number) => ({ items: Array.from({ length: n }, (_, i) => i) as never[], total: n, next: null });
  it("take every type in turn up to the cap, grouped by type", () => {
    const rows = pickSuggestions({ facts: g(10), creators: g(1), tags: g(10), overhypes: g(0), "ai-images": g(2) }, 10);
    expect(rows).toHaveLength(10);
    expect(rows.map((r) => r.type)).toEqual(["facts", "facts", "facts", "facts", "creators", "tags", "tags", "tags", "ai-images", "ai-images"]);
    expect(pickSuggestions({ facts: g(10), tags: g(10) }, 6)).toHaveLength(6);
    expect(pickSuggestions({ facts: g(2) }, 10)).toHaveLength(2);
  });
});

// A tag is a filter on the Facts list (plan PLAN_SEARCH_AND_FILTER.md §4).
describe("an old search for a tag", () => {
  it("goes to the Facts list filtered to that tag, and searches nothing", async () => {
    window.history.replaceState(null, "", "/search?q=%23ninja%20%23kicks");
    renderSearch({});
    await waitFor(() => expect(window.location.pathname + window.location.search).toBe("/?tags=ninja%2Ckicks"));
    expect(searchCalls()).toEqual([]);
  });
});
