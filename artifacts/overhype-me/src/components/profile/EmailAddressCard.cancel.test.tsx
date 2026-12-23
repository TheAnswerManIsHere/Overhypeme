/**
 * Cancel change on the pending email change (Issue #2083).
 *
 * @purpose Proves what the email card says after each answer to Cancel change (cancelled, already confirmed, nothing waiting, another account signed in, a failure), that a failure never reads as a cancellation, that a resend answered afterwards says nothing, and that focus and an unsent address survive.
 * @subsystem accounts-auth
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import type { UserProfile } from "@workspace/api-client-react";

const onAccountChanged = vi.fn();
vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ isAuthenticated: true, refreshUser: vi.fn() }) }));
vi.mock("@workspace/api-client-react", () => ({
  useUpdateMyProfile: () => ({ mutateAsync: vi.fn() }),
  getGetMyProfileQueryKey: () => ["/api/users/me"],
}));

import { EmailAddressCard } from "./EmailAddressCard";

vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ user: { id: "user-1" }, isLoading: false }) }));

const PROFILE = { id: "acct-1", email: "old@example.test", emailVerified: true, pendingEmail: "new@example.test", hasPassword: true, linkedProviders: [] } as unknown as UserProfile;
/** What the profile read answers next. */
let stored: UserProfile;
const readProfile = vi.fn(async () => stored);

function Page() {
  const { data } = useQuery({ queryKey: ["/api/users/me"], queryFn: readProfile, initialData: PROFILE, staleTime: Infinity, retry: false });
  return <EmailAddressCard profile={data} onAccountChanged={onAccountChanged} />;
}
const renderPage = () => render(<QueryClientProvider client={new QueryClient()}><Page /></QueryClientProvider>);

const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
/** Answers the card's two POSTs; each test says how. */
function server(on: { cancel?: () => Promise<Response>; resend?: () => Promise<Response> }) {
  const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
    if (url.endsWith("api/users/me/email-change/cancel")) return on.cancel!();
    if (url.endsWith("api/auth/resend-verification")) return on.resend!();
    throw new Error(`unexpected request to ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}
function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

const notice = () => screen.queryByTestId("profile-email-pending");
const button = (name: string) => within(notice()!).getByRole("button", { name });
const note = () => screen.findByTestId("profile-email-cancel-note");

beforeEach(() => {
  stored = PROFILE;
  readProfile.mockClear();
  onAccountChanged.mockClear();
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("Cancel change (Issue #2083)", () => {
  it("one press cancels, names the kept address, moves focus to the answer and keeps an unsent address", async () => {
    stored = { ...PROFILE, pendingEmail: null };
    const fetchMock = server({ cancel: async () => answer(200, { cancelled: true, email: "old@example.test" }) });
    renderPage();
    fireEvent.change(screen.getByLabelText(/change your email/i), { target: { value: "third@example.test" } });
    fireEvent.click(button("Cancel change"));
    const said = await note();
    expect(said.textContent).toBe("Email change cancelled. Your email is still old@example.test.");
    expect(notice()).toBeNull();
    expect(document.activeElement).toBe(said);
    expect((screen.getByLabelText(/change your email/i) as HTMLInputElement).value).toBe("third@example.test");
    expect(JSON.parse(fetchMock.mock.calls[0]![1]!.body as string)).toEqual({ accountId: "acct-1" });
  });

  it("the notice goes even when the profile cannot be read again", async () => {
    server({ cancel: async () => answer(200, { cancelled: true, email: "old@example.test" }) });
    readProfile.mockRejectedValueOnce(new Error("offline"));
    renderPage();
    fireEvent.click(button("Cancel change"));
    await note();
    expect(notice()).toBeNull();
  });

  it("a link opened first: shows the new address and claims no cancellation", async () => {
    stored = { ...PROFILE, email: "new@example.test", pendingEmail: null };
    server({ cancel: async () => answer(200, { cancelled: false, email: "new@example.test" }) });
    renderPage();
    fireEvent.click(button("Cancel change"));
    expect((await note()).textContent).toBe("The link had already been opened, so your email is now new@example.test.");
    expect(screen.getByTestId("profile-email-current").textContent).toBe("new@example.test");
    expect(document.body.textContent).not.toMatch(/cancelled/i);
  });

  it("cancelled in another tab: says nothing is waiting", async () => {
    stored = { ...PROFILE, pendingEmail: null };
    server({ cancel: async () => answer(200, { cancelled: false, email: "old@example.test" }) });
    renderPage();
    fireEvent.click(button("Cancel change"));
    expect((await note()).textContent).toBe("No email change is waiting. Your email is old@example.test.");
    expect(notice()).toBeNull();
  });

  it("a different account signed in since: says so and shows the account signed in now", async () => {
    stored = { ...PROFILE, id: "acct-2", email: "other@example.test", pendingEmail: null };
    server({ cancel: async () => answer(409, { error: "x", memberMessage: "You're signed in to a different account now, so no email change was cancelled.", code: "ACCOUNT_CHANGED" }) });
    renderPage();
    fireEvent.click(button("Cancel change"));
    expect((await note()).textContent).toMatch(/different account now, so no email change was cancelled/);
    await waitFor(() => expect(screen.getByTestId("profile-email-current").textContent).toBe("other@example.test"));
    expect(onAccountChanged).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["the server fails", async () => answer(500, { error: "stack trace" })],
    ["the connection drops", async () => { throw new TypeError("Failed to fetch"); }],
    ["the answer is not the expected one", async () => answer(200, {})],
  ])("when %s it says so, never claims a cancellation, re-reads the profile, and can be pressed again", async (_when, cancel) => {
    const fetchMock = server({ cancel });
    renderPage();
    fireEvent.click(button("Cancel change"));
    const said = await note();
    expect(said.getAttribute("role")).toBe("alert");
    expect(said.textContent).not.toMatch(/cancelled|stack trace/i);
    await waitFor(() => expect(readProfile).toHaveBeenCalled());
    fireEvent.click(button("Cancel change"));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  });

  it("while it is working neither link does anything more", async () => {
    const pending = deferred<Response>();
    const fetchMock = server({ cancel: () => pending.promise, resend: async () => answer(200, {}) });
    renderPage();
    fireEvent.click(button("Cancel change"));
    fireEvent.click(button("Cancel change"));
    fireEvent.click(button("Resend"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await act(async () => { pending.resolve(answer(200, { cancelled: true, email: "old@example.test" })); });
    await note();
  });

  it("clears an earlier sent message, and a resend answered afterwards does not bring one back", async () => {
    stored = { ...PROFILE, pendingEmail: null };
    const late = deferred<Response>();
    const resend = vi.fn<() => Promise<Response>>().mockResolvedValueOnce(answer(200, {})).mockReturnValueOnce(late.promise);
    server({ cancel: async () => answer(200, { cancelled: true, email: "old@example.test" }), resend });
    renderPage();
    fireEvent.click(button("Resend"));
    await screen.findByText(/new verification email has been sent/i);
    fireEvent.click(button("Resend"));
    fireEvent.click(button("Cancel change"));
    await note();
    await act(async () => { late.resolve(answer(200, {})); });
    expect(screen.queryByText(/has been sent/i)).toBeNull();
  });

  it("is not offered on the unverified-address notice", () => {
    render(<QueryClientProvider client={new QueryClient()}><EmailAddressCard profile={{ ...PROFILE, emailVerified: false, pendingEmail: null }} /></QueryClientProvider>);
    expect(within(screen.getByTestId("profile-email-unverified")).queryByRole("button", { name: "Cancel change" })).toBeNull();
  });
});
