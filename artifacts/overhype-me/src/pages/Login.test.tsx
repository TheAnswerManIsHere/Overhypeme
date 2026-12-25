/**
 * The sign-in page's word to a suspended account (#1099; launch Phase 16 plan, design E).
 *
 * @purpose Proves a suspended member who tries to sign in, by password or by Google or Apple, is told the account is suspended with a link to the contact page, and that no other sign-in error carries that link; and that the page's two sides follow its address, /login on Sign in and /signup on Create account, with the Sign in | Create account switch always in view (Issue #1541); that a new email account goes straight to the one "Check your email" screen, carrying where it was headed, with no check-your-email panel of the sign-up page's own shown first; and that the Create account side shows no form and no Google or Apple button until the server confirms a followed invite, the invite panel, a checking line or a retry standing in for them (#1816); and that a followed invite fills in First Name, Last Name and Email, all editable, with Display Name following First and Last until edited, cut at the name limit, and shown to be public (#1600); and that Google and Apple open carrying the page the person came from, a refused one names the way back in, and only the method last signed in with is marked "Last used".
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
const person = vi.hoisted(() => ({ name: "", pronouns: "", pronounsSupplied: false }));
vi.mock("@/hooks/use-person-name", () => ({ usePersonName: () => person }));
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));
const auth = vi.hoisted(() => ({ refreshUser: vi.fn(async () => true) }));
vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => auth }));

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
  person.name = "";
  route.path = "/login";
  route.navigate.mockReset();
  auth.refreshUser.mockReset();
  auth.refreshUser.mockImplementation(async () => true);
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
    fetchMock.mockReturnValue(answer(401, { error: "Invalid email or password.", memberMessage: "Invalid email or password." }));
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
    fetchMock.mockImplementation((url: string) => (url === "/api/invite/registration" ? answer(200, { held: true }) : answer(201, { user: { id: "u1", email: "alex@example.com" } })));
    render(<Login />);
    fireEvent.change(await screen.findByPlaceholderText("your@email.com"), { target: { value: "alex@example.com" } });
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
  });});

describe("Login — a new email account goes straight to Check your email (one screen, not two)", () => {
  async function register(search: string) {
    window.history.replaceState(null, "", `/signup${search}`);
    route.path = "/signup";
    fetchMock.mockImplementation((url: string) => (url === "/api/invite/registration" ? answer(200, { held: true }) : answer(201, { user: { id: "u1", email: "alex@example.com" } })));
    render(<Login />);
    fireEvent.change(await screen.findByPlaceholderText("your@email.com"), { target: { value: "alex@example.com" } });
    fireEvent.change(screen.getByPlaceholderText("First"), { target: { value: "Alex" } });
    fireEvent.change(screen.getByPlaceholderText("Last"), { target: { value: "Franklin" } });
    fireEvent.change(screen.getByPlaceholderText("Min 8 characters"), { target: { value: "hunter2222" } });
    fireEvent.submit(document.querySelector("form")!);
  }

  it("re-reads the signed-in account, then moves to /check-email carrying the page it started from", async () => {
    await register("?from=%2Ffacts%2F42");
    await waitFor(() => expect(route.navigate).toHaveBeenCalledWith("/check-email?returnTo=%2Ffacts%2F42"));
    expect(auth.refreshUser).toHaveBeenCalledTimes(1);
    expect(auth.refreshUser.mock.invocationCallOrder[0]).toBeLessThan(route.navigate.mock.invocationCallOrder[0]);
  });

  it("carries the home page when there is no `from`", async () => {
    await register("");
    await waitFor(() => expect(route.navigate).toHaveBeenCalledWith("/check-email?returnTo=%2F"));
  });

  it("never shows a check-your-email panel of its own, or Continue browsing", async () => {
    await register("");
    await waitFor(() => expect(route.navigate).toHaveBeenCalled());
    expect(screen.queryByRole("heading", { name: /check your email/i })).toBeNull();
    expect(screen.queryByText(/continue browsing/i)).toBeNull();
  });

  it("falls back to a full load of /check-email when the account re-read fails", async () => {
    auth.refreshUser.mockImplementation(async () => false);
    const location = { href: "" };
    vi.stubGlobal("location", location);
    await register("");
    await waitFor(() => expect(location.href).toBe("/check-email?returnTo=%2F"));
    expect(route.navigate).not.toHaveBeenCalled();
  });
});

describe("Login — Google and Apple", () => {
  afterEach(() => { window.localStorage.clear(); });

  it("a sign-in whose address was not confirmed, and is an account's already, says so and names the way back in", () => {
    window.history.replaceState(null, "", "/login?error=unverified_provider_email");
    render(<Login />);
    expect(screen.getByText(/didn't confirm your email address, and an account already uses it\. Sign in with your password, or reset it/)).toBeTruthy();
  });

  it("opens the pressed provider, carrying the page the person came from", () => {
    const open = vi.fn();
    vi.stubGlobal("open", open);
    window.history.replaceState(null, "", "/login?from=%2Flibrary");
    render(<Login />);
    fireEvent.click(screen.getByRole("button", { name: /continue with apple/i }));
    expect(open.mock.calls.map(([url]) => url)).toEqual(["/api/login/apple?returnTo=%2Flibrary&popup=1"]);
  });

  it("marks only the method last signed in with, and starting another changes nothing", () => {
    vi.stubGlobal("open", vi.fn());
    window.localStorage.setItem("overhype.lastSignInMethod", "google");
    const badges = () => ["password", "google", "apple"].filter((m) => screen.queryByTestId(`last-used-${m}`));
    const { unmount } = render(<Login />);
    expect(badges()).toEqual(["google"]);
    fireEvent.click(screen.getByRole("button", { name: /continue with apple/i }));
    unmount();
    render(<Login />);
    expect(badges()).toEqual(["google"]);
  });
});

describe("Login — one page, two sides (Issue #1541, Q7: 1)", () => {
  function selected(): string | null {
    return screen.getAllByRole("tab").find((t) => t.getAttribute("aria-selected") === "true")?.textContent ?? null;
  }

  it("opens /signup on Create account, its fields shown", async () => {
    route.path = "/signup";
    render(<Login />);
    expect(selected()).toBe("Create account");
    expect(screen.getByRole("heading", { name: "CREATE ACCOUNT" })).toBeTruthy();
    expect(await screen.findByPlaceholderText("Min 8 characters")).toBeTruthy();
  });

  it("opens /login on Sign in", () => {
    render(<Login />);
    expect(selected()).toBe("Sign in");
    expect(screen.getByRole("heading", { name: "SIGN IN" })).toBeTruthy();
  });

  it("shows both sides on both pages, and no longer hides sign-up behind a small link", async () => {
    for (const path of ["/login", "/signup"]) {
      route.path = path;
      const { unmount } = render(<Login />);
      expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["Sign in", "Create account"]);
      expect(screen.queryByText(/Don't have an account\?/)).toBeNull();
      expect(screen.queryByText(/Already have an account\?/)).toBeNull();
      expect(await screen.findByText(/CONTINUE WITH GOOGLE/)).toBeTruthy();
      expect(screen.getByText(/CONTINUE WITH APPLE/)).toBeTruthy();
      unmount();
    }
  });

  it("says why it is open when it was opened to make something, on either side (Issue #1731, version 3)", () => {
    for (const [path, from, says] of [
      ["/signup", "/facts/7/overhype", "To make your own Overhype, you'll need to create an account first."],
      ["/signup", "/facts/7/ai-image", "To create an Overhype, you'll need to create an account first."],
      ["/login", "/facts/7/overhype", "Sign in to make your own Overhype."],
    ] as const) {
      route.path = path;
      window.history.replaceState(null, "", `${path}?from=${encodeURIComponent(from)}`);
      const { unmount } = render(<Login />);
      expect(screen.getByText(says)).toBeTruthy();
      unmount();
    }
  });

  it("switching sides replaces the address and keeps `from`", () => {
    window.history.replaceState(null, "", "/login?from=%2Ffacts%2F7%2Foverhype");
    render(<Login />);
    fireEvent.click(screen.getByRole("tab", { name: "Create account" }));
    expect(route.navigate).toHaveBeenCalledWith("/signup?from=%2Ffacts%2F7%2Foverhype", { replace: true });
  });

  it("keeps the reset and sign-in notices on /login", () => {
    window.history.replaceState(null, "", "/login?reset=success");
    render(<Login />);
    expect(screen.getByText(/password has been reset/)).toBeTruthy();
  });
});

describe("Login — no account-creation controls without a followed invite (#1816)", () => {
  function onSignup(held: boolean | "fail" | "hang", register?: Promise<Response>) {
    window.history.replaceState(null, "", "/signup");
    route.path = "/signup";
    fetchMock.mockImplementation((url: string) => {
      if (url !== "/api/invite/registration") return register ?? answer(500, {});
      if (held === "hang") return new Promise<Response>(() => {});
      if (held === "fail") return answer(500, {});
      return answer(200, { held });
    });
    render(<Login />);
  }

  function creationControlsShown(): boolean {
    return Boolean(screen.queryByPlaceholderText("your@email.com") || screen.queryByText(/CONTINUE WITH GOOGLE/) || screen.queryByText(/CONTINUE WITH APPLE/));
  }

  it("shows the invite panel, bold, and no form or Google/Apple buttons, to a browser that has followed no invite", async () => {
    onSignup(false);
    const title = await screen.findByTestId("invite-only-panel-title");
    expect(title.textContent).toMatch(/by invite for now/);
    expect(title.className).toMatch(/font-bold/);
    expect(screen.getByTestId("invite-only-panel").textContent).toMatch(/on this device/);
    expect(screen.getByTestId("invite-only-panel-support").getAttribute("href")).toBe("/support?category=account");
    expect(creationControlsShown()).toBe(false);
  });

  it("the panel's Sign in goes to the Sign in side", async () => {
    onSignup(false);
    fireEvent.click(await screen.findByTestId("invite-only-sign-in"));
    expect(route.navigate).toHaveBeenCalledWith("/login", { replace: true });
  });

  it("shows no creation controls while the check is still running", async () => {
    onSignup("hang");
    expect(await screen.findByTestId("invite-check-checking")).toBeTruthy();
    expect(creationControlsShown()).toBe(false);
  });

  it("a failed check shows no creation controls, and Try again brings the form back for an invited browser", async () => {
    onSignup("fail");
    expect(await screen.findByTestId("invite-check-failed")).toBeTruthy();
    expect(creationControlsShown()).toBe(false);
    fetchMock.mockImplementation(() => answer(200, { held: true }));
    fireEvent.click(screen.getByTestId("invite-check-retry"));
    expect(await screen.findByPlaceholderText("your@email.com")).toBeTruthy();
    expect(screen.getByText(/CONTINUE WITH GOOGLE/)).toBeTruthy();
  });

  it("shows the ordinary form and Google/Apple buttons to a browser holding a followed invite", async () => {
    onSignup(true);
    expect(await screen.findByPlaceholderText("your@email.com")).toBeTruthy();
    expect(screen.getByText(/CONTINUE WITH APPLE/)).toBeTruthy();
    expect(screen.queryByTestId("invite-only-panel")).toBeNull();
  });

  it("leaves the Sign in side whole, whatever the invite check would say", () => {
    window.history.replaceState(null, "", "/login");
    fetchMock.mockImplementation(() => answer(200, { held: false }));
    render(<Login />);
    expect(screen.getByPlaceholderText("your@email.com")).toBeTruthy();
    expect(screen.getByText(/CONTINUE WITH GOOGLE/)).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalledWith("/api/invite/registration", expect.anything());
  });

  it("an invited sign-up the server still refuses shows the server's words and the way to support", async () => {
    onSignup(true, answer(403, { error: "Overhype.me is invite-only for now.", code: "INVITE_REQUIRED" }));
    fireEvent.change(await screen.findByPlaceholderText("your@email.com"), { target: { value: "alex@example.com" } });
    fireEvent.change(screen.getByPlaceholderText("First"), { target: { value: "Alex" } });
    fireEvent.change(screen.getByPlaceholderText("Last"), { target: { value: "Franklin" } });
    fireEvent.change(screen.getByPlaceholderText("Min 8 characters"), { target: { value: "hunter2222" } });
    fireEvent.submit(document.querySelector("form")!);
    expect(await screen.findByText(/invite-only for now/i)).toBeTruthy();
    expect(screen.getByTestId("login-invite-support").getAttribute("href")).toBe("/support?category=account");
  });
});

describe("Login — Create account filled in from the invite (#1600)", () => {
  const field = (placeholder: string) => screen.getByPlaceholderText(placeholder) as HTMLInputElement;
  const displayName = () => field("How facts will address you (e.g. David Franklin)");

  function invited(invitee: { firstName: string | null; lastName: string | null; email: string | null } | null) {
    window.history.replaceState(null, "", "/signup");
    route.path = "/signup";
    fetchMock.mockImplementation((url: string) => (url === "/api/invite/registration"
      ? answer(200, invitee ? { held: true, invitee } : { held: true })
      : answer(201, { user: { id: "u1", email: "x@example.com" } })));
    return render(<Login />);
  }

  it("fills in First, Last and Email from a named invite, orders the fields, and Display Name reads First Last", async () => {
    invited({ firstName: "Sam", lastName: "Lee", email: "sam@example.com" });
    await waitFor(() => expect(field("First").value).toBe("Sam"));
    // The invite is a cookie the followed link left: a read without it is a stranger's.
    expect((fetchMock.mock.calls.find((c) => c[0] === "/api/invite/registration") as [string, RequestInit])[1].credentials).toBe("include");
    expect(field("Last").value).toBe("Lee");
    expect(field("your@email.com").value).toBe("sam@example.com");
    expect(displayName().value).toBe("Sam Lee");
    const order = ["First", "Last", "How facts will address you (e.g. David Franklin)", "your@email.com"].map((p) => field(p));
    for (let i = 1; i < order.length; i++) {
      expect(order[i - 1]!.compareDocumentPosition(order[i]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expect(screen.getByTestId("display-name-public").textContent).toMatch(/Shown publicly/);
  });

  it("every filled field stays editable, and the account is made with what was submitted", async () => {
    invited({ firstName: "Sam", lastName: "Lee", email: "sam@example.com" });
    await waitFor(() => expect(field("First").value).toBe("Sam"));
    fireEvent.change(field("First"), { target: { value: "Samantha" } });
    fireEvent.change(field("your@email.com"), { target: { value: "other@example.com" } });
    expect(displayName().value).toBe("Samantha Lee");
    fireEvent.change(field("Min 8 characters"), { target: { value: "hunter2222" } });
    fireEvent.submit(document.querySelector("form")!);
    await waitFor(() => expect(fetchMock.mock.calls.some((c) => c[0] === "/api/auth/register")).toBe(true));
    const [, init] = fetchMock.mock.calls.find((c) => c[0] === "/api/auth/register") as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toMatchObject({ email: "other@example.com", firstName: "Samantha", lastName: "Lee", displayName: "Samantha Lee" });
  });

  it("Display Name stops following once edited, a cleared one included", async () => {
    invited(null);
    fireEvent.change(await screen.findByPlaceholderText("First"), { target: { value: "Ana" } });
    fireEvent.change(field("Last"), { target: { value: "Ruiz" } });
    expect(displayName().value).toBe("Ana Ruiz");
    fireEvent.change(displayName(), { target: { value: "" } });
    fireEvent.change(field("Last"), { target: { value: "Ruiz Soto" } });
    expect(displayName().value).toBe("");
    fireEvent.change(displayName(), { target: { value: "Ana R" } });
    fireEvent.change(field("First"), { target: { value: "Anabel" } });
    expect(displayName().value).toBe("Ana R");
  });

  it("cuts a derived Display Name at the limit, saying so, and never shortens First or Last", async () => {
    invited(null);
    const first = "A".repeat(30);
    const last = "B".repeat(30);
    fireEvent.change(await screen.findByPlaceholderText("First"), { target: { value: first } });
    fireEvent.change(field("Last"), { target: { value: last } });
    expect(field("First").value).toBe(first);
    expect(field("Last").value).toBe(last);
    expect(displayName().value).toBe(`${first} ${"B".repeat(19)}`);
    expect(screen.getAllByTestId("name-field-hint").some((h) => /so the rest wasn't added/.test(h.textContent ?? ""))).toBe(true);
  });

  it("a named invite's names beat the saved personalization name; an unnamed invite keeps it", async () => {
    person.name = "Chris Park";
    const { unmount } = invited({ firstName: "Sam", lastName: "Lee", email: "sam@example.com" });
    await waitFor(() => expect(field("First").value).toBe("Sam"));
    expect(field("Last").value).toBe("Lee");
    unmount();
    invited({ firstName: null, lastName: null, email: "sam@example.com" });
    await waitFor(() => expect(field("your@email.com").value).toBe("sam@example.com"));
    expect(field("First").value).toBe("Chris");
    expect(field("Last").value).toBe("Park");
  });

  it("never replaces an email the person typed, and drops an invite's email on leaving the side", async () => {
    const { rerender } = invited({ firstName: "Sam", lastName: "Lee", email: "sam@example.com" });
    await waitFor(() => expect(field("your@email.com").value).toBe("sam@example.com"));
    route.path = "/login";
    rerender(<Login />);
    await waitFor(() => expect(field("your@email.com").value).toBe(""));
    fireEvent.change(field("your@email.com"), { target: { value: "mine@example.com" } });
    route.path = "/signup";
    rerender(<Login />);
    expect(await screen.findByTestId("invite-check-checking")).toBeTruthy();
    await waitFor(() => expect(field("First").value).toBe("Sam"));
    expect(field("your@email.com").value).toBe("mine@example.com");
  });
});
