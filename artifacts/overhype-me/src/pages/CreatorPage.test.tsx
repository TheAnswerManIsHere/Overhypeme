/**
 * A member's creator page, `/@handle` (launch Phase 6, increment 5; plan
 * docs/plans/PLAN_PHASE6_THE_LOOP.md, Admin/User UX Impact, "Creator page"):
 * its four states — loading, empty, not found, and "Load more" until the
 * list is exhausted — plus an old handle moving to the current one, and the
 * route's pattern matching a handle and nothing else.
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Route, Router, Switch } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import CreatorPage from "./CreatorPage";
import { CreatorName } from "@/components/creators/CreatorName";

vi.mock("@/components/layout/Layout", () => ({ Layout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/components/facts/hero/FactCardList", () => ({ FactCardList: ({ facts }: { facts: Array<{ id: number }> }) => <>{facts.map((f, i) => <div key={i} data-testid="fact-card">{f.id}</div>)}</> }));

const deadEnds = vi.hoisted(() => ({ mounted: 0 }));
vi.mock("@/hooks/use-identity-gate", async (original) => {
  const { useEffect } = await import("react");
  return {
    ...(await original<typeof import("@/hooks/use-identity-gate")>()),
    useDeadEndScreen: () => useEffect(() => { deadEnds.mounted += 1; return () => { deadEnds.mounted -= 1; }; }, []),
  };
});

// The app's own route, read from its source: a copy here would only test itself.
const APP = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "..", "App.tsx"), "utf8");
const PATTERN = new RegExp(/<Route path=\{\/(\S+)\/\} component=\{CreatorPage\} \/>/.exec(APP)![1]!);

const creator = (over: Record<string, unknown> = {}) => ({
  handle: "chuck", displayName: "Chuck Norris", avatarUrl: null, pronouns: "he/him", memberSince: "2026-01-15T00:00:00Z",
  counts: { overhypes: 2, "ai-images": 0, facts: 0 }, reactionsReceived: 7, isYou: false, ...over,
});
const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

function renderAt(path: string, reply: (url: string) => Response) {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => reply(url)));
  const location = memoryLocation({ path, record: true });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <Router hook={location.hook}>
        <Switch>
          <Route path={PATTERN} component={CreatorPage} />
          <Route><div data-testid="other-route" /></Route>
        </Switch>
      </Router>
    </QueryClientProvider>,
  );
  return location;
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("the creator page", () => {
  it("shows the creator, their chosen pronouns and counts, and pages its list with Load more to the end", async () => {
    const overhype = (id: number) => ({ id, permalinkSlug: `m${id}`, imageUrl: `/api/overhypes/m${id}/image`, factId: 1, aspectRatio: "square", createdAt: "", reactionCounts: {}, reactionTotal: 0 });
    renderAt("/@chuck", (url) => {
      if (url === "/api/creators/chuck") return ok({ creator: creator() });
      if (url === "/api/creators/chuck/overhypes") return ok({ kind: "overhypes", items: [overhype(9)], next: "9" });
      if (url === "/api/creators/chuck/overhypes?before=9") return ok({ kind: "overhypes", items: [overhype(4)], next: null });
      return ok({}, 500);
    });
    expect((await screen.findByTestId("creator-name")).textContent).toBe("Chuck Norris");
    expect(screen.getByTestId("creator-handle").textContent).toBe("@chuck");
    expect(screen.getByTestId("creator-pronouns").textContent).toBe("he/him");
    expect(screen.getByTestId("creator-counts").textContent).toContain("7");
    expect(await screen.findAllByTestId("creator-overhype")).toHaveLength(1);
    fireEvent.click(screen.getByTestId("load-more"));
    await waitFor(() => expect(screen.getAllByTestId("creator-overhype")).toHaveLength(2));
    expect(screen.getByTestId("list-end")).toBeTruthy();
    expect(screen.queryByTestId("load-more")).toBeNull();
  });

  it("carries the Legendary mark beside the name only when the server says so (Phase 17, increment 5)", async () => {
    for (const legendary of [true, false]) {
      renderAt("/@chuck", (url) => (url === "/api/creators/chuck" ? ok({ creator: creator({ legendary }) }) : ok({ kind: "overhypes", items: [], next: null })));
      expect(within(await screen.findByTestId("creator-name")).queryAllByTestId("legendary-mark")).toHaveLength(legendary ? 1 : 0);
      cleanup();
    }
  });

  it("says nothing public yet when there is nothing, and lists nothing", async () => {
    renderAt("/@chuck", () => ok({ creator: creator({ counts: { overhypes: 0, "ai-images": 0, facts: 0 }, reactionsReceived: 0, pronouns: null }) }));
    expect((await screen.findByTestId("creator-empty")).textContent).toMatch(/^Nothing (public here|to see) yet\./);
    expect(screen.queryByTestId("creator-pronouns")).toBeNull();
  });

  it("is not found for a handle the server does not show", async () => {
    renderAt("/@gone", () => ok({ error: "Not found" }, 404));
    expect((await screen.findByTestId("creator-not-found")).textContent).toContain("@gone");
    // The way back is the same button the other dead ends show (W1, Issue #1566).
    expect(within(screen.getByTestId("creator-not-found")).getByRole("button", { name: "Back to the facts" })).toBeTruthy();
  });

  // W1, Issue #1566: a dead end never asks for a name, whatever the visitor did before it.
  it.each([
    ["not found", 404, "creator-not-found", 1],
    ["did not load", 500, "creator-error", 1],
    ["found", 200, "creator-name", 0],
  ])("a page that is %s counts as a dead end only when it is one", async (_label, status, testId, screens) => {
    deadEnds.mounted = 0;
    renderAt("/@chuck", () => (status === 200 ? ok({ creator: creator() }) : ok({ error: "no" }, status)));
    await screen.findByTestId(testId, undefined, { timeout: 5000 });
    expect(deadEnds.mounted).toBe(screens);
  });

  it("moves an old handle to the current one", async () => {
    const location = renderAt("/@oldname", (url) => (url === "/api/creators/oldname" ? ok({ redirectTo: "chuck" }) : url === "/api/creators/chuck" ? ok({ creator: creator() }) : ok({ kind: "overhypes", items: [], next: null })));
    await waitFor(() => expect(location.history.at(-1)).toBe("/@chuck"));
    expect(await screen.findByTestId("creator-name")).toBeTruthy();
  });

  // PR #1543 round 1: a list answer that is not a list is never read as items.
  it("a list answered with a redirect shows the list's error, not a crashed page", async () => {
    renderAt("/@chuck", (url) => (url === "/api/creators/chuck" ? ok({ creator: creator() }) : ok({ redirectTo: "newchuck" })));
    expect(await screen.findByTestId("creator-list-error")).toBeTruthy();
    expect(screen.getByTestId("creator-name")).toBeTruthy();
  });

  // PR #1577 round 1: a tab visited before starts again from its first page,
  // and a failed later page keeps what is shown.
  it("going back to a tab shows its first page; a failed Load more keeps the items and tries again", async () => {
    const overhype = (id: number) => ({ id, permalinkSlug: `m${id}`, imageUrl: `/api/overhypes/m${id}/image`, factId: 1, aspectRatio: "square", createdAt: "", reactionCounts: {}, reactionTotal: 0 });
    let failMore = false;
    renderAt("/@chuck", (url) => {
      if (url === "/api/creators/chuck") return ok({ creator: creator({ counts: { overhypes: 2, "ai-images": 1, facts: 0 } }) });
      if (url === "/api/creators/chuck/overhypes") return ok({ kind: "overhypes", items: [overhype(9)], next: "9" });
      if (url === "/api/creators/chuck/overhypes?before=9") {
        if (failMore) { failMore = false; return ok({ error: "down" }, 503); }
        return ok({ kind: "overhypes", items: [overhype(4)], next: null });
      }
      if (url === "/api/creators/chuck/ai-images") return ok({ kind: "ai-images", items: [], next: null });
      return ok({}, 500);
    });
    expect(await screen.findAllByTestId("creator-overhype")).toHaveLength(1);
    failMore = true;
    fireEvent.click(screen.getByTestId("load-more"));
    expect(await screen.findByTestId("load-more-failed")).toBeTruthy();
    expect(screen.getAllByTestId("creator-overhype")).toHaveLength(1);
    fireEvent.click(screen.getByTestId("load-more"));
    await waitFor(() => expect(screen.getAllByTestId("creator-overhype")).toHaveLength(2));

    fireEvent.click(screen.getByTestId("creator-tab-ai-images"));
    expect(await screen.findByTestId("creator-list-empty")).toBeTruthy();
    fireEvent.click(screen.getByTestId("creator-tab-overhypes"));
    await waitFor(() => expect(screen.getAllByTestId("creator-overhype")).toHaveLength(1));
    expect(screen.getByTestId("load-more")).toBeTruthy();
  });

  it("the route matches a handle, and not a path under it or a non-handle", () => {
    expect(PATTERN.test("/@chuck")).toBe(true);
    expect(PATTERN.test("/@chuck.norris_2/")).toBe(true);
    expect(PATTERN.test("/@chuck/overhypes")).toBe(false);
    expect(PATTERN.test("/@")).toBe(false);
    expect(PATTERN.test("/chuck")).toBe(false);
  });
});

describe("a creator's name", () => {
  it("links to the page when there is a handle, and is plain text when there is none", () => {
    render(<Router><CreatorName name="Chuck" handle="chuck" testId="a" /><CreatorName name="Ghost" handle={null} testId="b" /></Router>);
    expect(screen.getByTestId("a").getAttribute("href")).toBe("/@chuck");
    expect(screen.getByTestId("b").tagName).toBe("SPAN");
  });

  it("carries the Legendary mark only when the server says so (Phase 17, increment 5)", () => {
    render(<Router><CreatorName name="Chuck" handle="chuck" legendary /><CreatorName name="Ghost" handle={null} /></Router>);
    const marks = screen.getAllByTestId("legendary-mark");
    expect(marks).toHaveLength(1);
    expect(marks[0]!.textContent).toBe("Legendary member");
  });

  it("filters the open list on the server by the address's words, says how many match, and clears to the whole list (plan PLAN_SEARCH_AND_FILTER.md §2)", async () => {
    const overhype = (id: number) => ({ id, permalinkSlug: `m${id}`, imageUrl: `/api/overhypes/m${id}/image`, factId: 1, aspectRatio: "square", createdAt: "", reactionCounts: {}, reactionTotal: 0 });
    const location = renderAt("/@chuck?q=moon", (url) => {
      if (url === "/api/creators/chuck") return ok({ creator: creator() });
      if (url === "/api/creators/chuck/overhypes?q=moon") return ok({ kind: "overhypes", items: [], next: null, matches: 0 });
      if (url === "/api/creators/chuck/overhypes") return ok({ kind: "overhypes", items: [overhype(9), overhype(4)], next: null });
      return ok({}, 500);
    });
    expect(await screen.findByText('Nothing here matches "moon".')).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Filter these Overhypes" })).toBeTruthy();
    expect(screen.getByTestId("list-filter-count").textContent).toBe("0 matches");
    fireEvent.click(within(screen.getByTestId("list-filter-empty")).getByRole("button", { name: "Clear filter" }));
    expect(await screen.findAllByTestId("creator-overhype")).toHaveLength(2);
    await waitFor(() => expect(location.history.at(-1)).toBe("/@chuck"));
  });
});
