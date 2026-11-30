import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";

import { ProviderPictureOffer } from "./ProviderPictureOffer";
import { PhotoConfirmationProvider } from "./PhotoConfirmationProvider";

const refreshUser = vi.fn(async () => true);
vi.mock("@workspace/replit-auth-web", () => ({
  useAuth: () => ({ isAuthenticated: true, isLoading: false, user: { id: "u1", eligibility: "eligible" }, refreshUser }),
}));
const toast = vi.fn(() => ({ dismiss: vi.fn() }));
vi.mock("@/hooks/use-toast", () => ({ toast: (...a: unknown[]) => toast(...(a as [])) }));
vi.mock("wouter", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
}));

const WORDING = { version: "2026-11-30", photo: "This photo shows me…", friendPhoto: "I have permission…" };

function serve(offer: boolean, outcome = "copied") {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  globalThis.fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    const u = String(url);
    if (u.endsWith("/api/photo-confirmation")) return new Response(JSON.stringify(WORDING), { status: 200 });
    if (init?.method === "POST") return new Response(JSON.stringify({ outcome: JSON.parse(String(init.body)).accept ? outcome : "not_now" }), { status: 200 });
    return new Response(JSON.stringify({ offer }), { status: 200 });
  }) as typeof fetch;
  return calls;
}

describe("ProviderPictureOffer (Q28 → 1)", () => {
  const realFetch = globalThis.fetch;
  beforeEach(() => { toast.mockClear(); refreshUser.mockClear(); });
  afterEach(() => { globalThis.fetch = realFetch; });

  it("asks with the confirmation wording, and Confirm sends the current version", async () => {
    const calls = serve(true);
    render(<PhotoConfirmationProvider><ProviderPictureOffer /></PhotoConfirmationProvider>);
    expect(await screen.findByText("Use your Google picture as your photo?")).toBeTruthy();
    expect((await screen.findByTestId("photo-confirmation-text")).textContent).toBe(WORDING.photo);
    fireEvent.click(screen.getByTestId("photo-confirmation-confirm"));
    await waitFor(() => expect(refreshUser).toHaveBeenCalled());
    const post = calls.find((c) => c.init?.method === "POST")!;
    expect(JSON.parse(String(post.init!.body))).toEqual({ accept: true, version: WORDING.version });
    expect(screen.queryByText("Use your Google picture as your photo?")).toBeNull();
  });

  it("Cancel ends the offer without the confirmation", async () => {
    const calls = serve(true);
    render(<PhotoConfirmationProvider><ProviderPictureOffer /></PhotoConfirmationProvider>);
    await screen.findByTestId("photo-confirmation-text");
    fireEvent.click(screen.getByTestId("photo-confirmation-cancel"));
    await waitFor(() => expect(calls.some((c) => c.init?.method === "POST")).toBe(true));
    const post = calls.find((c) => c.init?.method === "POST")!;
    expect(JSON.parse(String(post.init!.body))).toEqual({ accept: false });
    expect(refreshUser).not.toHaveBeenCalled();
  });

  it("shows nothing when there is no offer", async () => {
    const calls = serve(false);
    render(<PhotoConfirmationProvider><ProviderPictureOffer /></PhotoConfirmationProvider>);
    await waitFor(() => expect(calls.length).toBe(1));
    expect(screen.queryByTestId("photo-confirmation")).toBeNull();
  });

  it("a picture that could not be used says so", async () => {
    serve(true, "rejected");
    render(<PhotoConfirmationProvider><ProviderPictureOffer /></PhotoConfirmationProvider>);
    await screen.findByTestId("photo-confirmation-text");
    fireEvent.click(screen.getByTestId("photo-confirmation-confirm"));
    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Your Google picture could not be used." })));
    expect(refreshUser).not.toHaveBeenCalled();
  });
});
