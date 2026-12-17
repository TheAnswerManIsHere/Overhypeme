/**
 * @purpose The Check against Stripe panel (launch Phase 10, increment 4) names its mode, says "never run", "nothing wrong", "incomplete" and "Stripe could not be reached" as different things, lists each waiting item with why it was not fixed and what to do, shows a run's progress, and starts a run with Check now; increment 4b's Repair from Stripe button with its states, the brake's notice and the list of what a run repaired.
 * @subsystem payments
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StripeCheckPanel, type CheckView } from "./StripeCheckPanel";

afterEach(() => vi.unstubAllGlobals());

const RUN = {
  jobId: 1, startedAt: "2026-12-03T10:00:00Z", finishedAt: "2026-12-03T10:01:00Z", actor: "schedule", complete: true, incomplete: [],
  windowFrom: "2026-12-02T10:00:00Z", windowTo: "2026-12-03T09:45:00Z", examined: 14, findings: 0, newItems: 0, resolved: 0, open: 0, passedOverDeleted: 0,
};
const ITEM = {
  id: 7, objectId: "sub_123", kind: "access_kept", title: "Access kept that should have ended", action: "repair" as const,
  sentence: "Stripe says this membership no longer gives access (status canceled), but our record still does (status active).",
  explained: true, why: "It would remove access or credits, and the last check's removals reached 6 members, more than its limit of 5. None was applied.",
  todo: "Confirm in Stripe's dashboard that this member's access or credits should go, then press Repair from Stripe.",
  repairable: true, heldByBrake: true,
  member: { id: "u1", label: "Pat" }, firstSeenAt: "2026-12-03T10:01:00Z", lastVerifiedAt: "2026-12-03T10:01:00Z", notRechecked: false,
  links: [] as Array<{ label: string; href: string }>,
};
const view = (over: Partial<CheckView>): CheckView => ({ mode: "test", declared: true, lastRun: RUN, lastCompleteRunAt: RUN.finishedAt, running: null, overdue: false, items: [], repaired: [], ...over });

function stub(views: CheckView[], run: { status: number; body: unknown } = { status: 202, body: { started: true, jobId: 2 } }, repair: { status: number; body: unknown } = { status: 200, body: { outcome: "repaired" } }) {
  let call = 0;
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/admin/stripe/check") return { ok: true, status: 200, json: async () => views[Math.min(call++, views.length - 1)] } as Response;
    if (url === "/api/admin/stripe/check/run" && init?.method === "POST") return { ok: run.status < 400, status: run.status, json: async () => run.body } as Response;
    if (/^\/api\/admin\/stripe\/check\/items\/\d+\/repair$/.test(url) && init?.method === "POST") return { ok: repair.status < 400, status: repair.status, json: async () => repair.body } as Response;
    throw new Error(`unexpected ${url}`);
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

describe("StripeCheckPanel", () => {
  it("links each waiting item into Stripe's dashboard, opening in a new tab (Issue #1622)", async () => {
    const links = [
      { label: "Open this subscription in Stripe", href: "https://dashboard.stripe.com/test/subscriptions/sub_123" },
      { label: "Open this member's customer in Stripe", href: "https://dashboard.stripe.com/test/customers/cus_9" },
    ];
    stub([view({ items: [{ ...ITEM, links }] })]);
    render(<StripeCheckPanel />);
    for (const l of links) {
      const a = await screen.findByRole("link", { name: l.label });
      expect(a.getAttribute("href")).toBe(l.href);
      expect(a.getAttribute("target")).toBe("_blank");
      expect(a.getAttribute("rel")).toContain("noopener");
    }
  });

  it("names the mode and says nothing is wrong after a complete run with nothing open", async () => {
    stub([view({})]);
    render(<StripeCheckPanel />);
    expect(await screen.findByText(/Check against Stripe — test mode/)).toBeTruthy();
    expect((await screen.findByTestId("stripe-check-state")).textContent).toMatch(/Nothing wrong\. Last checked automatically/);
  });

  it("says the check has not run, rather than nothing wrong, when it never has", async () => {
    stub([view({ lastRun: null, lastCompleteRunAt: null })]);
    render(<StripeCheckPanel />);
    expect((await screen.findByTestId("stripe-check-state")).textContent).toMatch(/has not run yet/);
  });

  it("an incomplete run is incomplete, and an unreachable Stripe says so", async () => {
    stub([view({ lastRun: { ...RUN, complete: false, incomplete: ["the list of subscriptions could not be read to the end"] } })]);
    const { unmount } = render(<StripeCheckPanel />);
    expect((await screen.findByTestId("stripe-check-state")).textContent).toMatch(/incomplete and resolved nothing: the list of subscriptions/);
    unmount();
    stub([view({ lastRun: { ...RUN, complete: false, incomplete: ["Stripe could not be reached"] } })]);
    render(<StripeCheckPanel />);
    expect((await screen.findByTestId("stripe-check-state")).textContent).toMatch(/Stripe could not be reached/);
  });

  it("lists a waiting item with its member, sentence, why it was not fixed and what to do", async () => {
    stub([view({ items: [ITEM] })]);
    render(<StripeCheckPanel />);
    const row = await screen.findByTestId("stripe-check-item");
    expect(row.textContent).toContain("Access kept that should have ended");
    expect(row.textContent).toContain("Pat");
    expect(row.textContent).toContain("sub_123");
    expect(row.textContent).toContain(ITEM.sentence);
    expect(row.textContent).toContain(ITEM.why);
    expect(row.textContent).toContain(ITEM.todo);
    expect(screen.getByTestId("stripe-check-state").textContent).toMatch(/1 mismatch is waiting/);
  });

  it("Check now starts a run and the panel shows its progress until it ends", async () => {
    const fn = stub([
      view({}),
      view({ running: { jobId: 2, status: "processing", progress: { step: "reading", examined: 25, startedAt: RUN.startedAt } } }),
      view({}),
    ]);
    render(<StripeCheckPanel />);
    await screen.findByTestId("stripe-check-state");
    fireEvent.click(screen.getByTestId("stripe-check-run"));
    expect((await screen.findByTestId("stripe-check-running")).textContent).toMatch(/25 objects read/);
    expect(fn.mock.calls.some(([u, i]) => u === "/api/admin/stripe/check/run" && (i as RequestInit)?.method === "POST")).toBe(true);
    await waitFor(() => expect(screen.queryByTestId("stripe-check-running")).toBeNull(), { timeout: 5_000 });
  });

  it("tells the Payment history when a run it showed in progress has ended, and when a repair ran (Issue #1275)", async () => {
    stub([
      view({ items: [ITEM], running: { jobId: 2, status: "processing", progress: { step: "reading", examined: 3, startedAt: RUN.startedAt } } }),
      view({ items: [ITEM] }),
    ]);
    const onChanged = vi.fn();
    render(<StripeCheckPanel onChanged={onChanged} />);
    await screen.findByTestId("stripe-check-running");
    expect(onChanged).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByTestId("stripe-check-running")).toBeNull(), { timeout: 5_000 });
    // The callback runs in a passive effect after the commit that removed the line, so it is awaited, not read at once.
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    fireEvent.click(await screen.findByTestId("stripe-check-repair"));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(2));
  });

  it("a refused Check now says why", async () => {
    stub([view({})], { status: 429, body: { error: "A check finished moments ago. Another can start in 4 minute(s)." } });
    render(<StripeCheckPanel />);
    await screen.findByTestId("stripe-check-state");
    fireEvent.click(screen.getByTestId("stripe-check-run"));
    expect(await screen.findByText(/Another can start in 4 minute/)).toBeTruthy();
  });

  it("Repair from Stripe runs the one repair, says it was repaired, and re-reads the panel", async () => {
    const fn = stub([view({ items: [ITEM] }), view({})]);
    render(<StripeCheckPanel />);
    fireEvent.click(await screen.findByTestId("stripe-check-repair"));
    expect((await screen.findByTestId("stripe-check-state")).textContent).toMatch(/Nothing wrong/);
    expect(fn.mock.calls.some(([u, i]) => u === "/api/admin/stripe/check/items/7/repair" && (i as RequestInit)?.method === "POST")).toBe(true);
  });

  it("a refused or failed repair says so on its row and leaves it listed", async () => {
    stub([view({ items: [ITEM] })], undefined, { status: 200, body: { outcome: "failed", reason: "Stripe's answer could not be used: retrieval failed" } });
    render(<StripeCheckPanel />);
    fireEvent.click(await screen.findByTestId("stripe-check-repair"));
    expect((await screen.findByTestId("stripe-check-repair-result")).textContent).toMatch(/The repair failed: Stripe's answer could not be used.*Nothing was changed/);
    expect(screen.getByTestId("stripe-check-item")).toBeTruthy();
  });

  it("an item no repair applies to offers no button", async () => {
    stub([view({ items: [{ ...ITEM, kind: "two_billable_subscriptions", action: "another_action", repairable: false, heldByBrake: false }] })]);
    render(<StripeCheckPanel />);
    await screen.findByTestId("stripe-check-item");
    expect(screen.queryByTestId("stripe-check-repair")).toBeNull();
  });

  it("says when the brake held removals, and lists what the run repaired", async () => {
    stub([view({
      lastRun: { ...RUN, repaired: 2, brake: { limit: 5, members: 6, engaged: true, held: ["sub_123"] } },
      items: [ITEM],
      repaired: [{ objectId: "cs_1", kind: "payment_unrecorded", title: "Payment with no record here", sentence: "A Hypium pack purchase of 10 Hy was paid for on 2026-12-02, and we have no record of it.", removed: false, member: { id: "u2", label: "Sam" } }],
    })]);
    render(<StripeCheckPanel />);
    expect((await screen.findByTestId("stripe-check-brake")).textContent).toMatch(/6 members, more than\s+its limit of 5/);
    expect(screen.getByTestId("stripe-check-repaired").textContent).toMatch(/What the last check repaired \(2\).*Sam.*Hypium pack purchase of 10 Hy/);
    expect(screen.getByTestId("stripe-check-state").textContent).toMatch(/It repaired 2 from Stripe/);
  });
});
