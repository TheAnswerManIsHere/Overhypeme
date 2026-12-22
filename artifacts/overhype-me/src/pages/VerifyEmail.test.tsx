/**
 * @purpose Proves the email-verification page's failures (Phase 17, increment 1): every failure is worded by our copy table, never the server's own error text; a link already used says it is verified from the answer's status, not its prose; and the error view offers only a next step that can work for its viewer (F54): signed out, Sign in; signed in, Resend.
 * @subsystem accounts-auth
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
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

describe("the One Last Step password", () => {
  it("has an eye that shows the password as typed, hides it again, and never submits", async () => {
    fetchMock.mockReturnValue(answer(401, { code: "PASSWORD_TO_VERIFY", hasPassword: true }));
    render(<VerifyEmail />);
    const field = (await screen.findByTestId("verify-password")) as HTMLInputElement;
    fireEvent.change(field, { target: { value: "hunter22" } });
    expect(field.type).toBe("password");
    const calls = fetchMock.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Show password" }));
    expect(field.type).toBe("text");
    expect(field.value).toBe("hunter22");
    fireEvent.click(screen.getByRole("button", { name: "Hide password" }));
    expect(field.type).toBe("password");
    expect(fetchMock.mock.calls.length).toBe(calls);
  });
});
