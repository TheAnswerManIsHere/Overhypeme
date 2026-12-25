import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { Route, Router, Switch } from "wouter";
import { LEAVE_GO, LEAVE_STAY, UnsavedChangesGuard, useReportUnsaved, useUnsavedChanges } from "./unsavedChanges";
import { leaveWithWork } from "./leavingWork";
import { routedPathname, useRoutedLocation, useRoutedSearch } from "./routeHold";

function Unit({ initiallyDirty = false, onLeave }: { initiallyDirty?: boolean; onLeave?: () => void }) {
  const [dirty, setDirty] = useState(initiallyDirty);
  useReportUnsaved("your name", dirty);
  const { guard } = useUnsavedChanges();
  return (
    <>
      <button onClick={() => setDirty((d) => !d)}>toggle</button>
      <button onClick={() => guard(() => onLeave?.())}>sign out</button>
    </>
  );
}

function renderAt(path: string, ui: React.ReactElement) {
  window.history.replaceState(null, "", path);
  return render(<UnsavedChangesGuard>{ui}</UnsavedChangesGuard>);
}

afterEach(() => cleanup());

describe("UnsavedChangesGuard", () => {
  it("lets an in-app navigation through when nothing is unsaved", () => {
    renderAt("/profile", <Unit />);
    act(() => { window.history.pushState(null, "", "/library"); });
    expect(window.location.pathname).toBe("/library");
    expect(screen.queryByText(LEAVE_STAY)).toBeNull();
  });

  it("holds a navigation off the page while something is unsaved; Keep editing leaves the URL as it was", () => {
    renderAt("/profile", <Unit initiallyDirty />);
    act(() => { window.history.pushState(null, "", "/library"); });
    expect(window.location.pathname).toBe("/profile");
    expect(screen.getByText(/your name has changes that aren't saved/i)).toBeTruthy();
    fireEvent.click(screen.getByText(LEAVE_STAY));
    expect(window.location.pathname).toBe("/profile");
  });

  it("Leave without saving carries the held navigation out", () => {
    renderAt("/profile", <Unit initiallyDirty />);
    act(() => { window.history.pushState(null, "", "/library"); });
    fireEvent.click(screen.getByText(LEAVE_GO));
    expect(window.location.pathname).toBe("/library");
  });

  it("writes that stay on the page (a return parameter stripped, a fragment) pass straight through", () => {
    renderAt("/profile?linked=1", <Unit initiallyDirty />);
    act(() => { window.history.replaceState(null, "", "/profile#account"); });
    expect(window.location.pathname + window.location.hash).toBe("/profile#account");
    expect(screen.queryByText(LEAVE_STAY)).toBeNull();
  });

  it("asks before a session action, and runs it only on leave", () => {
    const signOut = vi.fn();
    renderAt("/profile", <Unit initiallyDirty onLeave={signOut} />);
    fireEvent.click(screen.getByText("sign out"));
    expect(signOut).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText(LEAVE_STAY));
    expect(signOut).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("sign out"));
    fireEvent.click(screen.getByText(LEAVE_GO));
    expect(signOut).toHaveBeenCalledTimes(1);
  });

  it("a leave that did not happen asks again once the person is back at the page", () => {
    // The portal refused, say: the page is still here with its drafts.
    renderAt("/profile", <Unit initiallyDirty onLeave={() => {}} />);
    fireEvent.click(screen.getByText("sign out"));
    fireEvent.click(screen.getByText(LEAVE_GO));
    // Straight after the choice, the leave's own navigation goes without asking twice.
    act(() => { window.history.pushState(null, "", "/elsewhere"); });
    expect(window.location.pathname).toBe("/elsewhere");
    window.history.replaceState(null, "", "/profile");
    // The person's next tap on the page re-arms the guard.
    fireEvent.pointerDown(window);
    act(() => { window.history.pushState(null, "", "/library"); });
    expect(window.location.pathname).toBe("/profile");
    expect(screen.getByText(LEAVE_STAY)).toBeTruthy();
  });

  it("asks the browser on reload or close only while something is unsaved", () => {
    renderAt("/profile", <Unit />);
    const clean = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(clean);
    expect(clean.defaultPrevented).toBe(false);
    fireEvent.click(screen.getByText("toggle"));
    const dirty = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(dirty);
    expect(dirty.defaultPrevented).toBe(true);
  });

  it("stops holding anything once the page unmounts", () => {
    const { unmount } = renderAt("/profile", <Unit initiallyDirty />);
    unmount();
    window.history.pushState(null, "", "/library");
    expect(window.location.pathname).toBe("/library");
  });
});

// Back and Forward where the browser gives no cancelable navigate event (jsdom
// has no Navigation API): the address moves first, and the router is held on
// the page until the question is answered (src/lib/routeHold.ts).
describe("UnsavedChangesGuard with the router held", () => {
  function App({ initiallyDirty = true }: { initiallyDirty?: boolean }) {
    return (
      <Router hook={useRoutedLocation} searchHook={useRoutedSearch}>
        <Switch>
          <Route path="/profile">
            <UnsavedChangesGuard>
              <p>profile page</p>
              <Unit initiallyDirty={initiallyDirty} />
            </UnsavedChangesGuard>
          </Route>
          <Route path="/library"><p>library page</p></Route>
        </Switch>
      </Router>
    );
  }

  /** Library, then Profile, as a person arriving in the app would; resolves once Back has moved the address. */
  async function onProfileFromLibrary(ui: React.ReactElement) {
    window.history.replaceState(null, "", "/library");
    window.history.pushState(null, "", "/profile");
    render(ui);
  }
  const traverse = (step: () => void) =>
    act(() => new Promise<void>((done) => {
      window.addEventListener("popstate", () => done(), { once: true });
      step();
    }));

  it("Back asks with the page still showing; Keep editing puts the address back", async () => {
    await onProfileFromLibrary(<App />);
    await traverse(() => window.history.back());
    expect(screen.getByText("profile page")).toBeTruthy();
    expect(screen.getByText(LEAVE_STAY)).toBeTruthy();
    fireEvent.click(screen.getByText(LEAVE_STAY));
    expect(window.location.pathname).toBe("/profile");
    expect(screen.getByText("profile page")).toBeTruthy();
  });

  it("Back then Leave shows the page Back was going to, without adding an entry", async () => {
    await onProfileFromLibrary(<App />);
    const length = window.history.length;
    await traverse(() => window.history.back());
    fireEvent.click(screen.getByText(LEAVE_GO));
    expect(window.location.pathname).toBe("/library");
    expect(screen.getByText("library page")).toBeTruthy();
    expect(screen.queryByText("profile page")).toBeNull();
    expect(window.history.length).toBe(length);
  });

  it("Escape is Keep editing", async () => {
    await onProfileFromLibrary(<App />);
    await traverse(() => window.history.back());
    fireEvent.keyDown(screen.getByText(LEAVE_STAY), { key: "Escape" });
    expect(window.location.pathname).toBe("/profile");
    expect(screen.getByText("profile page")).toBeTruthy();
  });

  it("with nothing unsaved, Back leaves at once", async () => {
    await onProfileFromLibrary(<App initiallyDirty={false} />);
    await traverse(() => window.history.back());
    expect(screen.getByText("library page")).toBeTruthy();
    expect(screen.queryByText(LEAVE_STAY)).toBeNull();
  });

  it("the router reports the browser's address when no guard is mounted, or once a leave is allowed", () => {
    window.history.replaceState(null, "", "/library");
    expect(routedPathname()).toBe("/library");
    const { unmount } = renderAt("/profile", <Unit initiallyDirty onLeave={() => {}} />);
    expect(routedPathname()).toBe("/profile");
    fireEvent.click(screen.getByText("sign out"));
    fireEvent.click(screen.getByText(LEAVE_GO));
    window.history.pushState(null, "", "/elsewhere");
    expect(routedPathname()).toBe("/elsewhere");
    unmount();
    window.history.replaceState(null, "", "/library");
    expect(routedPathname()).toBe("/library");
  });
});

describe("typing that is kept on the way to Pricing", () => {
  function Kept() {
    useReportUnsaved("your name", true, true);
    return null;
  }
  const profile = () => renderAt("/profile", <Kept />);
  const leaveFor = (path: string) => act(() => { window.history.pushState(null, "", path); });

  it("goes to Pricing unasked; back on the page a moment later, leaving asks again (Issue #2313)", () => {
    const { unmount } = profile();
    act(() => { leaveWithWork(() => window.history.pushState(null, "", "/pricing")); });
    expect(window.location.pathname).toBe("/pricing");
    expect(screen.queryByText(LEAVE_STAY)).toBeNull();
    unmount();
    profile(); // a purchase that finished at once
    leaveFor("/library");
    expect(window.location.pathname).toBe("/profile");
    expect(screen.getByText(LEAVE_STAY)).toBeTruthy();
  });

  it("a second leave for Pricing, straight after the first, is unasked too, for as long as a leave lasts", () => {
    vi.useFakeTimers();
    try {
      const { unmount } = profile();
      act(() => { leaveWithWork(() => window.history.pushState(null, "", "/pricing")); });
      unmount();
      act(() => { vi.advanceTimersByTime(900); });
      profile();
      // This one's page takes its time: the first leave's own end must not cut it short.
      act(() => { leaveWithWork(() => {}); });
      act(() => { vi.advanceTimersByTime(200); });
      leaveFor("/pricing");
      expect(window.location.pathname).toBe("/pricing");
    } finally { vi.useRealTimers(); }
  });
});
