/**
 * The Facts page's filter held in its address (plan
 * docs/plans/PLAN_SEARCH_AND_FILTER.md §1, §5, on Issue #1616's tabs): the
 * words and tags travel with the tab in the address, so a filtered view can
 * be shared and opened, the tab links keep it, a share link's other
 * parameters survive, and Back and Forward restore it from the address alone.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";
import Home from "./Home";

vi.mock("@/components/layout/Layout", () => ({ Layout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/components/facts/hero/HeroFactList", () => ({ HeroFactList: ({ facts }: { facts: { id: number }[] }) => <>{facts.map((fact) => <div key={fact.id} data-testid="fact-card">{fact.id}</div>)}</> }));
vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ isAuthenticated: false }) }));
vi.mock("@/hooks/use-identity-gate", () => ({ useIdentityGate: () => ({ welcomeScreen: "hide" }), useRenderIdentity: () => ({ name: "Chuck", pronouns: "he/him" }) }));

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

let factCalls: URLSearchParams[] = [];
function renderAt(at: string, totalFor: (p: URLSearchParams) => number) {
  window.history.replaceState(null, "", at);
  factCalls = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    const url = new URL(input, "http://localhost");
    if (url.pathname === "/api/hashtags") return ok({ hashtags: [{ name: "ninja", factCount: 300 }, { name: "kicks", factCount: 120 }] });
    if (url.pathname === "/api/facts/opening-tab") return ok({ tab: "goat", hotCount: 0 });
    if (url.pathname === "/api/facts") {
      factCalls.push(url.searchParams);
      const total = totalFor(url.searchParams);
      const offset = Number(url.searchParams.get("offset") ?? 0);
      const ids = Array.from({ length: total }, (_, i) => total - i).slice(offset, offset + 20);
      return ok({ facts: ids.map((id) => ({ id, text: `fact ${id}`, hashtags: [] })), total });
    }
    return ok({});
  }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><Router><Home /></Router></QueryClientProvider>);
}

const params = () => new URLSearchParams(window.location.search);
const back = () => new Promise<void>((r) => { window.addEventListener("popstate", () => r(), { once: true }); window.history.back(); });
const forward = () => new Promise<void>((r) => { window.addEventListener("popstate", () => r(), { once: true }); window.history.forward(); });

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("the Facts filter in the address", () => {
  it("typing narrows the open tab, writes the address in place, and counts the matches", async () => {
    renderAt("/fresh", (p) => (p.get("search") === "moon lifts" ? 3 : 30));
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(20));
    const before = window.history.length;
    fireEvent.change(screen.getByRole("textbox", { name: "Filter these facts" }), { target: { value: "moon lifts" } });
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(3));
    expect(factCalls.at(-1)?.get("search")).toBe("moon lifts");
    expect(factCalls.at(-1)?.get("sort")).toBe("newest");
    expect(screen.getByTestId("list-filter-count").textContent).toBe("3 matches");
    expect(window.location.pathname).toBe("/fresh");
    expect(params().get("q")).toBe("moon lifts");
    expect(window.history.length, "typing replaces the entry").toBe(before);
  });

  it("an address with words and tags opens that filtered view, and the tab links keep it", async () => {
    renderAt("/hot?tags=ninja,kicks&q=moon", () => 4);
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(4));
    expect(factCalls.at(-1)?.get("sort")).toBe("trending");
    expect(factCalls.at(-1)?.get("hashtag")).toBe("ninja,kicks");
    expect(factCalls.at(-1)?.get("search")).toBe("moon");
    expect((screen.getByRole("textbox", { name: "Filter these facts" }) as HTMLInputElement).value).toBe("moon");
    expect(screen.getByRole("link", { name: "G.O.A.T" }).getAttribute("href")).toBe("/goat?tags=ninja,kicks&q=moon");
  });

  it("a tag link to the bare address opens the opening tab filtered, keeping a share link's name", async () => {
    renderAt("/?tags=ninja&displayName=Ana", () => 2);
    await waitFor(() => expect(window.location.pathname).toBe("/goat"));
    expect(params().get("tags")).toBe("ninja");
    expect(params().get("displayName")).toBe("Ana");
    await waitFor(() => expect(factCalls.at(-1)?.get("hashtag")).toBe("ninja"));
  });

  it("picking a tag is a history entry, and Back and Forward restore each view from its address", async () => {
    renderAt("/goat?q=moon", () => 4);
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(4));
    fireEvent.click((await screen.findAllByRole("button", { name: "#ninja" }))[0]!);
    await waitFor(() => expect(factCalls.at(-1)?.get("hashtag")).toBe("ninja"));
    expect(params().get("q")).toBe("moon");

    await back();
    await waitFor(() => expect(factCalls.at(-1)?.get("hashtag")).toBeNull());
    expect(factCalls.at(-1)?.get("search")).toBe("moon");
    expect(screen.getAllByRole("button", { name: "#ninja" })[0]!.getAttribute("aria-pressed")).toBe("false");

    await forward();
    await waitFor(() => expect(factCalls.at(-1)?.get("hashtag")).toBe("ninja"));
  });

  it("shows a picked tag outside the rail's top tags, so it can be removed", async () => {
    renderAt("/goat?tags=rare", () => 2);
    const chip = (await screen.findAllByRole("button", { name: "#rare" }))[0]!;
    fireEvent.click(chip);
    await waitFor(() => expect(params().get("tags")).toBeNull());
  });
});
