/**
 * Regression: the post-login redirect target must never leave our origin.
 *
 * `?from=` is attacker-controllable, and before this suite it flowed
 * unvalidated into `window.location.href` on a successful local login —
 * a post-authentication open redirect, and script execution for a
 * `javascript:` value.
 *
 * These are deliberately component-level rather than unit tests of
 * `getSafeReturnTo`: the unit tests in `src/lib/safe-return-to.test.ts` prove
 * the validator is correct, but they would all still pass if someone unwired
 * it from `getFromParam`. This suite pins the sink itself.
 */

import { describe, it, expect, afterEach, beforeEach, beforeAll, vi } from "vitest";
import { render, fireEvent, screen, waitFor } from "@testing-library/react";
import React from "react";

// The sign-up page re-reads the account through the auth provider before moving to Check your email.
vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ refreshUser: async () => true }) }));
vi.mock("@/components/layout/Layout", () => ({
  Layout: ({ children }: { children: React.ReactNode }) =>
    React.createElement(React.Fragment, null, children),
}));

vi.mock("@/components/ui/PronounEditor", () => ({
  PronounEditor: () => React.createElement("div", { "data-testid": "pronoun-editor" }),
}));

const setLocationMock = vi.hoisted(() => vi.fn());

vi.mock("wouter", () => ({
  useLocation: () => ["/login", setLocationMock],
  Link: ({ children, href }: { children: React.ReactNode; href: string }) =>
    React.createElement("a", { href }, children),
}));

let capturedHref: string | undefined;
let originalLocation: Location;

/** Replace window.location with a writable stub whose `search` we control. */
function stubWindowLocation(search: string) {
  capturedHref = undefined;
  originalLocation = window.location;
  Object.defineProperty(window, "location", {
    configurable: true,
    writable: true,
    value: {
      ...originalLocation,
      search,
      set href(url: string) { capturedHref = url; },
      get href() { return capturedHref ?? originalLocation.href; },
    },
  });
}

function restoreWindowLocation() {
  Object.defineProperty(window, "location", {
    configurable: true,
    writable: true,
    value: originalLocation,
  });
}

/** A successful /api/auth/local-login response; this browser holds a waiting Google or Apple sign-in only when `pendingIdentity`. */
function stubSuccessfulLogin(pendingIdentity: boolean) {
  vi.stubGlobal("fetch", vi.fn(async (url: string) =>
    String(url).includes("/api/auth/pending-identity")
      ? { ok: pendingIdentity, status: pendingIdentity ? 200 : 404, json: async () => ({}) }
      : { ok: true, json: async () => ({ ok: true }) }));
}

async function submitLogin(search: string, pendingIdentity = false) {
  stubWindowLocation(search);
  stubSuccessfulLogin(pendingIdentity);
  const { default: Login } = await import("@/pages/Login");
  render(React.createElement(Login));

  // The email/password inputs have visual labels but no htmlFor/id pairing,
  // so query by placeholder rather than label.
  fireEvent.change(screen.getByPlaceholderText("your@email.com"), {
    target: { value: "someone@example.com" },
  });
  fireEvent.change(screen.getByPlaceholderText("Enter your password"), {
    target: { value: "correct-horse-battery" },
  });
  fireEvent.click(screen.getByRole("button", { name: /sign in/i }));

  await waitFor(() => expect(capturedHref).toBeDefined());
  return capturedHref;
}

describe("Login.tsx — post-login redirect target", () => {
  beforeAll(async () => {
    await import("@/pages/Login");
  }, 20000);

  beforeEach(() => {
    vi.stubGlobal("scrollTo", vi.fn());
    setLocationMock.mockClear();
  });

  afterEach(() => {
    restoreWindowLocation();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("honours a legitimate same-origin path", async () => {
    expect(await submitLogin("?from=/facts/123")).toBe("/facts/123");
  });

  it("falls back to / for an absolute URL on another origin", async () => {
    expect(await submitLogin("?from=https://evil.com")).toBe("/");
  });

  it("falls back to / for a protocol-relative URL", async () => {
    expect(await submitLogin("?from=//evil.com")).toBe("/");
  });

  it("never assigns a javascript: URL to location.href", async () => {
    const href = await submitLogin("?from=javascript:alert(document.domain)");
    expect(href).toBe("/");
    expect(href).not.toContain("javascript:");
  });

  it("falls back to / for a backslash-smuggled foreign host", async () => {
    expect(await submitLogin("?from=/\\evil.com")).toBe("/");
  });

  it("falls back to / when no from param is present", async () => {
    expect(await submitLogin("")).toBe("/");
  });

  it("a browser holding a waiting Google or Apple sign-in resumes the connect step instead (Issue #846)", async () => {
    expect(await submitLogin("?from=/facts/123", true)).toBe("/sign-in/connect");
  });

  it("honours /profile exactly: submitting the login form at /login?from=/profile assigns location.href /profile", async () => {
    expect(await submitLogin("?from=/profile")).toBe("/profile");
  });
});

describe("Login.tsx — back link before sign-in", () => {
  beforeAll(async () => {
    await import("@/pages/Login");
  }, 20000);

  beforeEach(() => {
    vi.stubGlobal("scrollTo", vi.fn());
    setLocationMock.mockClear();
  });

  afterEach(() => {
    restoreWindowLocation();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function renderLoginAt(search: string) {
    stubWindowLocation(search);
    const { default: Login } = await import("@/pages/Login");
    render(React.createElement(Login));
  }

  it("reads BACK TO FACTS and points at / when no from value is present", async () => {
    await renderLoginAt("");
    const back = screen.getByRole("button", { name: "BACK TO FACTS" });
    fireEvent.click(back);
    expect(setLocationMock).toHaveBeenCalledWith("/");
    expect(screen.queryByRole("button", { name: "BACK TO FACT" })).toBeNull();
  });

  it("reads BACK TO FACT and points at the fact for a ?from=/facts/ value", async () => {
    await renderLoginAt("?from=/facts/123");
    const back = screen.getByRole("button", { name: "BACK TO FACT" });
    expect(screen.queryByRole("button", { name: "BACK TO FACTS" })).toBeNull();
    expect(screen.queryByRole("button", { name: "GO BACK" })).toBeNull();
    fireEvent.click(back);
    expect(setLocationMock).toHaveBeenCalledWith("/facts/123");
  });
});
