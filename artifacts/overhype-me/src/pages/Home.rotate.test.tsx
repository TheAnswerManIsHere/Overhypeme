/**
 * The Facts page on a phone held sideways (Issue #1738; plan
 * docs/plans/PLAN_FACTS_ROTATE_MESSAGE.md, Testing Plan, "Home"): the message
 * in the list's place, with nothing of the list mounted behind it; "Show them
 * anyway" kept for the tab and giving the list in free mode; upright, the
 * page as before whatever was chosen. The device signals are the hook's own
 * test's; the browser's turning, scrolling and sizing are e2e/factsPhone.spec.ts.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { act, cleanup, render, screen, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { FactExpansionProvider } from "@/contexts/fact-expansion-context";
import { SHOW_SIDEWAYS_KEY, reloadShowSidewaysForTest } from "@/hooks/use-sideways-phone";
import Home from "./Home";

vi.mock("@/components/layout/Layout", () => ({ Layout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/components/facts/hero/HeroFactList", () => ({
  HeroFactList: ({ facts, free }: { facts: { id: number }[]; free?: boolean }) => (
    <div data-testid="hero-fact-list" data-free={free ? "yes" : "no"}>{facts.length}</div>
  ),
}));
vi.mock("@/components/facts/ReturningStrip", () => ({ ReturningStrip: () => <div data-testid="returning-strip-mounted" /> }));
vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ isAuthenticated: false }) }));
vi.mock("@/hooks/use-identity-gate", async (orig) => ({ ...(await orig<typeof import("@/hooks/use-identity-gate")>()), useIdentityGate: () => ({ welcomeScreen: "hide" }), useRenderIdentity: () => ({ name: "Chuck", pronouns: "he/him" }) }));
let sideways = true;
vi.mock("@/hooks/use-sideways-phone", async (orig) => ({ ...(await orig<typeof import("@/hooks/use-sideways-phone")>()), useSidewaysPhone: () => sideways }));

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

function renderAt(path = "/goat") {
  reloadShowSidewaysForTest();
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: true, media: q, addEventListener: () => {}, removeEventListener: () => {} }));
  vi.stubGlobal("fetch", vi.fn(async (input: string) => {
    const url = new URL(input, "http://localhost");
    if (url.pathname === "/api/hashtags") return ok({ hashtags: [] });
    if (url.pathname === "/api/facts") return ok({ facts: [1, 2, 3].map((id) => ({ id, text: `fact ${id}`, hashtags: [], reactionTotal: 0, rank: id })), total: 3 });
    return ok({});
  }));
  const memory = memoryLocation({ path, record: true });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <FactExpansionProvider>
        <Router hook={memory.hook} searchHook={memory.searchHook}><Home /></Router>
      </FactExpansionProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => { sessionStorage.clear(); sideways = true; vi.spyOn(window, "scrollTo").mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("a phone held sideways (Issue #1738)", () => {
  it("shows the message in the list's place, with no list, no strip and the tabs still there", async () => {
    renderAt();
    expect(await screen.findByText("Hold your phone vertically for the best Overhype.me viewing experience")).toBeTruthy();
    expect(screen.getByRole("button", { name: "I'm stubborn. I want to view them horizontally!" })).toBeTruthy();
    expect(screen.queryByTestId("hero-fact-list")).toBeNull();
    expect(screen.queryByTestId("returning-strip-mounted")).toBeNull();
    expect(screen.getByTestId("fact-tabs")).toBeTruthy();
  });

  it("brings the message into view at the top", () => {
    renderAt();
    expect(window.scrollTo).toHaveBeenCalledWith(0, 0);
  });

  it("\"Show them anyway\" keeps the choice for the tab and shows the list in free mode", async () => {
    renderAt();
    fireEvent.click(await screen.findByRole("button", { name: "I'm stubborn. I want to view them horizontally!" }));
    expect(sessionStorage.getItem(SHOW_SIDEWAYS_KEY)).toBe("1");
    expect((await screen.findByTestId("hero-fact-list")).dataset.free).toBe("yes");
    expect(screen.queryByTestId("rotate-message")).toBeNull();
    expect(screen.getByTestId("returning-strip-mounted")).toBeTruthy();
  });

  it("a choice already kept skips the message", async () => {
    sessionStorage.setItem(SHOW_SIDEWAYS_KEY, "1");
    renderAt();
    expect((await screen.findByTestId("hero-fact-list")).dataset.free).toBe("yes");
    expect(screen.queryByTestId("rotate-message")).toBeNull();
  });
});

describe("upright, whatever was chosen", () => {
  it("is the page as before: the list, not free", async () => {
    sideways = false;
    sessionStorage.setItem(SHOW_SIDEWAYS_KEY, "1");
    renderAt();
    expect((await screen.findByTestId("hero-fact-list")).dataset.free).toBe("no");
    expect(screen.queryByTestId("rotate-message")).toBeNull();
    await act(async () => {});
  });
});
