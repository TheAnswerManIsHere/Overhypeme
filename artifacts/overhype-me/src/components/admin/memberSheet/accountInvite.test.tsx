/**
 * @purpose The member's "How they joined" panel tells an admission apart from an invited sign-up (issue #1828; plan docs/plans/PLAN_SEED_ADMIT_EXISTING.md): an admitted account names the admin, the date and the invite number and says no invite was emailed; an ordinary invite keeps its sent, opened and joined lines; History says an admission in words with its invite number.
 * @subsystem accounts-auth
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ user: { id: "admin-1" } }) }));
import { AccountTab } from "./AccountTab";
import { HISTORY_WORDS } from "../factSheet/historyWords";
import type { AdminMember, MemberAccount, MemberInvite } from "./memberSheetView";

const member = {
  id: "u-1", email: "tess@test.local", displayName: "Tess", firstName: "Tess", lastName: "Tester", profileImageUrl: null, isAdmin: false, isActive: true,
  suspendedAt: null, suspendedReason: null, handle: "tess", membershipTier: "registered", pronouns: null, stripeCustomerId: null,
  emailVerifiedAt: null, onboardingCompletedAt: "2026-12-01T00:00:00Z", dateOfBirth: "1990-01-01", ageRefusedAt: null,
  monthlyGenerationLimitOverrideUsd: null, mayTestPurchase: false, mayTestPurchaseIsDefault: true, hasPassword: true, lastPasswordSignInAt: null,
  createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z",
} as AdminMember;

const page = <T,>(rows: T[]) => ({ rows, total: rows.length, offset: 0, limit: 25 });

function withInvite(invite: MemberInvite) {
  const account: MemberAccount = { handles: page([]), legal: page([]), invite, signupAnswers: [] };
  vi.stubGlobal("fetch", vi.fn(async (url: string) =>
    new Response(JSON.stringify(url === "/api/admin/users/u-1/account" ? account : {}), { status: url === "/api/admin/users/u-1/account" ? 200 : 404 })));
}
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const base = { id: 42, sentAt: "2026-12-12T10:00:00Z", sentByName: "Ada Admin", openedAt: null, joinedAt: "2026-12-12T10:00:00Z" };

describe("How they joined", () => {
  it("an admission names the admin and the invite number, and says no invite was emailed", async () => {
    withInvite({ ...base, admitted: true });
    render(<AccountTab member={member} onMember={() => {}} onDirty={() => {}} viewerId="admin" />);
    const panel = await screen.findByTestId("member-invite");
    await screen.findByText(/Admitted/);
    expect(panel.textContent).toContain("by Ada Admin");
    expect(panel.textContent).toContain("invite #42");
    expect(panel.textContent).toContain("no invite was emailed");
    expect(panel.textContent).not.toContain("Opened");
  });

  it("an ordinary invite keeps its sent, opened and joined lines", async () => {
    withInvite({ ...base, openedAt: "2026-12-11T10:00:00Z", admitted: false });
    render(<AccountTab member={member} onMember={() => {}} onDirty={() => {}} viewerId="admin" />);
    const panel = await screen.findByTestId("member-invite");
    await screen.findByText("Opened");
    expect(panel.textContent).toContain("Invited");
    expect(panel.textContent).not.toContain("Admitted");
  });

  it("History says an admission in words, with its invite number", () => {
    const w = HISTORY_WORDS.member_admitted;
    expect(w.title).toBe("Admitted to take part");
    expect(w.detail?.({ inviteId: 42 })).toBe("invite #42");
  });
});
