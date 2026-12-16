import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BAR_ID, droppedByAbsence, FROZEN_GAP_MS, installDevReloadHold, RECENT_RETURN_MS, type HotLike } from "./devReloadHold";

function fakeHot() {
  let handler: (() => void | Promise<void>) | undefined;
  const hot: HotLike = { on: (_e, cb) => { handler = cb; } };
  return { hot, fire: () => handler!() };
}

function setHidden(hidden: boolean) {
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (hidden ? "hidden" : "visible") });
}

describe("droppedByAbsence", () => {
  const now = 100_000;
  it("is false for a drop while the page is in plain view", () => {
    expect(droppedByAbsence(now, { hidden: false, lastTick: now - 500, lastReturn: 0 })).toBe(false);
  });
  it("is true while hidden, after a frozen gap, or just after a return", () => {
    expect(droppedByAbsence(now, { hidden: true, lastTick: now, lastReturn: 0 })).toBe(true);
    expect(droppedByAbsence(now, { hidden: false, lastTick: now - FROZEN_GAP_MS - 1, lastReturn: 0 })).toBe(true);
    expect(droppedByAbsence(now, { hidden: false, lastTick: now, lastReturn: now - RECENT_RETURN_MS + 1 })).toBe(true);
  });
});

describe("installDevReloadHold", () => {
  beforeEach(() => { vi.useFakeTimers(); setHidden(false); });
  afterEach(() => { vi.useRealTimers(); document.getElementById(BAR_ID)?.remove(); });

  it("lets Vite reload at once when the link drops in plain view (desktop dev-server restart)", () => {
    const { hot, fire } = fakeHot();
    installDevReloadHold(hot);
    vi.advanceTimersByTime(10_000);
    expect(fire()).toBeUndefined();
    expect(document.getElementById(BAR_ID)).toBeNull();
  });

  it("holds Vite's reload after the page came back from the background, until the bar is tapped", async () => {
    const { hot, fire } = fakeHot();
    installDevReloadHold(hot);
    vi.advanceTimersByTime(10_000);
    setHidden(true);
    document.dispatchEvent(new Event("visibilitychange"));
    setHidden(false);
    document.dispatchEvent(new Event("visibilitychange"));

    const held = fire();
    expect(held).toBeInstanceOf(Promise);
    let settled = false;
    void (held as Promise<void>).then(() => { settled = true; });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(settled).toBe(false);

    document.getElementById(BAR_ID)!.click();
    await Promise.resolve();
    expect(settled).toBe(true);
  });

  it("holds after a freeze the page never saw as hidden (timer gap)", () => {
    const { hot, fire } = fakeHot();
    installDevReloadHold(hot);
    vi.advanceTimersByTime(2_000);
    // The clock jumps with no timer beats, as when the content process was suspended.
    vi.setSystemTime(Date.now() + 30_000);
    expect(fire()).toBeInstanceOf(Promise);
  });
});
