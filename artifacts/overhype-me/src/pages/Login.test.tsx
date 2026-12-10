/**
 * The sign-in page's word to a suspended account (#1099; launch Phase 16 plan, design E).
 *
 * @purpose Proves a suspended member who tries to sign in, by password or by Google or Apple, is told the account is suspended with a link to the contact page, and that no other sign-in error carries that link; and that the page's two sides follow its address, /login on Sign in and /signup on Create account, with the Sign in | Create account switch always in view (Issue #1541).
 * @subsystem accounts-auth
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

const route = vi.hoisted(() => ({ path: "/login", navigate: vi.fn() }));
vi.mock("wouter", () => ({
  useLocation: () => [route.path, route.navigate],
  Link: ({ href, children, className, ...rest }: { href: string; children: React.ReactNode; className?: string }) => <a href={href} className={className} {...rest}>{children}</a>,
}));
vi.mock("@/components/layout/Layout", () => ({ Layout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/components/legal/LegalLinks", () => ({ LegalNotice: () => null }));
vi.mock("@/hooks/use-person-name", () => ({ usePersonName: () => ({ name: "", pronouns: "", pronounsSupplied: false }) }));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));

import Login from "./Login";

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  // The Create account side asks whether this browser holds an invite (launch Phase 18).
  fetchMock.mockImplementation(() => answer(200, { held: true }));
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("scrollTo", vi.fn());
});
afterEach(() => {
  route.path = "/login";
  route.navigate.mockReset();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

function answer(status: number, body: unknown) {
  return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
}

function supportLink(): HTMLAnchorElement | null {
  return screen.queryByRole("link", { name: /contact support/i }) as HTMLAnchorElement | null;
}

async function signInWithPassword() {
  fireEvent.change(screen.getByPlaceholderText("your@email.com"), { target: { value: "alex@example.com" } });
  const password = document.querySelector('input[type="password"]') as HTMLInputElement;
  fireEvent.change(password, { target: { value: "hunter22" } });
  fireEvent.click(screen.getByRole("button", { name: /^SIGN IN$/ }));
}

describe("Login — a suspended account can reach support (#1099)", () => {
  it("links to the contact page when a password sign-in is refused as suspended", async () => {
    fetchMock.mockReturnValue(answer(403, { error: "This account is suspended.", code: "ACCOUNT_SUSPENDED" }));
    render(<Login />);
    await signInWithPassword();
    await waitFor(() => expect(screen.getByText(/This account is suspended\./)).toBeTruthy());
    expect(supportLink()?.getAttribute("href")).toBe("/support?category=account");
  });

  it("links to the contact page when Google or Apple sign-in returns suspended", () => {
    window.history.replaceState(null, "", "/login?error=account_suspended");
    render(<Login />);
    expect(screen.getByText(/This account is suspended\./)).toBeTruthy();
    expect(supportLink()?.getAttribute("href")).toBe("/support?category=account");
  });

  it("offers no support link for an ordinary wrong-password refusal", async () => {
    fetchMock.mockReturnValue(answer(401, { error: "Invalid email or password." }));
    render(<Login />);
    await signInWithPassword();
    await waitFor(() => expect(screen.getByText("Invalid email or password.")).toBeTruthy());
    expect(supportLink()).toBeNull();
  });
});

describe("Login — an email sign-up carries the page it started from (Issue #1203)", () => {
  async function registerFrom(search: string) {
    window.history.replaceState(null, "", `/signup${search}`);
    route.path = "/signup";
    fetchMock.mockReturnValue(answer(201, { user: { id: "u1", email: "alex@example.com" } }));
    render(<Login />);
    fireEvent.change(screen.getByPlaceholderText("your@email.com"), { target: { value: "alex@example.com" } });
    fireEvent.change(screen.getByPlaceholderText("First"), { target: { value: "Alex" } });
    fireEvent.change(screen.getByPlaceholderText("Last"), { target: { value: "Franklin" } });
    fireEvent.change(screen.getByPlaceholderText("Min 8 characters"), { target: { value: "hunter2222" } });
    fireEvent.submit(document.querySelector("form")!);
    await waitFor(() => expect(fetchMock.mock.calls.some((c) => c[0] === "/api/auth/register")).toBe(true));
    const [, init] = fetchMock.mock.calls.find((c) => c[0] === "/api/auth/register") as [string, RequestInit];
    return JSON.parse(String(init.body)) as Record<string, unknown>;
  }

  it("sends the safe `from` page with the registration", async () => {
    expect((await registerFrom("?from=%2Ffact%2F42%3Fname%3DAlex")).returnTo).toBe("/fact/42?name=Alex");
  });

  it("sends no page when there is none", async () => {
    expect((await registerFrom("")).returnTo).toBeUndefined();
  });

  it("sends no page for an off-site `from`", async () => {
    expect((await registerFrom("?from=https%3A%2F%2Fevil.com")).returnTo).toBeUndefined();
  });
});

describe("Login — one page, two sides (Issue #1541, Q7: 1)", () => {
  function selected(): string | null {
    return screen.getAllByRole("tab").find((t) => t.getAttribute("aria-selected") === "true")?.textContent ?? null;
  }

  it("opens /signup on Create account, its fields shown", () => {
    route.path = "/signup";
    render(<Login />);
    expect(selected()).toBe("Create account");
    expect(screen.getByRole("heading", { name: "CREATE ACCOUNT" })).toBeTruthy();
    expect(screen.getByPlaceholderText("Min 8 characters")).toBeTruthy();
  });

  it("opens /login on Sign in", () => {
    render(<Login />);
    expect(selected()).toBe("Sign in");
    expect(screen.getByRole("heading", { name: "SIGN IN" })).toBeTruthy();
  });

  it("shows both sides on both pages, and no longer hides sign-up behind a small link", () => {
    for (const path of ["/login", "/signup"]) {
      route.path = path;
      const { unmount } = render(<Login />);
      expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["Sign in", "Create account"]);
      expect(screen.queryByText(/Don't have an account\?/)).toBeNull();
      expect(screen.queryByText(/Already have an account\?/)).toBeNull();
      expect(screen.getByText(/CONTINUE WITH GOOGLE/)).toBeTruthy();
      expect(screen.getByText(/CONTINUE WITH APPLE/)).toBeTruthy();
      unmount();
    }
  });

  it("switching sides replaces the address and keeps `from`", () => {
    window.history.replaceState(null, "", "/login?from=%2Ffacts%2F7%2Fmeme");
    render(<Login />);
    fireEvent.click(screen.getByRole("tab", { name: "Create account" }));
    expect(route.navigate).toHaveBeenCalledWith("/signup?from=%2Ffacts%2F7%2Fmeme", { replace: true });
  });

  it("keeps the reset and sign-in notices on /login", () => {
    window.history.replaceState(null, "", "/login?reset=success");
    render(<Login />);
    expect(screen.getByText(/password has been reset/)).toBeTruthy();
  });
});

describe("Login — joining is by invite (launch Phase 18)", () => {
  function onSignup(held: boolean, register?: Promise<Response>) {
    window.history.replaceState(null, "", "/signup");
    route.path = "/signup";
    fetchMock.mockImplementation((url: string) => (url === "/api/invite/held" ? answer(200, { held }) : register ?? answer(500, {})));
    render(<Login />);
  }

  it("says so up front to a browser that has followed no invite", async () => {
    onSignup(false);
    expect(await screen.findByTestId("signup-invite-only-note")).toBeTruthy();
  });

  it("shows the ordinary form to a browser holding a followed invite", async () => {
    onSignup(true);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/invite/held", expect.anything()));
    expect(screen.queryByTestId("signup-invite-only-note")).toBeNull();
  });

  it("a refused sign-up shows the server's words and the way to support", async () => {
    onSignup(false, answer(403, { error: "Overhype.me is invite-only for now.", code: "INVITE_REQUIRED" }));
    fireEvent.change(screen.getByPlaceholderText("your@email.com"), { target: { value: "alex@example.com" } });
    fireEvent.change(screen.getByPlaceholderText("First"), { target: { value: "Alex" } });
    fireEvent.change(screen.getByPlaceholderText("Last"), { target: { value: "Franklin" } });
    fireEvent.change(screen.getByPlaceholderText("Min 8 characters"), { target: { value: "hunter2222" } });
    fireEvent.submit(document.querySelector("form")!);
    expect(await screen.findByText(/invite-only for now/i)).toBeTruthy();
    expect(screen.getByTestId("login-invite-support").getAttribute("href")).toBe("/support?category=account");
  });
});
