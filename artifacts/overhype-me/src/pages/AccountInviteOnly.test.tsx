/**
 * @purpose The invite-only screen (launch Phase 18, increment 1): it says the site is invite-only for now without saying the account did anything wrong, and keeps every way on open — looking around, the account's own pages, support, deletion and signing out.
 * @subsystem accounts-auth
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

const signOut = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/use-sign-out", () => ({ useSignOut: () => signOut }));
vi.mock("wouter", () => ({
  Link: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => <a href={href} {...rest}>{children}</a>,
}));

import AccountInviteOnly from "./AccountInviteOnly";

describe("the invite-only screen", () => {
  it("says the site is invite-only, never that the account did wrong, and leaves every way on open", () => {
    render(<AccountInviteOnly />);
    expect(screen.getByRole("heading", { name: /invite-only for now/i })).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/wrong|violat|banned|suspend/i);
    expect(screen.getByTestId("invite-only-browse").getAttribute("href")).toBe("/");
    expect(screen.getByTestId("invite-only-account").getAttribute("href")).toBe("/profile");
    expect(screen.getByTestId("invite-only-support").getAttribute("href")).toBe("/support?category=account");
    expect(screen.getByTestId("invite-only-delete").getAttribute("href")).toBe("/account/deletion");
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(signOut).toHaveBeenCalled();
  });
});
