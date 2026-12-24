/**
 * @purpose Proves the email-verification page's failures (Phase 17, increment 1): every failure is worded by our copy table, never the server's own error text; a link already used says it is verified from the answer's status, not its prose; and the error view offers only a next step that can work for its viewer (F54): signed out, Sign in; signed in, Resend. A link that signed its holder in goes on to set-up, dropping any stored token first; one already verified carries on only where its account is signed in (Issue #2104).
 * @subsystem accounts-auth
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import VerifyEmail from "./VerifyEmail";

vi.mock("wouter", () => ({ useLocation: () => ["/verify-email", vi.fn()] }));
vi.mock("@/components/layout/Layout", () => ({ Layout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
const auth = vi.hoisted(() => ({ isAuthenticated: false }));
vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ isAuthenticated: auth.isAuthenticated, isLoading: false, user: null }) }));

const fetchMock = vi.fn();
const answer = (status: number, body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status }));
const RAW = "Invalid or missing token";

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  window.history.replaceState(null, "", "/verify-email?token=abc");
});
afterEach(() => vi.unstubAllGlobals());

describe("the verification page's failures", () => {
  it("signed out: a failed link offers Sign in, never Resend, in our words (F54)", async () => {
    auth.isAuthenticated = false;
    fetchMock.mockReturnValue(answer(400, { error: RAW }));
    render(<VerifyEmail />);
    expect(await screen.findByText("Verification Failed")).toBeTruthy();
    expect(screen.getByTestId("verify-error-sign-in")).toBeTruthy();
    expect(screen.queryByTestId("verify-resend")).toBeNull();
    expect(screen.queryByText(RAW)).toBeNull();
    expect(screen.getByText(/This link didn't work/)).toBeTruthy();
  });

  it("signed in: a failed link offers Resend (F54)", async () => {
    auth.isAuthenticated = true;
    fetchMock.mockReturnValue(answer(400, { error: "x", memberMessage: "This verification link has expired. Please request a new one." }));
    render(<VerifyEmail />);
    expect(await screen.findByText("This verification link has expired. Please request a new one.")).toBeTruthy();
    expect(screen.getByTestId("verify-resend")).toBeTruthy();
    expect(screen.queryByTestId("verify-error-sign-in")).toBeNull();
  });

  it("with no code in the address, says what to do and offers a step that works signed out", async () => {
    auth.isAuthenticated = false;
    window.history.replaceState(null, "", "/verify-email");
    render(<VerifyEmail />);
    expect(await screen.findByText(/missing the code from your email/)).toBeTruthy();
    expect(screen.getByTestId("verify-error-sign-in")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("an already-verified link is read from the answer's status, not its prose", async () => {
    fetchMock.mockReturnValue(answer(200, { status: "already_verified", message: "anything at all" }));
    render(<VerifyEmail />);
    expect(await screen.findByText("Already Verified")).toBeTruthy();
    expect(screen.getByText("Your email is already verified.")).toBeTruthy();
  });

  it("a server failure never shows the server's text", async () => {
    fetchMock.mockReturnValue(answer(500, { error: "Internal server error", code: "INTERNAL" }));
    render(<VerifyEmail />);
    expect(await screen.findByText("Something went wrong on our side. Try again in a moment.")).toBeTruthy();
    expect(screen.queryByText(/Internal server error/)).toBeNull();
  });
});

describe("where a followed link goes (Issue #2104)", () => {
  const replace = vi.fn();
  beforeEach(() => {
    replace.mockReset();
    localStorage.clear();
    vi.stubGlobal("location", { ...window.location, search: "?token=abc", replace });
  });

  it("signed in by the link: on to set-up, the link replaced in the address bar and a stored token dropped", async () => {
    localStorage.setItem("auth_token", "somebody-else");
    fetchMock.mockReturnValue(answer(200, { success: true, signedIn: true, returnTo: "/facts/7" }));
    render(<VerifyEmail />);
    await waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
    expect(replace, "carrying the page the sign-up came from").toHaveBeenCalledWith("/onboard?returnTo=%2Ffacts%2F7&verified=1");
    expect(localStorage.getItem("auth_token")).toBeNull();
  });

  it("signed in by the link with no page to return to: set-up ends on the home page", async () => {
    fetchMock.mockReturnValue(answer(200, { success: true, signedIn: true, returnTo: null }));
    render(<VerifyEmail />);
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/onboard?returnTo=%2F&verified=1"));
  });

  it("a confirmed change of address goes back to the profile, keeping the stored token", async () => {
    localStorage.setItem("auth_token", "mine");
    fetchMock.mockReturnValue(answer(200, { success: true, returnTo: null }));
    render(<VerifyEmail />);
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/onboard?returnTo=%2Fprofile%3FemailVerified%3D1&verified=1"));
    expect(localStorage.getItem("auth_token")).toBe("mine");
  });

  it("a link that fails leaves the stored token alone", async () => {
    localStorage.setItem("auth_token", "mine");
    fetchMock.mockReturnValue(answer(400, { error: "x" }));
    render(<VerifyEmail />);
    await screen.findByText("Verification Failed");
    expect(localStorage.getItem("auth_token")).toBe("mine");
    expect(replace).not.toHaveBeenCalled();
  });

  it("already verified, signed in to the account: carries on", async () => {
    fetchMock.mockReturnValue(answer(200, { status: "already_verified", signedInHere: true, returnTo: "/facts/7" }));
    render(<VerifyEmail />);
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/onboard?returnTo=%2Ffacts%2F7"));
  });

  it("already verified, not signed in to the account: offers Sign in and stays", async () => {
    fetchMock.mockReturnValue(answer(200, { status: "already_verified", signedInHere: false }));
    render(<VerifyEmail />);
    expect(await screen.findByTestId("verify-already-sign-in")).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
  });
});
