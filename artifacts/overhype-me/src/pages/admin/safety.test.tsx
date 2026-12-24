/**
 * The Safety screen's automated NCMEC filing (launch Phase 14, increment
 * 7b.2; plan docs/plans/PLAN_PHASE14_7B_NCMEC_API.md): each case's state is in
 * words, its actions are offered only where they apply, the switch panel says
 * why real filing cannot be switched on yet, and the page re-reads while a
 * filing is outstanding and stops when none is. The API is stubbed with one
 * case per state; the server's half is the API suite's (phase14.ncmecSubmission.test.ts).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

vi.mock("@/components/admin/AdminLayout", () => ({ AdminLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));

import AdminSafety from "./safety";

const now = new Date().toISOString();
const report = { incidentAt: now, matchSource: "arachnid", uploaderEmail: "u@test.local", uploaderDisplayName: "U", uploaderAccountId: "u1", ipAddress: "203.0.113.9", userAgent: "T", accountDeleted: false };
const automation = (over: Record<string, unknown>) => ({
  state: "in_flight", liveJob: null, liveJobMode: null, retrying: false, attempts: 0, lastError: null, lastErrorAt: null,
  heldReportId: null, manualHandlingSince: null, test: { reportId: null, submittedAt: null, startedAt: null, uncertain: false, lastSend: null }, ...over,
});
const kase = (id: number, over: Record<string, unknown>, auto: Record<string, unknown>) => ({
  id, createdAt: now, filingStatus: "needs_filing", filedAt: null, ncmecReportId: null, filedBy: null, onHold: false, holdReason: null,
  evidenceRetentionUntil: null, evidenceDeletedAt: null, evidenceDeletionFailed: false, files: [{ number: 1, label: "Picture on record", state: "held", deletedAt: null, goneInReport: null, addedAt: null, addedAfterFiling: false }], lastAlertedAt: null, report,
  automation: automation(auto), ...over,
});
const FILED = { filingStatus: "filed", filedAt: now, ncmecReportId: "888001", filedBy: "automated", evidenceRetentionUntil: now };
const QUEUED = { state: "in_flight", liveJob: "queued", liveJobMode: "production" };

const PAYLOAD = {
  cases: [
    kase(1, {}, { state: "failed", lastError: "4100 Validation failed", lastErrorAt: now }),
    kase(2, {}, QUEUED),
    kase(3, {}, { ...QUEUED, retrying: true, lastError: "1000 Server error", lastErrorAt: now }),
    kase(4, {}, { state: "failed", heldReportId: "777001" }),
    kase(5, {}, { state: "manual_handling", manualHandlingSince: now }),
    kase(6, {}, { state: "submission_disabled", test: { reportId: "T-9", submittedAt: null, startedAt: now, uncertain: false, lastSend: { outcome: "failed", reason: "4100 Upload refused", at: now } } }),
    kase(7, FILED, { state: "filed" }),
  ],
  summary: { needsFiling: 6, casesLast90Days: 7, automationTrigger: 5, automationTriggerPassed: true, lastSuccessfulRunAt: now, lastRunAt: now, lastRunOk: true, safetyAlertAddress: "legal@overhype.me" },
  filing: {
    submissionEnabled: false, environment: "test", publishedApp: false, credentialsConfigured: true, reportingContactConfigured: false,
    testAcknowledged: null, inFlight: 0,
    productionBlockers: ["Real filing runs only in the published app; this process is not it.", "No complete test filing has been acknowledged here yet."],
  },
};

let posts: { path: string; body: unknown }[];
let reads: number;
let serve: (read: number) => unknown;
beforeEach(() => {
  posts = []; reads = 0; serve = () => PAYLOAD;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") { posts.push({ path: url, body: JSON.parse(String(init.body)) }); return Response.json({ saved: true }); }
    reads += 1;
    return Response.json(serve(reads));
  }));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const card = (id: number) => within(screen.getByTestId(`safety-case-${id}`));
const text = (id: number) => screen.getByTestId(`safety-case-${id}`).textContent;
const button = (id: number, name: string) => card(id).queryByRole("button", { name });
/** The form an action's button is in, one bordered box per action. */
const form = (id: number, name: string) => within(button(id, name)!.closest("div.rounded-md") as HTMLElement);
async function open() {
  render(<AdminSafety />);
  await screen.findByTestId("safety-case-1");
}

describe("Admin Safety: automated filing", () => {
  it("says every case's state in words, spins only the ones under way, and counts them the same", async () => {
    await open();
    expect(text(1)).toContain("Failed — 4100 Validation failed");
    expect(text(2)).toContain("Queued for NCMEC");
    expect(text(3)).toContain("Retrying — last error: 1000 Server error");
    expect(text(4)).toContain("NCMEC may already hold report 777001");
    expect(text(5)).toContain("In manual handling — file it on NCMEC's form, then record it");
    expect(text(6)).toContain("automatic filing is off; file it by hand");
    expect(text(6)).toMatch(/Failed \(test report T-9\), .* — 4100 Upload refused/);
    expect(text(7)).toContain("NCMEC 888001 (filed automatically)");
    expect([1, 2, 3, 4, 5, 6, 7].filter((id) => screen.queryByTestId(`safety-case-${id}-spinner`))).toEqual([2, 3]);
    expect([...screen.getByTestId("safety-state-counts").children].map((c) => c.textContent)).toEqual([
      "Queued or being sent: 1", "Retrying: 1", "Failed: 1", "Waiting on you: 2", "Waiting for automatic filing: 1", "Filed: 1",
    ]);
  });

  it("offers each case only the actions that cannot race its job or duplicate a report NCMEC may hold", async () => {
    await open();
    const ACTIONS = ["Retry", "Take into manual handling", "Resume automatic filing", "Mark not reportable", "Ask NCMEC", "Continue"];
    const offered = (id: number) => ACTIONS.filter((a) => button(id, a));
    // "Continue" is the first step of recording a filing by hand.
    expect(offered(1), "failed").toEqual(["Retry", "Take into manual handling", "Mark not reportable", "Continue"]);
    expect(offered(2), "queued").toEqual([]);
    expect(offered(3), "retrying").toEqual([]);
    expect(offered(4), "a report NCMEC may hold").toEqual(["Ask NCMEC"]);
    expect(offered(5), "in manual handling").toEqual(["Resume automatic filing", "Mark not reportable", "Continue"]);
  });

  it("sends Retry with its reason, and says how much more a short reason needs", async () => {
    await open();
    const retry = form(1, "Retry");
    expect(retry.getByText("Write a reason of at least 10 characters to continue.")).toBeTruthy();
    fireEvent.change(retry.getByLabelText("Why (a sentence)"), { target: { value: "Testing" } });
    expect((button(1, "Retry") as HTMLButtonElement).disabled).toBe(true);
    expect(retry.getByText("3 more characters to continue.")).toBeTruthy();
    fireEvent.change(retry.getByLabelText("Why (a sentence)"), { target: { value: "The outage is over now" } });
    expect(retry.queryByText(/to continue\.$/)).toBeNull();
    fireEvent.click(button(1, "Retry")!);
    await waitFor(() => expect(posts).toEqual([{ path: "/api/admin/safety/cases/1/retry", body: { reason: "The outage is over now" } }]));
  });

  it("marks a case not reportable only after a yes", async () => {
    await open();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    fireEvent.change(form(1, "Mark not reportable").getByLabelText("Why (a sentence)"), { target: { value: "a test upload from the dev account" } });
    fireEvent.click(button(1, "Mark not reportable")!);
    expect(confirm).toHaveBeenCalledWith("Record case 1 as not reportable? It will not be sent to NCMEC.");
    expect(posts).toEqual([]);
    confirm.mockReturnValue(true);
    fireEvent.click(button(1, "Mark not reportable")!);
    await waitFor(() => expect(posts).toEqual([{ path: "/api/admin/safety/cases/1/not-reportable", body: { reason: "a test upload from the dev account" } }]));
  });

  it("says why real filing cannot be switched on, and asks before switching it on", async () => {
    await open();
    const panel = within(screen.getByTestId("safety-switch-panel"));
    expect(panel.getByText("Off — NCMEC's test system")).toBeTruthy();
    for (const b of PAYLOAD.filing.productionBlockers) expect(panel.getByText(b)).toBeTruthy();
    expect((panel.getByRole("button", { name: "Check real filing" }) as HTMLButtonElement).disabled).toBe(true);

    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    fireEvent.click(panel.getByLabelText("Automatic filing on"));
    fireEvent.change(panel.getByLabelText("Environment"), { target: { value: "production" } });
    const save = panel.getByRole("button", { name: "Switch on real filing" });
    fireEvent.change(within(save.closest("div.rounded-md") as HTMLElement).getByLabelText("Why (a sentence)"), { target: { value: "we are ready to file" } });
    fireEvent.click(save);
    expect(confirm.mock.calls[0]?.[0]).toContain("Switch on real filing with NCMEC? 1 case(s) will be sent now (case 6)");
    expect(posts).toEqual([]);
  });

  it("re-reads while a case is queued, and stops once nothing is outstanding", async () => {
    vi.useFakeTimers();
    const queuedThenFiled = (read: number) => ({ ...PAYLOAD, cases: [read <= 1 ? kase(2, {}, QUEUED) : kase(2, FILED, { state: "filed" })] });
    serve = queuedThenFiled;
    render(<AdminSafety />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(text(2)).toContain("Queued for NCMEC");
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(text(2)).toContain("NCMEC 888001 (filed automatically)");
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(reads).toBe(2);
  });
});
