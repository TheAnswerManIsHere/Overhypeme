/** A membership's Hypium still on its way (docs/plans/PLAN_UPGRADE_RETURN.md, PI-3). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const auth = vi.hoisted(() => ({ user: { id: "u1" } as { id: string } | null }));
vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ user: auth.user }) }));

import { HypiumArrivalWatcher } from "./HypiumArrivalWatcher";
import { hypiumArrived, hypiumArriving, readArrival, useHypiumArriving } from "@/lib/hypiumArrival";
import { CREDITS_REFRESH_MS } from "@/components/account/creditsQuery";

const Says = () => <p data-testid="says">{useHypiumArriving() ? "on its way" : "nothing"}</p>;
let answer: () => Promise<Response>;
const ok = (body: unknown) => Promise.resolve({ ok: true, json: async () => body } as Response);
const reads = () => vi.mocked(fetch).mock.calls.length;

function show() {
  const client = new QueryClient();
  const invalidated = vi.spyOn(client, "invalidateQueries");
  render(<QueryClientProvider client={client}><HypiumArrivalWatcher /><Says /></QueryClientProvider>);
  return invalidated;
}

beforeEach(() => {
  vi.useFakeTimers(); window.localStorage.clear(); auth.user = { id: "u1" };
  vi.stubGlobal("fetch", vi.fn(() => answer()));
});
afterEach(() => { act(() => hypiumArrived()); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("Hypium on its way", () => {
  it("asks every few seconds for a minute, then as often as the balance is read, through failed reads, until it arrives", async () => {
    answer = () => ok({ hypium: "outstanding" });
    hypiumArriving({ userId: "u1", priceId: "price_y", attemptId: "a-1" });
    const invalidated = show();
    expect(screen.getByTestId("says").textContent).toBe("on its way");
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(reads()).toBeGreaterThanOrEqual(18);
    expect(vi.mocked(fetch).mock.calls[0]![0]).toBe("/api/stripe/checkout/attempt?price=price_y&attempt=a-1");
    const minute = reads();
    answer = () => Promise.reject(new Error("offline"));
    await act(async () => { await vi.advanceTimersByTimeAsync(2 * CREDITS_REFRESH_MS + 4_000); });
    expect(reads() - minute).toBeLessThanOrEqual(3);
    expect(screen.getByTestId("says").textContent, "a failed read is not an arrival").toBe("on its way");
    expect(invalidated).not.toHaveBeenCalled();
    answer = () => ok({ hypium: "arrived" });
    await act(async () => { await vi.advanceTimersByTimeAsync(CREDITS_REFRESH_MS + 1); });
    expect(screen.getByTestId("says").textContent).toBe("nothing");
    expect(invalidated.mock.calls.map(([f]) => (f as { queryKey: unknown[] }).queryKey)).toEqual([["my-credits"], ["member-pictures", "options"]]);
    const done = reads();
    await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
    expect(reads(), "and then it stops asking").toBe(done);
  });

  it("is still on its way after a day, in a tab left open and after a reload, and ends only when it arrives", async () => {
    answer = () => ok({ hypium: "outstanding" });
    hypiumArriving({ userId: "u1", priceId: "price_y", attemptId: "a-1" });
    show();
    // The computer sleeps past a day, then wakes.
    vi.setSystemTime(Date.now() + 25 * 60 * 60 * 1000);
    await act(async () => { await vi.advanceTimersByTimeAsync(CREDITS_REFRESH_MS + 1); });
    expect(screen.getByTestId("says").textContent).toBe("on its way");
    vi.resetModules();
    const reloaded = await import("@/lib/hypiumArrival");
    const Reloaded = () => <p data-testid="reloaded">{reloaded.useHypiumArriving() ? "on its way" : "nothing"}</p>;
    render(<Reloaded />);
    expect(screen.getByTestId("reloaded").textContent).toBe("on its way");
    answer = () => ok({ hypium: "arrived" });
    await act(async () => { await vi.advanceTimersByTimeAsync(CREDITS_REFRESH_MS + 1); });
    expect(screen.getByTestId("says").textContent).toBe("nothing");
  });

  it("when another tab saw it arrive first, this page reads its own cost again before it stops saying so", async () => {
    answer = () => ok({ hypium: "outstanding" });
    hypiumArriving({ userId: "u1", priceId: "price_y", attemptId: "a-1" });
    const invalidated = show();
    let saidWhenRead: string | null = null;
    invalidated.mockImplementation(async () => { saidWhenRead = screen.getByTestId("says").textContent; });
    answer = () => ok({ hypium: "arrived" });
    window.localStorage.clear();
    await act(async () => { window.dispatchEvent(new StorageEvent("storage", { key: "overhype.hypiumArriving", newValue: null })); await vi.advanceTimersByTimeAsync(0); });
    expect(saidWhenRead).toBe("on its way");
    expect(invalidated).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId("says").textContent).toBe("nothing");
  });

  it("is said to no other account", () => {
    answer = () => ok({ hypium: "outstanding" });
    hypiumArriving({ userId: "u1", priceId: "price_y", attemptId: "a-1" });
    auth.user = { id: "u2" };
    show();
    expect(screen.getByTestId("says").textContent).toBe("nothing");
  });

  it("an answer that does not say, or cannot be read, is never taken as outstanding", async () => {
    for (const f of [() => ok({ state: "completed" }), () => Promise.resolve({ ok: false } as Response), () => Promise.reject(new Error("x"))]) {
      answer = f as () => Promise<Response>;
      expect(await readArrival("price_y", "a-1")).toBe("unread");
    }
  });
});
