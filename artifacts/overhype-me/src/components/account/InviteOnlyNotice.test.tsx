/**
 * @purpose The invite-only notice (launch Phase 18, increment 1): a refusal with INVITE_REQUIRED raises one toast, saying the site is invite-only and linking to support, for a signed-in account only; a refused sign-up (no account) raises none.
 * @subsystem accounts-auth
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";

const auth = vi.hoisted(() => ({ state: { isAuthenticated: true } }));
vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => auth.state }));
const toast = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/use-toast", () => ({ toast }));
vi.mock("wouter", () => ({ Link: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));

import { InviteOnlyNotice, INVITE_ONLY_TITLE } from "./InviteOnlyNotice";
import { inspectForInviteRefusal } from "@/lib/inviteOnly";

const refused = () => inspectForInviteRefusal(new Response(JSON.stringify({ code: "INVITE_REQUIRED" }), { status: 403 }));

afterEach(() => { toast.mockReset(); auth.state.isAuthenticated = true; });

describe("the invite-only notice", () => {
  it("raises one toast that says the site is invite-only, never that the account did wrong, and links to support", async () => {
    const { unmount } = render(<InviteOnlyNotice />);
    await refused();
    expect(toast).toHaveBeenCalledTimes(1);
    const { title, description } = toast.mock.calls[0]![0] as { title: string; description: React.ReactElement };
    expect(title).toBe(INVITE_ONLY_TITLE);
    const { container } = render(description);
    expect(container.textContent).not.toMatch(/wrong|violat|banned|suspend/i);
    expect(container.querySelector('a[href="/support?category=account"]')).toBeTruthy();
    unmount();
  });

  it("raises nothing for a refused sign-up, which has no account", async () => {
    auth.state.isAuthenticated = false;
    const { unmount } = render(<InviteOnlyNotice />);
    await refused();
    expect(toast).not.toHaveBeenCalled();
    unmount();
  });
});
