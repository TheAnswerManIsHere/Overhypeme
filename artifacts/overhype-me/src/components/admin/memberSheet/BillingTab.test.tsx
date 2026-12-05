/**
 * @purpose The member sheet's Billing tab (plan docs/plans/PLAN_ADMIN_USERS_SUPPORT.md, increment 2): it shows every source with whether it gives access and why not, an open dispute, purchases with refunds and disputes, the check's items, and the payment history paged so each event appears once; Legendary for Life asks why before it is granted, and its button is live only once a reason is typed; a re-check shows each state and its result in words, and the Overview raises the billing flags on the Billing tab.
 * @subsystem payments
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { BillingTab } from "./BillingTab";
import { memberFlags, type AdminMember, type MemberBilling, type MemberStripeCheckStatus } from "./memberSheetView";

const member: AdminMember = {
  id: "u-1", email: "tess@test.local", displayName: "Tess", profileImageUrl: null, isAdmin: false, isActive: true,
  suspendedAt: null, suspendedReason: null, handle: "tess", membershipTier: "legendary", pronouns: null, stripeCustomerId: "cus_1",
  emailVerifiedAt: "2026-12-01T00:00:00Z", onboardingCompletedAt: "2026-12-01T00:00:00Z", dateOfBirth: "1990-01-01", ageRefusedAt: null,
  monthlyGenerationLimitOverrideUsd: null, mayTestPurchase: false, mayTestPurchaseIsDefault: true, createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z",
};

const billing: MemberBilling = {
  liveMode: false,
  stripeCustomerId: "cus_1",
  isLifetime: false,
  hasActiveAdminGrant: false,
  sources: [
    {
      id: 7, sourceType: "stripe_subscription", providerRef: "sub_1", plan: "monthly", lifecycleStatus: "active", isMembershipProduct: true,
      currentPeriodEnd: "2027-01-01T00:00:00Z", cancelAtPeriodEnd: false, graceStartedAt: null, graceExpiresAt: null, disputeLossRevokedAt: null,
      livemode: false, amount: null, currency: null, grantedByAdminLabel: null, grantReason: null, revokedByAdminLabel: null, revokedReason: null, revokedAt: null,
      createdAt: "2026-12-01T00:00:00Z", givesAccess: false, notGivingReason: "access_hold",
      disputes: [{ stripeDisputeId: "dp_1", status: "needs_response", isTerminal: false, firstSeenAt: "2026-12-02T00:00:00Z", resolvedAt: null }],
    },
  ],
  purchases: [{
    id: 3, createdAt: "2026-12-03T00:00:00Z", kind: "pack", stripePaymentIntentId: "pi_3", stripeInvoiceId: null, amountCents: 499, currency: "usd", livemode: false,
    creditsGranted: 30, creditsUnspent: 20, refundedCents: 100, disputedCents: 0, disputeOpen: true, suggestedRefundCents: 233,
  }],
  checkItems: [{ id: 9, objectId: "cs_9", kind: "payment_unrecorded", action: "repair", sentence: "A credit pack was paid for and we have no record of it.", status: "open", livemode: false, firstSeenAt: "2026-12-04T00:00:00Z", lastVerifiedAt: "2026-12-04T00:00:00Z", resolvedAt: null }],
};

const event = (id: number) => ({
  id, event: "invoice_paid", plan: "monthly", amount: 499, currency: "usd", createdAt: "2026-12-01T00:00:00Z",
  stripePaymentIntentId: null, stripeSubscriptionId: "sub_1", stripeInvoiceId: `in_${id}`, stripeDisputeId: null, performedByAdminLabel: null,
});
const HISTORY = Array.from({ length: 30 }, (_, i) => event(100 - i));

let checkStates: MemberStripeCheckStatus[];
let posts: Array<{ url: string; body: unknown }>;
let billingReads: number;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  posts = [];
  billingReads = 0;
  checkStates = [{ state: "none" }];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      posts.push({ url, body: JSON.parse(String(init.body ?? "{}")) });
      if (url.endsWith("/stripe-recheck")) return json({ jobId: 1, alreadyRunning: false, status: { state: "queued", jobId: 1, startedAt: "2026-12-05T00:00:00Z" } }, 202);
      if (url.endsWith("/grant-lifetime")) return json({ success: true, user: member });
    }
    if (url === "/api/admin/users/u-1/billing") { billingReads++; return json(billing); }
    if (url.startsWith("/api/admin/users/u-1/billing/history")) {
      const offset = Number(new URL(url, "http://x").searchParams.get("offset"));
      return json({ rows: HISTORY.slice(offset, offset + 25), total: HISTORY.length, offset, limit: 25 });
    }
    if (url === "/api/admin/users/u-1/stripe-recheck") return json(checkStates.length > 1 ? checkStates.shift() : checkStates[0]);
    if (url === "/api/admin/users/u-1") return json({ user: member });
    return json({}, 404);
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const renderTab = () => render(<BillingTab member={member} onMember={() => {}} onDirty={() => {}} />);

describe("BillingTab", () => {
  it("shows each source with why it gives no access, its open dispute, a purchase's refund and dispute, and the check's item", async () => {
    renderTab();
    const access = await screen.findByTestId("member-billing-source-7-access");
    expect(access.textContent).toBe("No access: held while a dispute is open");
    expect(screen.getByText(/Dispute needs response \(open: access is held\)/)).toBeTruthy();
    const purchase = screen.getByTestId("member-billing-purchase-3");
    expect(within(purchase).getByText(/Refunded \$1\.00\. A dispute is open\./)).toBeTruthy();
    expect(within(purchase).getByText(/would be \$2\.33/)).toBeTruthy();
    expect(screen.getByText(/we have no record of it/)).toBeTruthy();
  });

  it("pages the payment history with Show more, each event once", async () => {
    renderTab();
    expect((await screen.findByTestId("member-billing-history-count")).textContent).toBe("Showing 25 of 30");
    fireEvent.click(screen.getByTestId("member-billing-history-more"));
    await waitFor(() => expect(screen.getByTestId("member-billing-history-count").textContent).toBe("Showing 30 of 30"));
    expect(screen.queryByTestId("member-billing-history-more")).toBeNull();
    const links = Array.from(document.querySelectorAll('[data-testid="member-billing-history"] a')).map((a) => a.getAttribute("href"));
    expect(new Set(links).size).toBe(30);
  });

  it("asks why before granting Legendary for Life, and sends the reason", async () => {
    renderTab();
    fireEvent.click(await screen.findByTestId("member-lifetime-grant"));
    const confirm = screen.getByTestId("member-lifetime-confirm") as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(screen.getByTestId("member-lifetime-reason"), { target: { value: "Launch tester" } });
    expect(confirm.disabled).toBe(false);
    const before = billingReads;
    fireEvent.click(confirm);
    await waitFor(() => expect(screen.getByTestId("member-lifetime-status").textContent).toContain("Legendary for Life granted."));
    expect(posts).toEqual([{ url: "/api/admin/users/u-1/grant-lifetime", body: { reason: "Launch tester" } }]);
    await waitFor(() => expect(billingReads).toBeGreaterThan(before));
  });

  it("a re-check shows waiting, reading, then its result in words, and reads billing again", async () => {
    renderTab();
    await screen.findByText("Not re-checked yet.");
    checkStates = [
      { state: "reading", jobId: 1, startedAt: "2026-12-05T00:00:00Z" },
      {
        state: "done", jobId: 1, startedAt: "2026-12-05T00:00:00Z", finishedAt: "2026-12-05T00:01:00Z",
        summary: {
          complete: true, incomplete: [], noCustomer: false, examined: 4, mode: "test", resolved: 1,
          repaired: [{ sentence: "A credit pack was paid for and we have no record of it.", removed: false }],
          notRepaired: [], held: [], remaining: [], foreign: ["sub_other"],
        },
      },
    ];
    const before = billingReads;
    fireEvent.click(screen.getByTestId("member-stripe-recheck-start"));
    await screen.findByText(/Waiting to start/);
    await screen.findByText(/Reading Stripe/, {}, { timeout: 4000 });
    const result = await screen.findByTestId("member-stripe-recheck-result", {}, { timeout: 4000 });
    expect(result.textContent).toContain("Put right: A credit pack was paid for and we have no record of it.");
    expect(result.textContent).toContain("sub_other is on this member's Stripe customer but belongs to a different account.");
    expect(result.textContent).toContain("1 earlier item is now resolved.");
    await waitFor(() => expect(billingReads).toBeGreaterThan(before));
  }, 15_000);

  it("an incomplete re-check says nothing was put right and why", async () => {
    checkStates = [{
      state: "done", jobId: 2, startedAt: "2026-12-05T00:00:00Z", finishedAt: "2026-12-05T00:01:00Z",
      summary: { complete: false, incomplete: ["Stripe could not be reached"], noCustomer: true, examined: 0, mode: "test", resolved: 0, repaired: [], notRepaired: [], held: [], remaining: [], foreign: [] },
    }];
    renderTab();
    const result = await screen.findByTestId("member-stripe-recheck-result");
    expect(result.textContent).toContain("Not everything could be read, so nothing was put right: Stripe could not be reached.");
    expect(result.textContent).toContain("No Stripe customer is linked to this member");
  });
});

describe("memberFlags", () => {
  it("raises an open dispute, a payment in grace and a difference from Stripe on the Billing tab", () => {
    const flags = memberFlags({ ...member, disputeOpen: true, inGrace: true, stripeCheckOpen: true });
    expect(flags.filter((f) => f.tab === "billing").map((f) => f.label)).toEqual(["Open dispute", "Payment in grace", "Differs from Stripe"]);
    expect(memberFlags(member).some((f) => f.tab === "billing")).toBe(false);
  });
});
