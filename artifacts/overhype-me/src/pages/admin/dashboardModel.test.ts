/**
 * The dashboard's view model (launch Phase 13, increment 1):
 *  - "Needs you" keeps David's order (Q4) whatever order the rows arrive in;
 *  - a row appears only when it has something in it;
 *  - "Nothing needs you" is possible only when every source answered — a
 *    source that failed is named, never read as empty;
 *  - a moderation count taken over only the oldest reviews (capped) is a
 *    lower bound: a capped zero stays as "partly checked", blocks "Nothing
 *    needs you", and the pipeline's Stuck column says "at least";
 *  - friend-link opens before counting began read "not yet collected", not 0;
 *  - the money number subtracts AI spend only;
 *  - a paused AI or an unconfirmed read-only state is never shown as healthy;
 *  - increment 3: urgent reports sit second and the other reports after the
 *    stuck facts; a report read that fails is named; the triage row carries
 *    no AI suggestion line (Issue #1607).
 */
import { describe, it, expect } from "vitest";
import { needsRows, numberTiles, paymentsLine, pipelineColumns, stripTiles, NEEDS_ORDER, type DashboardData, type NumbersData, type PaymentCheckData } from "./dashboardModel";

const ok = <T,>(data: T) => ({ status: "ok" as const, data });
const NOW = new Date("2026-12-03T12:00:00Z");
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000).toISOString();

function needs(over: Partial<DashboardData["needsYou"]> = {}): DashboardData["needsYou"] {
  return {
    safety: ok({ count: 0, oldest: null }),
    disputes: ok({ source: "stripe" as const, count: 0, nextDueBy: null }),
    triage: ok({ count: 0, oldest: null }),
    rendersAwaiting: ok({ count: 0, oldest: null, capped: false }),
    readyToPublish: ok({ count: 0, oldest: null, capped: false }),
    stuck: ok({ count: 0, oldest: null, capped: false }),
    heldComments: ok({ count: 0, oldest: null }),
    failedEmails: ok({ count: 0, since: null }),
    ...over,
  };
}

describe("needsRows", () => {
  it("keeps David's order", () => {
    const { rows } = needsRows(needs({
      failedEmails: ok({ count: 2, since: hoursAgo(5) }),
      triage: ok({ count: 9, oldest: hoursAgo(14) }),
      safety: ok({ count: 1, oldest: hoursAgo(30) }),
      heldComments: ok({ count: 4, oldest: hoursAgo(3) }),
      disputes: ok({ source: "stripe" as const, count: 1, nextDueBy: new Date(NOW.getTime() + 6 * 86_400_000).toISOString() }),
      rendersAwaiting: ok({ count: 3, oldest: hoursAgo(26), capped: false }),
      stuck: ok({ count: 2, oldest: hoursAgo(20), capped: false }),
    }), NOW);
    expect(rows.map((r) => r.key)).toEqual(["safety", "disputes", "triage", "renders", "stuck", "comments", "emails"]);
    const order = rows.map((r) => NEEDS_ORDER.indexOf(r.key as never));
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("shows a row only when it has something in it, and says nothing needs you only when every source answered", () => {
    expect(needsRows(needs(), NOW)).toEqual({ rows: [], unavailable: [], allAnswered: true });
    const failed = needsRows(needs({ safety: { status: "unavailable" } }), NOW);
    expect(failed.rows).toEqual([]);
    expect(failed.allAnswered).toBe(false);
    expect(failed.unavailable).toEqual(["child-safety cases"]);
  });

  it("words a dispute from our records as having no deadline", () => {
    const { rows } = needsRows(needs({ disputes: ok({ source: "records" as const, count: 2, nextDueBy: null }) }), NOW);
    expect(rows[0]!.detail).toMatch(/Stripe not reachable/);
    expect(rows[0]!.when).toBe("deadline not available");
  });

  it("says approving a render does not publish", () => {
    const { rows } = needsRows(needs({ rendersAwaiting: ok({ count: 1, oldest: hoursAgo(2), capped: false }) }), NOW);
    expect(rows[0]!.detail).toMatch(/does not make the fact live/);
  });

  for (const key of ["rendersAwaiting", "readyToPublish", "stuck"] as const) {
    it(`keeps a capped zero for ${key} as partly checked, never "nothing needs you"`, () => {
      const { rows, allAnswered } = needsRows(needs({ [key]: ok({ count: 0, oldest: null, capped: true }) }), NOW);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.detail).toMatch(/Partly checked/);
      expect(allAnswered).toBe(false);
    });

    it(`words a capped count for ${key} as a lower bound`, () => {
      const { rows, allAnswered } = needsRows(needs({ [key]: ok({ count: 3, oldest: hoursAgo(5), capped: true }) }), NOW);
      expect(rows[0]!.title).toMatch(/^at least 3 /);
      expect(rows[0]!.detail).toMatch(/partly checked/);
      expect(rows[0]!.when).toMatch(/of those checked/);
      expect(allAnswered).toBe(false);
    });
  }
});

describe("needsRows, increment 3", () => {
  it("puts urgent reports second and the other reports after the stuck facts", () => {
    const { rows } = needsRows(needs({
      safety: ok({ count: 1, oldest: hoursAgo(30) }),
      reportsOther: ok({ count: 3, oldest: hoursAgo(50) }),
      reportsUrgent: ok({ count: 1, oldest: hoursAgo(2) }),
      disputes: ok({ source: "stripe" as const, count: 1, nextDueBy: null }),
      stuck: ok({ count: 2, oldest: hoursAgo(20), capped: false }),
      heldComments: ok({ count: 4, oldest: hoursAgo(3) }),
    }), NOW);
    expect(rows.map((r) => r.key)).toEqual(["safety", "reports-urgent", "disputes", "stuck", "reports-other", "comments"]);
    expect(rows.find((r) => r.key === "reports-urgent")).toMatchObject({ title: "1 urgent report needs you", href: "/admin/reports", hot: true });
    expect(rows.find((r) => r.key === "reports-other")).toMatchObject({ title: "3 reports to review", href: "/admin/reports" });
  });

  it("names a report read that failed, never reading it as none", () => {
    const r = needsRows(needs({ reportsUrgent: { status: "unavailable" } }), NOW);
    expect(r.allAnswered).toBe(false);
    expect(r.unavailable).toEqual(["urgent reports"]);
  });

  it("shows the triage row with its count and age, and no AI suggestion line (Issue #1607)", () => {
    const { rows } = needsRows(needs({ triage: ok({ count: 6, oldest: hoursAgo(5) }) }), NOW);
    const triage = rows.find((r) => r.key === "triage")!;
    expect(triage.title).toBe("6 facts need a first pass");
    expect(triage.detail).toBeUndefined();
    expect(triage.action).toBe("Start reviewing");
  });
});

describe("pipelineColumns", () => {
  const stages = { triage: { count: 0, oldest: null }, reading: { count: 0, oldest: null }, gags: { count: 0, oldest: null }, test_renders: { count: 0, oldest: null } };
  it("shows a capped stuck count as at least", () => {
    const col = pipelineColumns({ stages, liveThisWeek: 0 }, ok({ count: 4, oldest: null, capped: true }), NOW).find((c) => c.key === "stuck")!;
    expect(col.count).toBe("4+");
    expect(col.sub).toMatch(/at least 4/);
  });
  it("shows an uncapped stuck count as it is", () => {
    const col = pipelineColumns({ stages, liveThisWeek: 0 }, ok({ count: 4, oldest: null, capped: false }), NOW).find((c) => c.key === "stuck")!;
    expect(col.count).toBe(4);
  });
});

function numbers(over: Partial<NumbersData> = {}): NumbersData {
  const pair = ok({ current: 1, previous: 0 });
  return {
    windows: { current: { from: "2026-11-26", to: "2026-12-02" }, previous: { from: "2026-11-19", to: "2026-11-25" }, timeZone: "UTC" },
    newMembers: pair, factsSubmitted: pair, overhypesMade: pair, shares: pair,
    linkOpens: ok({ current: 4, previous: 2 }),
    aiImages: pair,
    payingMembers: ok({ now: 6, joined: 2, cancelled: 0 }),
    money: ok({
      current: { revenue: [{ currency: "usd", netMinor: 4100 }], aiUsd: 18, incomplete: false, testMode: false },
      previous: { revenue: [], aiUsd: 0, incomplete: false, testMode: false },
    }),
    ...over,
  };
}

describe("numberTiles", () => {
  it("names AI pictures AI Images and keeps the eight in order", () => {
    expect(numberTiles(numbers()).map((t) => t.label)).toEqual([
      "New members", "Facts submitted", "Overhypes made", "Shared with a friend", "Friend links opened", "AI Images made", "Paying members", "Money in − AI cost",
    ]);
  });

  it("reads opens before counting began as not yet collected, never zero", () => {
    const tile = numberTiles(numbers({ linkOpens: ok({ current: null, previous: null }) })).find((t) => t.key === "linkOpens")!;
    expect(tile.value).toBe("—");
    expect(tile.sub).toBe("not yet collected");
  });

  it("subtracts AI spend only", () => {
    const tile = numberTiles(numbers()).find((t) => t.key === "money")!;
    expect(tile.value).toBe("$41.00 − $18.00");
    expect(tile.sub).toBe("net $23.00");
  });
});

describe("stripTiles", () => {
  it("never shows a paused AI, an unconfirmed switch or a failed read as healthy", () => {
    const tiles = stripTiles({
      site: { status: "unavailable" },
      readOnly: ok({ enforcing: "off" as const, status: "unavailable" as const }),
      ai: ok({ enforcing: "paused" as const, paused: true }),
      background: ok({ stuckQueues: 0, heldJobs: 0, failedEmails: 0, judged: false }),
      stripe: ok({ mode: "test" as const, paymentsHealthy: true }),
    });
    for (const t of tiles) expect(t.tone, t.key).not.toBe("good");
  });

  // David, 2026-12-16: every dashboard item opens the screen that deals with it.
  it("every tile opens the section that deals with what it shows", () => {
    const hrefs = (strip: Parameters<typeof stripTiles>[0]) => Object.fromEntries(stripTiles(strip).map((t) => [t.key, t.href]));
    expect(hrefs({
      site: ok({ healthy: false, ongoingIncidents: 1 }),
      readOnly: ok({ enforcing: "off" as const, status: "ok" as const }),
      ai: ok({ enforcing: "running" as const, paused: false }),
      background: ok({ stuckQueues: 0, heldJobs: 0, failedEmails: 11, judged: true }),
      stripe: ok({ mode: "test" as const, paymentsHealthy: false }),
    })).toEqual({
      site: "/admin/operations#incidents",
      readOnly: "/admin/operations#read-only",
      ai: "/admin/costs#paid-ai-work",
      background: "/admin/email-queue?status=failed",
      stripe: "/admin/billing#missed-stripe-events",
    });
    expect(hrefs({
      site: ok({ healthy: false, ongoingIncidents: 0 }),
      readOnly: { status: "unavailable" },
      ai: { status: "unavailable" },
      background: ok({ stuckQueues: 1, heldJobs: 0, failedEmails: 3, judged: true }),
      stripe: ok({ mode: "live" as const, paymentsHealthy: true }),
    })).toEqual({
      site: "/admin/operations#uptime-check",
      readOnly: "/admin/operations#read-only",
      ai: "/admin/costs#paid-ai-work",
      background: "/admin/operations#stuck-jobs",
      stripe: "/admin/billing#check-against-stripe",
    });
    // Jobs not checked does not hide a known email failure.
    expect(hrefs({
      site: ok({ healthy: true, ongoingIncidents: 0 }),
      readOnly: ok({ enforcing: "off" as const, status: "ok" as const }),
      ai: ok({ enforcing: "running" as const, paused: false }),
      background: ok({ stuckQueues: 0, heldJobs: 0, failedEmails: 2, judged: false }),
      stripe: ok({ mode: "live" as const, paymentsHealthy: true }),
    }).background).toBe("/admin/email-queue?status=failed");
  });

  it("held comments and failed emails open their own view, not the screen's default", () => {
    const { rows } = needsRows(needs({
      heldComments: ok({ count: 1, oldest: hoursAgo(3) }),
      failedEmails: ok({ count: 4, since: hoursAgo(5) }),
    }), NOW);
    expect(rows.find((r) => r.key === "comments")!.href).toBe("/admin/moderation?section=comments");
    expect(rows.find((r) => r.key === "emails")!.href).toBe("/admin/email-queue?status=failed");
  });
});

describe("payment problems from the check against Stripe (launch Phase 10, increment 4)", () => {
  const check = (over: Partial<PaymentCheckData> = {}): PaymentCheckData => ({
    mode: "live", open: 0, oldestOpenAt: null, lastRun: { at: hoursAgo(2), complete: true }, overdue: false,
    repairedThisWeek: { total: 0, byKind: {} }, ...over,
  });

  it("waiting mismatches are a Needs-you row after disputes, linking to Billing", () => {
    const { rows } = needsRows(needs({
      paymentProblems: ok(check({ open: 2, oldestOpenAt: hoursAgo(30) })),
      disputes: ok({ source: "stripe" as const, count: 1, nextDueBy: null }),
      triage: ok({ count: 1, oldest: hoursAgo(1) }),
    }), NOW);
    expect(rows.map((r) => r.key)).toEqual(["disputes", "payment-problems", "triage"]);
    const row = rows.find((r) => r.key === "payment-problems")!;
    expect(row.title).toBe("2 payment mismatches need you");
    expect(row.href).toBe("/admin/billing#check-against-stripe");
  });

  it("a check that could not finish is a row; nothing waiting and a complete run is none", () => {
    expect(needsRows(needs({ paymentProblems: ok(check({ lastRun: { at: hoursAgo(1), complete: false } })) }), NOW).rows[0]?.title).toBe("The check against Stripe could not finish");
    expect(needsRows(needs({ paymentProblems: ok(check({ overdue: true })) }), NOW).rows[0]?.title).toBe("The check against Stripe could not finish");
    expect(needsRows(needs({ paymentProblems: ok(check()) }), NOW).rows).toEqual([]);
  });

  it("an unreadable check is named as not checked, never as nothing needs you", () => {
    const r = needsRows(needs({ paymentProblems: { status: "unavailable" } }), NOW);
    expect(r.allAnswered).toBe(false);
    expect(r.unavailable).toContain("payment problems");
  });

  it("the payments line shows the check working", () => {
    expect(paymentsLine(needs({ paymentProblems: ok(check()) }))).toBe("Payments (live mode): nothing needed fixing this week, nothing waiting.");
    expect(paymentsLine(needs({ paymentProblems: ok(check({ open: 1, repairedThisWeek: { total: 3, byKind: { access_kept: 3 } } })) })))
      .toBe("Payments (live mode): 3 fixed automatically this week, 1 waiting.");
    expect(paymentsLine(needs())).toBeNull();
  });
});
