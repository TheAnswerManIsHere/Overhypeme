/**
 * Issue #1717: changing the email asks the account's password, or, for an
 * account without one, sends the person to sign in again.
 *
 * @purpose Proves the email card shows a password field once a new address is typed on an account with a password, sends the password with the address and refuses locally without one, and on a "sign in again" refusal offers the account's own providers.
 * @subsystem accounts-auth
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { UserProfile } from "@workspace/api-client-react";

const mutateAsync = vi.fn();
vi.mock("@workspace/api-client-react", () => ({
  useUpdateMyProfile: () => ({ mutateAsync }),
  getGetMyProfileQueryKey: () => ["/api/users/me"],
}));

import { EmailAddressCard } from "./EmailAddressCard";

function renderCard(profile: Partial<UserProfile>) {
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <EmailAddressCard profile={{ email: "old@example.test", emailVerified: true, pendingEmail: null, ...profile } as UserProfile} />
    </QueryClientProvider>,
  );
}

function typeNewEmail(value = "new@example.test") {
  fireEvent.change(screen.getByLabelText(/change your email/i), { target: { value } });
}

beforeEach(() => { mutateAsync.mockReset(); });

describe("changing the email (Issue #1717)", () => {
  it("asks the password on an account that has one, and sends it with the address", async () => {
    mutateAsync.mockResolvedValue({ success: true, emailVerificationPending: true });
    renderCard({ hasPassword: true, linkedProviders: [] });
    expect(screen.queryByTestId("profile-email-password")).toBeNull();
    typeNewEmail();
    fireEvent.change(screen.getByTestId("profile-email-password"), { target: { value: "secret-pass" } });
    fireEvent.click(screen.getByTestId("profile-email-save"));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ data: { email: "new@example.test", password: "secret-pass" } }));
    expect(await screen.findByText(/we've sent a link to new@example\.test/i)).toBeTruthy();
  });

  // UAT T1 of PR #1741: a password account that signed in with Google or
  // Apple may not know its password; a blank password is sent, and a refusal
  // offers both ways to confirm.
  it("a blank password sends the address alone, and a refusal offers the password or the account's providers", async () => {
    mutateAsync.mockRejectedValue({ data: { error: "Enter your password, or sign in again, to change your email.", code: "REAUTH_REQUIRED", hasPassword: true, providers: ["google", "apple"] } });
    renderCard({ hasPassword: true, linkedProviders: ["google", "apple"] });
    typeNewEmail();
    fireEvent.click(screen.getByTestId("profile-email-save"));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ data: { email: "new@example.test" } }));
    expect(await screen.findByText(/enter your password, or sign in again/i)).toBeTruthy();
    const reauth = await screen.findByTestId("profile-email-reauth");
    expect(reauth.textContent).toMatch(/sign in with google/i);
    expect(reauth.textContent).toMatch(/sign in with apple/i);
    expect(screen.getByTestId("profile-email-password")).toBeTruthy();
  });

  it("a password account that signed in recently changes its email with the password left blank", async () => {
    mutateAsync.mockResolvedValue({ success: true, emailVerificationPending: true });
    renderCard({ hasPassword: true, linkedProviders: ["google"] });
    typeNewEmail();
    fireEvent.click(screen.getByTestId("profile-email-save"));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ data: { email: "new@example.test" } }));
    expect(await screen.findByText(/we've sent a link to new@example\.test/i)).toBeTruthy();
  });

  it("an account without a password sends only the address, and is offered its providers when a fresh sign-in is needed", async () => {
    mutateAsync.mockRejectedValue({ data: { error: "Sign in again", code: "REAUTH_REQUIRED", providers: ["google"] } });
    renderCard({ hasPassword: false, linkedProviders: ["google"] });
    typeNewEmail();
    expect(screen.queryByTestId("profile-email-password")).toBeNull();
    fireEvent.click(screen.getByTestId("profile-email-save"));
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ data: { email: "new@example.test" } }));
    const reauth = await screen.findByTestId("profile-email-reauth");
    expect(reauth.textContent).toMatch(/sign in with google/i);
    expect(reauth.textContent).not.toMatch(/apple/i);
  });

  it("a wrong password says so and clears the field", async () => {
    mutateAsync.mockRejectedValue({ data: { error: "That password is not right.", code: "REAUTH_FAILED" } });
    renderCard({ hasPassword: true, linkedProviders: [] });
    typeNewEmail();
    const field = screen.getByTestId("profile-email-password") as HTMLInputElement;
    fireEvent.change(field, { target: { value: "nope" } });
    fireEvent.click(screen.getByTestId("profile-email-save"));
    expect(await screen.findByText(/that password is not right/i)).toBeTruthy();
    expect((screen.getByTestId("profile-email-password") as HTMLInputElement).value).toBe("");
  });
});
