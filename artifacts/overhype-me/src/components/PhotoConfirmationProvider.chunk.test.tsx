import { describe, it, expect, afterEach, beforeAll, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

import { PhotoConfirmationProvider, pageReload } from "./PhotoConfirmationProvider";
import { FocusedDialog } from "./FocusedDialog";
import { Component, type ReactNode } from "react";


/**
 * The dialog's code is loaded on demand. When that load fails — the dev server
 * restarting, or a deploy that replaced the file under an open page — the
 * member's page must stay as it was, with a way to try again; it must never
 * fall to the app's "Something broke" screen (the profile photo crash,
 * 2026-12-10).
 */
const chunk = vi.hoisted(() => ({ failuresLeft: 0 }));
vi.mock("./PhotoConfirmationDialog", async (importOriginal) => {
  if (chunk.failuresLeft > 0) {
    chunk.failuresLeft -= 1;
    throw new TypeError("Importing a module script failed.");
  }
  return importOriginal();
});
vi.mock("wouter", () => ({ Link: ({ children }: { children: ReactNode }) => <span>{children}</span> }));

const WORDING = { version: "2026-11-30", photo: "This photo shows me…", friendPhoto: "I have permission…" };

/** Stands in for the app's error boundary: anything thrown to it is the crash. */
class Boundary extends Component<{ children: ReactNode }, { crashed: boolean }> {
  state = { crashed: false };
  static getDerivedStateFromError() { return { crashed: true }; }
  render() { return this.state.crashed ? <p>SOMETHING BROKE</p> : this.props.children; }
}

describe("PhotoConfirmationProvider: the dialog's code failing to load", () => {
  const realFetch = window.fetch;
  // The real dialog's code, compiled once up front and outside the mock, so a test's own load of it
  // is quick; compiling it inside findBy's one-second wait outran that wait on a loaded runner (Issue #1871).
  // A failed load in the mock above still fails: this does not go through it.
  beforeAll(async () => { await vi.importActual("./PhotoConfirmationDialog"); });
  afterEach(() => { window.fetch = realFetch; globalThis.fetch = realFetch; chunk.failuresLeft = 0; vi.restoreAllMocks(); });

  // First in the file: the dialog's code never loads here, and once a later test has
  // loaded it, it stays loaded for the file.
  it("over one of the app's own windows, the fallback holds the keyboard: focus moves in, Tab stays in, Escape answers Cancel and leaves the window open", async () => {
    chunk.failuresLeft = 99;
    // jsdom lays nothing out; the focus helpers count only elements with a box.
    vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
    const base = vi.fn(async (_input: RequestInfo | URL) => new Response("{}", { status: 200 }));
    window.fetch = base as typeof fetch;
    const windowEscape = vi.fn();
    const reload = vi.spyOn(pageReload, "now").mockImplementation(() => {});
    render(
      <PhotoConfirmationProvider>
        <FocusedDialog onEscape={windowEscape} aria-label="The Overhype builder">
          <button type="button">Back</button>
          <button type="button">Use this photo</button>
        </FocusedDialog>
      </PhotoConfirmationProvider>,
    );
    const upload = window.fetch("/api/storage/upload-overhype", { method: "POST", body: "bytes" });
    const fallback = await screen.findByTestId("photo-confirmation-load-failed");
    const cancel = screen.getByTestId("photo-confirmation-load-cancel");
    const retry = screen.getByTestId("photo-confirmation-load-retry");
    // Focus moves in from the fallback's own effect, which can run after findBy resolves (Issue #1871).
    await waitFor(() => expect(document.activeElement).toBe(cancel));

    const key = (k: string, shiftKey = false) =>
      document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: k, shiftKey, bubbles: true, cancelable: true }));
    key("Tab", true);
    expect(document.activeElement).toBe(retry);
    key("Tab");
    expect(document.activeElement).toBe(cancel);
    expect(fallback.contains(document.activeElement)).toBe(true);

    key("Escape");
    expect((await upload).status).toBe(409);
    expect(windowEscape).not.toHaveBeenCalled();
    expect(screen.queryByTestId("photo-confirmation-load-failed")).toBeNull();
    expect(screen.getByRole("dialog", { name: "The Overhype builder" })).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();
    // Only the wording was asked for; the photo was never sent.
    expect(base.mock.calls.map(([u]) => String(u))).toEqual(["/api/photo-confirmation"]);
  });

  // Also before any test that loads the dialog: here its code never loads.
  it("when Try again cannot succeed, the way out is on the message: Reload page, said to cost an unsaved photo, pressed by the member and never automatic", async () => {
    chunk.failuresLeft = 99;
    const base = vi.fn(async (_input: RequestInfo | URL) => new Response("{}", { status: 200 }));
    window.fetch = base as typeof fetch;
    const reload = vi.spyOn(pageReload, "now").mockImplementation(() => {});
    render(<Boundary><PhotoConfirmationProvider><p>the member's page</p></PhotoConfirmationProvider></Boundary>);

    void window.fetch("/api/storage/upload-avatar", { method: "POST", body: "bytes" });
    expect((await screen.findByTestId("photo-confirmation-load-reload-note")).textContent).toMatch(/Reload the page\. A photo you haven.t saved yet will need choosing again\./);
    // Try again fails again: the message, and its way out, are still there, and nothing has reloaded.
    fireEvent.click(screen.getByTestId("photo-confirmation-load-retry"));
    expect(await screen.findByTestId("photo-confirmation-load-reload")).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("photo-confirmation-load-reload"));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(base.mock.calls.some(([u]) => String(u).includes("/api/storage/upload-avatar"))).toBe(false);
    expect(screen.queryByText("SOMETHING BROKE")).toBeNull();
  });

  // One test for the rest, because a module that has loaded once stays loaded for the file.
  it("keeps the page: Cancel answers the upload as cancelled and sends nothing; a later question loads afresh; Try again loads it and Confirm sends the upload", async () => {
    chunk.failuresLeft = 2;
    const sent: string[] = [];
    const base = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      sent.push(url);
      if (url.endsWith("/api/photo-confirmation")) return new Response(JSON.stringify(WORDING), { status: 200 });
      return new Response(JSON.stringify({ objectPath: "/objects/uploads/new" }), { status: 200 });
    });
    window.fetch = base as typeof fetch;
    render(<Boundary><PhotoConfirmationProvider><p>the member's page</p></PhotoConfirmationProvider></Boundary>);
    const uploadsSent = () => sent.filter((u) => u.includes("/api/storage/upload-avatar")).length;

    // The first load fails: the page stays, and Cancel answers the upload without sending it.
    const first = window.fetch("/api/storage/upload-avatar", { method: "POST", body: "bytes" });
    fireEvent.click(await screen.findByTestId("photo-confirmation-load-cancel"));
    expect((await first).status).toBe(409);
    expect(uploadsSent()).toBe(0);
    expect(screen.queryByText("SOMETHING BROKE")).toBeNull();
    expect(screen.getByText("the member's page")).toBeTruthy();

    // The next question tries the load again; it fails once more, and Try again loads it.
    const second = window.fetch("/api/storage/upload-avatar", { method: "POST", body: "bytes" });
    fireEvent.click(await screen.findByTestId("photo-confirmation-load-retry"));
    expect(await screen.findByTestId("photo-confirmation-text")).toBeTruthy();
    fireEvent.click(screen.getByTestId("photo-confirmation-confirm"));
    expect((await second).status).toBe(200);
    expect(uploadsSent()).toBe(1);
    expect(screen.queryByText("SOMETHING BROKE")).toBeNull();
  });
});
