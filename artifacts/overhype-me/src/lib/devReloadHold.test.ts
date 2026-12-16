import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installDevReloadHold, type HotLike } from "./devReloadHold";

function fakeHot() {
  const handlers: Array<() => void | Promise<void>> = [];
  const hot: HotLike = { on: (_e, cb) => { handlers.push(cb); } };
  return { hot, handlers };
}

describe("installDevReloadHold", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("registers one listener for Vite's link-lost event", () => {
    const { hot, handlers } = fakeHot();
    installDevReloadHold(hot);
    expect(handlers).toHaveLength(1);
  });

  it("never lets Vite's reload run: the listener's promise does not settle, however long the page waits", async () => {
    const { hot, handlers } = fakeHot();
    installDevReloadHold(hot);
    const held = handlers[0]();
    expect(held).toBeInstanceOf(Promise);
    let settled = false;
    void (held as Promise<void>).then(() => { settled = true; }, () => { settled = true; });
    await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000);
    expect(settled).toBe(false);
  });

  it("adds nothing to the page", () => {
    const { hot, handlers } = fakeHot();
    const before = document.body.innerHTML;
    installDevReloadHold(hot);
    void handlers[0]();
    expect(document.body.innerHTML).toBe(before);
  });
});
