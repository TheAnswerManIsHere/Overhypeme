/**
 * @purpose The member sheet's increment-3 tabs (plan docs/plans/PLAN_ADMIN_USERS_SUPPORT.md): Sign-in shows sign-ins without a credential and "not recorded" for an unknown last password sign-in, and each tool posts once, says what the server said and takes the member it answers with; Email and support's switches turn a choice off and never on; a paged list reaches every row once with Show more; History says each kind of entry in words, an edit with its before and after; Account sends first and last names; the Overview raises the throttle and address-block flags on the tabs that own them; and Billing opening on a finished re-check re-reads the member once (Issue #1644).
 * @subsystem accounts-auth
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ user: { id: "admin-1" } }) }));
import { SignInTab } from "./SignInTab";
import { EmailTab } from "./EmailTab";
import { HistoryTab } from "./HistoryTab";
import { AccountTab } from "./AccountTab";
import { BillingTab } from "./BillingTab";
import { memberFlags, type AdminMember, type MemberHistoryEntry, type MemberSignIn, type MemberEmail, type MemberAccount } from "./memberSheetView";

const member: AdminMember = {
  id: "u-1", email: "tess@test.local", displayName: "Tess", firstName: "Tess", lastName: "Tester", profileImageUrl: null, isAdmin: false, isActive: true,
  suspendedAt: null, suspendedReason: null, handle: "tess", membershipTier: "registered", pronouns: null, stripeCustomerId: null,
  emailVerifiedAt: null, onboardingCompletedAt: "2026-12-01T00:00:00Z", dateOfBirth: "1990-01-01", ageRefusedAt: null,
  monthlyGenerationLimitOverrideUsd: null, mayTestPurchase: false, mayTestPurchaseIsDefault: true, hasPassword: true, lastPasswordSignInAt: null,
  createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z",
};

const page = <T,>(rows: T[], total = rows.length, offset = 0) => ({ rows, total, offset, limit: 25 });

const signIn: MemberSignIn = {
  identities: page([{ id: 1, provider: "google", email: "tess@gmail.test", connectedAt: "2026-12-01T00:00:00Z", disconnectedAt: null, lastSignInAt: null }]),
  legacyProviders: ["apple"],
  sessions: page([{ signedInAt: "2026-12-04T10:00:00.000Z", method: "password", expiresAt: "2026-12-11T10:00:00Z" }]),
  outstanding: { verification: null, reset: { sentAt: "2026-12-05T09:00:00Z" } },
  throttle: { attempts: 30, limit: 30, throttled: true, resetsAt: "2026-12-05T12:00:00Z" },
  supportAccess: [],
};

const EMAIL: MemberEmail = {
  choices: [
    { topic: "fact_of_the_day", subscribed: true, source: "signup", changedAt: "2026-12-01T00:00:00Z" },
    { topic: "product_news", subscribed: false, source: null, changedAt: null },
  ],
  history: page([{ id: 1, topic: "fact_of_the_day", subscribed: true, source: "signup", signupMethod: "ticked", createdAt: "2026-12-01T00:00:00Z" }]),
  blocks: [{ reason: "hard_bounce", createdAt: "2026-12-03T00:00:00Z" }],
  contactRequests: page([{ id: 4, category: "billing", message: "I paid and got nothing", email: "tess@test.local", accountState: null, inboxDelivery: "sent", createdAt: "2026-12-02T00:00:00Z", sameAddress: true }]),
};

const account: MemberAccount = {
  handles: page([]), legal: page([]), invite: null,
  signupAnswers: [
    { topic: "fact_of_the_day", subscribed: true, method: "ticked", wordingVersion: "v2", at: "2026-12-01T00:00:00Z" },
    { topic: "product_news", subscribed: false, method: "declined", wordingVersion: "v2", at: "2026-12-01T00:00:00Z" },
  ],
};

const entry = (id: number, over: Partial<MemberHistoryEntry> = {}): MemberHistoryEntry => ({
  source: "audit", id: `audit:${id}`, action: "member_signed_out_everywhere", detail: { sessionsEnded: 2 }, actorName: "Ada Admin", createdAt: "2026-12-05T00:00:00Z", ...over,
});
const HISTORY = [
  entry(100, { action: "member_edit", detail: { changes: { displayName: { from: "Ann", to: "Anne" } } } }),
  entry(99, { source: "credits", id: "credits:5", action: "admin_grant", detail: { credits: 10, note: "goodwill" } }),
  entry(98, { source: "handle", id: "handle:3", action: "handle_reassigned", detail: { handle: "rude" } }),
  ...Array.from({ length: 27 }, (_, i) => entry(97 - i)),
];

let email: MemberEmail;
let posts: Array<{ url: string; body: unknown }>;
let patches: Array<Record<string, unknown>>;
let memberReads: number;
let checkStatus: unknown;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  email = EMAIL;
  posts = [];
  patches = [];
  memberReads = 0;
  checkStatus = { state: "none" };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    if (method === "POST") {
      posts.push({ url, body: JSON.parse(String(init?.body ?? "{}")) });
      if (url.endsWith("/send-password-reset")) return json({ message: "A password-reset email is queued to tess@test.local.", user: member });
      if (url.endsWith("/email-choices/fact_of_the_day/off")) return json({ message: "Switched off.", user: member });
      return json({ error: "no" }, 409);
    }
    if (method === "PATCH") {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      patches.push(body);
      return json({ success: true, user: { ...member, ...body } });
    }
    if (url === "/api/admin/users/u-1/sign-in") return json(signIn);
    if (url === "/api/admin/users/u-1/email") return json(email);
    if (url === "/api/admin/users/u-1/account") return json(account);
    if (url.startsWith("/api/admin/users/u-1/lists/history")) {
      const offset = Number(new URL(url, "http://x").searchParams.get("offset"));
      return json(page(HISTORY.slice(offset, offset + 25), HISTORY.length, offset));
    }
    if (url === "/api/admin/users/u-1") { memberReads++; return json({ user: member }); }
    if (url === "/api/admin/users/u-1/billing") return json({ liveMode: false, stripeCustomerId: null, isLifetime: false, hasActiveAdminGrant: false, sources: [], purchases: page([]), checkItems: page([]) });
    if (url.startsWith("/api/admin/users/u-1/billing/history")) return json(page([]));
    if (url === "/api/admin/users/u-1/stripe-recheck") return json(checkStatus);
    return json({}, 404);
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const noop = () => {};

describe("Sign-in tab", () => {
  it("shows sign-ins by when, how and until when, and 'Not recorded' for an unknown last password sign-in", async () => {
    render(<SignInTab member={member} onMember={noop} onDirty={noop} />);
    const sessions = await screen.findByTestId("member-sessions");
    expect(sessions.textContent).toContain("Password");
    expect(sessions.textContent).toContain("ends");
    expect(screen.getByTestId("member-last-password-sign-in").textContent).toBe("Not recorded");
    expect((await screen.findByTestId("member-throttle-state")).textContent).toContain("Throttled: 30 attempts");
    expect(screen.getByTestId("member-signin-identities").textContent).toContain("Google");
    // A link from before connections were dated is listed, not read as "not connected" (PR #1660 round 1).
    expect(screen.getByTestId("member-legacy-provider-apple").textContent).toContain("Apple: connected");
  });

  it("a reset email posts once, says what the server said, and takes the member it answers with", async () => {
    const onMember = vi.fn();
    render(<SignInTab member={member} onMember={onMember} onDirty={noop} />);
    fireEvent.click(await screen.findByTestId("member-send-reset"));
    expect((await screen.findByTestId("member-send-reset-status")).textContent).toContain("queued to tess@test.local");
    expect(posts.map((p) => p.url)).toEqual(["/api/admin/users/u-1/send-password-reset"]);
    expect(onMember).toHaveBeenCalledWith(member);
  });

  it("offers no reset while suspended", async () => {
    render(<SignInTab member={{ ...member, suspendedAt: "2026-12-04T00:00:00Z" }} onMember={noop} onDirty={noop} />);
    expect((await screen.findByTestId("member-send-reset")).hasAttribute("disabled")).toBe(true);
  });
});

describe("Email and support tab", () => {
  it("a choice that is on can be switched off, with one post; one that is off cannot be switched on", async () => {
    render(<EmailTab member={member} onMember={noop} onDirty={noop} />);
    const on = await screen.findByTestId("member-choice-fact_of_the_day");
    const off = screen.getByTestId("member-choice-product_news");
    expect(off.hasAttribute("disabled")).toBe(true);
    fireEvent.click(on);
    await waitFor(() => expect(posts.map((p) => p.url)).toEqual(["/api/admin/users/u-1/email-choices/fact_of_the_day/off"]));
  });

  it("an invite-only block says list email is unaffected (PR #1660 round 1)", async () => {
    email = { ...email, blocks: [{ reason: "invite_block", createdAt: "2026-12-03T00:00:00Z" }] };
    render(<EmailTab member={member} onMember={noop} onDirty={noop} />);
    const blocks = await screen.findByTestId("member-email-blocks");
    expect(blocks.textContent).toContain("their list email is unaffected");
    expect(blocks.textContent).not.toContain("is not sent to it");
  });

  it("shows a block without lifting it, and a signed-out request from the same address", async () => {
    render(<EmailTab member={member} onMember={noop} onDirty={noop} />);
    expect((await screen.findByTestId("member-email-blocks")).textContent).toContain("bounced");
    expect(screen.getByTestId("member-email-blocks").querySelector("button")).toBeNull();
    expect(screen.getByTestId("member-contact-list").textContent).toContain("same address, sent signed out");
  });
});

describe("History tab", () => {
  it("says each kind of entry in words, an edit with its before and after, and pages every entry once", async () => {
    render(<HistoryTab member={member} onMember={noop} onDirty={noop} />);
    const list = await screen.findByTestId("member-history-list");
    expect(list.textContent).toContain("Member details edited");
    expect(list.textContent).toContain("Display name: Ann → Anne");
    expect(list.textContent).toContain("Credits added");
    expect(list.textContent).toContain("+10 credits");
    expect(list.textContent).toContain("@rude replaced");
    expect(list.textContent).toContain("by Ada Admin");
    expect(within(list).getAllByTestId("member-history-entry")).toHaveLength(25);
    expect(screen.getByTestId("member-history-list-count").textContent).toBe("Showing 25 of 30");
    fireEvent.click(screen.getByTestId("member-history-list-more"));
    await waitFor(() => expect(within(list).getAllByTestId("member-history-entry")).toHaveLength(30));
    const ids = within(list).getAllByTestId("member-history-entry").map((li) => li.textContent);
    expect(new Set(ids).size).toBeGreaterThan(3);
  });
});

describe("Account tab", () => {
  it("first and last names save with the form, and Save is live only while one differs", async () => {
    render(<AccountTab member={member} onMember={noop} onDirty={noop} viewerId="admin" />);
    const save = screen.getByTestId("admin-user-save");
    expect(save.hasAttribute("disabled")).toBe(true);
    fireEvent.change(screen.getByTestId("member-last-name"), { target: { value: "Testerson" } });
    expect(save.hasAttribute("disabled")).toBe(false);
    fireEvent.click(save);
    await waitFor(() => expect(patches).toHaveLength(1));
    expect(patches[0]).toMatchObject({ firstName: "Tess", lastName: "Testerson" });
  });

  it("shows each list's set-up answer from its own record (PR #1660 round 1)", async () => {
    render(<AccountTab member={member} onMember={noop} onDirty={noop} viewerId="admin" />);
    const answers = await screen.findByTestId("member-signup-answers");
    await waitFor(() => expect(answers.textContent).toContain("Fact of the Day: ticked the box"));
    expect(answers.textContent).toContain("Product news: said no");
    expect(answers.textContent).toContain("wording v2");
  });
});

describe("Overview flags", () => {
  it("a throttled sign-in goes to Sign-in, a blocked address to Email and support", () => {
    const flags = memberFlags({ ...member, signInThrottled: true, addressBlocked: true });
    expect(flags.find((f) => f.id === "throttled")?.tab).toBe("signin");
    expect(flags.find((f) => f.id === "address-blocked")?.tab).toBe("email");
  });
});

describe("Billing: a re-check that finished while Billing was closed (Issue #1644)", () => {
  const summary = { complete: true, incomplete: [], noCustomer: true, examined: 0, repaired: [], notRepaired: [], held: [], remaining: [], foreign: [], resolved: 0, mode: "test" };

  it("re-reads the member once when Billing opens on a finished re-check", async () => {
    checkStatus = { state: "done", jobId: 1, startedAt: "2026-12-05T10:00:00Z", finishedAt: "2026-12-05T10:01:00Z", summary };
    const onMember = vi.fn();
    render(<BillingTab member={member} onMember={onMember} onDirty={noop} />);
    await waitFor(() => expect(onMember).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 50));
    expect(memberReads).toBe(1);
  });

  it("reads nothing more when no re-check has run", async () => {
    render(<BillingTab member={member} onMember={noop} onDirty={noop} />);
    await screen.findByText("Not re-checked yet.");
    await new Promise((r) => setTimeout(r, 50));
    expect(memberReads).toBe(0);
  });
});
