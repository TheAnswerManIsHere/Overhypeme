import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { LEAVE_GO, LEAVE_STAY, UnsavedChangesGuard, useReportUnsaved, useUnsavedChanges } from "./unsavedChanges";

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
