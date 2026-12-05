/**
 * The seen list on the browser side (Issue #1616, increment 3; plan
 * docs/plans/PLAN_FACTS_PAGE_FOUR_TABS.md, Testing Plan, "Seen list"):
 *   - signed out, a display goes into this browser's history and dates its
 *     last display; nothing reaches the server; the old random-fact key is
 *     read in once; the history keeps the newest 1000;
 *   - the previous visit is captured once per session, before that session
 *     records anything, so a re-display never hides a week's absence;
 *   - for a member whose account keeps a seen list, the last visit is read
 *     before any display is sent, displays queued meanwhile are sent, and what
 *     the browser recorded joins the account at each sign-in until it lands
 *     (PR #1652, round 1); a member's displays date this browser's last visit;
 *   - a member whose account keeps none (not eligible) records in the browser.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  browserSeen, getVisit, MAX_BROWSER_SEEN, recordDisplay, recordToAccount, recordToBrowser, resetSeenFactsForTest,
} from "./seenFacts";

type Call = { method: string; path: string; body: unknown };
let calls: Call[] = [];
let lastVisit: { recording: boolean; lastVisitAt: string | null } = { recording: true, lastVisitAt: null };

function stubFetch() {
  calls = [];
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input, "http://localhost");
    calls.push({ method: init?.method ?? "GET", path: url.pathname, body: init?.body ? JSON.parse(String(init.body)) : null });
    const body = url.pathname === "/api/fact-views/last-visit" ? lastVisit : { recorded: 0 };
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  }));
}

const posted = () => calls.filter((c) => c.method === "POST" && c.path === "/api/fact-views").flatMap((c) => (c.body as { factIds: number[] }).factIds);

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  resetSeenFactsForTest();
  lastVisit = { recording: true, lastVisitAt: null };
  stubFetch();
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("signed out: this browser's history", () => {
  it("records a display in the browser, dates it, and sends nothing", () => {
    recordToBrowser();
    recordDisplay(7);
    recordDisplay(9);
    expect(browserSeen()).toEqual([7, 9]);
    expect(Number(localStorage.getItem("overhype_last_display_at"))).toBeGreaterThan(0);
    expect(calls).toEqual([]);
  });

  it("reads the old random-fact history in once", () => {
    localStorage.setItem("overhype_hero_seen", JSON.stringify([3, 4]));
    recordToBrowser();
    recordDisplay(5);
    expect(browserSeen()).toEqual([3, 4, 5]);
    localStorage.setItem("overhype_hero_seen", JSON.stringify([99]));
    expect(browserSeen()).toEqual([3, 4, 5]);
  });

  it("keeps the newest ids, at most the bound", () => {
    localStorage.setItem("overhype_seen_facts", JSON.stringify(Array.from({ length: MAX_BROWSER_SEEN }, (_, i) => i + 1)));
    recordToBrowser();
    recordDisplay(5000);
    const seen = browserSeen();
    expect(seen).toHaveLength(MAX_BROWSER_SEEN);
    expect(seen[0]).toBe(2);
    expect(seen.at(-1)).toBe(5000);
  });

  it("captures the previous visit once per session, before this session's displays", () => {
    const eightDaysAgo = Date.now() - 8 * 86_400_000;
    localStorage.setItem("overhype_last_display_at", String(eightDaysAgo));
    recordToBrowser();
    expect(getVisit()).toEqual({ ready: true, prevVisitAt: eightDaysAgo });
    recordDisplay(1);
    // A new page load in the same session (the module's state forgotten) keeps the captured value.
    resetSeenFactsForTest();
    recordToBrowser();
    expect(getVisit().prevVisitAt).toBe(eightDaysAgo);
  });

  it("has no previous visit when none was ever recorded", () => {
    recordToBrowser();
    expect(getVisit()).toEqual({ ready: true, prevVisitAt: null });
  });
});

describe("a member whose account keeps a seen list", () => {
  it("reads the last visit before sending any display, then sends the displays queued meanwhile", async () => {
    vi.useFakeTimers();
    const nineDaysAgo = new Date(Date.now() - 9 * 86_400_000).toISOString();
    lastVisit = { recording: true, lastVisitAt: nineDaysAgo };
    recordDisplay(11);
    const settled = recordToAccount("u1");
    recordDisplay(12);
    await settled;
    expect(calls[0]?.path).toBe("/api/fact-views/last-visit");
    expect(getVisit()).toEqual({ ready: true, prevVisitAt: Date.parse(nineDaysAgo) });
    expect(posted()).toEqual([11, 12]);
    recordDisplay(13);
    expect(posted()).toEqual([11, 12]);
    await vi.advanceTimersByTimeAsync(2500);
    expect(posted()).toEqual([11, 12, 13]);
    expect(browserSeen()).toEqual([]);
  });

  it("joins what the browser recorded at sign-in, and again at a later sign-in for what it recorded since", async () => {
    localStorage.setItem("overhype_seen_unsent", JSON.stringify([1, 2, 3]));
    await recordToAccount("u2");
    expect(posted()).toEqual([1, 2, 3]);
    // Signed out again, in a new page load: a fact read there waits for the account.
    resetSeenFactsForTest();
    stubFetch();
    recordToBrowser();
    recordDisplay(4);
    resetSeenFactsForTest();
    stubFetch();
    await recordToAccount("u2");
    expect(posted()).toEqual([4]);
    // Landed: nothing is sent a third time.
    resetSeenFactsForTest();
    stubFetch();
    await recordToAccount("u2");
    expect(posted()).toEqual([]);
  });

  it("joins the old random-fact history at a first sign-in, with nothing read before it, and not again", async () => {
    localStorage.setItem("overhype_hero_seen", JSON.stringify([3, 4]));
    await recordToAccount("u9");
    expect(posted()).toEqual([3, 4]);
    resetSeenFactsForTest();
    stubFetch();
    await recordToAccount("u9");
    expect(posted()).toEqual([]);
  });

  it("joins a display made signed out earlier in the same page load", async () => {
    recordToBrowser();
    recordDisplay(8);
    await recordToAccount("u6");
    expect(posted()).toEqual([8]);
  });

  it("keeps what failed to send, and sends it with the next sign-in", async () => {
    localStorage.setItem("overhype_seen_unsent", JSON.stringify([5]));
    vi.stubGlobal("fetch", vi.fn(async (input: string) => {
      const url = new URL(input, "http://localhost");
      if (url.pathname === "/api/fact-views/last-visit") return new Response(JSON.stringify(lastVisit), { status: 200, headers: { "content-type": "application/json" } });
      return new Response("{}", { status: 503, headers: { "content-type": "application/json" } });
    }));
    await recordToAccount("u7");
    resetSeenFactsForTest();
    stubFetch();
    await recordToAccount("u7");
    expect(posted()).toEqual([5]);
  });

  it("dates this browser's last visit with the member's displays, keeping no ids in it", async () => {
    vi.useFakeTimers();
    await recordToAccount("u8");
    recordDisplay(31);
    await vi.advanceTimersByTimeAsync(2500);
    expect(Number(localStorage.getItem("overhype_last_display_at"))).toBeGreaterThan(Date.now() - 60_000);
    expect(browserSeen()).toEqual([]);
    // A signed-out session that follows (a lapsed sign-in) is not a week away.
    sessionStorage.clear();
    resetSeenFactsForTest();
    recordToBrowser();
    expect(getVisit().prevVisitAt).toBeGreaterThan(Date.now() - 60_000);
  });

  it("sends at most 100 ids per recording", async () => {
    localStorage.setItem("overhype_seen_unsent", JSON.stringify(Array.from({ length: 250 }, (_, i) => i + 1)));
    await recordToAccount("u3");
    const sizes = calls.filter((c) => c.method === "POST").map((c) => (c.body as { factIds: number[] }).factIds.length);
    expect(sizes).toEqual([100, 100, 50]);
  });

  it("keeps the session's captured last visit even after this session's displays are recorded", async () => {
    lastVisit = { recording: true, lastVisitAt: new Date(Date.now() - 8 * 86_400_000).toISOString() };
    await recordToAccount("u4");
    const captured = getVisit().prevVisitAt;
    lastVisit = { recording: true, lastVisitAt: new Date().toISOString() };
    resetSeenFactsForTest();
    await recordToAccount("u4");
    expect(getVisit().prevVisitAt).toBe(captured);
  });
});

describe("a member whose account keeps no seen list", () => {
  it("records in the browser and sends nothing", async () => {
    lastVisit = { recording: false, lastVisitAt: null };
    await recordToAccount("u5");
    recordDisplay(21);
    expect(browserSeen()).toEqual([21]);
    expect(posted()).toEqual([]);
  });
});
