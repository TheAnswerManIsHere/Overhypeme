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
function renderHome(totalFor: (p: URLSearchParams) => number) {
  factCalls = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    const url = new URL(input, "http://localhost");
    if (url.pathname === "/api/hashtags") return ok({ hashtags: [{ name: "ninja", factCount: 300 }, { name: "kicks", factCount: 120 }] });
    if (url.pathname === "/api/facts") {
      factCalls.push(url.searchParams);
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
    fireEvent.click(screen.getByTestId("facts-load-more"));
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(30));
    expect(screen.getByTestId("facts-list-end")).toBeTruthy();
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

    fireEvent.click(screen.getByTestId("facts-load-more"));
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(25));
    expect(screen.getByTestId("facts-list-end")).toBeTruthy();
    expect(factCalls.filter((p) => p.get("hashtag") === "ninja,kicks").map((p) => p.get("offset"))).toEqual(["0", "20"]);

    // Dropping a tag is a different filter: its list starts from its first page.
    fireEvent.click(screen.getAllByRole("button", { name: "#kicks" })[0]!);
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(20));
    expect(screen.getByTestId("facts-load-more")).toBeTruthy();
  });
});
