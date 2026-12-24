/**
 * The "Already have an account?" step says what each choice does (#1396).
 *
 * @purpose Proves the step tells a returning member which button adds this Google or Apple account to their existing account and a new person which one starts a new account, naming both buttons as labelled; that once a choice is made its explainer gives way to the sign-in instruction at the same size; and that the sign-in screen behind "Sign in and connect it" lists the usual ways in and says what happens once they sign in — for either provider; and that without a followed invite (#1816) only Sign in and connect it is offered, beside the invite panel, and is never held up while the invite check runs; and that each button does what it says: a new account goes on to set-up, a password or either provider signs in and comes back to the step, connecting returns to where the sign-in began, and Not now drops the waiting sign-in and leaves.
 * @subsystem accounts-auth
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, render, screen, fireEvent, waitFor } from "@testing-library/react";

vi.mock("wouter", () => ({
  Link: ({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) => <a href={href} className={className}>{children}</a>,
}));
vi.mock("@/components/layout/Layout", () => ({ Layout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/components/PausedWhenReadOnly", () => ({ PausedWhenReadOnly: ({ children }: { children: React.ReactNode }) => <>{children}</> }));

vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ isAuthenticated: false, refreshUser: async () => true }) }));

import SignInConnect from "./SignInConnect";

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

function json(body: unknown, status = 200): Promise<Response> {
  return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
}

/** A pending Google or Apple sign-in, and whether this browser holds a followed invite (#1816). */
function pendingFor(provider: "google" | "apple", held: boolean | "hang" = true) {
  fetchMock.mockImplementation((url: string) => {
    if (url === "/api/invite/held") return held === "hang" ? new Promise<Response>(() => {}) : json({ held });
    return json({ provider, email: "alex@example.com", expiresAt: new Date(Date.now() + 600_000).toISOString(), signedIn: null });
  });
}

/** The text of an element, whitespace collapsed, so assertions read as the screen does. */
function textOf(el: Element): string {
  return (el.textContent ?? "").replace(/\s+/g, " ").trim();
}

describe("SignInConnect — the step says what each choice does (#1396)", () => {
  for (const [provider, name, other] of [["google", "Google", "Apple"], ["apple", "Apple", "Google"]] as const) {
    it(`names both buttons and what each does, for ${name}`, async () => {
      pendingFor(provider);
      render(<SignInConnect />);
      await screen.findByTestId("sign-in-connect-create");
      const step = screen.getByTestId("sign-in-connect-explainer");
      expect(textOf(step)).toBe(
        `Already have an Overhype.me account? Choose Sign in and connect it to add this ${name} account to it, so either one signs you in. ` +
        `New to Overhype.me? Choose Create a new account to start a new account with this ${name} account.`,
      );
      // The copy names the buttons exactly as they are labelled.
      expect(textOf(screen.getByTestId("sign-in-connect-existing")).toLowerCase()).toBe("sign in and connect it");
      expect(textOf(screen.getByTestId("sign-in-connect-create")).toLowerCase()).toBe("create a new account");
    });

    it(`lists the usual ways in and what happens next, for ${name}`, async () => {
      pendingFor(provider);
      render(<SignInConnect />);
      fireEvent.click(await screen.findByTestId("sign-in-connect-existing"));
      await waitFor(() => expect(screen.getByTestId("sign-in-connect-choose")).toBeTruthy());
      expect(textOf(screen.getByTestId("sign-in-connect-choose-explainer"))).toBe(
        `Sign in to your Overhype.me account the way you usually do: with your email and password, with another ${name} account, or with ${other}. ` +
        `Once you're signed in, we'll connect this ${name} account to that same account.`,
      );
      // The choice is made: its explainer gives way to the sign-in instruction, at the same size (#1396 follow-up).
      expect(screen.queryByTestId("sign-in-connect-explainer")).toBeNull();
      const instruction = screen.getByTestId("sign-in-connect-choose-explainer");
      expect(instruction.className.split(/\s+/)).not.toContain("text-sm");
      expect(instruction.className.split(/\s+/)).toContain("text-muted-foreground");
    });

    it(`goes back to the two choices and their explainer, for ${name}`, async () => {
      pendingFor(provider);
      render(<SignInConnect />);
      fireEvent.click(await screen.findByTestId("sign-in-connect-existing"));
      await waitFor(() => expect(screen.getByTestId("sign-in-connect-choose")).toBeTruthy());
      fireEvent.click(screen.getByRole("button", { name: "Back" }));
      await waitFor(() => expect(screen.getByTestId("sign-in-connect-explainer")).toBeTruthy());
      expect(screen.queryByTestId("sign-in-connect-choose-explainer")).toBeNull();
    });
  }
});

describe("SignInConnect — no new account without a followed invite (#1816)", () => {
  for (const [provider, name] of [["google", "Google"], ["apple", "Apple"]] as const) {
    it(`offers only Sign in and connect it, with the invite panel, for ${name}`, async () => {
      pendingFor(provider, false);
      render(<SignInConnect />);
      expect(await screen.findByTestId("invite-only-panel")).toBeTruthy();
      expect(screen.queryByTestId("sign-in-connect-create")).toBeNull();
      expect(screen.queryByTestId("invite-only-sign-in")).toBeNull();
      expect(textOf(screen.getByTestId("sign-in-connect-explainer"))).toBe(
        `Already have an Overhype.me account? Choose Sign in and connect it to add this ${name} account to it, so either one signs you in.`,
      );
      fireEvent.click(screen.getByTestId("sign-in-connect-existing"));
      await waitFor(() => expect(screen.getByTestId("sign-in-connect-choose")).toBeTruthy());
    });

    it(`never holds up Sign in and connect it while the invite check runs, for ${name}`, async () => {
      pendingFor(provider, "hang");
      render(<SignInConnect />);
      expect(await screen.findByTestId("invite-check-checking")).toBeTruthy();
      expect(screen.queryByTestId("sign-in-connect-create")).toBeNull();
      fireEvent.click(screen.getByTestId("sign-in-connect-existing"));
      await waitFor(() => expect(screen.getByTestId("sign-in-connect-choose")).toBeTruthy());
    });
  }
});

describe("SignInConnect — both password fields have an eye", () => {
  function showsAndHides(field: HTMLInputElement) {
    fireEvent.change(field, { target: { value: "hunter22" } });
    expect(field.type).toBe("password");
    const calls = fetchMock.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Show password" }));
    expect(field.type).toBe("text");
    expect(field.value).toBe("hunter22");
    fireEvent.click(screen.getByRole("button", { name: "Hide password" }));
    expect(field.type).toBe("password");
    expect(fetchMock.mock.calls.length).toBe(calls);
  }

  it("signing in first", async () => {
    pendingFor("google");
    render(<SignInConnect />);
    fireEvent.click(await screen.findByTestId("sign-in-connect-existing"));
    showsAndHides((await screen.findByLabelText("Password")) as HTMLInputElement);
  });

  it("confirming on an account already signed in", async () => {
    fetchMock.mockImplementation((url: string) => url === "/api/invite/held"
      ? json({ held: true })
      : json({ provider: "google", email: "alex@example.com", expiresAt: new Date(Date.now() + 600_000).toISOString(), signedIn: { email: "me@example.com", needsPassword: true } }));
    render(<SignInConnect />);
    showsAndHides((await screen.findByLabelText("Your Overhype.me password")) as HTMLInputElement);
  });
});

describe("SignInConnect — each button leads where it says", () => {
  /** Shows the step to `signedIn`, answers its posts, and returns where the page goes and what it posted. */
  async function step(signedIn: { email: string; needsPassword: boolean } | null, answers: Record<string, unknown> = {}) {
    const posts: Array<[string, unknown]> = [];
    const location = { ...window.location, search: "", href: "", assign: vi.fn() };
    vi.stubGlobal("location", location);
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        posts.push([url, JSON.parse(String(init.body))]);
        return json(answers[url] ?? {});
      }
      if (url === "/api/invite/held") return json({ held: true });
      return json({ provider: "google", email: "alex@example.com", expiresAt: new Date(Date.now() + 600_000).toISOString(), signedIn });
    });
    render(<SignInConnect />);
    await screen.findByTestId(signedIn ? "sign-in-connect-confirm" : "sign-in-connect-create");
    return { posts, location };
  }

  it("Create a new account goes where the server sends it", async () => {
    const { posts, location } = await step(null, { "/api/auth/pending-identity/create": { redirect: "/onboard?returnTo=%2Flibrary&signup=google" } });
    fireEvent.click(screen.getByTestId("sign-in-connect-create"));
    await waitFor(() => expect(location.href).toBe("/onboard?returnTo=%2Flibrary&signup=google"));
    expect(posts).toEqual([["/api/auth/pending-identity/create", {}]]);
  });

  it("signing in with a password comes back to the step, which then asks to connect", async () => {
    const { posts, location } = await step(null);
    fireEvent.click(screen.getByTestId("sign-in-connect-existing"));
    fireEvent.change(await screen.findByLabelText("Email"), { target: { value: "me@example.com" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "hunter22" } });
    fireEvent.click(screen.getByRole("button", { name: "SIGN IN" }));
    await waitFor(() => expect(location.assign).toHaveBeenCalledWith("/sign-in/connect"));
    expect(posts).toEqual([["/api/auth/local-login", { email: "me@example.com", password: "hunter22" }]]);
    expect(location.href).toBe("");
  });

  for (const [button, provider] of [[/^sign in with apple$/i, "apple"], [/^sign in with another google account$/i, "google"]] as const) {
    it(`${button.source} starts ${provider}, to come back to the step`, async () => {
      const { location } = await step(null);
      fireEvent.click(screen.getByTestId("sign-in-connect-existing"));
      fireEvent.click(await screen.findByRole("button", { name: button }));
      expect(location.href).toBe(`/api/login/${provider}?returnTo=%2F&connect=1`);
    });
  }

  it("Connect sends the password it asked for, and returns to where the sign-in began", async () => {
    const { posts, location } = await step({ email: "me@example.com", needsPassword: true }, { "/api/auth/pending-identity/connect": { connected: true, returnTo: "/library" } });
    fireEvent.change(screen.getByLabelText("Your Overhype.me password"), { target: { value: "hunter22" } });
    fireEvent.click(screen.getByTestId("sign-in-connect-confirm-button"));
    await waitFor(() => expect(location.href).toBe("/library"));
    expect(posts).toEqual([["/api/auth/pending-identity/connect", { password: "hunter22" }]]);
  });

  it("Connect asks for no password when the server needs none", async () => {
    const { posts, location } = await step({ email: "me@example.com", needsPassword: false }, { "/api/auth/pending-identity/connect": { connected: true, returnTo: "/" } });
    expect(screen.queryByLabelText("Your Overhype.me password")).toBeNull();
    fireEvent.click(screen.getByTestId("sign-in-connect-confirm-button"));
    await waitFor(() => expect(location.href).toBe("/"));
    expect(posts).toEqual([["/api/auth/pending-identity/connect", {}]]);
  });

  it("Not now drops the waiting sign-in and leaves", async () => {
    const { posts, location } = await step({ email: "me@example.com", needsPassword: false });
    fireEvent.click(screen.getByTestId("sign-in-connect-not-now"));
    await waitFor(() => expect(location.href).toBe("/"));
    expect(posts).toEqual([["/api/auth/pending-identity/cancel", {}]]);
  });
});

describe("SignInConnect — one Google or Apple start at a time", () => {
  it("a tap locks both provider buttons and says which is opening", async () => {
    // jsdom cannot navigate, so the address is a plain object here.
    vi.stubGlobal("location", { ...window.location, search: "", href: "" });
    pendingFor("apple");
    render(<SignInConnect />);
    fireEvent.click(await screen.findByTestId("sign-in-connect-existing"));
    fireEvent.click(await screen.findByRole("button", { name: /sign in with another apple account/i }));
    expect(window.location.href).toBe("/api/login/apple?returnTo=%2F&connect=1");
    expect(screen.getByRole("button", { name: "Opening Apple…" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: /sign in with google/i })).toHaveProperty("disabled", true);
    await act(async () => { window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true })); });
    expect(screen.getByTestId("provider-sign-in-unfinished").textContent).toMatch(/not signed in yet.*Apple/);
    expect(screen.getByRole("button", { name: /sign in with google/i })).toHaveProperty("disabled", false);
  });
});
