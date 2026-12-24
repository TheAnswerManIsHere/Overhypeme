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
      adminEndedAt: null, adminEndedByAdminLabel: null, adminEndedReason: null, livemode: false, amount: null, currency: null, grantedByAdminLabel: null, grantReason: null, revokedByAdminLabel: null, revokedReason: null, revokedAt: null,
      createdAt: "2026-12-01T00:00:00Z", givesAccess: false, notGivingReason: "access_hold",
      disputes: [{ stripeDisputeId: "dp_1", status: "needs_response", isTerminal: false, firstSeenAt: "2026-12-02T00:00:00Z", resolvedAt: null }],
    },
  ],
  purchases: { offset: 0, limit: 25, total: 2, rows: [{
    id: 3, createdAt: "2026-12-03T00:00:00Z", kind: "pack", stripePaymentIntentId: "pi_3", stripeInvoiceId: null, amountCents: 499, currency: "usd", livemode: false,
    creditsGranted: 30, creditsUnspent: 20, refundedCents: 100, disputedCents: 0, disputeOpen: true, suggestedRefundCents: 233,
  }] },
  checkItems: { offset: 0, limit: 25, total: 1, rows: [{ id: 9, objectId: "cs_9", kind: "payment_unrecorded", action: "repair", sentence: "A credit pack was paid for and we have no record of it.", status: "open", livemode: false, firstSeenAt: "2026-12-04T00:00:00Z", lastVerifiedAt: "2026-12-04T00:00:00Z", resolvedAt: null, endable: false }] },
};

const OLDER_PURCHASE = {
  id: 2, createdAt: "2026-11-01T00:00:00Z", kind: "membership", stripePaymentIntentId: "pi_2", stripeInvoiceId: "in_2", amountCents: 999, currency: "usd", livemode: false,
  creditsGranted: 100, creditsUnspent: 0, refundedCents: 0, disputedCents: 999, disputeOpen: false, suggestedRefundCents: 0,
};

const event = (id: number) => ({
  id, event: "invoice_paid", plan: "monthly", amount: 499, currency: "usd", createdAt: "2026-12-01T00:00:00Z",
  stripePaymentIntentId: null, stripeSubscriptionId: "sub_1", stripeInvoiceId: `in_${id}`, stripeDisputeId: null, performedByAdminLabel: null,
});
const HISTORY = Array.from({ length: 30 }, (_, i) => event(100 - i));

let checkStates: Array<MemberStripeCheckStatus | "fail">;
let posts: Array<{ url: string; body: unknown }>;
let billingReads: number;
let shown: MemberBilling;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  posts = [];
  billingReads = 0;
  shown = billing;
  checkStates = [{ state: "none" }];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      posts.push({ url, body: JSON.parse(String(init.body ?? "{}")) });
      if (url.endsWith("/stripe-recheck")) return json({ jobId: 1, alreadyRunning: false, status: { state: "queued", jobId: 1, startedAt: "2026-12-05T00:00:00Z" } }, 202);
      if (url.endsWith("/grant-lifetime")) return json({ success: true, user: member });
    }
    if (url === "/api/admin/users/u-1/billing") { billingReads++; return json(shown); }
    if (url.startsWith("/api/admin/users/u-1/billing/history")) {
      const offset = Number(new URL(url, "http://x").searchParams.get("offset"));
      return json({ rows: HISTORY.slice(offset, offset + 25), total: HISTORY.length, offset, limit: 25 });
    }
    if (url.startsWith("/api/admin/users/u-1/billing/purchases")) return json({ rows: [OLDER_PURCHASE], total: 2, offset: 1, limit: 25 });
    if (url === "/api/admin/users/u-1/stripe-recheck") {
      const next = checkStates.length > 1 ? checkStates.shift()! : checkStates[0]!;
      return next === "fail" ? json({ error: "The server could not be reached." }, 502) : json(next);
    }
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

  it("a grant says who gave it and why, with no amount and no payment, and once revoked who took it back and why", async () => {
    const grant = {
      ...billing.sources[0]!, id: 8, sourceType: "admin_grant", providerRef: null, plan: "lifetime", amount: 9800, currency: "usd", disputes: [],
      grantedByAdminLabel: "Raena Admin", grantReason: "Launch tester", givesAccess: true, notGivingReason: null,
    };
    shown = { ...billing, isLifetime: true, hasActiveAdminGrant: true, sources: [grant, { ...grant, id: 9, givesAccess: false, notGivingReason: "lifecycle", revokedAt: "2026-12-05T12:00:00Z", revokedByAdminLabel: "Sam Admin", revokedReason: "Test over" }] };
    renderTab();
    const live = await screen.findByTestId("member-billing-source-8");
    expect(live.textContent).toContain("Granted by Raena Admin: “Launch tester”");
    expect(live.textContent).not.toMatch(/Revoked|\$|USD/);
    expect(live.querySelector("a")).toBeNull();
    expect(screen.getByTestId("member-billing-source-9").textContent).toMatch(/Revoked .+ by Sam Admin: “Test over”/);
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

describe("BillingTab, round 1 of review", () => {
  it("reaches an older credit purchase with Show more, each once", async () => {
    renderTab();
    expect((await screen.findByTestId("member-billing-purchases-count")).textContent).toBe("Showing 1 of 2");
    fireEvent.click(screen.getByTestId("member-billing-purchases-more"));
    await screen.findByTestId("member-billing-purchase-2");
    expect(screen.getByTestId("member-billing-purchases-count").textContent).toBe("Showing all 2");
    expect(screen.getAllByTestId(/^member-billing-purchase-\d+$/).length).toBe(2);
    expect(screen.queryByTestId("member-billing-purchases-more")).toBeNull();
  });

  it("says a source recorded in the other Stripe mode gives no access", async () => {
    const before = billing.sources[0]!;
    billing.sources[0] = { ...before, givesAccess: false, notGivingReason: "other_mode", disputes: [] };
    try {
      renderTab();
      expect((await screen.findByTestId("member-billing-source-7-access")).textContent).toBe("No access: recorded in the other Stripe mode (test or live)");
    } finally {
      billing.sources[0] = before;
    }
  });

  it("a status read that fails mid-run is tried again, and the result still arrives and billing is read again", async () => {
    renderTab();
    await screen.findByText("Not re-checked yet.");
    checkStates = [
      "fail",
      "fail",
      {
        state: "done", jobId: 1, startedAt: "2026-12-05T00:00:00Z", finishedAt: "2026-12-05T00:01:00Z",
        summary: { complete: true, incomplete: [], noCustomer: false, examined: 2, mode: "test", resolved: 0, repaired: [], notRepaired: [], held: [], remaining: [], foreign: [] },
      },
    ];
    const before = billingReads;
    fireEvent.click(screen.getByTestId("member-stripe-recheck-start"));
    const error = await screen.findByTestId("member-stripe-recheck-error", {}, { timeout: 4000 });
    expect(error.textContent).toContain("Trying again");
    const result = await screen.findByTestId("member-stripe-recheck-result", {}, { timeout: 8000 });
    expect(result.textContent).toContain("Everything matched Stripe.");
    await waitFor(() => expect(billingReads).toBeGreaterThan(before));
    expect(posts.filter((p) => p.url.endsWith("/stripe-recheck")).length).toBe(1);
  }, 20_000);
});

describe("BillingTab, round 2 of review", () => {
  it("a re-check already running when the tab opens refreshes billing and the member when it finishes, with no start sent", async () => {
    let memberReads = 0;
    const base = (fetch as unknown as { getMockImplementation: () => (u: string, i?: RequestInit) => Promise<Response> }).getMockImplementation();
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/admin/users/u-1") memberReads++;
      return base(url, init);
    }));
    checkStates = [
      { state: "reading", jobId: 4, startedAt: "2026-12-05T00:00:00Z" },
      {
        state: "done", jobId: 4, startedAt: "2026-12-05T00:00:00Z", finishedAt: "2026-12-05T00:01:00Z",
        summary: { complete: true, incomplete: [], noCustomer: false, examined: 1, mode: "test", resolved: 0, repaired: [], notRepaired: [], held: [], remaining: [], foreign: [] },
      },
    ];
    render(<BillingTab member={member} onMember={() => {}} onDirty={() => {}} />);
    await screen.findByText(/Reading Stripe/);
    const before = billingReads;
    await screen.findByTestId("member-stripe-recheck-result", {}, { timeout: 5000 });
    await waitFor(() => expect(billingReads).toBeGreaterThan(before));
    await waitFor(() => expect(memberReads).toBeGreaterThan(0));
    expect(posts.filter((p) => p.url.endsWith("/stripe-recheck"))).toEqual([]);
  }, 15_000);

  it("a re-check already finished when the tab opens refreshes nothing", async () => {
    checkStates = [{
      state: "done", jobId: 5, startedAt: "2026-12-05T00:00:00Z", finishedAt: "2026-12-05T00:01:00Z",
      summary: { complete: true, incomplete: [], noCustomer: false, examined: 1, mode: "test", resolved: 0, repaired: [], notRepaired: [], held: [], remaining: [], foreign: [] },
    }];
    renderTab();
    await screen.findByTestId("member-stripe-recheck-result");
    await new Promise((r) => setTimeout(r, 100));
    expect(billingReads).toBe(1);
  });
});

describe("memberFlags", () => {
  it("raises an open dispute, a payment in grace and a difference from Stripe on the Billing tab", () => {
    const flags = memberFlags({ ...member, disputeOpen: true, inGrace: true, stripeCheckOpen: true });
    expect(flags.filter((f) => f.tab === "billing").map((f) => f.label)).toEqual(["Open dispute", "Payment in grace", "Differs from Stripe"]);
    expect(memberFlags(member).some((f) => f.tab === "billing")).toBe(false);
  });
});

describe("BillingTab, End this record (Issue #1820)", () => {
  const missing = {
    id: 21, objectId: "sub_gone", kind: "unverifiable", action: "another_action", status: "open" as const, livemode: false,
    sentence: "Our record names membership subscription sub_gone, which this Stripe account does not have: it may come from an earlier Stripe account, or have been deleted.",
    firstSeenAt: "2026-12-04T00:00:00Z", lastVerifiedAt: "2026-12-04T00:00:00Z", resolvedAt: null,
  };
  const withItems = (rows: MemberBilling["checkItems"]["rows"], sources = billing.sources): MemberBilling => ({ ...billing, sources, checkItems: { offset: 0, limit: 25, total: rows.length, rows } });

  function serve(body: MemberBilling, end: (reads: number) => Response) {
    const base = (fetch as unknown as { getMockImplementation: () => (u: string, i?: RequestInit) => Promise<Response> }).getMockImplementation();
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/admin/stripe/check/items/21/end-record" && init?.method === "POST") {
        posts.push({ url, body: JSON.parse(String(init.body ?? "{}")) });
        return end(billingReads);
      }
      if (url === "/api/admin/users/u-1/billing") { billingReads++; return json(body); }
      return base(url, init);
    }));
  }

  it("shows the button only on an item the server marks endable", async () => {
    serve(withItems([{ ...missing, endable: true }, { ...missing, id: 22, objectId: "sub_other", endable: false }]), () => json({ outcome: "ended" }));
    render(<BillingTab member={member} onMember={() => {}} onDirty={() => {}} />);
    expect(await screen.findByTestId("member-check-item-21-end")).toBeTruthy();
    expect(screen.queryByTestId("member-check-item-22-end")).toBeNull();
  });

  it("warns, requires a reason, sends it, and reads billing again once ended", async () => {
    serve(withItems([{ ...missing, endable: true }]), () => json({ outcome: "ended" }));
    render(<BillingTab member={member} onMember={() => {}} onDirty={() => {}} />);
    fireEvent.click(await screen.findByTestId("member-check-item-21-end"));
    const form = screen.getByTestId("member-check-item-21-end-form");
    expect(form.textContent).toContain("This stops this record giving access and can't be undone. Stripe is asked once more first.");
    const confirm = screen.getByTestId("member-check-item-21-end-confirm") as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(screen.getByTestId("member-check-item-21-end-reason"), { target: { value: "Old Stripe account" } });
    expect(confirm.disabled).toBe(false);
    const before = billingReads;
    fireEvent.click(confirm);
    await waitFor(() => expect(billingReads).toBeGreaterThan(before));
    expect(posts.find((p) => p.url.endsWith("/end-record"))?.body).toEqual({ reason: "Old Stripe account" });
  });

  it("shows the server's refusal and keeps the form open", async () => {
    serve(withItems([{ ...missing, endable: true }]), () => json({ outcome: "refused", reason: "Stripe has this subscription, so the record is not ended. Use Repair from Stripe instead." }));
    render(<BillingTab member={member} onMember={() => {}} onDirty={() => {}} />);
    fireEvent.click(await screen.findByTestId("member-check-item-21-end"));
    fireEvent.change(screen.getByTestId("member-check-item-21-end-reason"), { target: { value: "x" } });
    fireEvent.click(screen.getByTestId("member-check-item-21-end-confirm"));
    const result = await screen.findByTestId("member-check-item-21-end-result");
    expect(result.textContent).toContain("Stripe has this subscription");
    expect(screen.getByTestId("member-check-item-21-end-form")).toBeTruthy();
  });

  it("says when the record was already ended", async () => {
    serve(withItems([{ ...missing, endable: true }]), () => json({ outcome: "already_ended" }));
    render(<BillingTab member={member} onMember={() => {}} onDirty={() => {}} />);
    fireEvent.click(await screen.findByTestId("member-check-item-21-end"));
    fireEvent.change(screen.getByTestId("member-check-item-21-end-reason"), { target: { value: "x" } });
    fireEvent.click(screen.getByTestId("member-check-item-21-end-confirm"));
    expect((await screen.findByTestId("member-check-item-21-end-result")).textContent).toContain("already ended");
  });

  it("an ended source says who ended it, when and why, and gives no access", async () => {
    const ended = { ...billing.sources[0]!, disputes: [], givesAccess: false, notGivingReason: "admin_ended", adminEndedAt: "2026-12-11T00:00:00Z", adminEndedByAdminLabel: "Ada", adminEndedReason: "Old Stripe account" };
    serve(withItems([], [ended]), () => json({}));
    render(<BillingTab member={member} onMember={() => {}} onDirty={() => {}} />);
    const line = await screen.findByTestId("member-billing-source-7-ended");
    expect(line.textContent).toContain("Ended by Ada on");
    expect(line.textContent).toContain("“Old Stripe account”");
    expect(screen.getByTestId("member-billing-source-7-access").textContent).toContain("ended by an admin");
  });
});
