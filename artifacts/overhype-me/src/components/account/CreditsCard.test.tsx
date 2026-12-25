/**
 * @purpose The Profile page's Credits card (Issue #1461; AI Image wording and link, #1491): the balance and each change in plain words with its signed amount and balance after it, the below-zero note, the empty, loading and failed states, Show more replacing what is shown with one fresh reading, a failed Show more keeping the loaded lines, and a re-read while on screen bringing a late membership grant.
 * @subsystem membership
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup as cleanupCard, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { MemberCreditLine, MemberCreditStatement } from "@workspace/api-zod";
import { CreditsCard } from "./CreditsCard";
import { CREDITS_REFRESH_MS } from "./creditsQuery";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const line = (id: number, kind: MemberCreditLine["kind"], credits: number, balanceAfter: number, picture: MemberCreditLine["picture"] = null, facts: MemberCreditLine["facts"] = null): MemberCreditLine =>
  ({ id, kind, credits, balanceAfter, createdAt: "2026-12-01T12:00:00.000Z", picture, facts });

function renderCard() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><CreditsCard /></QueryClientProvider>);
}

type Answer = MemberCreditStatement | { status: number };
function stub(answer: (limit: number, call: number) => Answer) {
  let call = 0;
  const fn = vi.fn(async (url: string) => {
    const limit = Number(new URL(url, "http://x").searchParams.get("limit"));
    const a = answer(limit, call++);
    if ("status" in a) return { ok: false, status: a.status, json: async () => ({ error: "boom" }) } as Response;
    return { ok: true, status: 200, json: async () => a } as Response;
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

const texts = () => screen.getAllByTestId("profile-credits-line").map((li) => li.textContent);

describe("CreditsCard", () => {
  it("shows the balance and every change in words, with its amount and the balance after it; an AI Image's line opens its own page (#1491)", async () => {
    stub(() => ({
      balance: 5, hasOlder: false, matches: null, lines: [
        line(5, "picture", 0, 5, { state: "returned", slug: null }),
        line(4, "picture", -1, 5, { state: "delivered", slug: "abc123" }),
        line(3, "admin_debit", -1, 6),
        line(2, "pack_grant", 6, 7, null, { purchase: "pack", plan: null, packs: 3, cause: null }),
        line(1, "free_grant", 1, 1),
      ],
    }));
    renderCard();
    expect((await screen.findByTestId("profile-credits-balance")).textContent).toBe("5 Hy");
    const t = texts();
    expect(t[0]).toContain("Your AI Image couldn't be made, so we returned the 1 Hy it cost");
    expect(t[0]).toContain("±0");
    expect(t[1]).toContain("You generated an AI Image");
    expect(t[1]).not.toContain("Picture");
    expect(t[1]).toContain("−1");
    expect(t[2]).toContain("Overhype.me support removed Hypium from your account");
    expect(t[3]).toContain("You bought 3 Hypium packs");
    expect(t[3]).toContain("+6");
    expect(t[3]).toContain("balance 7");
    expect(t[4]).toContain("Free Hypium for verifying your account");
    const link = within(screen.getAllByTestId("profile-credits-line")[1]!).getByRole("link");
    expect(link.getAttribute("href")).toBe("/i/abc123");
    expect(within(screen.getAllByTestId("profile-credits-line")[0]!).queryByRole("link")).toBeNull();
    expect(screen.queryByTestId("profile-credits-below-zero")).toBeNull();
    expect(screen.queryByText("Show more")).toBeNull();
  });

  it("explains a balance below zero", async () => {
    stub(() => ({ balance: -2, hasOlder: false, matches: null, lines: [
      line(2, "reversal", -5, -2, null, { purchase: "membership", plan: "annual", packs: null, cause: "refund" }),
      line(1, "membership_grant", 3, 3, null, { purchase: "membership", plan: "annual", packs: null, cause: null }),
    ] }));
    renderCard();
    expect((await screen.findByTestId("profile-credits-below-zero")).textContent).toMatch(/refund or payment dispute.*a new AI Image waits/);
    expect(texts()[0]).toContain("Taken back because your payment for Legendary Annual was refunded");
    expect(texts()[1]).toContain("Legendary Annual Hypium from this year's membership payment");
  });

  it("says so when there are no changes yet", async () => {
    stub(() => ({ balance: 0, hasOlder: false, matches: null, lines: [] }));
    renderCard();
    expect(await screen.findByText(/^No Hypium changes yet\./)).toBeTruthy();
  });

  it("shows a retry when the first read fails, and loads on retry", async () => {
    stub((_, call) => (call === 0 ? { status: 500 } : { balance: 1, hasOlder: false, matches: null, lines: [line(1, "free_grant", 1, 1)] }));
    renderCard();
    fireEvent.click(await screen.findByText("Try again"));
    expect((await screen.findByTestId("profile-credits-balance")).textContent).toBe("1 Hy");
  });

  it("Show more asks for more of the newest lines and replaces what is shown with that one reading", async () => {
    const fn = stub((limit) => limit === 10
      ? { balance: 12, hasOlder: true, matches: null, lines: Array.from({ length: 10 }, (_, i) => line(20 - i, "admin_grant", 1, 12 - i)) }
      // A changed ledger between the two reads: the second answer stands on its own.
      : { balance: 13, hasOlder: false, matches: null, lines: Array.from({ length: 13 }, (_, i) => line(30 - i, "admin_grant", 1, 13 - i)) });
    renderCard();
    await screen.findByTestId("profile-credits-balance");
    expect(texts()).toHaveLength(10);
    fireEvent.click(screen.getByText("Show more"));
    await waitFor(() => expect(texts()).toHaveLength(13));
    expect(screen.getByTestId("profile-credits-balance").textContent).toBe("13 Hy");
    expect(texts()[0]).toContain("balance 13");
    expect(fn).toHaveBeenLastCalledWith("/api/me/credits?limit=20", expect.anything());
    expect(screen.queryByText("Show more")).toBeNull();
  });

  it("a failed Show more keeps the loaded lines and offers a retry", async () => {
    stub((limit) => (limit === 10 ? { balance: 10, hasOlder: true, matches: null, lines: Array.from({ length: 10 }, (_, i) => line(10 - i, "admin_grant", 1, 10 - i)) } : { status: 500 }));
    renderCard();
    await screen.findByTestId("profile-credits-balance");
    fireEvent.click(screen.getByText("Show more"));
    expect(await screen.findByText("Couldn't load older changes.")).toBeTruthy();
    expect(texts()).toHaveLength(10);
  });

  it("re-reads while on screen, so a membership's credits granted after confirmation appear on their own", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    stub((_, call) => (call === 0
      ? { balance: 1, hasOlder: false, matches: null, lines: [line(1, "free_grant", 1, 1)] }
      : { balance: 31, hasOlder: false, matches: null, lines: [line(2, "membership_grant", 30, 31), line(1, "free_grant", 1, 1)] }));
    renderCard();
    expect((await screen.findByTestId("profile-credits-balance")).textContent).toBe("1 Hy");
    await act(async () => { await vi.advanceTimersByTimeAsync(CREDITS_REFRESH_MS + 100); });
    await waitFor(() => expect(screen.getByTestId("profile-credits-balance").textContent).toBe("31 Hy"));
    expect(texts()[0]).toContain("Legendary Hypium from a membership payment");
  });

  it("offers Get more Hypium, to the Hypium pack, while loading, after a failed read and once loaded (#1502)", async () => {
    const link = () => screen.getByTestId("profile-credits-get-more");
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));
    const loading = renderCard();
    expect(link().getAttribute("href")).toBe("/pricing?from=%2F#credits");
    loading.unmount();

    stub(() => ({ status: 500 }));
    const failed = renderCard();
    await screen.findByText("Couldn't load your Hypium.");
    expect(link().getAttribute("href")).toBe("/pricing?from=%2F#credits");
    failed.unmount();

    stub(() => ({ balance: 3, hasOlder: false, matches: null, lines: [] }));
    renderCard();
    await screen.findByTestId("profile-credits-balance");
    expect(link().getAttribute("href")).toBe("/pricing?from=%2F#credits");
    expect(link().textContent).toContain("Get more Hypium");
  });

  it("keeps re-reading while a filter is on, so a late grant reaches the balance (PR #1658 round 1)", async () => {
    window.history.replaceState(null, "", "/profile?q=membership");
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      stub((_, call) => (call === 0
        ? { balance: 1, hasOlder: false, matches: 0, lines: [] }
        : { balance: 31, hasOlder: false, matches: 1, lines: [line(2, "membership_grant", 30, 31)] }));
      renderCard();
      expect((await screen.findByTestId("profile-credits-balance")).textContent).toBe("1 Hy");
      await act(async () => { await vi.advanceTimersByTimeAsync(CREDITS_REFRESH_MS + 100); });
      await waitFor(() => expect(screen.getByTestId("profile-credits-balance").textContent).toBe("31 Hy"));
      expect(texts()[0]).toContain("Legendary Hypium from a membership payment");
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });

  it("filters the history on the server by the address's words, keeps the account balance, and says when nothing matches (plan PLAN_SEARCH_AND_FILTER.md §3)", async () => {
    window.history.replaceState(null, "", "/profile?q=pack");
    try {
      const fn = stub(() => ({ balance: 9, hasOlder: false, matches: 1, lines: [line(2, "pack_grant", 6, 7)] }));
      renderCard();
      expect((await screen.findByTestId("profile-credits-balance")).textContent).toBe("9 Hy");
      expect(String(fn.mock.calls[0]![0])).toContain("q=pack");
      expect(texts()).toHaveLength(1);
      expect(texts()[0]).toContain("balance 7");
      expect(screen.getByTestId("list-filter-count").textContent).toBe("1 match");
      cleanupCard();
      stub(() => ({ balance: 9, hasOlder: false, matches: 0, lines: [] }));
      renderCard();
      expect(await screen.findByText('Nothing here matches "pack".')).toBeTruthy();
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });
});
