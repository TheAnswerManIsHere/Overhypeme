/**
 * The Safety screen runs automated NCMEC filing (launch Phase 14, increment
 * 7b.2; plan docs/plans/PLAN_PHASE14_7B_NCMEC_API.md, Testing Plan, `scripted`):
 * each case's state is in words, its actions are offered only where they
 * apply, the switch panel says why real filing cannot be switched on yet, and
 * nothing on the page carries an evidence path or a credential. The screen's
 * API is stubbed with one case per state; the server side is the API suite's.
 */
import { expect, test, type Page } from "@playwright/test";

const now = new Date().toISOString();
const report = { incidentAt: now, matchSource: "arachnid", uploaderEmail: "u@test.local", uploaderDisplayName: "U", uploaderAccountId: "u1", ipAddress: "203.0.113.9", userAgent: "T", accountDeleted: false };
const automation = (over: Record<string, unknown>) => ({
  state: "in_flight", liveJob: null, liveJobMode: null, retrying: false, attempts: 0, lastError: null, lastErrorAt: null,
  heldReportId: null, manualHandlingSince: null, test: { reportId: null, submittedAt: null, startedAt: null, uncertain: false, lastSend: null }, ...over,
});
const kase = (id: number, over: Record<string, unknown> = {}, auto: Record<string, unknown> | null = {}) => ({
  id, createdAt: now, filingStatus: "needs_filing", filedAt: null, ncmecReportId: null, filedBy: null, onHold: false, holdReason: null,
  evidenceRetentionUntil: null, evidenceDeletedAt: null, evidenceDeletionFailed: false, files: [{ number: 1, label: "Picture on record", state: "held", deletedAt: null, goneInReport: null, addedAt: null, addedAfterFiling: false }], lastAlertedAt: null, report,
  automation: auto === null ? null : automation(auto), ...over,
});

const PAYLOAD = {
  cases: [
    kase(1, {}, { state: "failed", lastError: "4100 Validation failed", lastErrorAt: now }),
    kase(2, {}, { state: "in_flight", liveJob: "queued", liveJobMode: "production" }),
    kase(3, {}, { state: "in_flight", liveJob: "queued", liveJobMode: "production", retrying: true, lastError: "1000 Server error", lastErrorAt: now }),
    kase(4, {}, { state: "failed", heldReportId: "777001" }),
    kase(5, {}, { state: "manual_handling", manualHandlingSince: now }),
    kase(6, {}, { state: "submission_disabled", test: { reportId: "T-9", submittedAt: null, startedAt: now, uncertain: false, lastSend: { outcome: "failed", reason: "4100 Upload refused", at: now } } }),
    kase(7, { filingStatus: "filed", filedAt: now, ncmecReportId: "888001", filedBy: "automated", evidenceRetentionUntil: now }, { state: "filed" }),
  ],
  summary: { needsFiling: 6, casesLast90Days: 7, automationTrigger: 5, automationTriggerPassed: true, lastSuccessfulRunAt: now, lastRunAt: now, lastRunOk: true, safetyAlertAddress: "legal@overhype.me" },
  filing: {
    submissionEnabled: false, environment: "test", publishedApp: false, credentialsConfigured: true, reportingContactConfigured: false,
    testAcknowledged: null, inFlight: 0,
    productionBlockers: ["Real filing runs only in the published app; this process is not it.", "No complete test filing has been acknowledged here yet."],
  },
};

async function open(page: Page): Promise<string[]> {
  const posts: string[] = [];
  await page.route("**/api/admin/safety", (route) => route.fulfill({ json: PAYLOAD }));
  await page.route("**/api/admin/safety/**", async (route) => {
    posts.push(new URL(route.request().url()).pathname);
    await route.fulfill({ json: { saved: true } });
  });
  await page.goto("/admin/safety");
  await expect(page.getByTestId("safety-case-1")).toBeVisible();
  return posts;
}

const card = (page: Page, id: number) => page.getByTestId(`safety-case-${id}`);

test.describe("Admin · Safety · automated filing", () => {
  test.beforeEach(async ({ context }) => {
    const login = await context.request.post("/api/auth/dev-admin-login");
    expect(login.ok(), `dev-admin-login should be 200, got ${login.status()}`).toBe(true);
  });

  test("every case's state is in words", async ({ page }) => {
    await open(page);
    await expect(card(page, 1)).toContainText("Failed — 4100 Validation failed");
    await expect(card(page, 2)).toContainText("Queued for NCMEC");
    await expect(card(page, 3)).toContainText("Retrying — last error: 1000 Server error");
    await expect(card(page, 4)).toContainText("NCMEC may already hold report 777001");
    await expect(card(page, 5)).toContainText("In manual handling");
    await expect(card(page, 6)).toContainText("automatic filing is off; file it by hand");
    await expect(card(page, 7)).toContainText("NCMEC 888001 (filed automatically)");
  });

  test("a failed case offers retry and manual handling; a held one only settling it", async ({ page }) => {
    const posts = await open(page);
    const failed = card(page, 1);
    await expect(failed.getByRole("button", { name: "Retry" })).toBeVisible();
    await expect(failed.getByRole("button", { name: "Take into manual handling" })).toBeVisible();
    await failed.getByLabel("Why (a sentence)").first().fill("NCMEC's outage is over now");
    await failed.getByRole("button", { name: "Retry" }).click();
    await expect.poll(() => posts).toContain("/api/admin/safety/cases/1/retry");

    const held = card(page, 4);
    await expect(held.getByRole("button", { name: "Ask NCMEC" })).toBeVisible();
    await expect(held.getByRole("button", { name: "Retry" })).toHaveCount(0);
    await expect(held.getByText("Record the filing")).toHaveCount(0);
    await expect(held.getByRole("button", { name: "Take into manual handling" })).toHaveCount(0);
  });

  test("a queued case offers no action that would race it; one in manual handling offers resume", async ({ page }) => {
    await open(page);
    await expect(card(page, 2).getByRole("button", { name: "Take into manual handling" })).toHaveCount(0);
    await expect(card(page, 2).getByText("Record the filing")).toHaveCount(0);
    await card(page, 5).click();
    await expect(card(page, 5).getByRole("button", { name: "Resume automatic filing" })).toBeVisible();
  });

  test("the switch panel says why real filing cannot be switched on", async ({ page }) => {
    await open(page);
    const panel = page.getByTestId("safety-switch-panel");
    await expect(panel).toContainText("Off — NCMEC's test system");
    await expect(panel).toContainText("published app");
    await expect(panel).toContainText("No complete test filing has been acknowledged");
    await expect(panel.getByRole("button", { name: "Check real filing" })).toBeDisabled();
  });

  test("counts per state agree with the cards", async ({ page }) => {
    await open(page);
    const counts = page.getByTestId("safety-state-counts");
    await expect(counts).toContainText("Queued or being sent: 1");
    await expect(counts).toContainText("Retrying: 1");
    await expect(counts).toContainText("Failed: 1");
    await expect(counts).toContainText("Waiting on you: 2");
    await expect(counts).toContainText("Waiting for automatic filing: 1");
    await expect(counts).toContainText("Filed: 1");
  });

  test("a case can be marked not reportable, never one a job or a held report holds", async ({ page }) => {
    const posts = await open(page);
    await expect(card(page, 4).getByRole("button", { name: "Mark not reportable" })).toHaveCount(0);
    await expect(card(page, 2).getByRole("button", { name: "Mark not reportable" })).toHaveCount(0);
    page.on("dialog", (d) => void d.accept());
    const failed = card(page, 1);
    const form = failed.locator("div.rounded-md.border", { has: page.getByRole("button", { name: "Mark not reportable" }) });
    await form.getByLabel("Why (a sentence)").fill("a test upload from the dev account");
    await form.getByRole("button", { name: "Mark not reportable" }).click();
    await expect.poll(() => posts).toContain("/api/admin/safety/cases/1/not-reportable");
  });

  test("a reason too short to send says how much more it needs, instead of a silently dead button", async ({ page }) => {
    await open(page);
    const form = card(page, 1).locator("div.rounded-md.border", { has: page.getByRole("button", { name: "Mark not reportable" }) });
    const button = form.getByRole("button", { name: "Mark not reportable" });
    await expect(form.getByText("Write a reason of at least 10 characters to continue.")).toBeVisible();
    await form.getByLabel("Why (a sentence)").fill("Testing");
    await expect(button).toBeDisabled();
    await expect(form.getByText("3 more characters to continue.")).toBeVisible();
    await form.getByLabel("Why (a sentence)").fill("Testing only");
    await expect(button).toBeEnabled();
    await expect(form.getByText(/to continue\./)).toHaveCount(0);
  });

  test("work under way shows a turning spinner; settled states do not", async ({ page }) => {
    await open(page);
    await expect(page.getByTestId("safety-case-2-spinner")).toBeVisible();
    await expect(page.getByTestId("safety-case-3-spinner")).toBeVisible();
    for (const id of [1, 4, 5, 6, 7]) await expect(page.getByTestId(`safety-case-${id}-spinner`)).toHaveCount(0);
  });

  test("a failed test send says so, with its reason", async ({ page }) => {
    await open(page);
    await expect(card(page, 6)).toContainText(/Failed \(test report T-9\), .* — 4100 Upload refused/);
  });

  test("a queued case updates without a refresh, and reading stops once nothing is outstanding", async ({ page }) => {
    let reads = 0;
    await page.route("**/api/admin/safety", (route) => {
      reads += 1;
      const queued = reads <= 1;
      const cases = [kase(2, queued ? {} : { filingStatus: "filed", filedAt: now, ncmecReportId: "888002", filedBy: "automated" },
        queued ? { state: "in_flight", liveJob: "queued", liveJobMode: "production" } : { state: "filed" })];
      return route.fulfill({ json: { ...PAYLOAD, cases, filing: { ...PAYLOAD.filing, inFlight: 0 } } });
    });
    await page.goto("/admin/safety");
    await expect(card(page, 2)).toContainText("Queued for NCMEC");
    await expect(card(page, 2)).toContainText("NCMEC 888002 (filed automatically)", { timeout: 15_000 });
    const settled = reads;
    await page.waitForTimeout(6_000);
    expect(reads).toBe(settled);
  });

  test("nothing on the page carries an evidence path or a credential", async ({ page }) => {
    await open(page);
    const html = await page.content();
    expect(html).not.toMatch(/restricted\//);
    expect(html).not.toMatch(/NCMEC_ISPWS_PASSWORD|Authorization: Basic/i);
  });
});
