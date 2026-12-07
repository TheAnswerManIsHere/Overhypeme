/**
 * The Facts page on a phone (Issue #1616, increment 3; plan
 * docs/plans/PLAN_FACTS_PAGE_FOUR_TABS.md, Testing Plan, "Compact cards" and
 * "Strip eligibility"):
 *   - the hero-card prototype (Issue #1673, plan PLAN_FACTS_HERO_CARD.md):
 *     the first fact is the hero, the rest compact with a slim line (rank on
 *     a ranked tab, reaction total); a tap makes a compact fact the hero; a
 *     comment draft survives a hero change; the picture side switch is
 *     remembered;
 *   - at desktop width the full cards show, as before;
 *   - the returning-visitor strip shows for a named visitor whose previous
 *     visit is a week or more old, once per session, never excluding less
 *     than the first screen and the browser's history, and not at all with
 *     no candidate, a visit under a week old, or no name.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { cleanup, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { FactExpansionProvider, useFactExpansion } from "@/contexts/fact-expansion-context";
import { recordDisplay, recordToBrowser, resetSeenFactsForTest } from "@/lib/seenFacts";
import Home from "./Home";

vi.mock("@/components/layout/Layout", () => ({ Layout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
// The full card, reduced to what these tests read: its text links to the fact
// page, and a comment draft kept where the real card keeps it.
vi.mock("@/components/facts/FactCard", () => ({
  FactCard: ({ fact }: { fact: { id: number; text: string } }) => {
    const exp = useFactExpansion();
    return (
      <div data-testid="fact-card">
        <a href={`/facts/${fact.id}`}>{fact.text}</a>
        <textarea aria-label={`draft ${fact.id}`} defaultValue={exp.getDraft(fact.id)} onChange={(e) => exp.setDraft(fact.id, e.target.value)} />
      </div>
    );
  },
}));
// The hero card, reduced to what these tests read: which fact it is, its
// picture side, and a comment draft kept where the real card keeps it.
vi.mock("@/components/facts/hero-prototype/HeroFactCard", () => ({
  HeroFactCard: ({ fact, side, showRank }: { fact: { id: number; text: string; rank?: number }; side: string; showRank: boolean }) => {
    const exp = useFactExpansion();
    return (
      <div data-testid="hero-fact-card" data-fact-id={fact.id} data-picture-side={side}>
        <a href={`/facts/${fact.id}`}>{fact.text}</a>{showRank && fact.rank != null && <span>#{fact.rank}</span>}
        <textarea aria-label={`draft ${fact.id}`} defaultValue={exp.getDraft(fact.id)} onChange={(e) => exp.setDraft(fact.id, e.target.value)} />
      </div>
    );
  },
}));
vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ isAuthenticated: false }) }));
let visitorName = "Chuck";
vi.mock("@/hooks/use-identity-gate", () => ({ useRenderIdentity: () => ({ name: visitorName, pronouns: "he/him" }) }));

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
const DAY = 86_400_000;

let pickBodies: { exclude: number[] }[] = [];
let pickFact: { id: number; text: string } | null = null;
/** When set, each pick waits for the test to release it, answering with the fact the release names. */
let pickGate: ((answer: (fact: { id: number; text: string } | null) => void) => void) | null = null;

function setPhone(phone: boolean) {
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: phone, media: q, addEventListener: () => {}, removeEventListener: () => {} }));
}

function renderAt(path: string, total = 8) {
  pickBodies = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input, "http://localhost");
    if (url.pathname === "/api/hashtags") return ok({ hashtags: [] });
    if (url.pathname === "/api/facts/hero-pictures") return ok({ pictures: [] });
    if (url.pathname === "/api/fact-views/returning-pick") {
      pickBodies.push(JSON.parse(String(init?.body)));
      const answer = pickGate ? await new Promise<{ id: number; text: string } | null>((done) => pickGate!(done)) : pickFact;
      return ok({ fact: answer ? { ...answer, hashtags: [], reactionTotal: 0 } : null });
    }
    if (url.pathname === "/api/facts") {
      const ranked = ["top", "trending"].includes(url.searchParams.get("sort") ?? "");
      // Freshly Minted lists the same facts in another order, so a tab switch changes the first screen.
      const ids = Array.from({ length: total }, (_, i) => (url.searchParams.get("sort") === "newest" ? i + 1 : total - i));
      return ok({ facts: ids.map((id) => ({ id, text: `fact ${id}`, hashtags: [], reactionTotal: id * 2, ...(ranked ? { rank: id * 3 } : {}) })), total });
    }
    return ok({});
  }));
  const memory = memoryLocation({ path, record: true });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <FactExpansionProvider>
        <Router hook={memory.hook} searchHook={memory.searchHook}><Home /></Router>
      </FactExpansionProvider>
    </QueryClientProvider>,
  );
}

const compact = () => screen.queryAllByTestId("hero-compact-card");
const hero = () => screen.getByTestId("hero-fact-card");
const heroId = () => Number(hero().getAttribute("data-fact-id"));
/** Every card on the list, hero and compact. */
const listed = () => [...screen.queryAllByTestId("hero-fact-card"), ...compact()];

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  resetSeenFactsForTest();
  visitorName = "Chuck";
  pickFact = null;
  pickGate = null;
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("the hero list on a phone (Issue #1673)", () => {
  it("draws the first fact as the hero and the rest compact, with the rank and reaction total", async () => {
    setPhone(true);
    renderAt("/goat");
    await waitFor(() => expect(listed()).toHaveLength(8));
    expect(screen.queryAllByTestId("fact-card")).toHaveLength(0);
    expect(heroId()).toBe(8);
    expect(compact()).toHaveLength(7);
    const first = compact()[0]!;
    expect(first.textContent).toContain("fact 7");
    expect(first.textContent).toContain("#21");
    expect(first.querySelector('[aria-label="14 reactions"]')).not.toBeNull();
    expect(screen.getByRole("link", { name: "fact 8" }).getAttribute("href")).toBe("/facts/8");
  });

  it("makes a tapped compact fact the hero, and the old hero compact, in the server's order", async () => {
    setPhone(true);
    renderAt("/goat");
    await waitFor(() => expect(listed()).toHaveLength(8));
    fireEvent.click(screen.getByRole("button", { name: /fact 5/ }));
    expect(heroId()).toBe(5);
    const order = screen.getByTestId("hero-fact-list").querySelectorAll("[data-fact-id]");
    expect([...order].map((e) => Number(e.getAttribute("data-fact-id")))).toEqual([8, 7, 6, 5, 4, 3, 2, 1]);
    expect(compact().map((c) => Number(c.getAttribute("data-fact-id")))).toContain(8);
  });

  it("draws no rank on an unranked tab", async () => {
    setPhone(true);
    renderAt("/fresh");
    await waitFor(() => expect(listed()).toHaveLength(8));
    expect(compact()[0]!.textContent).not.toContain("#");
  });

  it("keeps a comment draft when another fact becomes the hero and back", async () => {
    setPhone(true);
    renderAt("/goat");
    await waitFor(() => expect(listed()).toHaveLength(8));
    fireEvent.change(screen.getByLabelText("draft 8"), { target: { value: "half a thought" } });
    fireEvent.click(screen.getByRole("button", { name: /fact 7/ }));
    fireEvent.click(screen.getByRole("button", { name: /fact 8/ }));
    expect((screen.getByLabelText("draft 8") as HTMLTextAreaElement).value).toBe("half a thought");
  });

  it("puts the picture on the right by default and remembers the switch", async () => {
    setPhone(true);
    renderAt("/goat");
    await waitFor(() => expect(listed()).toHaveLength(8));
    expect(hero().getAttribute("data-picture-side")).toBe("right");
    fireEvent.click(screen.getByRole("button", { name: "left" }));
    expect(hero().getAttribute("data-picture-side")).toBe("left");
    expect(localStorage.getItem("overhype.heroPictureSide")).toBe("left");
  });

  it("are full cards at desktop width", async () => {
    setPhone(false);
    renderAt("/goat");
    await waitFor(() => expect(screen.getAllByTestId("fact-card")).toHaveLength(8));
    expect(screen.queryAllByTestId("hero-fact-card")).toHaveLength(0);
  });
});

describe("the returning-visitor strip", () => {
  function lastVisitDaysAgo(days: number) {
    localStorage.setItem("overhype_last_display_at", String(Date.now() - days * DAY));
  }

  it("offers an unseen fact to a named visitor back after a week, excluding the first screen and the browser's history", async () => {
    setPhone(true);
    lastVisitDaysAgo(8);
    localStorage.setItem("overhype_seen_facts", JSON.stringify([101, 102]));
    pickFact = { id: 555, text: "{NAME} strip fact" };
    recordToBrowser();
    renderAt("/hot");
    await waitFor(() => expect(screen.getByTestId("returning-strip")).toBeTruthy());
    expect(pickBodies).toHaveLength(1);
    expect(pickBodies[0]!.exclude).toEqual(expect.arrayContaining([8, 7, 6, 5, 4, 3, 101, 102]));
    expect(screen.getByTestId("returning-strip").querySelector("a")?.getAttribute("href")).toBe("/facts/555");
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByTestId("returning-strip")).toBeNull();
  });

  it("shows once per session", async () => {
    setPhone(true);
    lastVisitDaysAgo(8);
    pickFact = { id: 555, text: "strip fact" };
    recordToBrowser();
    renderAt("/hot");
    await waitFor(() => expect(screen.getByTestId("returning-strip")).toBeTruthy());
    cleanup();
    renderAt("/goat");
    await waitFor(() => expect(listed()).toHaveLength(8));
    expect(screen.queryByTestId("returning-strip")).toBeNull();
    expect(pickBodies).toHaveLength(0);
  });

  it.each([
    ["a visit six days ago", () => lastVisitDaysAgo(6), "Chuck"],
    ["no recorded visit", () => {}, "Chuck"],
    ["no name", () => lastVisitDaysAgo(8), ""],
  ])("does not show with %s", async (_label, setUp, name) => {
    setPhone(true);
    setUp();
    visitorName = name;
    pickFact = { id: 555, text: "strip fact" };
    recordToBrowser();
    renderAt("/hot");
    await waitFor(() => expect(listed()).toHaveLength(8));
    expect(screen.queryByTestId("returning-strip")).toBeNull();
    expect(pickBodies).toHaveLength(0);
  });

  it("does not show when no fact qualifies", async () => {
    setPhone(true);
    lastVisitDaysAgo(8);
    pickFact = null;
    recordToBrowser();
    renderAt("/hot");
    await waitFor(() => expect(pickBodies).toHaveLength(1));
    expect(screen.queryByTestId("returning-strip")).toBeNull();
  });

  it("excludes what this page load displayed, even before it reaches the account", async () => {
    setPhone(true);
    lastVisitDaysAgo(8);
    pickFact = { id: 555, text: "strip fact" };
    recordToBrowser();
    recordDisplay(777);
    renderAt("/hot");
    await waitFor(() => expect(pickBodies).toHaveLength(1));
    expect(pickBodies[0]!.exclude).toContain(777);
  });

  it("asks again when the tab changes while the pick is pending, and drops the earlier answer", async () => {
    setPhone(true);
    lastVisitDaysAgo(8);
    const pending: ((fact: { id: number; text: string } | null) => void)[] = [];
    pickGate = (done) => pending.push(done);
    recordToBrowser();
    renderAt("/hot");
    await waitFor(() => expect(pending).toHaveLength(1));
    // On Freshly Minted, fact 1 is on the first screen.
    fireEvent.click(screen.getByRole("link", { name: "Freshly Minted" }));
    await waitFor(() => expect(pending).toHaveLength(2));
    expect(pickBodies[1]!.exclude).toEqual(expect.arrayContaining([1, 2, 3, 4, 5, 6]));
    // The first answer, chosen for Hot Now, names a fact now on screen: dropped, turn kept.
    pending[0]!({ id: 1, text: "stale fact" });
    pending[1]!({ id: 555, text: "current fact" });
    await waitFor(() => expect(screen.getByTestId("returning-strip").textContent).toContain("current fact"));
  });

  it("once shown, retires when its fact reaches the first screen, and nothing replaces it", async () => {
    setPhone(true);
    lastVisitDaysAgo(8);
    pickFact = { id: 2, text: "fact two as strip" };
    recordToBrowser();
    renderAt("/hot");
    await waitFor(() => expect(screen.getByTestId("returning-strip")).toBeTruthy());
    fireEvent.click(screen.getByRole("link", { name: "Freshly Minted" }));
    await waitFor(() => expect(screen.queryByTestId("returning-strip")).toBeNull());
    expect(pickBodies).toHaveLength(1);
  });
});
