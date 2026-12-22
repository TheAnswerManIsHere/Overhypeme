/**
 * The "Check your email" screen (launch Phase 5, plan S8; #868).
 *
 * @purpose Proves the screen asks the server to make sure a link is out on arrival, once, and says "We've sent a link" only once the server answers that one is, saying instead that it could not send one when the server refuses; and that, once the server says the account was verified elsewhere, it says so by itself and moves on only when asked (Issue #2104).
 * @subsystem accounts-auth
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import CheckEmail from "./CheckEmail";

const { go } = vi.hoisted(() => ({ go: vi.fn() }));
vi.mock("wouter", () => ({
  useLocation: () => ["/check-email", go],
  Link: ({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) => <a href={href} className={className}>{children}</a>,
}));
const auth = vi.hoisted(() => ({
  isAuthenticated: true,
  isLoading: false,
  user: { id: "sam", email: "sam@example.com", eligibility: "unverified" } as { id: string; email: string; eligibility: string } | null,
}));
vi.mock("@workspace/replit-auth-web", () => ({
  useAuth: () => ({ ...auth }),
}));
vi.mock("@/hooks/use-sign-out", () => ({ useSignOut: () => vi.fn() }));

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  go.mockReset();
  auth.isAuthenticated = true;
  auth.user = { id: "sam", email: "sam@example.com", eligibility: "unverified" };
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

function answer(status: number, body: unknown) {
  return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
}

describe("CheckEmail — the claim follows a send (#868)", () => {
  it("asks for a link on arrival and claims one only once the server says it is out", async () => {
    let release!: () => void;
    fetchMock.mockImplementation(() => new Promise((r) => { release = () => r(answer(200, { status: "sent" })); }));
    render(<CheckEmail />);
    expect(screen.queryByText(/We've sent a link/)).toBeNull();
    expect(screen.getByText(/Sending a link to/)).toBeTruthy();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/api\/auth\/resend-verification$/);
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toEqual({ ifNoneOut: true });
    release();
    await screen.findByText(/We've sent a link/);
  });

  it("claims a link for an account that already has a live one, without asking twice", async () => {
    fetchMock.mockImplementation(() => answer(200, { status: "already-sent" }));
    render(<CheckEmail />);
    await screen.findByText(/We've sent a link/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("says no link went out when the server refuses", async () => {
    fetchMock.mockImplementation(() => answer(429, { error: "Too many links sent. Try again later.", memberMessage: "Too many links sent. Try again later." }));
    render(<CheckEmail />);
    await screen.findByText(/couldn't send a link/);
    expect(screen.queryByText(/We've sent a link/)).toBeNull();
    expect(screen.getByRole("alert").textContent).toMatch(/Too many links sent/);
  });

  it("never claims a link when the server says the address is already verified, and says so instead (#884)", async () => {
    fetchMock.mockImplementation((url: string) => String(url).endsWith("email-status")
      ? answer(200, { userId: "sam", email: "sam@example.com", verified: true })
      : answer(200, { status: "verified", message: "Your email is already verified." }));
    render(<CheckEmail />);
    await screen.findByText("You're verified");
    expect(screen.queryByText(/We've sent a link/)).toBeNull();
    expect(screen.queryByText(/couldn't send a link/)).toBeNull();
  });
});

describe("CheckEmail — verified in another window (Issue #2104)", () => {
  const assign = vi.fn();
  /** What the server says of the account now; `null` is a failed read. */
  let status: { userId: string; email: string; verified: boolean } | null | 401;
  const waiting = { userId: "sam", email: "sam@example.com", verified: false };
  const statusReads = () => fetchMock.mock.calls.filter((c) => String(c[0]).endsWith("email-status")).length;
  const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

  beforeEach(() => {
    vi.useFakeTimers();
    assign.mockReset();
    status = waiting;
    vi.stubGlobal("location", { ...window.location, search: "?returnTo=%2Ffacts%2F7", assign });
    fetchMock.mockImplementation((url: string) => {
      if (!String(url).endsWith("email-status")) return answer(200, { status: "already-sent" });
      if (status === null) return Promise.reject(new Error("offline"));
      return status === 401 ? answer(401, {}) : answer(200, status);
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
  });

  it("changes by itself, stays put, and carries on to where it was going only when asked", async () => {
    render(<CheckEmail />);
    await pass(3_000);
    expect(screen.getByText("Check your email")).toBeTruthy();
    status = { ...waiting, verified: true };
    await pass(3_000);
    expect(screen.getByText("You're verified")).toBeTruthy();
    await pass(60_000);
    expect(go).not.toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Continue here"));
    await pass(0);
    expect(assign).toHaveBeenCalledWith("/onboard?returnTo=%2Ffacts%2F7");
  });

  it("a refresh of the signed-in user never moves the window on", async () => {
    const view = render(<CheckEmail />);
    await pass(0);
    auth.user = { ...auth.user!, eligibility: "eligible" };
    view.rerender(<CheckEmail />);
    await pass(0);
    expect(go).not.toHaveBeenCalled();
  });

  it("a failed read changes nothing, and the next good one counts", async () => {
    render(<CheckEmail />);
    status = null;
    await pass(6_000);
    expect(screen.getByText("Check your email")).toBeTruthy();
    status = { ...waiting, verified: true };
    await pass(3_000);
    expect(screen.getByText("You're verified")).toBeTruthy();
  });

  it("asks nothing while hidden, and at once when shown again", async () => {
    render(<CheckEmail />);
    await pass(0);
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    const before = statusReads();
    await pass(30_000);
    expect(statusReads()).toBe(before);
    status = { ...waiting, verified: true };
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    document.dispatchEvent(new Event("visibilitychange"));
    await pass(0);
    expect(screen.getByText("You're verified")).toBeTruthy();
  });

  it.each([
    ["the browser is now signed in to somebody else", { userId: "alex", email: "alex@example.com", verified: true }],
    ["the account's address changed", { userId: "sam", email: "new@example.com", verified: true }],
    ["the session ended", 401 as const],
  ])("never says verified when %s", async (_why, now) => {
    render(<CheckEmail />);
    await pass(0);
    status = now;
    await pass(3_000);
    expect(screen.queryByText("You're verified")).toBeNull();
    expect(screen.getByText("Signed out here")).toBeTruthy();
  });

  it("checks again on Continue here: a browser since signed in to somebody else does not carry on", async () => {
    render(<CheckEmail />);
    status = { ...waiting, verified: true };
    await pass(3_000);
    status = { userId: "alex", email: "alex@example.com", verified: true };
    fireEvent.click(screen.getByText("Continue here"));
    await pass(0);
    expect(assign).not.toHaveBeenCalled();
    expect(screen.getByText("Signed out here")).toBeTruthy();
  });

  it("someone who arrives already verified is sent on", async () => {
    auth.user = { ...auth.user!, eligibility: "eligible" };
    render(<CheckEmail />);
    await pass(0);
    expect(go).toHaveBeenCalled();
  });
});
