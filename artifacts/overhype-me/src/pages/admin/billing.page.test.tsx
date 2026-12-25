/**
 * The admin Billing page (billing.tsx): what it says about the last Stripe
 * sync and one it starts, the mode switch, and the set-up it reports. The
 * defect it exists against is a failed sync that read like success after a
 * reload (Task #355, PR #276). The first sync of a new server is
 * billing.firstSync.test.tsx; the summary line's own rules are
 * syncStatusSummary.test.ts; that the page reads a real server is
 * e2e/adminBillingSync.spec.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";

vi.mock("@/components/admin/AdminLayout", () => ({ AdminLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
// Panels with their own tests and their own requests.
vi.mock("./StripeRecordPanels", () => ({ StripeRecordPanels: () => null }));
vi.mock("./StripeOffersPanel", () => ({ StripeOffersPanel: () => null }));

import AdminBilling from "./billing";

const RESOURCES = ["products", "prices", "plans", "customers", "subscriptions", "invoices", "charges"];
type State = "idle" | "running" | "complete" | "error";
const ago = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString();
/** The server's answer about its syncs: each resource as given, the rest `rest`. */
function status(states: Record<string, State>, rest: State, over: Record<string, unknown> = {}) {
  const resources = RESOURCES.map((resource, i) => {
    const s = states[resource] ?? rest;
    return { resource, status: s, lastSyncedAt: s === "complete" ? ago(180) : null, errorMessage: s === "error" ? "Stripe said no" : null, syncedCount: s === "complete" ? i + 1 : null };
  });
  return { inProgress: resources.some((r) => r.status === "running"), startedAt: null, finishedAt: null, durationMs: null, resources, ...over };
}
const DONE = () => status({}, "complete");
const PLANS = [
  { id: "prod_1", name: "Legendary", description: "Membership", metadata: {}, prices: [
    { id: "price_m", unit_amount: 499, currency: "usd", recurring: { interval: "month" } }, { id: "price_y", unit_amount: 3999, currency: "usd", recurring: { interval: "year" } }] },
  { id: "prod_2", name: "Hypium pack", description: "Credits", metadata: {}, prices: [{ id: "price_p", unit_amount: 299, currency: "usd", recurring: null }] },
];

let sync: () => unknown;
let summary: Record<string, unknown>;
let plans: unknown[];
let sent: string[];
let answers: Record<string, () => Response | Promise<Response>>;
beforeEach(() => {
  vi.useFakeTimers();
  for (const s of ["plans", "checklist"]) localStorage.setItem(`admin_section_billing_${s}`, "1");
  sync = DONE; plans = PLANS; sent = []; answers = {};
  const env = { secretKeyTest: true, secretKeyLive: false, publishableKeyTest: true, publishableKeyLive: false, webhookSecretTest: true, webhookSecretLive: false };
  summary = { activeSubscribers: 4, registeredMembers: 9, webhookSecretConfigured: true, webhookUrl: null, stripeEnv: env, stripeDriver: "fake",
    verification: { instanceId: "inst-1", state: "verified", mode: "test", reason: null, lastAttemptAt: null, scope: "instance" } };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method) { sent.push(`${init.method} ${url}`); return answers[url]?.() ?? Response.json({ success: true }); }
    if (url === "/api/admin/stripe/sync/status") return Response.json(sync());
    if (url === "/api/stripe/plans") return Response.json({ plans });
    if (url === "/api/admin/stripe/summary") return Response.json(summary);
    if (url === "/api/admin/config") return answers[url]?.() ?? Response.json([{ key: "stripe_live_mode", value: "false" }]);
    if (url === "/api/stripe/config") return Response.json({ publishableKey: "pk_test_1234567890" });
    return Response.json({});
  }));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); localStorage.clear(); });

const settle = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
async function open() { render(<AdminBilling />); await settle(); }
const click = async (name: string | RegExp) => { fireEvent.click(screen.getByRole("button", { name })); await settle(); };
const panel = () => within(screen.getByTestId("sync-progress-panel"));
/** The panel's rows, as "resource state: words". */
const rows = () => RESOURCES.map((r) => { const el = screen.getByTestId(`sync-row-${r}`); return `${r} ${el.dataset["status"]}: ${screen.getByTestId(`sync-row-${r}-detail`).textContent}`; });
const syncButton = () => screen.getByTitle(/^Pull latest/) as HTMLButtonElement;
/** The mode shown beside "Stripe Mode". */
const mode = () => screen.getByText("Stripe Mode").querySelector("span")!.textContent;

describe("Billing: the last sync, on an ordinary page load", () => {
  it("a failed one says so in red with its reason, on its row and above them, beside the last good time", async () => {
    sync = () => status({ plans: "error", customers: "idle" }, "complete");
    await open();
    expect(rows()).toEqual([
      "products complete: 1 synced · 3m ago", "prices complete: 2 synced · 3m ago", "plans error: error · Stripe said no",
      "customers idle: never synced — use Full sync", "subscriptions complete: 5 synced · 3m ago", "invoices complete: 6 synced · 3m ago", "charges complete: 7 synced · 3m ago",
    ]);
    const line = screen.getByTestId("sync-summary");
    expect(line.textContent).toBe("Last sync failed — plans did not complete: Stripe said no. Catalog data may be stale. Last synced 3m ago.");
    expect(line.className).toContain("text-destructive");
    expect(screen.getByTestId("sync-progress-panel").firstElementChild).toBe(line);
    expect(screen.getByTestId("sync-row-plans").querySelector("svg")!.getAttribute("class")).toContain("text-destructive");
  });

  it("a good one is green; the Plans header's time comes from the resources, so a server restart does not lose it", async () => {
    await open(); // finishedAt is null, as after a restart
    expect(screen.getByTestId("sync-summary").className).toContain("text-green-400");
    expect(screen.getByTestId("sync-summary").textContent).toBe("Last sync completed successfully. Last synced 3m ago.");
    expect(screen.getByTestId("plans-last-synced").textContent).toBe("· Last synced: 3m ago");
  });

  it("none ever is amber and says what to do", async () => {
    sync = () => status({}, "idle");
    await open();
    expect(screen.getByTestId("sync-summary").textContent).toBe("Never synced — run a full sync to populate the catalog.");
    expect(screen.getByTestId("sync-summary").className).toContain("text-amber-400");
  });
});

describe("Billing: a sync started here", () => {
  it("is followed resource by resource to a green line of counts and time, and the products are read again", async () => {
    plans = [];
    await open();
    sync = () => status({ products: "complete", prices: "running" }, "idle");
    await click("Sync Stripe data");
    expect(sent).toEqual(["POST /api/admin/stripe/sync"]);
    await settle(1_000);
    expect(rows().slice(0, 3)).toEqual(["products complete: 1 synced · 3m ago", "prices running: syncing…", "plans pending: pending"]);
    expect([syncButton().disabled, syncButton().textContent]).toEqual([true, "Syncing…"]);
    plans = PLANS;
    // The run's rows are done, but the server has not let go of it: not over yet.
    sync = () => status({ products: "complete", prices: "complete", plans: "complete" }, "idle", { inProgress: true });
    await settle(1_000);
    expect(syncButton().disabled).toBe(true);
    sync = () => status({ products: "complete", prices: "complete", plans: "complete" }, "idle", { durationMs: 1234 });
    await settle(1_000);
    const line = panel().getByText("Sync complete — 1 products, 2 prices, 3 plans synced in 1.2s");
    expect(line.parentElement!.className).toContain("text-green-400");
    expect([syncButton().disabled, syncButton().textContent]).toEqual([false, "Sync Stripe data"]);
    expect(screen.getByTestId("plans-count").textContent).toBe("2 products found");
    for (const [name, prices] of [["Legendary", ["$4.99/month", "$39.99/year"]], ["Hypium pack", ["$2.99 one-time"]]] as const) {
      const card = screen.getByText(name).parentElement!;
      for (const price of prices) expect(within(card).getByText(price)).toBeTruthy();
    }
  });

  it("that fails names the resource and the reason in red", async () => {
    await open();
    await click("Full sync");
    expect(sent).toEqual(["POST /api/admin/stripe/full-sync"]);
    sync = () => status({ plans: "error" }, "complete");
    await settle(1_000);
    expect(panel().getByText("Sync failed: Plans — Stripe said no").parentElement!.className).toContain("text-destructive");
    expect(syncButton().disabled).toBe(false);
  });

  it("while another is running follows that one", async () => {
    await open();
    answers["/api/admin/stripe/sync"] = () => Response.json({ alreadyRunning: true, message: "Sync already in progress." }, { status: 409 });
    sync = () => status({ products: "running" }, "idle");
    await click("Sync Stripe data");
    expect(panel().getByText("Sync already in progress.")).toBeTruthy();
    sync = DONE;
    await settle(1_000);
    expect(panel().getByText(/^Sync complete —/)).toBeTruthy();
  });
});

describe("Billing: live and test mode", () => {
  it("shows neither until it is known, then switches, on both badges", async () => {
    let land!: (r: Response) => void;
    answers["/api/admin/config"] = () => new Promise((r) => { land = r; });
    await open();
    expect(mode()).toMatch(/^Loading/);
    land(Response.json([{ key: "stripe_live_mode", value: "false" }]));
    await settle();
    expect([mode(), screen.getByTestId("plans-mode-badge").textContent]).toEqual(["TEST", "TEST"]);
    answers["/api/admin/config/stripe_live_mode"] = () => { // the account check reports the new mode from here on
      summary["verification"] = { ...(summary["verification"] as object), mode: "live" };
      return Response.json({ key: "stripe_live_mode", value: "true" });
    };
    await click("Switch to Live Mode");
    expect(sent).toEqual(["PATCH /api/admin/config/stripe_live_mode"]);
    expect([mode(), screen.getByTestId("plans-mode-badge").textContent]).toEqual(["LIVE", "LIVE"]);
    expect(screen.getByRole("button", { name: "Switch to Test Mode" })).toBeTruthy();
  });

  it("a refused switch never shows LIVE and gives the server's reason", async () => {
    await open();
    let land!: (r: Response) => void;
    answers["/api/admin/config/stripe_live_mode"] = () => new Promise((r) => { land = r; });
    // Read before anything else runs: a page that shows LIVE early is put right by its own account check a moment later.
    fireEvent.click(screen.getByRole("button", { name: "Switch to Live Mode" }));
    expect(mode(), "the moment it is pressed").toBe("TEST");
    await settle();
    expect(mode(), "while the server decides").toBe("TEST");
    land(Response.json({ error: "STRIPE ACCOUNT MISMATCH — acct_other" }, { status: 409 }));
    await settle();
    expect(mode()).toBe("TEST");
    expect(screen.getByText("STRIPE ACCOUNT MISMATCH — acct_other").className).toContain("text-destructive");
  });
});

describe("Billing: what is set up", () => {
  it("counts members, shows the account check, and ticks what is configured", async () => {
    await open();
    const card = (label: string) => screen.getByText(label).parentElement!.parentElement!.querySelector("p")!.textContent;
    expect([card("Active Subscribers"), card("Registered")]).toEqual(["4", "9"]);
    expect(screen.getByTestId("stripe-verification").textContent).toContain("Payments verified");
    const ticked = (label: string) => screen.getByText(label).previousElementSibling!.className.includes("text-green-400");
    expect(ticked("Stripe products configured in dashboard")).toBe(true);
    expect(ticked("The launch offers match in the account selling now (compared in Offers below)")).toBe(false);
  });

  it("on the fake Stripe says so, and offers no test event it would refuse", async () => {
    await open();
    expect(screen.getByTestId("stripe-fake-notice").textContent).toContain("no payment can be taken");
    expect(screen.queryByText("Send Test Webhook Event")).toBeNull();
    expect(screen.queryByText("STRIPE_SECRET_KEY_TEST")).toBeNull();
  });

  it("on the real Stripe lists each per-mode setting, ticked when set", async () => {
    summary["stripeDriver"] = "real";
    await open();
    expect(screen.queryByTestId("stripe-fake-notice")).toBeNull();
    expect(screen.getByText("Send Test Webhook Event")).toBeTruthy();
    const ticks = Object.fromEntries(["STRIPE_SECRET_KEY", "STRIPE_PUBLISHABLE_KEY", "STRIPE_WEBHOOK_SECRET"].flatMap((k) => ["TEST", "LIVE"].map((m) => {
      const label = screen.getAllByText(`${k}_${m}`).find((e) => e.tagName === "SPAN")!;
      return [`${k}_${m}`, label.previousElementSibling!.className.includes("text-green-400")];
    })));
    expect(ticks).toEqual({ STRIPE_SECRET_KEY_TEST: true, STRIPE_SECRET_KEY_LIVE: false, STRIPE_PUBLISHABLE_KEY_TEST: true, STRIPE_PUBLISHABLE_KEY_LIVE: false, STRIPE_WEBHOOK_SECRET_TEST: true, STRIPE_WEBHOOK_SECRET_LIVE: false });
  });
});
