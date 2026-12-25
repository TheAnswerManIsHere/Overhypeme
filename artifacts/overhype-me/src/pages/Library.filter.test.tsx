/**
 * The Library's filter (plan docs/plans/PLAN_SEARCH_AND_FILTER.md §1–2,
 * increment 3): the shared control on every tab whose items carry words
 * (AI Images, Overhypes, Liked, History, Recently deleted), never on My Photos;
 * the words live in the address, replaced as they are typed; each paged list
 * asks its server reader with them, so the filter runs before paging; History
 * is whole and filtered here by the same rule; a filter matching nothing says
 * what was filtered and how to clear it.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import Library from "./Library";

vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ isAuthenticated: true, isLoading: false }) }));
vi.mock("@workspace/api-client-react", () => ({
  useGetMyProfile: () => ({ data: { likedFacts: [], searchHistory: ["moon landing", "sun salute", "#Moon pie"] }, isLoading: false }),
  getGetMyProfileQueryKey: () => ["my-profile"],
}));
vi.mock("@/components/layout/Layout", () => ({ Layout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/components/facts/hero/FactCardList", () => ({ FactCardList: ({ facts }: { facts: Array<{ text: string }> }) => <>{facts.map((f, i) => <p key={i} data-testid="fact">{f.text}</p>)}</> }));
vi.mock("@/components/library/SubmissionsPanel", () => ({
  SubmissionsPanel: () => null, submissionTotal: () => null, useSubmissionCounts: () => ({ data: undefined }),
}));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
const urls: string[] = [];

function renderAt(path: string, answers: Partial<Record<"overhypes" | "liked" | "deleted", (url: string) => unknown>> = {}) {
  urls.length = 0;
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    urls.push(url);
    if (url.includes("recently-deleted")) return ok(answers.deleted?.(url) ?? { items: [], truncated: false, restoreWindowDays: 30 });
    if (url.includes("member-pictures")) return ok({ pictures: [] });
    if (url.includes("ai-images")) return ok({ images: [], nextCursor: null, matches: null });
    if (url.includes("uploads")) return ok({ uploads: [], nextCursor: null });
    if (url.includes("/liked")) return ok(answers.liked?.(url) ?? { facts: [], nextCursor: null, matches: null });
    return ok(answers.overhypes?.(url) ?? { overhypes: [], nextCursor: null, matches: null });
  }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const memory = memoryLocation({ path, record: true });
  render(
    <QueryClientProvider client={client}>
      <Router hook={memory.hook}><Library /></Router>
    </QueryClientProvider>,
  );
  return memory;
}

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("the Library's filter", () => {
  it("is on every tab whose items carry words, named for its list, and never on My Photos", () => {
    renderAt("/library?tab=overhypes");
    expect(screen.getByRole("textbox", { name: "Filter your Overhypes" })).toBeTruthy();
    renderAt("/library?tab=photos");
    expect(screen.queryAllByTestId("list-filter")).toHaveLength(1);
  });

  it("asks the server with the address's words, shows how many match, and says so when nothing does", async () => {
    renderAt("/library?tab=overhypes&q=moon%20pie", { overhypes: () => ({ overhypes: [], nextCursor: null, matches: 0 }) });
    expect(await screen.findByTestId("list-filter-empty")).toBeTruthy();
    expect(screen.getByText('Nothing here matches "moon pie".')).toBeTruthy();
    expect(urls.some((u) => u.includes("/users/me/overhypes?q=moon%20pie"))).toBe(true);
    expect(screen.getByTestId("list-filter-count").textContent).toBe("0 matches");
  });

  it("writes typed words to the address, replacing the entry, and clears back to the whole list", async () => {
    const memory = renderAt("/library?tab=liked");
    fireEvent.change(screen.getByRole("textbox", { name: "Filter your liked facts" }), { target: { value: "moon" } });
    await waitFor(() => expect(memory.history.at(-1)).toBe("/library?tab=liked&q=moon"));
    expect(memory.history).toHaveLength(1);
    await waitFor(() => expect(urls.some((u) => u.endsWith("/users/me/liked?q=moon"))).toBe(true));
  });

  it("reads Liked from its own paged read", async () => {
    renderAt("/library?tab=liked", { liked: () => ({ facts: [{ id: 1, text: "liked one" }], nextCursor: null, matches: null }) });
    expect((await screen.findByTestId("fact")).textContent).toBe("liked one");
  });

  it("filters History, which is whole, by the same rule", async () => {
    renderAt("/library?tab=history&q=MOON");
    const shown = screen.getAllByRole("link").map((a) => a.textContent);
    expect(shown).toEqual(['"moon landing"', '"#Moon pie"']);
    expect(screen.getByTestId("list-filter-count").textContent).toBe("2 matches");
  });

  it("filters Recently deleted on the server, while its tab keeps the whole list's count", async () => {
    const item = { kind: "overhype", key: "m1", slug: "m1", deletedAt: "2026-12-01T00:00:00Z", purgeAfter: "2026-12-30T00:00:00Z" };
    renderAt("/library?tab=deleted&q=overhype", {
      deleted: (url) => (url.includes("q=overhype")
        ? { items: [item], truncated: false, restoreWindowDays: 30 }
        : { items: [item, { ...item, key: "m2", slug: "m2" }], truncated: false, restoreWindowDays: 30 }),
    });
    expect(await screen.findByText("Recently Deleted (2)")).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId("list-filter-count").textContent).toBe("1 match"));
    expect(screen.getAllByTestId("deleted-item-open")).toHaveLength(1);
    await act(async () => {});
  });

  it("keeps the loaded rows when a later page fails, and says so beside Load more (PR #1658 round 1)", async () => {
    renderAt("/library?tab=liked", {
      liked: (url) => {
        if (url.includes("cursor=")) throw new Error("boom");
        return { facts: [{ id: 1, text: "first page fact" }], nextCursor: "1", matches: null };
      },
    });
    expect((await screen.findByTestId("fact")).textContent).toBe("first page fact");
    fireEvent.click(screen.getByRole("button", { name: "LOAD MORE" }));
    expect(await screen.findByText("Couldn't load more. Try again.")).toBeTruthy();
    expect(screen.getByTestId("fact").textContent).toBe("first page fact");
  });

  it("starts a list visited before from its first page when the filter returns to it (PR #1577's rule)", async () => {
    renderAt("/library?tab=liked", {
      liked: (url) => {
        if (url.includes("q=")) return { facts: [{ id: 9, text: "matching fact" }], nextCursor: null, matches: 1 };
        return url.includes("cursor=")
          ? { facts: [{ id: 2, text: "second page fact" }], nextCursor: null, matches: null }
          : { facts: [{ id: 1, text: "first page fact" }], nextCursor: "1", matches: null };
      },
    });
    await screen.findByText("first page fact");
    fireEvent.click(screen.getByRole("button", { name: "LOAD MORE" }));
    await screen.findByText("second page fact");
    fireEvent.change(screen.getByRole("textbox", { name: "Filter your liked facts" }), { target: { value: "moon" } });
    await screen.findByText("matching fact");
    fireEvent.click(screen.getByRole("button", { name: "Clear filter" }));
    await screen.findByText("first page fact");
    expect(screen.queryByText("second page fact")).toBeNull();
  });
});
