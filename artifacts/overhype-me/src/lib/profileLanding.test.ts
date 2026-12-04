/**
 * @purpose Which URLs land at a Profile section (Issue #1531), and the landing's own invariants: it waits for a section that mounts late, keeps it in place while the page above it grows, stops the moment the visitor takes over the scroll, and does nothing for any other address.
 * @subsystem frontend-shell
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { isProfileSectionArrival, PROFILE_SECTIONS, profileSectionArrival, useProfileSectionLanding } from "./profileLanding";

describe("profileSectionArrival", () => {
  it("names a section only for /profile with that section's fragment", () => {
    for (const id of Object.values(PROFILE_SECTIONS)) {
      expect(profileSectionArrival("/profile", `#${id}`)).toBe(id);
    }
    expect(profileSectionArrival("/profile", "")).toBeNull();
    expect(profileSectionArrival("/profile", "#credits")).toBeNull();
    expect(profileSectionArrival("/profile", "#")).toBeNull();
    expect(profileSectionArrival("/pricing", "#email")).toBeNull();
    expect(profileSectionArrival("/profile/", "#email")).toBeNull();
    expect(isProfileSectionArrival("/profile", "#delete-account")).toBe(true);
    expect(isProfileSectionArrival("/pricing", "#credits")).toBe(false);
  });
});

describe("useProfileSectionLanding", () => {
  let scrolled: string[];

  beforeEach(() => {
    scrolled = [];
    // Frames run on the next macrotask, so a test can let the page settle with timers.
    vi.useFakeTimers();
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => setTimeout(() => cb(performance.now()), 0) as unknown as number);
    vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
    Element.prototype.scrollIntoView = function (this: Element) { scrolled.push(this.id); };
    // jsdom lays nothing out; a section always reads as off its place, so every alignment scrolls.
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ top: 500 } as DOMRect);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    document.body.innerHTML = "";
    window.history.replaceState(null, "", "/");
  });

  function mount(id: string): HTMLElement {
    const el = document.createElement("div");
    el.id = id;
    document.body.appendChild(el);
    return el;
  }

  it("waits for a section that mounts after the page loads, then lands on it", async () => {
    window.history.replaceState(null, "", "/profile?utm_source=email#email");
    renderHook(() => useProfileSectionLanding());
    await vi.advanceTimersByTimeAsync(50);
    expect(scrolled).toEqual([]);
    mount("email");
    await vi.advanceTimersByTimeAsync(50);
    expect(scrolled).toContain("email");
  });

  it("re-lands while the page above the section is still filling in", async () => {
    window.history.replaceState(null, "", "/profile#membership");
    mount("membership");
    renderHook(() => useProfileSectionLanding());
    await vi.advanceTimersByTimeAsync(50);
    const first = scrolled.length;
    document.body.prepend(document.createElement("section"));
    await vi.advanceTimersByTimeAsync(50);
    expect(scrolled.length).toBeGreaterThan(first);
  });

  it("stops the moment the visitor scrolls, and never pulls them back", async () => {
    window.history.replaceState(null, "", "/profile#account");
    mount("account");
    renderHook(() => useProfileSectionLanding());
    await vi.advanceTimersByTimeAsync(50);
    window.dispatchEvent(new Event("wheel"));
    const after = scrolled.length;
    document.body.prepend(document.createElement("section"));
    await vi.advanceTimersByTimeAsync(50);
    expect(scrolled.length).toBe(after);
  });

  it("stops holding once the page has had time to settle", async () => {
    window.history.replaceState(null, "", "/profile#account");
    mount("account");
    renderHook(() => useProfileSectionLanding());
    await vi.advanceTimersByTimeAsync(30_000);
    const after = scrolled.length;
    document.body.prepend(document.createElement("section"));
    await vi.advanceTimersByTimeAsync(50);
    expect(scrolled.length).toBe(after);
  });

  it("does nothing for plain /profile or an unknown fragment", async () => {
    mount("email");
    for (const url of ["/profile", "/profile#nope", "/pricing#email"]) {
      window.history.replaceState(null, "", url);
      const { unmount } = renderHook(() => useProfileSectionLanding());
      await vi.advanceTimersByTimeAsync(50);
      unmount();
    }
    expect(scrolled).toEqual([]);
  });

  it("lands again on an in-page jump to another section", async () => {
    window.history.replaceState(null, "", "/profile");
    mount("delete-account");
    renderHook(() => useProfileSectionLanding());
    await vi.advanceTimersByTimeAsync(50);
    expect(scrolled).toEqual([]);
    window.history.replaceState(null, "", "/profile#delete-account");
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    await vi.advanceTimersByTimeAsync(50);
    expect(scrolled).toContain("delete-account");
  });
});
