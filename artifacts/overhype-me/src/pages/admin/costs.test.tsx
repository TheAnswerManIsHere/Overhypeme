/**
 * The Costs page says every state in words (launch Phase 11, increment 2;
 * Issue #1448): a failed load is not "no costs"; a bill not set up, not read
 * yet or failing is named; test-mode revenue is labelled; unlabelled and new
 * kinds of AI work come first; fal's remainder outside the service is shown.
 * Increment 3 (Issue #1460): every vendor is listed with its amount or a
 * hole, holes first; a read bill can only be divided; entering a cost and
 * setting a share send what the admin typed and reload the figures.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

vi.mock("@/components/admin/AdminLayout", () => ({
  AdminLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

import AdminCosts, { type CostsReport, sourceSentence, usd } from "./costs";
import { type PauseStatus } from "./costsPause";
import { missingSentence, type VendorLedgerLine } from "./costsVendors";

const cats = (running_variable = 0, running_fixed = 0, building = 0) => ({ running_variable, running_fixed, building });
const vendorLine = (over: Partial<VendorLedgerLine> & Pick<VendorLedgerLine, "id" | "name">): VendorLedgerLine => ({
  billsFor: "x", category: "running_fixed", source: "entered", shared: false, unused: null, sharePercent: null, totalUsd: 0, byCategory: cats(),
  basisDays: { bill: 0, record: 0, entered: 0, none: 2 }, missing: null, ...over,
});

const RUNNING: PauseStatus = {
  state: { paused: false, reason: null, since: null, rearmDay: null, rearmUsd: null },
  levelUsd: 100, warningUsd: 25, day: "2026-12-02", unpaidTodayUsd: 0.21, thresholdTodayUsd: 100,
  enforcement: { enforcing: "running", confirmedAt: "2026-12-02T10:00:00.000Z" },
};
/** The pause panel loads its own state: every stub answers it with this. */
const pauseAnswer = (url: string) => (String(url).startsWith("/api/admin/costs/accounts-today") ? new Response(JSON.stringify({ warningUsd: 5, accounts: [] }), { status: 200 })
  : String(url).startsWith("/api/admin/costs/pause") ? new Response(JSON.stringify(RUNNING), { status: 200 }) : null);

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
  ledger: {
    vendors: [
      vendorLine({ id: "fal", name: "fal", source: "ai_record", totalUsd: 0.6, byCategory: cats(0.4, 0, 0.2), basisDays: { bill: 2, record: 0, entered: 0, none: 0 } }),
      vendorLine({ id: "stripe", name: "Stripe", source: "stripe", shared: true, totalUsd: 0.59, byCategory: cats(0.59), basisDays: { bill: 2, record: 0, entered: 0, none: 0 },
        missing: { reason: "no_share", days: 1, since: "2026-12-02" } }),
      vendorLine({ id: "resend", name: "Resend", totalUsd: 20, byCategory: cats(0, 20), basisDays: { bill: 0, record: 0, entered: 2, none: 0 } }),
      vendorLine({ id: "sentry", name: "Sentry", missing: { reason: "no_entry", days: 2, since: "2026-12-01" } }),
      vendorLine({ id: "github", name: "GitHub", category: "building", shared: true }),
      vendorLine({ id: "anthropic", name: "Anthropic", unused: "Its credentials are in the environment, but no server code calls Anthropic." }),
    ],
    byCategory: cats(0.99, 20, 0.2),
    totalUsd: 21.19,
  },
  entries: [
    { id: 7, vendor: "resend", entryType: "recurring", category: "running_fixed", label: "Pro plan", amountUsd: 20, period: "month", startDay: "2026-11-01", endDay: null, createdAt: "", updatedAt: "" },
    { id: 8, vendor: "fal", entryType: "allocation", category: "building", label: "Development runs", amountUsd: 3, period: "month", startDay: "2026-12-01", endDay: null, createdAt: "", updatedAt: "" },
  ],
  shares: [],
  netUsd: 9.99 - 21.19,
  days: [
    { day: "2026-12-01", aiRecordedUsd: 0, aiTopLineUsd: 0, costUsd: 10, revenueNetMinor: 0, feesMinor: 0, coverage: "unknown", final: false },
    { day: "2026-12-02", aiRecordedUsd: 0.31, aiTopLineUsd: 0.62, costUsd: 11.19, revenueNetMinor: 999, feesMinor: 59, coverage: "open", final: false },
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
  vi.stubGlobal("fetch", vi.fn(async (url: string) => pauseAnswer(url) ?? new Response(JSON.stringify(payload), { status })));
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
    expect(screen.getByTestId("costs-headline").textContent).toContain("$21.19");
    expect(screen.getByTestId("costs-headline").textContent).toContain("2 vendors have no amount");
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

  it("gives the cost per delivered picture beside a Hy's price, and the account's own fees apart", async () => {
    stub(REPORT);
    render(<AdminCosts />);
    expect((await screen.findByTestId("costs-unit")).textContent).toContain("$0.070 per delivered picture");
    expect(screen.getByTestId("costs-unit").textContent).toContain("$0.50 per Hy");
    expect(screen.getByTestId("costs-revenue").textContent).toContain("that share is not set yet");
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

  it("lists every vendor, holes first and in words, and a vendor not in use as such", async () => {
    stub(REPORT);
    render(<AdminCosts />);
    const missing = (await screen.findByTestId("costs-missing")).textContent ?? "";
    expect(missing).toContain("Sentry: no amount entered");
    expect(missing).toContain("Stripe also serves other work");
    const rows = screen.getByTestId("costs-vendors").querySelectorAll("tbody tr");
    expect(rows[0]!.textContent).toMatch(/Stripe|Sentry/);
    expect(rows[1]!.textContent).toMatch(/Stripe|Sentry/);
    expect(screen.getByTestId("costs-ledger-total").textContent).toBe("$21.19");
    fireEvent.click(within(screen.getByTestId("vendor-anthropic")).getByRole("button", { name: "Anthropic" }));
    expect(screen.getByText(/no server code calls Anthropic/)).toBeTruthy();
    expect(screen.queryByTestId("add-entry-anthropic")).toBeNull();
  });

  it("offers only an allocation on a vendor whose bill is read, and describes it as dividing the bill", async () => {
    stub(REPORT);
    render(<AdminCosts />);
    fireEvent.click(within(await screen.findByTestId("vendor-fal")).getByRole("button", { name: "fal" }));
    const form = screen.getByTestId("add-entry-fal");
    expect(form.textContent).toContain("never adds to the total");
    expect(within(form).queryByText("Recurring amount")).toBeNull();
    expect(screen.getByTestId("entry-8").textContent).toContain("of the bill counted as building");
  });

  it("enters a cost with what the admin typed, then reloads the figures", async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      const pause = pauseAnswer(url);
      if (pause) return pause;
      calls.push({ url, init });
      return new Response(JSON.stringify(init?.method === "POST" ? { id: 9 } : REPORT), { status: 200 });
    }));
    render(<AdminCosts />);
    fireEvent.click(within(await screen.findByTestId("vendor-sentry")).getByRole("button", { name: "Sentry" }));
    const form = screen.getByTestId("add-entry-sentry");
    fireEvent.change(within(form).getByPlaceholderText("Core plan"), { target: { value: "Team plan" } });
    fireEvent.change(within(form).getByPlaceholderText("25.00"), { target: { value: "26" } });
    fireEvent.submit(form);
    await waitFor(() => expect(calls.filter((c) => c.url.startsWith("/api/admin/costs?")).length).toBeGreaterThan(0));
    const post = calls.find((c) => c.init?.method === "POST")!;
    expect(post.url).toBe("/api/admin/costs/entries");
    expect(JSON.parse(String(post.init!.body))).toMatchObject({ vendor: "sentry", entryType: "recurring", label: "Team plan", amountUsd: 26, period: "month" });
  });

  it("starts a new cost in the inventory's category, never one guessed from the totals (PR #1463 round 1, 4774375953)", async () => {
    stub(REPORT);
    render(<AdminCosts />);
    fireEvent.click(within(await screen.findByTestId("vendor-github")).getByRole("button", { name: "GitHub" }));
    expect((within(screen.getByTestId("add-entry-github")).getByLabelText("Counts as") as HTMLSelectElement).value).toBe("building");
    fireEvent.click(within(screen.getByTestId("vendor-resend")).getByRole("button", { name: "Resend" }));
    expect((within(screen.getByTestId("add-entry-resend")).getByLabelText("Counts as") as HTMLSelectElement).value).toBe("running_fixed");
    fireEvent.click(within(screen.getByTestId("vendor-fal")).getByRole("button", { name: "fal" }));
    expect((within(screen.getByTestId("add-entry-fal")).getByLabelText("Counts as") as HTMLSelectElement).value).toBe("building");
  });

  it("sends one write for a double submit, with the buttons off while it saves (PR #1463 round 1, 4774375964)", async () => {
    let release!: () => void;
    const posts: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      const pause = pauseAnswer(url);
      if (pause) return pause;
      if (init?.method === "POST") {
        posts.push(url);
        await new Promise<void>((r) => { release = r; });
        return new Response(JSON.stringify({ id: 9 }), { status: 200 });
      }
      return new Response(JSON.stringify(REPORT), { status: 200 });
    }));
    render(<AdminCosts />);
    fireEvent.click(within(await screen.findByTestId("vendor-sentry")).getByRole("button", { name: "Sentry" }));
    const form = screen.getByTestId("add-entry-sentry");
    fireEvent.change(within(form).getByPlaceholderText("Core plan"), { target: { value: "Team plan" } });
    fireEvent.change(within(form).getByPlaceholderText("25.00"), { target: { value: "26" } });
    fireEvent.submit(form);
    fireEvent.submit(form);
    await waitFor(() => expect((within(form).getByRole("button", { name: "Add the cost" }) as HTMLButtonElement).disabled).toBe(true));
    fireEvent.submit(form);
    release();
    await waitFor(() => expect((within(screen.getByTestId("add-entry-sentry")).getByRole("button", { name: "Add the cost" }) as HTMLButtonElement).disabled).toBe(false));
    expect(posts).toEqual(["/api/admin/costs/entries"]);
  });

  it("shows a refused write in place, in the server's words", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) =>
      pauseAnswer(url) ?? (init?.method === "PUT"
        ? new Response(JSON.stringify({ error: "A share applies from this month on; it never rewrites an earlier month." }), { status: 400 })
        : new Response(JSON.stringify(REPORT), { status: 200 }))));
    render(<AdminCosts />);
    fireEvent.click(within(await screen.findByTestId("vendor-stripe")).getByRole("button", { name: "Stripe" }));
    const form = screen.getByTestId("share-stripe");
    expect(form.textContent).toContain("this app's own fees count whole");
    fireEvent.change(within(form).getByPlaceholderText("50"), { target: { value: "40" } });
    fireEvent.submit(form);
    expect((await screen.findByRole("alert")).textContent).toContain("never rewrites an earlier month");
  });

  it("formats sub-cent amounts so they are not shown as nothing", () => {
    expect(missingSentence(REPORT.ledger.vendors[0]!)).toBeNull();
    expect(missingSentence({ ...REPORT.ledger.vendors[2]!, missing: { reason: "ended", days: 3, since: "2026-12-05" } })).toContain("ended");
    expect(usd(0.0042)).toBe("$0.0042");
    expect(usd(-1.5)).toBe("−$1.50");
    expect(sourceSentence({ source: "stripe", state: "read", lastSuccessAt: null, lastFailureAt: null, lastError: null })).toContain("last read never");
  });
});
