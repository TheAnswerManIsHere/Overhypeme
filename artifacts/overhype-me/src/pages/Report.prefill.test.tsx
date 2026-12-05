/**
 * The `/report` page's prefill from the Report control (launch Phase 9, Issue #1634).
 *
 * @purpose Proves `?link=` and `?category=` choose the item and a legal category, so the fuller form opens ready; a members-only category in the address is never pre-chosen, since a signed-out visitor could not send it.
 * @subsystem community
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import Report from "./Report";

let search = "";
vi.mock("wouter", () => ({
  Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
  useSearch: () => search,
}));
vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ user: null }) }));
vi.mock("@/components/layout/Layout", () => ({ Layout: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock("@/components/ui/Turnstile", () => ({ Turnstile: () => <div data-testid="turnstile" /> }));

beforeEach(() => { search = ""; });

describe("Report prefill", () => {
  it("a legal category and the item's link arrive chosen, with the fuller form open", () => {
    search = new URLSearchParams({ link: "https://overhype.me/m/abc123", category: "about_me" }).toString();
    render(<Report />);
    expect((screen.getByDisplayValue("https://overhype.me/m/abc123") as HTMLInputElement)).toBeTruthy();
    expect((screen.getByLabelText(/picture of me/) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByText(/Signature: type your full name/)).toBeTruthy();
  });

  it("a members-only category in the address is not chosen", () => {
    search = new URLSearchParams({ link: "https://overhype.me/m/abc123", category: "spam" }).toString();
    render(<Report />);
    expect(screen.getAllByRole("radio").every((r) => !(r as HTMLInputElement).checked)).toBe(true);
  });
});
