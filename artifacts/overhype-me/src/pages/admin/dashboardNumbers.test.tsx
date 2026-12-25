/**
 * The dashboard's numbers keep their last good reading when a refresh fails,
 * and say so with that reading's age; a recovery clears the notice (PR #1518
 * round 1, finding 4789458368).
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, act } from "@testing-library/react";
import { Numbers } from "./index";

const NUMBERS = {
  windows: { current: { from: "2026-11-26", to: "2026-12-02" }, previous: { from: "2026-11-19", to: "2026-11-25" }, timeZone: "UTC" },
  newMembers: { status: "ok", data: { current: 23, previous: 17 } },
  factsSubmitted: { status: "ok", data: { current: 1, previous: 0 } },
  overhypesMade: { status: "ok", data: { current: 1, previous: 0 } },
  shares: { status: "ok", data: { current: 1, previous: 0 } },
  linkOpens: { status: "ok", data: { current: null, previous: null } },
  aiImages: { status: "ok", data: { current: 1, previous: 0 } },
  payingMembers: { status: "ok", data: { now: 6, joined: 2, cancelled: 0 } },
  money: { status: "unavailable" },
};

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("Numbers", () => {
  it("keeps the last reading through a failed refresh, says so, and clears on recovery", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const replies = [
      new Response(JSON.stringify(NUMBERS), { status: 200 }),
      new Response(JSON.stringify({ error: "down" }), { status: 500 }),
      new Response(JSON.stringify(NUMBERS), { status: 200 }),
    ];
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(replies.shift()!)));
    render(<Numbers />);
    expect(await screen.findByText("23")).toBeTruthy();
    expect(screen.queryByTestId("numbers-stale")).toBeNull();

    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(await screen.findByTestId("numbers-stale")).toBeTruthy();
    expect(screen.getByText("23")).toBeTruthy();

    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(screen.queryByTestId("numbers-stale")).toBeNull();
  });
});
