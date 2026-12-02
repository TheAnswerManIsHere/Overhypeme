/**
 * The Costs page says every state in words (launch Phase 11, increment 2;
 * Issue #1448): a failed load is not "no costs"; a bill not set up, not read
 * yet or failing is named; test-mode revenue is labelled; unlabelled and new
 * kinds of AI work come first; fal's remainder outside the service is shown.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

vi.mock("@/components/admin/AdminLayout", () => ({
  AdminLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

import AdminCosts, { type CostsReport, sourceSentence, usd } from "./costs";

const REPORT: CostsReport = {
  period: { from: "2026-12-01", to: "2026-12-02" },
  previous: { from: "2026-11-29", to: "2026-11-30" },
  stripeMode: "test",
  firstRecordedDay: "2026-12-02",
  ai: {
    recordedUsd: 0.31,
    topLineUsd: 0.62,
    unpaidUsd: 0.21,
    paidUsd: 0.1,
    providers: [
      { provider: "fal", recordedUsd: 0.3, matchedRecordedUsd: 0.25, matchedBilledUsd: 0.2, unmatchedRecordedUsd: 0.05, accountBilledUsd: 0.6, scopeBilledUsd: null, scopeLabel: null, outsideServiceUsd: 0.4, billedDays: 2, days: 2, topLineUsd: 0.6 },
      { provider: "openai", recordedUsd: 0.02, matchedRecordedUsd: null, matchedBilledUsd: null, unmatchedRecordedUsd: 0.02, accountBilledUsd: null, scopeBilledUsd: null, scopeLabel: null, outsideServiceUsd: null, billedDays: 0, days: 2, topLineUsd: 0.02 },
    ],
    kinds: [
      { kind: "unlabelled", recordedUsd: 0.01, share: 0.03, previousUsd: 0, flag: "unlabelled" },
      { kind: "reading", recordedUsd: 0.02, share: 0.06, previousUsd: 0, flag: "new" },
      { kind: "member_picture", recordedUsd: 0.28, share: 0.9, previousUsd: 0.2, flag: null },
    ],
    initiators: [{ initiator: "member", recordedUsd: 0.31 }],
  },
  revenue: [{ currency: "usd", charges: 1, grossMinor: 999, refundsMinor: 0, disputesMinor: 0, netMinor: 999, appFeesMinor: 59, accountFeesMinor: 200 }],
  unit: { memberPictureUsd: 0.28, picturesDelivered: 4, costPerPictureUsd: 0.07, packs: [{ name: "Starter", credits: 10, unitAmountMinor: 499, currency: "usd", perCreditMinor: 49.9 }] },
  netUsd: 9.99 - 0.59 - 0.62,
  days: [
    { day: "2026-12-01", aiRecordedUsd: 0, aiTopLineUsd: 0, revenueNetMinor: 0, feesMinor: 0, coverage: "unknown", final: false },
    { day: "2026-12-02", aiRecordedUsd: 0.31, aiTopLineUsd: 0.62, revenueNetMinor: 999, feesMinor: 59, coverage: "open", final: false },
  ],
  sources: [
    { source: "fal_requests", state: "read", lastSuccessAt: "2026-12-02T10:00:00Z", lastFailureAt: null, lastError: null },
    { source: "fal_account", state: "failing", lastSuccessAt: null, lastFailureAt: "2026-12-02T10:00:00Z", lastError: "HTTP 403" },
    { source: "openai_account", state: "not_set_up", lastSuccessAt: null, lastFailureAt: null, lastError: null },
    { source: "stripe", state: "not_read_yet", lastSuccessAt: null, lastFailureAt: null, lastError: null },
  ],
  unknownDays: 1,
};

function stub(payload: unknown, status = 200) {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(payload), { status })));
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("Costs page", () => {
  it("says a failed load is a failure, not an empty ledger", async () => {
    stub({ error: "The costs could not be loaded." }, 500);
    render(<AdminCosts />);
    expect((await screen.findByRole("alert")).textContent).toContain("Could not load the costs");
    expect(screen.queryByTestId("costs-page")).toBeNull();
  });

  it("names each source's state, labels test mode, and shows what is not on the page yet", async () => {
    stub(REPORT);
    render(<AdminCosts />);
    await screen.findByTestId("costs-page");
    expect(screen.getByTestId("source-fal_account").textContent).toContain("could not be read (HTTP 403)");
    expect(screen.getByTestId("source-openai_account").textContent).toContain("unchecked");
    expect(screen.getByTestId("source-stripe").textContent).toContain("not been read yet");
    expect(screen.getByTestId("costs-headline").textContent).toContain("Test mode");
    expect(screen.getByTestId("costs-page").textContent).toContain("Hosting, the database, email");
  });

  it("lists unlabelled and new kinds of work first, in words", async () => {
    stub(REPORT);
    render(<AdminCosts />);
    const rows = (await screen.findByTestId("costs-kinds")).querySelectorAll("tbody tr");
    expect(rows[0]!.textContent).toContain("Not labelled");
    expect(rows[1]!.textContent).toContain("New this period");
    expect(rows[2]!.textContent).toContain("Member pictures");
  });

  it("shows fal's bill against our record and the part outside the service, and OpenAI as unchecked", async () => {
    stub(REPORT);
    render(<AdminCosts />);
    const fal = (await screen.findByTestId("provider-fal")).textContent ?? "";
    expect(fal).toContain("$0.60");
    expect(fal).toContain("fal charged $0.20");
    expect(fal).toContain("outside the live service");
    expect(screen.getByTestId("provider-openai").textContent).toContain("not checked against OpenAI's bill");
  });

  it("gives the cost per delivered picture beside a credit's price, and the account's own fees apart", async () => {
    stub(REPORT);
    render(<AdminCosts />);
    expect((await screen.findByTestId("costs-unit")).textContent).toContain("$0.070 per delivered picture");
    expect(screen.getByTestId("costs-unit").textContent).toContain("a credit");
    expect(screen.getByTestId("costs-revenue").textContent).toContain("not counted until Overhype.me's share");
    expect(screen.getByTestId("costs-days").textContent).toContain("Not shown complete");
  });

  it("shows the account's own fees in each currency, never summed across currencies (PR #1451 round 1)", async () => {
    stub({ ...REPORT, revenue: [REPORT.revenue[0]!, { currency: "eur", charges: 0, grossMinor: 0, refundsMinor: 0, disputesMinor: 0, netMinor: 0, appFeesMinor: 0, accountFeesMinor: 300 }] });
    render(<AdminCosts />);
    const text = (await screen.findByTestId("costs-account-fees")).textContent ?? "";
    expect(text).toContain("$2.00");
    expect(text).toContain("€3.00");
    expect(text).not.toContain("$5.00");
  });

  it("formats sub-cent amounts so they are not shown as nothing", () => {
    expect(usd(0.0042)).toBe("$0.0042");
    expect(usd(-1.5)).toBe("−$1.50");
    expect(sourceSentence({ source: "stripe", state: "read", lastSuccessAt: null, lastFailureAt: null, lastError: null })).toContain("last read never");
  });
});
