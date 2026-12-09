/**
 * Issue #1717: changing the email needs the owner confirmed. The card asks
 * the server whether this session's sign-in still confirms a change, sends at
 * once when it does, and otherwise offers a fresh Google or Apple sign-in or
 * the password, finishing the change on its own after the sign-in returns
 * (David, UAT of PR #1741 and PR #1748).
 *
 * @purpose Proves the email card sends straight away on a recent sign-in, asks how to confirm (the account's own providers, its password) when the sign-in is stale, sends the password from that panel, keeps the address across a provider sign-in and sends it on the return, and treats a server refusal as the final word.
 * @subsystem accounts-auth
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { UserProfile } from "@workspace/api-client-react";

const mutateAsync = vi.fn();
const go = vi.fn();
vi.mock("@workspace/api-client-react", () => ({
  useUpdateMyProfile: () => ({ mutateAsync }),
  getGetMyProfileQueryKey: () => ["/api/users/me"],
}));
vi.mock("@/lib/navigation", () => ({ pageNavigation: { go: (url: string) => go(url) } }));

import { EmailAddressCard } from "./EmailAddressCard";

function renderCard(profile: Partial<UserProfile> = {}) {
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <EmailAddressCard profile={{ id: "acct-1", email: "old@example.test", emailVerified: true, pendingEmail: null, hasPassword: true, linkedProviders: ["google", "apple"], ...profile } as UserProfile} />
    </QueryClientProvider>,
  );
}

function confirmState(state: { confirmedUntil: string | null; hasPassword: boolean; providers: string[] }) {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(state), { status: 200, headers: { "Content-Type": "application/json" } })));
}

const inMinutes = (m: number) => new Date(Date.now() + m * 60_000).toISOString();

function typeNewEmail(value = "new@example.test") {
  fireEvent.change(screen.getByLabelText(/change your email/i), { target: { value } });
}

beforeEach(() => {
  mutateAsync.mockReset();
  go.mockReset();
  window.sessionStorage.clear();
  window.history.replaceState(null, "", "/profile");
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("changing the email (Issue #1717)", () => {
  it("sends at once when this session's sign-in still confirms a change, asking nothing", async () => {
    confirmState({ confirmedUntil: inMinutes(8), hasPassword: true, providers: ["google"] });
    mutateAsync.mockResolvedValue({ success: true, emailVerificationPending: true });
    renderCard();
    typeNewEmail();
    fireEvent.click(screen.getByTestId("profile-email-save"));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ data: { email: "new@example.test" } }));
    expect(await screen.findByText(/we've sent a link to new@example\.test/i)).toBeTruthy();
    expect(screen.queryByTestId("profile-email-confirm")).toBeNull();
    expect(screen.queryByTestId("profile-email-password")).toBeNull();
  });

  it("when the sign-in is stale, asks how to confirm — the account's own providers and its password — and sends nothing", async () => {
    confirmState({ confirmedUntil: null, hasPassword: true, providers: ["apple"] });
    renderCard();
    typeNewEmail();
    fireEvent.click(screen.getByTestId("profile-email-save"));
    const panel = await screen.findByTestId("profile-email-confirm");
    expect(panel.textContent).toMatch(/confirm it's you/i);
    expect(screen.getByTestId("profile-email-confirm-apple")).toBeTruthy();
    expect(screen.queryByTestId("profile-email-confirm-google")).toBeNull();
    expect(screen.getByTestId("profile-email-password")).toBeTruthy();
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it("a confirmation about to run out is treated as gone, so the member is never sent into a refusal", async () => {
    confirmState({ confirmedUntil: new Date(Date.now() + 10_000).toISOString(), hasPassword: false, providers: ["google"] });
    renderCard({ hasPassword: false, linkedProviders: ["google"] });
    typeNewEmail();
    fireEvent.click(screen.getByTestId("profile-email-save"));
    expect(await screen.findByTestId("profile-email-confirm-google")).toBeTruthy();
    expect(mutateAsync).not.toHaveBeenCalled();
  });

  it("an account with no password is offered only its providers", async () => {
    confirmState({ confirmedUntil: null, hasPassword: false, providers: ["google"] });
    renderCard({ hasPassword: false, linkedProviders: ["google"] });
    typeNewEmail();
    fireEvent.click(screen.getByTestId("profile-email-save"));
    expect(await screen.findByTestId("profile-email-confirm-google")).toBeTruthy();
    expect(screen.queryByTestId("profile-email-password")).toBeNull();
  });

  it("the password from the panel is sent with the address", async () => {
    confirmState({ confirmedUntil: null, hasPassword: true, providers: [] });
    mutateAsync.mockResolvedValue({ success: true, emailVerificationPending: true });
    renderCard({ linkedProviders: [] });
    typeNewEmail();
    fireEvent.click(screen.getByTestId("profile-email-save"));
    fireEvent.change(await screen.findByTestId("profile-email-password"), { target: { value: "secret-pass" } });
    fireEvent.click(screen.getByTestId("profile-email-confirm-password"));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ data: { email: "new@example.test", password: "secret-pass" } }));
    expect(await screen.findByText(/we've sent a link to new@example\.test/i)).toBeTruthy();
  });

  it("a wrong password says so and clears the field", async () => {
    confirmState({ confirmedUntil: null, hasPassword: true, providers: [] });
    mutateAsync.mockRejectedValue({ data: { error: "That password is not right.", code: "REAUTH_FAILED" } });
    renderCard({ linkedProviders: [] });
    typeNewEmail();
    fireEvent.click(screen.getByTestId("profile-email-save"));
    fireEvent.change(await screen.findByTestId("profile-email-password"), { target: { value: "nope" } });
    fireEvent.click(screen.getByTestId("profile-email-confirm-password"));
    expect(await screen.findByText(/that password is not right/i)).toBeTruthy();
    expect((screen.getByTestId("profile-email-password") as HTMLInputElement).value).toBe("");
  });

  it("Continue with Google keeps the address and goes to the sign-in, marked to come back here", async () => {
    confirmState({ confirmedUntil: null, hasPassword: false, providers: ["google"] });
    renderCard({ hasPassword: false, linkedProviders: ["google"] });
    typeNewEmail();
    fireEvent.click(screen.getByTestId("profile-email-save"));
    fireEvent.click(await screen.findByTestId("profile-email-confirm-google"));
    expect(JSON.parse(window.sessionStorage.getItem("overhype.emailChange.pending")!)).toEqual({ accountId: "acct-1", email: "new@example.test" });
    // jsdom opens no popup, so this is the blocked-popup fallback: the whole page goes.
    expect(go).toHaveBeenCalledWith(expect.stringContaining("api/login/google?returnTo="));
    expect(decodeURIComponent(go.mock.calls[0]![0] as string)).toContain("/profile?emailChange=confirm");
  });

  it("back from the sign-in, the waiting address is sent without being typed again, and the address is cleaned", async () => {
    window.sessionStorage.setItem("overhype.emailChange.pending", JSON.stringify({ accountId: "acct-1", email: "new@example.test" }));
    window.history.replaceState(null, "", "/profile?emailChange=confirm");
    mutateAsync.mockResolvedValue({ success: true, emailVerificationPending: true });
    renderCard();
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ data: { email: "new@example.test" } }));
    expect(mutateAsync).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(/we've sent a link to new@example\.test/i)).toBeTruthy();
    expect(window.location.search).toBe("");
    expect(window.sessionStorage.getItem("overhype.emailChange.pending")).toBeNull();
  });

  // UAT T1 of PR #1770 (David, 2026-12-09): the page a Google or Apple
  // sign-in returns to loads at its top; it brings the email card into view.
  it("back from the sign-in, the page scrolls to the email card; an ordinary visit does not", async () => {
    // Let an earlier test's return scroll (a frame, then 500 ms) run out first.
    await new Promise((r) => setTimeout(r, 600));
    const scrolled: string[] = [];
    // jsdom has no scrollIntoView; stand one in that records which card.
    HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) { scrolled.push(this.id); };
    try {
      window.history.replaceState(null, "", "/profile");
      renderCard();
      await new Promise((r) => setTimeout(r, 600));
      expect(scrolled).toEqual([]);
      cleanup();
      window.sessionStorage.setItem("overhype.emailChange.pending", JSON.stringify({ accountId: "acct-1", email: "new@example.test" }));
      window.history.replaceState(null, "", "/profile?emailChange=confirm");
      mutateAsync.mockResolvedValue({ success: true, emailVerificationPending: true });
      renderCard();
      await waitFor(() => expect(scrolled).toContain("email-address"));
      expect(screen.getByTestId("profile-email-address").id).toBe("email-address");
    } finally {
      delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
    }
  });

  it("a server refusal is the final word: the card that thought it was confirmed asks how to confirm", async () => {
    confirmState({ confirmedUntil: inMinutes(5), hasPassword: true, providers: ["google"] });
    mutateAsync.mockRejectedValue({ data: { error: "Sign in again.", code: "REAUTH_REQUIRED", hasPassword: true, providers: ["google"] } });
    renderCard();
    typeNewEmail();
    fireEvent.click(screen.getByTestId("profile-email-save"));
    expect(await screen.findByTestId("profile-email-confirm-google")).toBeTruthy();
    expect(screen.getByTestId("profile-email-password")).toBeTruthy();
  });
  // PR #1758, round 1: the sign-in signs in whichever account the chosen
  // identity reaches, so the waiting change is sent only for the account
  // that started it.
  it("back from the sign-in on a different account, nothing is sent and the member is told", async () => {
    window.sessionStorage.setItem("overhype.emailChange.pending", JSON.stringify({ accountId: "acct-OTHER", email: "new@example.test" }));
    window.history.replaceState(null, "", "/profile?emailChange=confirm");
    renderCard();
    expect((await screen.findByTestId("profile-email-other-account")).textContent).toMatch(/different account, so no email was changed/i);
    expect(mutateAsync).not.toHaveBeenCalled();
    expect((screen.getByLabelText(/change your email/i) as HTMLInputElement).value).toBe("");
    expect(window.location.search).toBe("");
    expect(window.sessionStorage.getItem("overhype.emailChange.pending")).toBeNull();
  });

  it("a waiting record that names no account (the earlier address-only shape, or anything else) never sends", async () => {
    for (const stored of ["new@example.test", JSON.stringify({ email: "new@example.test" }), "{not json"]) {
      mutateAsync.mockReset();
      window.sessionStorage.setItem("overhype.emailChange.pending", stored);
      window.history.replaceState(null, "", "/profile?emailChange=confirm");
      const { unmount } = render(
        <QueryClientProvider client={new QueryClient()}>
          <EmailAddressCard profile={{ id: "acct-1", email: "old@example.test", emailVerified: true, pendingEmail: null, hasPassword: true, linkedProviders: ["google"] } as UserProfile} />
        </QueryClientProvider>,
      );
      expect(await screen.findByTestId("profile-email-other-account")).toBeTruthy();
      expect(mutateAsync).not.toHaveBeenCalled();
      unmount();
    }
  });

  it("Continue with Apple stores the starting account too", async () => {
    confirmState({ confirmedUntil: null, hasPassword: false, providers: ["apple"] });
    renderCard({ hasPassword: false, linkedProviders: ["apple"] });
    typeNewEmail();
    fireEvent.click(screen.getByTestId("profile-email-save"));
    fireEvent.click(await screen.findByTestId("profile-email-confirm-apple"));
    expect(JSON.parse(window.sessionStorage.getItem("overhype.emailChange.pending")!)).toEqual({ accountId: "acct-1", email: "new@example.test" });
    expect(go).toHaveBeenCalledWith(expect.stringContaining("api/login/apple?returnTo="));
  });
  // David, 2026-12-09: "All you need to do is pop open a sign-in again dialog
  // for re-authentication" — the account's own methods, in a dialog, and no
  // codes or sign-out instructions.
  it("the confirmation is a Sign in again dialog naming the new address, with the account's own methods", async () => {
    confirmState({ confirmedUntil: null, hasPassword: true, providers: ["google", "apple"] });
    renderCard();
    typeNewEmail();
    fireEvent.click(screen.getByTestId("profile-email-save"));
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toMatch(/sign in again/i);
    expect(dialog.textContent).toMatch(/new@example\.test/);
    expect(screen.getByTestId("profile-email-confirm-google")).toBeTruthy();
    expect(screen.getByTestId("profile-email-confirm-apple")).toBeTruthy();
    expect(screen.getByTestId("profile-email-password")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/sign out|code/i);
  });

  it("Continue with Google opens the sign-in in a popup, keeping this page and the address", async () => {
    const open = vi.fn(() => ({}) as Window);
    vi.stubGlobal("open", open);
    confirmState({ confirmedUntil: null, hasPassword: false, providers: ["google"] });
    renderCard({ hasPassword: false, linkedProviders: ["google"] });
    typeNewEmail();
    fireEvent.click(screen.getByTestId("profile-email-save"));
    fireEvent.click(await screen.findByTestId("profile-email-confirm-google"));
    expect(open).toHaveBeenCalledTimes(1);
    const url = decodeURIComponent((open.mock.calls[0] as unknown as [string])[0]);
    expect(url).toContain("api/login/google?returnTo=/profile?emailChange=confirm");
    expect(url).toContain("&popup=1");
    expect(go).not.toHaveBeenCalled();
    expect(JSON.parse(window.sessionStorage.getItem("overhype.emailChange.pending")!)).toEqual({ accountId: "acct-1", email: "new@example.test" });
  });

  it("an account with no way to sign in again gets one plain line and no dialog (Q10: 1)", async () => {
    confirmState({ confirmedUntil: null, hasPassword: false, providers: [] });
    renderCard({ hasPassword: false, linkedProviders: [] });
    typeNewEmail();
    fireEvent.click(screen.getByTestId("profile-email-save"));
    expect((await screen.findByTestId("profile-email-no-method")).textContent).toMatch(/add a password or connect google or apple/i);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mutateAsync).not.toHaveBeenCalled();
  });
});
