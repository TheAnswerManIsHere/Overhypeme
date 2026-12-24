/**
 * @purpose Profile's sign-in methods list (Issue #846): setting the account's first password on the same screen re-reads the list, so "Your only way in" becomes Disconnect without a reload.
 * @subsystem accounts-auth
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { SignInMethods } from "./SignInMethods";
import { PROVIDER_START_HOLD_MS } from "@/hooks/use-provider-sign-in";

vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ isAuthenticated: true, refreshUser: vi.fn() }) }));
vi.mock("@/lib/readOnlyNotice", async (importOriginal) => ({ ...(await importOriginal<object>()), confirmNotReadOnly: async () => true }));

afterEach(() => {
  window.sessionStorage.clear();
  window.history.replaceState(null, "", "/");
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
    expect(screen.getByText(`Connected as ${identity.email}`)).toBeTruthy();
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

  // Issue #2116: two overlapping sign-ins replace each other's cookie, so only one could ever finish.
  it("a second press while a connection is opening starts nothing, and a page still here afterwards offers another try", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const hrefs: string[] = [];
      stubMethods(true);
      vi.stubGlobal("location", { get href() { return ""; }, set href(v: string) { hrefs.push(v); } });
      render(<SignInMethods hasPassword={false} />);
      await act(async () => {});
      const press = async (provider: string) => { await act(async () => { fireEvent.click(screen.getByTestId(`sign-in-connect-${provider}`)); }); };
      // Two taps in one go land before anything has rendered.
      await act(async () => {
        fireEvent.click(screen.getByTestId("sign-in-connect-apple"));
        fireEvent.click(screen.getByTestId("sign-in-connect-google"));
      });
      await press("google");
      expect(hrefs).toHaveLength(1);
      expect(hrefs[0]).toMatch(/api\/link\/apple/);
      expect(screen.getByTestId("sign-in-connect-apple").textContent).toMatch(/Opening Apple/);
      expect((screen.getByTestId("sign-in-connect-google") as HTMLButtonElement).disabled).toBe(true);

      act(() => { vi.advanceTimersByTime(PROVIDER_START_HOLD_MS); });
      expect(screen.getByTestId("provider-sign-in-unfinished").textContent).toBe("If Apple didn't finish, try again.");
      await press("google");
      expect(hrefs).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("Connect, with proof in hand, leaves for the provider and returns to the Account section", async () => {
    const location = stubMethods(true);
    render(<SignInMethods hasPassword={false} />);
    fireEvent.click(await screen.findByTestId("sign-in-connect-apple"));
    await waitFor(() => expect(location.href).toMatch(/api\/link\/apple\?returnTo=%2Fprofile%23account$/));
  });

  // Issue #2050: without proof, Connect opens the Sign in again dialog and carries on by itself after the sign-in.
  function stubAccount(m: { hasPassword: boolean; hasConnectProof: boolean; identities?: unknown[] }, onPost?: (url: string, body: unknown) => Response) {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "POST" && onPost) return onPost(url, JSON.parse(String(init.body)));
      return { ok: true, status: 200, json: async () => ({ hasPassword: m.hasPassword, identities: m.identities ?? [identity], unconfirmedProviders: [], hasConnectProof: m.hasConnectProof }) } as unknown as Response;
    });
    vi.stubGlobal("fetch", fetchMock);
    const location = { href: "" };
    vi.stubGlobal("location", Object.assign(location, { pathname: window.location.pathname, search: window.location.search, hash: window.location.hash }));
    return { location, fetchMock };
  }

  it("Connect without proof opens the Sign in again dialog with the account's own provider, in a popup that comes back to resume", async () => {
    window.history.replaceState(null, "", "/profile");
    stubAccount({ hasPassword: false, hasConnectProof: false });
    const open = vi.fn(() => ({}) as Window);
    vi.stubGlobal("open", open);
    render(<SignInMethods accountId="acct-1" hasPassword={false} />);
    fireEvent.click(await screen.findByTestId("sign-in-connect-apple"));
    const dialog = await screen.findByTestId("sign-in-connect-proof");
    expect(dialog.textContent).toMatch(/sign in again/i);
    expect(dialog.textContent).toMatch(/to connect apple, confirm it's you/i);
    expect(screen.queryByTestId("sign-in-connect-proof-password")).toBeNull();
    fireEvent.click(screen.getByTestId("sign-in-connect-proof-google"));
    expect(open).toHaveBeenCalledTimes(1);
    expect(String((open.mock.calls[0] as unknown[])[0])).toMatch(/api\/login\/google\?returnTo=%2Fprofile%3Fconnect%3Dresume%23account&popup=1$/);
    expect(JSON.parse(window.sessionStorage.getItem("overhype.connect.pending")!)).toEqual({ accountId: "acct-1", provider: "apple" });
    fireEvent.click(screen.getByTestId("sign-in-connect-proof-google"));
    expect(open, "a second press opens no second sign-in (#2116)").toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("sign-in-connect-proof-google").textContent).toMatch(/Opening Google/);
  });

  it("back from that sign-in, it connects what was waiting by itself, with no second press", async () => {
    window.history.replaceState(null, "", "/profile?connect=resume#account");
    window.sessionStorage.setItem("overhype.connect.pending", JSON.stringify({ accountId: "acct-1", provider: "apple" }));
    const { location } = stubAccount({ hasPassword: false, hasConnectProof: true });
    const replaceState = vi.spyOn(window.history, "replaceState");
    render(<SignInMethods accountId="acct-1" hasPassword={false} />);
    await waitFor(() => expect(location.href).toMatch(/api\/link\/apple\?returnTo=%2Fprofile%23account$/));
    expect(window.sessionStorage.getItem("overhype.connect.pending")).toBeNull();
    expect(replaceState).toHaveBeenCalledWith(null, "", "/profile#account");
  });

  it("back signed in to a different account, it connects nothing and says so", async () => {
    window.history.replaceState(null, "", "/profile?connect=resume#account");
    window.sessionStorage.setItem("overhype.connect.pending", JSON.stringify({ accountId: "acct-other", provider: "apple" }));
    const { location } = stubAccount({ hasPassword: false, hasConnectProof: true });
    render(<SignInMethods accountId="acct-1" hasPassword={false} />);
    expect(await screen.findByText(/different account, so nothing was connected/i)).toBeTruthy();
    expect(location.href).toBe("");
  });

  it("back without proof (the sign-in didn't take), it connects nothing and says so", async () => {
    window.history.replaceState(null, "", "/profile?connect=resume#account");
    window.sessionStorage.setItem("overhype.connect.pending", JSON.stringify({ accountId: "acct-1", provider: "apple" }));
    const { location } = stubAccount({ hasPassword: false, hasConnectProof: false });
    render(<SignInMethods accountId="acct-1" hasPassword={false} />);
    expect(await screen.findByText(/didn't confirm it's you/i)).toBeTruthy();
    expect(location.href).toBe("");
  });

  it("an account with a password proves it with the password in the dialog, then goes on to connect", async () => {
    const { location, fetchMock } = stubAccount({ hasPassword: true, hasConnectProof: false }, () =>
      ({ ok: true, status: 200, json: async () => ({ ok: true }) }) as unknown as Response);
    render(<SignInMethods accountId="acct-1" hasPassword />);
    fireEvent.click(await screen.findByTestId("sign-in-connect-google"));
    await screen.findByTestId("sign-in-connect-proof");
    expect(screen.queryByTestId("sign-in-connect-proof-google")).toBeNull();
    fireEvent.change(screen.getByTestId("sign-in-connect-proof-password"), { target: { value: "hunter22" } });
    fireEvent.click(screen.getByTestId("sign-in-connect-proof-submit"));
    await waitFor(() => expect(location.href).toMatch(/api\/link\/google\?returnTo=%2Fprofile%23account$/));
    expect(fetchMock).toHaveBeenCalledWith(expect.stringMatching(/api\/auth\/connect-proof$/), expect.objectContaining({ method: "POST", body: JSON.stringify({ password: "hunter22" }) }));
  });

  it("an account with no way to sign in again creates its first password in the dialog, which then proves it and connects (Q1: 2)", async () => {
    const posts: Array<[string, unknown]> = [];
    const { location } = stubAccount({ hasPassword: false, hasConnectProof: false, identities: [] }, (url, body) => {
      posts.push([url.replace(/^.*api\//, ""), body]);
      return { ok: true, status: 200, json: async () => ({}) } as unknown as Response;
    });
    render(<SignInMethods accountId="acct-1" hasPassword={false} />);
    fireEvent.click(await screen.findByTestId("sign-in-connect-google"));
    const dialog = await screen.findByTestId("sign-in-connect-proof");
    expect(dialog.textContent).toMatch(/create a password/i);
    expect(screen.queryByTestId("sign-in-connect-proof-google")).toBeNull();
    fireEvent.change(screen.getByTestId("sign-in-connect-proof-password"), { target: { value: "brand-new-pw" } });
    fireEvent.click(screen.getByTestId("sign-in-connect-proof-submit"));
    await waitFor(() => expect(location.href).toMatch(/api\/link\/google\?returnTo=%2Fprofile%23account$/));
    expect(posts).toEqual([["auth/set-password", { newPassword: "brand-new-pw" }], ["auth/connect-proof", { password: "brand-new-pw" }]]);
  });
});
