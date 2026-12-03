/**
 * @purpose Proves the tab remembers a visit that began on something shared (Issue #1541): a shared meme, a shared Overhype or a personalised link marks it, an ordinary landing does not, and the mark survives a reload of the same tab after the share parameters are stripped.
 * @subsystem accounts-auth
 */
import { afterEach, describe, expect, it } from "vitest";
import { isSharedArrival, isSharedLandingPath, recordSharedArrival, resetSharedArrivalForTests } from "./shared-arrival";

function memoryStorage() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}

afterEach(() => resetSharedArrivalForTests());

describe("shared arrival (Issue #1541)", () => {
  it("knows a shared item's page", () => {
    expect(isSharedLandingPath("/m/abc")).toBe(true);
    expect(isSharedLandingPath("/o/xyz?x=1")).toBe(true);
    for (const p of ["/facts/1", "/", "/m", "/m/abc/edit", "/login"]) expect(isSharedLandingPath(p)).toBe(false);
  });

  it("marks the tab for a shared meme, a shared Overhype or a personalised link, and not otherwise", () => {
    for (const [path, personalised, expected] of [["/m/abc", false, true], ["/o/abc", false, true], ["/facts/1", true, true], ["/facts/1", false, false]] as const) {
      resetSharedArrivalForTests();
      const store = memoryStorage();
      recordSharedArrival(path, personalised, store);
      expect(isSharedArrival(store)).toBe(expected);
    }
  });

  it("survives a reload of the same tab, after the share parameters were stripped", () => {
    const store = memoryStorage();
    recordSharedArrival("/facts/1", true, store);
    resetSharedArrivalForTests(); // the reload: a new page load, same tab storage
    recordSharedArrival("/facts/1", false, store);
    expect(isSharedArrival(store)).toBe(true);
  });

  it("still knows this page load when the tab's storage is unavailable", () => {
    recordSharedArrival("/m/abc", false, null);
    expect(isSharedArrival(null)).toBe(true);
  });
});
