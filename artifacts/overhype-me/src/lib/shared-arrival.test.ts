/**
 * @purpose Proves the tab remembers a visit that began on something shared (Issue #1541): a shared Overhype, a shared AI Image or a personalised link marks it, an ordinary landing does not, and the mark survives a reload of the same tab after the share parameters are stripped.
 * @subsystem accounts-auth
 */
import { afterEach, describe, expect, it } from "vitest";
import { isSharedArrival, recordSharedArrival, resetSharedArrivalForTests } from "./shared-arrival";

function memoryStorage() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
}

afterEach(() => resetSharedArrivalForTests());

describe("shared arrival (Issue #1541)", () => {
  it("marks the tab for a shared Overhype, a shared AI Image or a personalised link, and not otherwise", () => {
    for (const [path, personalised, expected] of [["/o/abc", false, true], ["/i/abc?x=1", false, true], ["/facts/1", true, true], ["/facts/1", false, false], ["/o/abc/edit", false, false], ["/", false, false]] as const) {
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
    recordSharedArrival("/o/abc", false, null);
    expect(isSharedArrival(null)).toBe(true);
  });
});
