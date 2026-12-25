import { describe, it, expect, afterEach, vi } from "vitest";
import { act, render, screen, waitFor, fireEvent } from "@testing-library/react";

import { PhotoConfirmationProvider, usePhotoConfirmation, type AskPhotoConfirmationWithTitle } from "./PhotoConfirmationProvider";
import { ProviderPictureOffer } from "./ProviderPictureOffer";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

/** The offer as the app mounts it, inside the app's query client. */
const withOffer = () => (
  <QueryClientProvider client={new QueryClient()}>
    <PhotoConfirmationProvider><ProviderPictureOffer /></PhotoConfirmationProvider>
  </QueryClientProvider>
);

vi.mock("@workspace/replit-auth-web", () => ({
  useAuth: () => ({ isAuthenticated: true, isLoading: false, user: { id: "u1", eligibility: "eligible" }, refreshUser: async () => true }),
}));
vi.mock("@/hooks/use-toast", () => ({ toast: () => ({ dismiss: () => {} }) }));
vi.mock("wouter", () => ({ Link: ({ children }: { children: React.ReactNode }) => <span>{children}</span> }));

const WORDING = { version: "2026-11-30", photo: "This photo shows me…", friendPhoto: "I have permission…" };
const GOOGLE = "Use your Google picture as your photo?";
type Call = { url: string; method: string; body?: unknown; headers?: HeadersInit };

/** The server, as the base fetch the provider wraps. `offer` resolves when the test releases it. */
function server(opts: { releaseOffer: Promise<void>; refuseStored?: boolean }) {
  const calls: Call[] = [];
  let storedRefused = false;
  const base = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined, headers: init?.headers });
    const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
    if (url.endsWith("/api/photo-confirmation")) return json(WORDING);
    if (url.endsWith("/api/users/me/provider-picture-offer") && method === "GET") { await opts.releaseOffer; return json({ offer: true }); }
    if (url.endsWith("/api/users/me/provider-picture-offer")) return json({ outcome: (init?.body && JSON.parse(String(init.body)).accept) ? "copied" : "not_now" });
    if (url.includes("/api/storage/upload-overhype")) return json({ objectPath: "/objects/uploads/new" });
    if (url.endsWith("/api/users/me/uploads/confirm")) return json({ confirmed: true });
    if (url.endsWith("/api/render-preview") && opts.refuseStored && !storedRefused) {
      storedRefused = true;
      return json({ error: "photo_confirmation_required", message: "Confirm this photo before using it.", uploadKey: "/objects/uploads/old" }, 409);
    }
    return json({ ok: true });
  });
  return { calls, base };
}

let captured: AskPhotoConfirmationWithTitle | null = null;
function Capture() { captured = usePhotoConfirmation(); return null; }

describe("PhotoConfirmationProvider: each question is answered only by its own dialog", () => {
  const realFetch = window.fetch;
  afterEach(() => { window.fetch = realFetch; globalThis.fetch = realFetch; captured = null; });

  it("an upload's question open when the Google offer arrives: confirming the upload says nothing about Google, then Google is asked on its own", async () => {
    let release!: () => void;
    const { calls, base } = server({ releaseOffer: new Promise<void>((r) => { release = r; }) });
    window.fetch = base as typeof fetch;
    render(withOffer());

    const upload = window.fetch("/api/storage/upload-overhype", { method: "POST", body: "\"bytes\"" });
    expect(await screen.findByText("Confirm your photo")).toBeTruthy();
    await act(async () => { release(); await Promise.resolve(); });
    await screen.findByTestId("photo-confirmation-text");
    // An upload keeps Cancel and Confirm; only the Google offer has its own answers (#1388).
    expect(screen.getByTestId("photo-confirmation-confirm").textContent).toBe("Confirm");
    expect(screen.getByTestId("photo-confirmation-cancel").textContent).toBe("Cancel");
    fireEvent.click(screen.getByTestId("photo-confirmation-confirm"));
    await upload;

    expect(calls.some((c) => c.url.endsWith("/provider-picture-offer") && c.method === "POST")).toBe(false);
    expect(await screen.findByText(GOOGLE)).toBeTruthy();
    expect(screen.getByTestId("photo-confirmation-cancel").textContent).toBe("No thanks");
    fireEvent.click(screen.getByTestId("photo-confirmation-cancel"));
    await waitFor(() => expect(calls.find((c) => c.url.endsWith("/provider-picture-offer") && c.method === "POST")?.body).toEqual({ accept: false }));
  });

  it("the Google question open when a stored photo is refused: answering Google records nothing for that photo; its own question follows", async () => {
    const { calls, base } = server({ releaseOffer: Promise.resolve(), refuseStored: true });
    window.fetch = base as typeof fetch;
    render(withOffer());
    expect(await screen.findByText(GOOGLE)).toBeTruthy();
    await screen.findByTestId("photo-confirmation-text");

    const use = window.fetch("/api/render-preview", { method: "POST", body: "{}" });
    // Let the refusal reach the page, so its question is waiting behind Google's.
    await waitFor(() => expect(calls.some((c) => c.url.endsWith("/api/render-preview"))).toBe(true));
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    fireEvent.click(screen.getByTestId("photo-confirmation-confirm"));
    await waitFor(() => expect(calls.find((c) => c.url.endsWith("/provider-picture-offer") && c.method === "POST")?.body).toEqual({ accept: true, version: WORDING.version }));
    expect(calls.some((c) => c.url.endsWith("/api/users/me/uploads/confirm"))).toBe(false);

    expect(await screen.findByText("Confirm your photo")).toBeTruthy();
    fireEvent.click(screen.getByTestId("photo-confirmation-confirm"));
    await use;
    expect(calls.find((c) => c.url.endsWith("/api/users/me/uploads/confirm"))?.body).toEqual({ path: "/objects/uploads/old", version: WORDING.version });
  });

  it("unmounting with questions open and waiting answers every one of them cancel", async () => {
    const { base } = server({ releaseOffer: new Promise<void>(() => {}) });
    window.fetch = base as typeof fetch;
    const view = render(<PhotoConfirmationProvider><Capture /></PhotoConfirmationProvider>);
    const first = captured!("photo");
    const second = captured!("friend_photo");
    await screen.findByText("Confirm your photo");
    view.unmount();
    expect(await first).toBeNull();
    expect(await second).toBeNull();
  });
});
