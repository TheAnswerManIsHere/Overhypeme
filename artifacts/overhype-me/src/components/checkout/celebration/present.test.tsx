/**
 * What becomes of a purchase's one celebration, however its return ends (docs/plans/PLAN_PURCHASE_CELEBRATION.md, the
 * table under "Once"): played and spent, or answered another way and never kept for a surprise later. The browser's
 * storage and the drawing are stood in for; the real ones are the locked acceptance tests'.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render, waitFor } from "@testing-library/react";

const earned = vi.hoisted(() => ({ openEarned: vi.fn(), spendPurchase: vi.fn(), retirePurchase: vi.fn() }));
vi.mock("./earned", () => earned);
const stage = vi.hoisted(() => ({ lettersReady: vi.fn(), celebrate: vi.fn() }));
vi.mock("./stage", () => stage);
const auth = vi.hoisted(() => ({ value: { user: { id: "u1", displayName: "Casey" } as { id: string; displayName: string } | null, isLoading: false } }));
vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => auth.value }));
const toast = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/use-toast", () => ({ toast }));

import { giveWay, present, type Verified } from "./present";
import { handOver, PurchaseCelebration } from "./PurchaseCelebration";
import { isCelebrating } from "./showing";

const bought: Verified = { attemptId: "a1", userId: "u1", sessionId: "cs_1", purchase: { legendary: false, hy: 10, period: null, words: "10 Hy added." } };
let who: string | null, there: boolean;
const say = vi.fn();
const around = { account: () => (who ? { id: who, name: "Casey" } : null), stillThere: () => there, say };

beforeEach(() => {
  who = "u1"; there = true;
  for (const f of [say, toast, ...Object.values(earned), ...Object.values(stage)]) f.mockReset();
  earned.openEarned.mockResolvedValue({ close: vi.fn() });
  earned.retirePurchase.mockResolvedValue(undefined);
  earned.spendPurchase.mockResolvedValue({ seed: 1, ordinal: 0 });
  stage.lettersReady.mockResolvedValue(undefined);
  stage.celebrate.mockImplementation((o: { onClosed: (how: string) => void }) => { o.onClosed("ended"); return () => undefined; });
  auth.value = { user: { id: "u1", displayName: "Casey" }, isLoading: false };
  window.sessionStorage.clear();
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const played = () => stage.celebrate.mock.calls.length, retired = () => earned.retirePurchase.mock.calls.map((c) => c[0] as string);

it("ready, on the page, the same account: spent, and played", async () => {
  await present(bought, around);
  expect([played(), earned.spendPurchase.mock.calls.length, say.mock.calls.length]).toEqual([1, 1, 0]);
});

it("the server named nothing to celebrate: the short message, and it cannot play when the old checkout is opened again", async () => {
  await present({ ...bought, purchase: null }, around);
  expect(say).toHaveBeenCalledExactlyOnceWith(false);
  expect([played(), retired()]).toEqual([0, ["a1"]]);
});

it("its code is late: the short message after a second, retired, and it does not play when the code comes", async () => {
  vi.useFakeTimers();
  let come = () => {};
  stage.lettersReady.mockReturnValue(new Promise<void>((r) => { come = r; }));
  const done = present(bought, around);
  await vi.advanceTimersByTimeAsync(1_100);
  await done;
  come();
  await vi.advanceTimersByTimeAsync(1_000);
  expect(say).toHaveBeenCalledExactlyOnceWith(false);
  expect([played(), retired(), earned.spendPurchase.mock.calls.length]).toEqual([0, ["a1"], 0]);
  expect(isCelebrating(), "and whatever waits for a celebration to go no longer waits").toBe(false);
});

for (const [why, change] of [["another account", () => { who = "u2"; }], ["signed out", () => { who = null; }], ["moved on", () => { there = false; }]] as const) {
  it(`${why} before it could play: nothing more is said or shown, and it is retired`, async () => {
    stage.lettersReady.mockImplementation(async () => { change(); });
    await present(bought, around);
    expect([played(), say.mock.calls.length, retired(), earned.spendPurchase.mock.calls.length]).toEqual([0, 0, ["a1"], 0]);
  });
}

it("the page asks the buyer something while it is getting ready: the short message, never over the question", async () => {
  stage.lettersReady.mockImplementation(async () => { giveWay(); });
  await present(bought, around);
  expect(say).toHaveBeenCalledExactlyOnceWith(false);
  expect([played(), retired()]).toEqual([0, ["a1"]]);
});

it("the page asks the buyer something while its turn is being stored: the short message, and the next purchase is celebrated", async () => {
  earned.spendPurchase.mockImplementationOnce(async () => { giveWay(); return { seed: 1, ordinal: 0 }; });
  await present(bought, around);
  expect(say).toHaveBeenCalledExactlyOnceWith(false);
  expect(played()).toBe(0);
  await present({ ...bought, attemptId: "a2" }, around);
  expect(played()).toBe(1);
});

it("another tab was first, or this browser does not remember it: the short message", async () => {
  earned.spendPurchase.mockResolvedValue(null);
  await present(bought, around);
  expect(say).toHaveBeenCalledExactlyOnceWith(false);
  expect(played()).toBe(0);
});

it("the browser is slow to store the turn: once spent it is still shown", async () => {
  vi.useFakeTimers();
  earned.spendPurchase.mockReturnValue(new Promise((r) => setTimeout(() => r({ seed: 1, ordinal: 0 }), 5_000)));
  const done = present(bought, around);
  await vi.advanceTimersByTimeAsync(5_100);
  await done;
  expect([played(), say.mock.calls.length]).toEqual([1, 0]);
});

for (const [whose, user] of [["another account", { id: "u2", displayName: "Someone" }], ["nobody", null]] as const) {
  it(`a full page load that ends signed in as ${whose}: nothing is said or shown, and it is retired`, async () => {
    window.history.replaceState(null, "", "/search");
    handOver({ ...bought, path: "/search", words: "10 Hy added." });
    auth.value = { user, isLoading: false };
    render(<PurchaseCelebration />);
    await waitFor(() => expect(retired()).toEqual(["a1"]));
    expect([played(), toast.mock.calls.length]).toEqual([0, 0]);
  });
}
