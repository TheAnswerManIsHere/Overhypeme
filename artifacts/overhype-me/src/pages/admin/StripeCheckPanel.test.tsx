/**
 * @purpose The Check against Stripe panel (launch Phase 10, increment 4) names its mode, says "never run", "nothing wrong", "incomplete" and "Stripe could not be reached" as different things, lists each waiting item with why it was not fixed and what to do, shows a run's progress, and starts a run with Check now.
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
  explained: true, why: "Automatic repair is not switched on yet.", todo: "A missed Stripe event explains it: replay that event under Missed Stripe events, and the next check will confirm.",
  member: { id: "u1", label: "Pat" }, firstSeenAt: "2026-12-03T10:01:00Z", lastVerifiedAt: "2026-12-03T10:01:00Z", notRechecked: false,
};
const view = (over: Partial<CheckView>): CheckView => ({ mode: "test", declared: true, lastRun: RUN, lastCompleteRunAt: RUN.finishedAt, running: null, overdue: false, items: [], ...over });

function stub(views: CheckView[], run: { status: number; body: unknown } = { status: 202, body: { started: true, jobId: 2 } }) {
  let call = 0;
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === "/api/admin/stripe/check") return { ok: true, status: 200, json: async () => views[Math.min(call++, views.length - 1)] } as Response;
    if (url === "/api/admin/stripe/check/run" && init?.method === "POST") return { ok: run.status < 400, status: run.status, json: async () => run.body } as Response;
    throw new Error(`unexpected ${url}`);
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

describe("StripeCheckPanel", () => {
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

  it("a refused Check now says why", async () => {
    stub([view({})], { status: 429, body: { error: "A check finished moments ago. Another can start in 4 minute(s)." } });
    render(<StripeCheckPanel />);
    await screen.findByTestId("stripe-check-state");
    fireEvent.click(screen.getByTestId("stripe-check-run"));
    expect(await screen.findByText(/Another can start in 4 minute/)).toBeTruthy();
  });
});
