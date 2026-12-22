import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useGetMyProfile, getGetMyProfileQueryKey } from "@workspace/api-client-react";

import { ProviderPictureOffer } from "./ProviderPictureOffer";
import { PhotoConfirmationProvider } from "./PhotoConfirmationProvider";
import { AI_PAUSED_LINE } from "@/lib/failure-copy";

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

const PHOTO = "/api/storage/objects/uploads/google-picture";

function serve(offer: boolean, outcome = "copied") {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  let copied = false;
  globalThis.fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    const u = String(url);
    if (u.endsWith("/api/photo-confirmation")) return new Response(JSON.stringify(WORDING), { status: 200 });
    // The profile the header reads its picture from (#1389).
    if (u.endsWith("/api/users/me")) {
      return new Response(JSON.stringify({ id: "u1", profileImageUrl: copied ? PHOTO : null }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (init?.method === "POST" && JSON.parse(String(init.body)).accept && outcome === "copied") copied = true;
    if (init?.method === "POST") return new Response(JSON.stringify({ outcome: JSON.parse(String(init.body)).accept ? outcome : "not_now" }), { status: 200 });
    return new Response(JSON.stringify({ offer }), { status: 200 });
  }) as typeof fetch;
  return calls;
}

/** Stands in for the header: it shows the picture from the profile query, with the header's options. */
function HeaderAvatar() {
  const { data } = useGetMyProfile({ query: { queryKey: getGetMyProfileQueryKey(), staleTime: 60_000 } });
  return <span data-testid="header-avatar">{data ? (data.profileImageUrl ?? "initial") : "loading"}</span>;
}

function renderWithHeader() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <PhotoConfirmationProvider><HeaderAvatar /><ProviderPictureOffer /></PhotoConfirmationProvider>
    </QueryClientProvider>,
  );
}

describe("ProviderPictureOffer (Q28 → 1)", () => {
  const realFetch = globalThis.fetch;
  beforeEach(() => { toast.mockClear(); refreshUser.mockClear(); });
  afterEach(() => { globalThis.fetch = realFetch; });

  it("asks with the confirmation wording, and Confirm sends the current version", async () => {
    const calls = serve(true);
    renderWithHeader();
    expect(await screen.findByText("Use your Google picture as your photo?")).toBeTruthy();
    expect((await screen.findByTestId("photo-confirmation-text")).textContent).toBe(WORDING.photo);
    // The offer's own answers, in David's words (#1388).
    expect(screen.getByTestId("photo-confirmation-confirm").textContent).toBe("Yes please");
    expect(screen.getByTestId("photo-confirmation-cancel").textContent).toBe("No thanks");
    fireEvent.click(screen.getByTestId("photo-confirmation-confirm"));
    await waitFor(() => expect(refreshUser).toHaveBeenCalled());
    const post = calls.find((c) => c.init?.method === "POST")!;
    expect(JSON.parse(String(post.init!.body))).toEqual({ accept: true, version: WORDING.version });
    expect(screen.queryByText("Use your Google picture as your photo?")).toBeNull();
  });

  it("No thanks ends the offer without the confirmation", async () => {
    const calls = serve(true);
    renderWithHeader();
    await screen.findByTestId("photo-confirmation-text");
    fireEvent.click(screen.getByTestId("photo-confirmation-cancel"));
    await waitFor(() => expect(calls.some((c) => c.init?.method === "POST")).toBe(true));
    const post = calls.find((c) => c.init?.method === "POST")!;
    expect(JSON.parse(String(post.init!.body))).toEqual({ accept: false });
    expect(refreshUser).not.toHaveBeenCalled();
  });

  it("shows nothing when there is no offer", async () => {
    const calls = serve(false);
    renderWithHeader();
    await waitFor(() => expect(calls.filter((c) => c.url.endsWith("/provider-picture-offer")).length).toBe(1));
    expect(screen.queryByTestId("photo-confirmation")).toBeNull();
  });

  it("a picture that could not be used says so", async () => {
    serve(true, "rejected");
    renderWithHeader();
    await screen.findByTestId("photo-confirmation-text");
    fireEvent.click(screen.getByTestId("photo-confirmation-confirm"));
    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Your Google picture could not be used." })));
    expect(refreshUser).not.toHaveBeenCalled();
  });

  it("accepted while paid AI work is paused, says AI is paused, not to upload from the profile (#1928)", async () => {
    serve(true, "paused");
    renderWithHeader();
    await screen.findByTestId("photo-confirmation-text");
    fireEvent.click(screen.getByTestId("photo-confirmation-confirm"));
    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.objectContaining({ description: AI_PAUSED_LINE })));
    expect(toast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Your Google picture could not be used." }));
    expect(refreshUser).not.toHaveBeenCalled();
  });

  it("accepted while this account's AI work is stopped, says so in its own words (Issue #2071)", async () => {
    serve(true, "ai_account_stopped");
    renderWithHeader();
    await screen.findByTestId("photo-confirmation-text");
    fireEvent.click(screen.getByTestId("photo-confirmation-confirm"));
    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.objectContaining({ description: expect.stringContaining("paused until tomorrow") })));
  });

  it("after Confirm, the header shows the Google picture without a reload (#1389)", async () => {
    serve(true);
    renderWithHeader();
    await waitFor(() => expect(screen.getByTestId("header-avatar").textContent).toBe("initial"));
    await screen.findByTestId("photo-confirmation-text");
    fireEvent.click(screen.getByTestId("photo-confirmation-confirm"));
    await waitFor(() => expect(screen.getByTestId("header-avatar").textContent).toBe(PHOTO));
  });

  it("a picture that could not be used leaves the header as it was", async () => {
    const calls = serve(true, "rejected");
    renderWithHeader();
    await waitFor(() => expect(screen.getByTestId("header-avatar").textContent).toBe("initial"));
    await screen.findByTestId("photo-confirmation-text");
    fireEvent.click(screen.getByTestId("photo-confirmation-confirm"));
    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Your Google picture could not be used." })));
    expect(calls.filter((c) => c.url.endsWith("/api/users/me")).length).toBe(1);
  });
});
