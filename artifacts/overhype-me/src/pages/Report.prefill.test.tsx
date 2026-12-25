/**
 * The `/report` page's prefill from the Report control (launch Phase 9, Issue #1634).
 *
 * @purpose Proves `?link=` and `?category=` choose the item and a legal category, so the fuller form opens ready; a members-only category in the address is never pre-chosen, since a signed-out visitor could not send it; and a signed-in member's name and email start filled in from their account (David, UAT of PR #1648, T6), while the signature never does and a signed-out visitor's fields stay empty.
 * @subsystem community
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import Report from "./Report";

let search = "";
vi.mock("wouter", () => ({
  Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
  useSearch: () => search,
}));
let authUser: Record<string, unknown> | null = null;
vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ user: authUser }) }));
vi.mock("@/components/layout/Layout", () => ({ Layout: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock("@/components/ui/Turnstile", () => ({ Turnstile: () => <div data-testid="turnstile" /> }));

beforeEach(() => { search = ""; authUser = null; });

describe("Report prefill", () => {
  it("a legal category and the item's link arrive chosen, with the fuller form open", () => {
    search = new URLSearchParams({ link: "https://overhype.me/o/abc123", category: "about_me" }).toString();
    render(<Report />);
    expect((screen.getByDisplayValue("https://overhype.me/o/abc123") as HTMLInputElement)).toBeTruthy();
    expect((screen.getByLabelText(/picture of me/) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByText(/Signature: type your full name/)).toBeTruthy();
  });

  it("a members-only category in the address is not chosen", () => {
    search = new URLSearchParams({ link: "https://overhype.me/o/abc123", category: "spam" }).toString();
    render(<Report />);
    expect(screen.getAllByRole("radio").every((r) => !(r as HTMLInputElement).checked)).toBe(true);
    // A visitor is not shown that category, so only Send can tell that it was taken.
    expect((screen.getByTestId("report-submit") as HTMLButtonElement).disabled).toBe(true);
  });

  it("a signed-in member's name and email start filled in from the account; the signature does not", () => {
    authUser = { id: "u1", firstName: "David", lastName: "Franklin", displayName: "Dave", email: "member@example.test" };
    search = new URLSearchParams({ link: "https://overhype.me/o/abc123", category: "about_me" }).toString();
    render(<Report />);
    expect(screen.getByDisplayValue("David Franklin")).toBeTruthy();
    expect(screen.getByDisplayValue("member@example.test")).toBeTruthy();
    const signature = screen.getByText(/Signature: type your full name/).parentElement!.querySelector("input")!;
    expect(signature.value).toBe("");
  });

  it("a name or email changed on its own comes back, signed in or out; what the page filled in is nothing kept", async () => {
    const settled = () => act(async () => { await Promise.resolve(); });
    search = new URLSearchParams({ link: "https://overhype.me/o/abc123", category: "copyright" }).toString();
    const field = (kind: "name" | "email") => document.querySelector<HTMLInputElement>(`input[autocomplete="${kind}"]`)!;
    for (const who of [{ id: "u1", firstName: "David", lastName: "Franklin", displayName: "Dave", email: "member@example.test" }, null]) {
      for (const kind of ["name", "email"] as const) {
        authUser = who; sessionStorage.clear();
        const untouched = render(<Report />); await settled(); untouched.unmount();
        expect(Object.keys(sessionStorage).some((k) => k.includes(".draft."))).toBe(false);
        const first = render(<Report />); await settled();
        fireEvent.change(field(kind), { target: { value: "typed" } });
        first.unmount();
        const second = render(<Report />); await settled();
        expect(field(kind).value, `${kind}, ${who ? "in" : "out"}`).toBe("typed");
        second.unmount();
      }
    }
    sessionStorage.clear();
  });

  // Walk item W32 (Issue #1566): David, "drop the captcha for everyone signed in."
  it("a legal report challenges a signed-out visitor and never a member", () => {
    search = new URLSearchParams({ link: "https://overhype.me/o/abc123", category: "about_me" }).toString();
    const { unmount } = render(<Report />);
    expect(screen.getByTestId("turnstile")).toBeTruthy();
    unmount();
    authUser = { id: "u1", displayName: "Dave", email: "member@example.test", onboardingCompleted: true };
    render(<Report />);
    expect(screen.getByText(/Signature: type your full name/)).toBeTruthy();
    expect(screen.queryByTestId("turnstile")).toBeNull();
  });

  it("falls back to the display name, and leaves a signed-out visitor's fields empty", () => {
    authUser = { id: "u2", firstName: null, lastName: null, displayName: "Stacey Rivers", email: "s@example.test" };
    search = new URLSearchParams({ link: "https://overhype.me/o/abc123", category: "copyright" }).toString();
    const { unmount } = render(<Report />);
    expect(screen.getByDisplayValue("Stacey Rivers")).toBeTruthy();
    unmount();

    authUser = null;
    render(<Report />);
    expect(screen.queryByDisplayValue("Stacey Rivers")).toBeNull();
    expect(screen.queryByDisplayValue("s@example.test")).toBeNull();
  });
});
