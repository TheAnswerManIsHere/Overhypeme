/**
 * @purpose Profile's sign-in methods list (Issue #846): setting the account's first password on the same screen re-reads the list, so "Your only way in" becomes Disconnect without a reload.
 * @subsystem accounts-auth
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { SignInMethods } from "./SignInMethods";

vi.mock("@/lib/readOnlyNotice", async (importOriginal) => ({ ...(await importOriginal<object>()), confirmNotReadOnly: async () => true }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const identity = { id: 1, provider: "google", email: "a@example.test" };

describe("SignInMethods", () => {
  it("re-reads the methods when the account's password changes on this screen", async () => {
    let hasPassword = false;
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ hasPassword, identities: [identity], unconfirmedProviders: [], hasConnectProof: false }),
    }) as unknown as Response);
    vi.stubGlobal("fetch", fetchMock);

    const { rerender } = render(<SignInMethods hasPassword={false} />);
    expect(await screen.findByText("Your only way in")).toBeTruthy();
    expect(screen.queryByTestId("sign-in-method-disconnect")).toBeNull();

    hasPassword = true;
    rerender(<SignInMethods hasPassword />);
    await waitFor(() => expect(screen.getByTestId("sign-in-method-disconnect")).toBeTruthy());
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  // Issue #1598: both legs of connecting come back to Profile's Account section, not the top of the page.
  function stubMethods(hasConnectProof: boolean) {
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ hasPassword: false, identities: [identity], unconfirmedProviders: [], hasConnectProof }),
    }) as unknown as Response));
    const location = { href: "" };
    vi.stubGlobal("location", location);
    return location;
  }

  it("Connect, with proof in hand, leaves for the provider and returns to the Account section", async () => {
    const location = stubMethods(true);
    render(<SignInMethods hasPassword={false} />);
    fireEvent.click(await screen.findByTestId("sign-in-connect-apple"));
    await waitFor(() => expect(location.href).toMatch(/api\/link\/apple\?returnTo=%2Fprofile%23account$/));
  });

  it("signing in again to prove it's you also returns to the Account section", async () => {
    const location = stubMethods(false);
    render(<SignInMethods hasPassword={false} />);
    fireEvent.click(await screen.findByTestId("sign-in-connect-apple"));
    const resign = await screen.findByTestId("sign-in-connect-resign");
    fireEvent.click(resign.querySelector("button")!);
    expect(location.href).toMatch(/api\/login\/google\?returnTo=%2Fprofile%23account$/);
  });
});
