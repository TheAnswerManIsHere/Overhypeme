import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

import { PhotoConfirmationProvider } from "./PhotoConfirmationProvider";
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
  afterEach(() => { window.fetch = realFetch; globalThis.fetch = realFetch; chunk.failuresLeft = 0; });

  // One test, because a module that has loaded once stays loaded for the file.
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
