/**
 * @purpose The Seed invite landing page (launch Phase 13, increment 4): it reads the token from the fragment and removes it from the address bar, asks the API once, offers sign-up for a working invite, explains a used, withdrawn, expired or unknown one with normal sign-in, and never shows whom it was sent to.
 * @subsystem accounts-auth
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const setLocation = vi.fn();
let authenticated = false;
vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ isAuthenticated: authenticated }) }));
vi.mock("wouter", () => ({ useLocation: () => ["/invite", setLocation] }));
vi.mock("@/components/layout/Layout", () => ({ Layout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));

import Invite from "./Invite";

const TOKEN = "a".repeat(64);

function answer(status: number, body: unknown) {
  const fn = vi.fn(async (_url: string, _init?: RequestInit) => ({ ok: status < 300, status, json: async () => body }) as Response);
  vi.stubGlobal("fetch", fn);
  return fn;
}

afterEach(() => {
  vi.unstubAllGlobals();
  setLocation.mockReset();
  authenticated = false;
  window.history.replaceState(null, "", "/");
});

describe("Invite", () => {
  it("sends the fragment's token once, removes it from the address bar, and offers sign-up", async () => {
    window.history.replaceState(null, "", `/invite#t=${TOKEN}`);
    const fetchSpy = answer(200, { state: "valid" });
    render(<Invite />);
    await screen.findByText("You're invited");
    expect(window.location.hash).toBe("");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe("/api/invite/open");
    expect(init!.method).toBe("POST");
    // The answer's cookie is the invite: without it, sign-up is refused.
    expect(init!.credentials).toBe("include");
    expect(JSON.parse(String(init!.body))).toEqual({ token: TOKEN });
    fireEvent.click(screen.getByText("Create my account"));
    expect(setLocation).toHaveBeenCalledWith("/signup");
  });

  it.each([
    ["used", "This invite has already been used"],
    ["revoked", "This invite was withdrawn"],
    ["expired", "This invite has expired"],
    ["unknown", "We couldn't find this invite"],
  ])("a %s invite explains itself and offers sign-in", async (state, title) => {
    window.history.replaceState(null, "", `/invite#t=${TOKEN}`);
    answer(200, { state });
    render(<Invite />);
    await screen.findByText(title);
    fireEvent.click(screen.getByText("Sign in"));
    expect(setLocation).toHaveBeenCalledWith("/login");
  });

  it("a link with no token asks nothing and says it was not found", async () => {
    const fetchSpy = answer(200, { state: "valid" });
    render(<Invite />);
    await screen.findByText("We couldn't find this invite");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("a failed check says so and can try again with the same token", async () => {
    window.history.replaceState(null, "", `/invite#t=${TOKEN}`);
    answer(500, { error: "x" });
    render(<Invite />);
    await screen.findByText("Your invite couldn't be checked");
    const retry = answer(200, { state: "valid" });
    fireEvent.click(screen.getByText("Try again"));
    await screen.findByText("You're invited");
    expect(JSON.parse(String(retry.mock.calls[0]![1]!.body))).toEqual({ token: TOKEN });
  });

  it("a signed-in visitor is told there is nothing to accept", async () => {
    authenticated = true;
    window.history.replaceState(null, "", `/invite#t=${TOKEN}`);
    answer(200, { state: "valid" });
    render(<Invite />);
    await waitFor(() => expect(screen.getByText("You're already in")).toBeTruthy());
  });
});
