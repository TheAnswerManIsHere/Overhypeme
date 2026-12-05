/**
 * The seen list's destination follows the account's eligibility as it
 * changes in place (Issue #1616, increment 3; PR #1652, round 1): onboarding
 * and accepting the Terms refresh the user without a reload, so a member who
 * becomes eligible records on the account from then on, and one who stops
 * being eligible records in the browser.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";
import { browserSeen, recordDisplay, resetSeenFactsForTest } from "@/lib/seenFacts";
import { SeenRecorder } from "./SeenRecorder";

let auth: { user: { id: string; eligibility?: string } | null; isAuthenticated: boolean; isLoading: boolean } = { user: null, isAuthenticated: false, isLoading: false };
vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => auth }));

let posts: number[][] = [];
let recording = true;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  resetSeenFactsForTest();
  posts = [];
  recording = true;
  vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input, "http://localhost");
    if (url.pathname === "/api/fact-views/last-visit") return new Response(JSON.stringify({ recording, lastVisitAt: null }), { status: 200, headers: { "content-type": "application/json" } });
    if (url.pathname === "/api/fact-views") posts.push((JSON.parse(String(init?.body)) as { factIds: number[] }).factIds);
    return new Response(JSON.stringify({ recorded: 0 }), { status: 200, headers: { "content-type": "application/json" } });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("SeenRecorder", () => {
  it("moves to the account when the member becomes eligible, without a reload", async () => {
    auth = { user: { id: "m1", eligibility: "terms_unaccepted" }, isAuthenticated: true, isLoading: false };
    const view = render(<SeenRecorder />);
    recordDisplay(1);
    expect(browserSeen()).toEqual([1]);
    expect(posts).toEqual([]);

    auth = { user: { id: "m1", eligibility: "eligible" }, isAuthenticated: true, isLoading: false };
    view.rerender(<SeenRecorder />);
    // What the browser held joins the account on entering it.
    await waitFor(() => expect(posts.flat()).toEqual([1]));
  });

  it("moves back to the browser when the member stops being eligible", async () => {
    auth = { user: { id: "m2", eligibility: "eligible" }, isAuthenticated: true, isLoading: false };
    const view = render(<SeenRecorder />);
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.length).toBeGreaterThan(0));
    auth = { user: { id: "m2", eligibility: "suspended" }, isAuthenticated: true, isLoading: false };
    view.rerender(<SeenRecorder />);
    recordDisplay(2);
    expect(browserSeen()).toEqual([2]);
  });
});
