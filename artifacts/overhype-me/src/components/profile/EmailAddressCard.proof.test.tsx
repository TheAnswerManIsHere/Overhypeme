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

  it("sends nothing until the password is typed", () => {
    renderCard({ hasPassword: true, linkedProviders: [] });
    typeNewEmail();
    fireEvent.click(screen.getByTestId("profile-email-save"));
    expect(mutateAsync).not.toHaveBeenCalled();
    expect(screen.getByText(/enter your password to change your email/i)).toBeTruthy();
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
