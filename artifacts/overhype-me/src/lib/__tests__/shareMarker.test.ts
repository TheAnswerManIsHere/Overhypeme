/**
 * The share marker (launch Phase 13, increment 1): added once; a page loaded
 * from a shared link sends one beacon per browser session and takes the marker
 * out of the address bar; a page without it sends nothing.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { reportShareOpen, withShareMarker } from "../shareMarker";

describe("withShareMarker", () => {
  it("adds the marker once and keeps the rest of the link", () => {
    const once = withShareMarker("https://overhype.me/facts/12?displayName=Dana&pronouns=she%2Fher");
    expect(new URL(once).searchParams.get("s")).toBe("1");
    expect(new URL(once).searchParams.get("displayName")).toBe("Dana");
    expect(withShareMarker(once)).toBe(once);
  });
});

describe("reportShareOpen", () => {
  const fetchMock = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })));
  beforeEach(() => { vi.stubGlobal("fetch", fetchMock); sessionStorage.clear(); fetchMock.mockClear(); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("sends one beacon per session and removes the marker", () => {
    window.history.replaceState(null, "", "/m/abc?s=1");
    reportShareOpen();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(window.location.search).toBe("");
    window.history.replaceState(null, "", "/o/xyz?s=1");
    reportShareOpen();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("sends nothing from a page that was not shared", () => {
    window.history.replaceState(null, "", "/facts/12?displayName=Dana");
    reportShareOpen();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(window.location.search).toBe("?displayName=Dana");
  });
});
