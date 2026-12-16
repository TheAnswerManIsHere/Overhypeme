/**
 * The moderation workbench, "Gags and renders", and Approved Renders, driven in
 * a real browser (launch Phase 13, increment 2; plan
 * docs/plans/PLAN_PHASE13_ADMIN_CONSOLE.md): the gag ideas sit above the gags;
 * each gag has one render window, male by default, whose subject choice never
 * draws; the first "Save and draw" at the gags stage takes the unchanged gate
 * and only then draws; Approved Renders shows the approved examples, keeps the
 * Final hashtags section, and its tags still ship with the approval. The
 * review-wide render grid, its scenario checkboxes and the "How the AI read
 * this fact" panel stay gone.
 *
 * Approved Renders' face cut-out (Issue #1733; plan
 * PLAN_EXAMPLE_MASK_HARDENING.md): a gag whose hero render has no cut-out
 * locks Approve for production, and Save in the editor there unlocks it.
 *
 * The review and its gags are stubbed: what the server does with the approval
 * (the per-gag gate, the hashtags) is tested against the real database in the
 * api-server suites.
 */
import { expect, test, type Page, type Route } from "@playwright/test";
import { EMPTY_VISUAL_STRATEGY_OVERRIDE, type FactGagsView, type GagView, type RenderHistoryEntry, type RenderScenarioCard } from "@workspace/api-zod";
import { enrichmentWithConcept } from "./helpers/adminStubs";
import { boxOf } from "./helpers/box";

const REVIEW_ID = 9461;
const FACT_ID = 9462;
const TEXT = "Alex outlifts a forklift";
const DESKTOP = { width: 1440, height: 1100 };
const CREATED = "2026-11-15T12:00:00.000Z";

const tile = (key: RenderScenarioCard["key"], attemptId: number): RenderScenarioCard => ({
  key, label: key, purpose: "", referenceIdentityType: null, required: true, status: "done", stale: false,
  latestAttemptId: attemptId, imageUrl: null, message: null,
});
const example = (attemptId: number) => ({ attemptId, imageUrl: null });

/** A submission's gag: in the draft, with its male, female and pet renders picked. */
function gag(id: number, slot: number): GagView {
  return {
    id, slot, ordinal: slot, state: "new", availableToUsers: false, isDefault: false,
    approvedContent: null,
    approvedExamples: { male: null, female: null, pet: null },
    grandfathered: false, approvedAt: null,
    pendingContent: { ...EMPTY_VISUAL_STRATEGY_OVERRIDE, coreSceneOverride: `{NAME} outlifts a forklift, take ${slot}.` },
    pendingExamples: { male: example(id * 10 + 1), female: example(id * 10 + 2), pet: example(id * 10 + 3) },
    draftRemoved: false,
    prefilledUntouched: false,
    // Each picture's draft pick is its working render too (PLAN_RENDER_HISTORY.md D1).
    roles: {
      male: { live: null, approvedNext: example(id * 10 + 1), working: tile("i2i_male_default", id * 10 + 1) },
      female: { live: null, approvedNext: example(id * 10 + 2), working: tile("i2i_female_default", id * 10 + 2) },
      pet: { live: null, approvedNext: example(id * 10 + 3), working: tile("i2i_nonhuman_animal", id * 10 + 3) },
    },
  };
}

async function stubReview(page: Page, stage: "gags" | "test_renders" = "test_renders", draftReady: FactGagsView["draftReady"] = { ok: true, reason: null }, reading?: () => unknown): Promise<{ approvals: () => unknown[]; view: FactGagsView; state: { stage: string } }> {
  const approvals: unknown[] = [];
  // The stage the review reads at: a test moves it as the server would.
  const state = { stage: stage as string };
  const row = {
    id: REVIEW_ID, submittedText: TEXT, matchingFactId: null, matchingSimilarity: 0, status: "pending",
    workflowStage: stage, stagingFactId: FACT_ID,
    stagingFact: { id: FACT_ID, isActive: false, enrichmentStatus: "ok", visualConceptStatus: "ok" },
    reason: null, adminNote: null, createdAt: CREATED, reviewedAt: null, submitter: null, matchingFact: null,
    approvedFactId: null, hashtags: ["legend"], enrichment: null, enrichmentStatus: "ok",
    rendersRunning: false, renderReviewState: null,
  };
  const { visualPromptStrategyOverride: _gag, ...classification } = enrichmentWithConcept("{NAME} outlifts a forklift.");
  const view: FactGagsView = { factId: FACT_ID, isActive: false, review: { id: REVIEW_ID, stage }, gags: [gag(1, 1), gag(2, 2)], maxGags: 3, draftReady, filling: false, fillFailed: false };

  await page.route(/\/api\/admin\/reviews(\?.*)?$/, (route: Route) =>
    route.fulfill({ json: { reviews: [row], total: 1, page: 1, limit: 20 } }));
  await page.route(new RegExp(`/api/admin/reviews/${REVIEW_ID}(\\?.*)?$`), (route: Route) =>
    route.request().method() === "GET"
      ? route.fulfill({ json: { ...row, workflowStage: state.stage, stagingFact: { ...row.stagingFact, enrichment: classification }, visualConcepts: { status: "ok", candidates: [], current: true, generatedAt: CREATED }, ...(reading ? { reading: reading() } : {}) } })
      : route.continue());
  await page.route(new RegExp(`/api/admin/reviews/${REVIEW_ID}/approve-for-production$`), (route: Route) => {
    approvals.push(route.request().postDataJSON());
    return route.fulfill({ json: { success: true } });
  });
  await page.route(new RegExp(`/api/admin/facts/${FACT_ID}/gags$`), (route: Route) => route.fulfill({ json: view }));
  await page.route(new RegExp(`/api/admin/facts/${FACT_ID}/render-history/removed-gags$`), (route: Route) => route.fulfill({ json: { gags: [] } }));
  await page.route(new RegExp(`/api/admin/facts/${FACT_ID}/gags/\\d+/render-history`), (route: Route) =>
    route.fulfill({ json: { gagId: 1, entries: [], nextBefore: null } }));
  await page.route(new RegExp(`/api/admin/facts/${FACT_ID}(\\?.*)?$`), (route: Route) =>
    route.fulfill({ json: { id: FACT_ID, text: TEXT, isActive: false, enrichment: classification, enrichmentStatus: "ok" } }));
  return { approvals: () => approvals, view, state };
}

/** A render in a gag's history, as the server reads it (PLAN_RENDER_HISTORY.md D4). */
function historyEntry(attemptId: number, over: Partial<RenderHistoryEntry> = {}): RenderHistoryEntry {
  return {
    attemptId, kind: "male", createdAt: CREATED, drawnBy: { userId: "a1", name: "Raena Admin" }, roles: [], status: "done", error: null,
    imageUrl: null, gag: { ...EMPTY_VISUAL_STRATEGY_OVERRIDE, coreSceneOverride: "{NAME} outlifts a forklift, take 1." },
    reference: { identityType: "male", assetVersion: "v1" }, engine: { engineId: "gpt-image-2", fallback: null },
    prompt: { compiled: { scene: "outlifts a forklift" }, requests: [] },
    approval: "not_approved", cost: { state: "billed", usd: 0.04, unbilledRequests: 0, unknownRequests: 0 },
    ...over,
  };
}

test.describe("Admin · moderation · Gags and renders", () => {
  test.beforeEach(async ({ context, page }) => {
    const login = await context.request.post("/api/auth/dev-admin-login");
    expect(login.ok(), `dev-admin-login should be 200, got ${login.status()}`).toBe(true);
    await page.setViewportSize(DESKTOP);
  });

  test("each gag has one render window, male by default, below the gag ideas; Approved Renders shows the examples and the hashtags still ship", async ({ page }) => {
    const server = await stubReview(page);
    const draws: string[] = [];
    await page.route(new RegExp(`/api/admin/facts/${FACT_ID}/gags/\\d+/renders$`), (route: Route) => { draws.push(route.request().url()); return route.fulfill({ json: server.view }); });
    await page.goto("/admin/moderation");
    await page.getByText(`"${TEXT}"`, { exact: true }).first().click();

    await expect(page.getByTestId("workbench-phase")).toHaveText("Testing renders");
    const ideas = await boxOf(page.getByTestId("visual-concepts"), "the gag ideas");
    const panel = await boxOf(page.getByTestId("gags-panel"), "the visual gags");
    expect(ideas.y < panel.y, "the gag ideas sit above the visual gags").toBe(true);

    const cards = page.getByTestId("gag-card");
    await expect(cards).toHaveCount(2);
    const window1 = cards.first().getByTestId("gag-workbench-render");
    await expect(window1.getByTestId("gag-render"), "one render window per gag").toHaveCount(1);
    await expect(window1.getByTestId("gag-render-kind")).toHaveValue("male");
    await expect(window1.getByTestId("gag-render")).toHaveAttribute("data-kind", "male");
    await window1.getByTestId("gag-render-kind").selectOption("pet");
    await expect(window1.getByTestId("gag-render")).toHaveAttribute("data-kind", "pet");
    expect(draws, "switching the subject draws nothing").toHaveLength(0);
    await expect(cards.first().getByTestId("visual-concept-textarea"), "the editor is on the workbench").toBeVisible();

    await expect(page.getByText("How the AI read this fact"), "the AI-read panel is gone").toHaveCount(0);
    await expect(page.getByText("Run test renders"), "the scenario checkboxes are gone").toHaveCount(0);
    await expect(page.getByText(/Generic \(text-to-image\)/), "the generic render is gone").toHaveCount(0);

    // Reject is on every step (PLAN_FACT_LIFECYCLE_REBUILD.md item 13), with its reason picker.
    await expect(page.getByRole("button", { name: "Reject", exact: true })).toBeVisible();
    await expect(page.locator("option", { hasText: "Couldn't make it work visually" })).toHaveCount(1);

    await page.getByTestId("continue-approved-renders").click();
    const approved = page.getByTestId("approved-gag");
    await expect(approved).toHaveCount(2);
    await expect(approved.first().getByTestId("approved-example")).toHaveCount(3);
    await expect(approved.first()).toContainText("Hero render (male)");
    await expect(page.getByTestId("back-to-workbench")).toHaveText(/Back to Gags and renders/);

    // The Final hashtags editor has a section of its own, and what it holds ships.
    const tags = page.getByTestId("final-hashtags-section");
    await expect(tags).toBeVisible();
    await tags.getByRole("textbox").fill("forklift");
    await tags.getByRole("textbox").press("Enter");

    await page.getByTestId("approve-for-production").click();
    await expect.poll(() => server.approvals().length).toBe(1);
    expect((server.approvals()[0] as { hashtags: string[] }).hashtags).toContain("forklift");
  });

  test("the first draw at the gags stage takes the gate first, then draws only the chosen kind", async ({ page }) => {
    const server = await stubReview(page, "gags", { ok: false, reason: null });
    const order: string[] = [];
    await page.route(new RegExp(`/api/admin/reviews/${REVIEW_ID}/approve-visual-concept$`), (route: Route) => {
      order.push("gate");
      server.state.stage = "test_renders";
      return route.fulfill({ json: { success: true, workflowStage: "test_renders" } });
    });
    await page.route(new RegExp(`/api/admin/facts/${FACT_ID}/gags/\\d+/renders$`), (route: Route) => {
      order.push(`draw ${JSON.stringify((route.request().postDataJSON() as { kinds: string[] }).kinds)}`);
      return route.fulfill({ json: server.view });
    });
    await page.goto("/admin/moderation");
    await page.getByText(`"${TEXT}"`, { exact: true }).first().click();
    await expect(page.getByTestId("workbench-phase")).toHaveText("Writing gags");
    const card = page.getByTestId("gag-card").first();
    await card.getByTestId("gag-render-kind").selectOption("female");
    await card.getByTestId("gag-save-and-draw").click();
    await expect.poll(() => order).toEqual(["gate", 'draw ["female"]']);
    await expect(page.getByTestId("workbench-phase")).toHaveText("Testing renders");
  });

  test("Continue to Approved Renders waits while a gag has unsaved edits (PR #1545 round 1)", async ({ page }) => {
    await stubReview(page);
    await page.goto("/admin/moderation");
    await page.getByText(`"${TEXT}"`, { exact: true }).first().click();
    const go = page.getByTestId("continue-approved-renders");
    await expect(go).toBeEnabled();
    await page.getByTestId("gag-card").first().getByTestId("visual-concept-textarea").fill("{NAME} outlifts two forklifts.");
    await expect(go).toBeDisabled();
    await expect(page.getByTestId("workbench-unsaved")).toContainText("Gag 1");
    await page.getByTestId("gag-card").first().getByTestId("gag-undo").click();
    await expect(go).toBeEnabled();
  });

  test("tapping a step in the review's header opens that step; a step with no screen at this stage is not a button", async ({ page }) => {
    await stubReview(page);
    await page.goto("/admin/moderation");
    await page.getByText(`"${TEXT}"`, { exact: true }).first().click();
    await expect(page.getByTestId("workbench-phase")).toHaveText("Testing renders");

    await page.getByTestId("step-tab-render").click();
    await expect(page.getByTestId("approved-gag")).toHaveCount(2);
    await page.getByTestId("step-tab-triage").click();
    await expect(page.getByTestId("continue-approved-renders")).toHaveCount(0);
    await expect(page.getByTestId("continue-reading"), "Triage continues to Reading, the next step").toBeVisible();
    await page.getByTestId("step-tab-concept").click();
    await expect(page.getByTestId("workbench-phase")).toHaveText("Testing renders");

    // Reading stays reachable past its stage (Issue #1764); the current step is not a button.
    await expect(page.getByTestId("step-tab-reading")).toHaveRole("button");
    await expect(page.getByTestId("step-tab-concept")).toHaveAttribute("aria-current", "step");

    // Unsaved gag edits keep Approved Renders shut, as they do its Continue button.
    await page.getByTestId("gag-card").first().getByTestId("visual-concept-textarea").fill("{NAME} outlifts two forklifts.");
    await expect(page.getByTestId("step-tab-render")).not.toHaveRole("button");
  });

  // Issue #1304 (plan PLAN_RENDER_HISTORY.md D3 and D6): the approved render is
  // locked beside the working one, and each gag's history opens to its renders,
  // pages, and deletes an old one after a confirmation naming it.
  test("the approved render is locked beside the working render, and the gag's history opens and deletes an old render after a confirmation", async ({ page }) => {
    const { view } = await stubReview(page);
    const g1 = view.gags[0]!;
    // A newer male render (#15) is working; the approved one (#11) stays locked.
    const picture = `/api/admin/facts/${FACT_ID}/gags/1/renders/job15/image`;
    const withNewer: FactGagsView = { ...view, gags: [{ ...g1, roles: { ...g1.roles, male: { ...g1.roles.male, working: { ...tile("i2i_male_default", 15), imageUrl: picture } } } }, view.gags[1]!] };
    // A finished working render has a picture: Approve is offered only then.
    await page.route(new RegExp(`${picture}$`), (route: Route) => route.fulfill({ contentType: "image/png", body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64") }));
    await page.route(new RegExp(`/api/admin/facts/${FACT_ID}/gags$`), (route: Route) => route.fulfill({ json: withNewer }));
    const deletes: string[] = [];
    let deleted = false;
    await page.route(new RegExp(`/api/admin/facts/${FACT_ID}/gags/1/render-history`), (route: Route) => route.fulfill({ json: {
      gagId: 1,
      entries: [
        historyEntry(15, { roles: ["working"] }),
        historyEntry(11, { roles: ["approved_next"], approval: "approved" }),
        ...(deleted ? [] : [historyEntry(9, { status: "failed", error: "vendor failed", cost: { state: "never_sent" } })]),
      ],
      nextBefore: null,
    } }));
    await page.route(new RegExp(`/api/admin/facts/${FACT_ID}/gags/1/renders/\\d+/delete$`), (route: Route) => {
      deletes.push(route.request().url());
      deleted = true;
      return route.fulfill({ json: { deleted: true, fileStillBeingRemoved: false } });
    });

    await page.goto("/admin/moderation");
    await page.getByText(`"${TEXT}"`, { exact: true }).first().click();
    const card = page.getByTestId("gag-card").first();
    const male = card.locator('[data-testid="gag-render"][data-kind="male"]');
    const official = male.getByTestId("gag-render-official");
    await expect(official).toHaveCount(1);
    await expect(official).toContainText("Approved for publishing");
    await expect(official).toContainText("Locked");
    await expect(official.getByTestId("gag-redraw-render"), "no draw on the approved render").toHaveCount(0);
    await expect(male.getByTestId("gag-render-working").getByTestId("gag-approve-render")).toBeVisible();

    const history = card.getByTestId("gag-history");
    await expect(history.getByTestId("gag-history-entry"), "history is collapsed until opened").toHaveCount(0);
    await history.getByTestId("gag-history-toggle").click();
    await expect(history.getByTestId("gag-history-entry")).toHaveCount(3);
    const old = history.locator('[data-testid="gag-history-entry"][data-attempt-id="9"]');
    await expect(old).toContainText("Failed: vendor failed");
    await old.getByTestId("gag-history-entry-toggle").click();
    await expect(old.getByTestId("gag-history-record")).toContainText("outlifts a forklift, take 1.");
    // The approved render offers no delete; the old failed one does, after a confirmation.
    const approved = history.locator('[data-testid="gag-history-entry"][data-attempt-id="11"]');
    await approved.getByTestId("gag-history-entry-toggle").click();
    await expect(approved.getByTestId("gag-history-delete")).toHaveCount(0);
    let asked = "";
    page.once("dialog", (d) => { asked = d.message(); void d.accept(); });
    await old.getByTestId("gag-history-delete").click();
    await expect(history.getByTestId("gag-history-notice")).toHaveText("Deleted.");
    expect(asked).toMatch(/^Delete the male render drawn .+ for good\?/);
    expect(deletes).toHaveLength(1);
    expect(deletes[0]).toMatch(/\/gags\/1\/renders\/9\/delete$/);
    await expect(history.getByTestId("gag-history-entry")).toHaveCount(2);
    await page.screenshot({ path: "test-results/render-history.png", fullPage: true });
  });

  // The lock beside Approve names what is missing, in the gags' own names (Issue #1018, 1.3b build report).
  test("Approve for production is locked while a gag lacks approved renders, and says which", async ({ page }) => {
    await stubReview(page, "test_renders", { ok: false, reason: "Gag 2 needs male render approved." });
    await page.goto("/admin/moderation");
    await page.getByText(`"${TEXT}"`, { exact: true }).first().click();
    await page.getByTestId("continue-approved-renders").click();
    await expect(page.getByTestId("approve-for-production")).toBeDisabled();
    await expect(page.getByText("Approve is locked: Gag 2 needs male render approved.")).toBeVisible();
  });

  // The Gags step's explanatory hint and Advanced Options are gone (plan
  // PLAN_FACT_LIFECYCLE_REBUILD.md, items 9 and 23; Issue #1018, increment 1.3b).
  test("the workbench names its parts Gag ideas and Gag N, with no hint and no Advanced Options", async ({ page }) => {
    await stubReview(page, "gags");
    await page.goto("/admin/moderation");
    await page.getByText(`"${TEXT}"`, { exact: true }).first().click();

    await expect(page.getByTestId("visual-concepts").getByText("Gag ideas", { exact: true })).toBeVisible();
    await expect(page.getByTestId("gag-card").first()).toContainText("Gag 1");
    await expect(page.getByTestId("gags-step-hint")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Advanced Options/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Reject", exact: true }), "Reject is on the Gags step too").toBeVisible();
  });

  test("Approved Renders: a hero render without its face cut-out locks Approve, and Save there unlocks it (Issue #1733)", async ({ page }) => {
    const reason = "Gag 1 needs its face cut-out placed on the male render.";
    const server = await stubReview(page, "test_renders", { ok: false, reason });
    const hero = { attemptId: 11, imageUrl: "/api/admin/e2e-pictures/11.svg" };
    server.view.gags[0]!.pendingExamples.male = hero;
    server.view.gags[0]!.roles.male.approvedNext = hero;
    await page.route(/\/api\/admin\/e2e-pictures\/\d+\.svg$/, (route: Route) => route.fulfill({ status: 200, contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1200"><rect width="800" height="1200" fill="#3a6"/></svg>' }));
    const saves: unknown[] = [];
    await page.route(/\/api\/admin\/example-face-masks\/11$/, (route: Route) => {
      if (route.request().method() === "PUT") {
        saves.push(route.request().postDataJSON());
        server.view.draftReady = { ok: true, reason: null };
        return route.fulfill({ json: { faceMask: route.request().postDataJSON() } });
      }
      return route.fulfill({ json: { faceMask: null } });
    });

    await page.goto("/admin/moderation");
    await page.getByText(`"${TEXT}"`, { exact: true }).first().click();
    await page.getByTestId("continue-approved-renders").click();
    const approve = page.getByTestId("approve-for-production");
    await expect(approve).toBeDisabled();
    await expect(page.getByText(`Approve is locked: ${reason}`)).toBeVisible();

    const editor = page.getByTestId("face-mask-editor");
    await expect(editor).toHaveAttribute("data-attempt-id", "11");
    await expect(editor.getByTestId("face-mask-status")).toContainText("cannot go live until one is saved");
    await editor.getByTestId("face-mask-save").click();
    await expect.poll(() => saves.length, { message: "the placement is saved" }).toBe(1);
    await expect(approve, "Save reloads the readiness and unlocks Approve").toBeEnabled();
    await expect(page.getByText(/Approve is locked/)).toHaveCount(0);
  });
});

/**
 * Reading past its first pass (Issue #1764): reachable from the header and the
 * Back and Continue buttons at both later stages; it shows the approved note
 * and the AI's own draft; a re-run updates live, also after leaving Reading and
 * coming back; finishing adopts nothing; "Use this note" sends the shown text
 * with its reading and the approved note follows; the review never moves.
 */
test.describe("Admin · moderation · Reading past its first pass", () => {
  test.beforeEach(async ({ context, page }) => {
    const login = await context.request.post("/api/auth/dev-admin-login");
    expect(login.ok(), `dev-admin-login should be 200, got ${login.status()}`).toBe(true);
    await page.setViewportSize(DESKTOP);
  });

  const FIRST_DRAFT = "Normally people watch sharks; here the sharks hold a week for Alex.";
  const NEW_DRAFT = "The forklift is the one that feels outclassed.";
  const research = { references: [{ phrase: "forklift", meaning: "A warehouse lifting truck.", pictureImplication: "Alex beside a real forklift.", sources: [] }] };
  const run = (id: number, status: "ok" | "pending", draftNote: string | null) => ({
    id, status, research: status === "ok" ? research : null, draftNote, error: null, createdAt: CREATED, completedAt: status === "ok" ? CREATED : null,
  });

  /** A stateful reading: run 77 approved (edited); a retry starts run 78, which lands after two polls. */
  async function stubReading(page: Page, stage: "gags" | "test_renders", useStatus = 200) {
    const saves: Array<{ text: string; readingId?: number }> = [];
    let retries = 0;
    let polls = 0;
    let approved = { text: "The forklift loses, and knows it.", readingId: 77, approvedBy: "a1", approvedAt: CREATED };
    const reading = () => {
      if (retries === 0) return { latest: run(77, "ok", FIRST_DRAFT), approved, lastOk: run(77, "ok", FIRST_DRAFT) };
      const done = ++polls > 2;
      return {
        latest: done ? run(78, "ok", NEW_DRAFT) : run(78, "pending", null),
        approved,
        lastOk: done ? run(78, "ok", NEW_DRAFT) : run(77, "ok", FIRST_DRAFT),
      };
    };
    const server = await stubReview(page, stage, { ok: true, reason: null }, reading);
    await page.route(new RegExp(`/api/admin/reviews/${REVIEW_ID}/reading/retry$`), (route: Route) => {
      retries++;
      return route.fulfill({ status: 202, json: { success: true, readingId: 78 } });
    });
    await page.route(new RegExp(`/api/admin/reviews/${REVIEW_ID}/humor-note$`), (route: Route) => {
      const body = route.request().postDataJSON() as { text: string; readingId?: number };
      saves.push(body);
      if (useStatus !== 200) {
        return route.fulfill({ status: useStatus, json: { error: "A newer reading replaced the one on your screen. Check it, then use the note you want.", code: "READING_REPLACED" } });
      }
      approved = { ...approved, text: body.text, readingId: body.readingId ?? approved.readingId };
      return route.fulfill({ json: { humorNote: { text: body.text, readingId: body.readingId, approvedBy: "a1", approvedAt: CREATED }, ideasRewritten: true } });
    });
    return { ...server, saves: () => saves };
  }

  for (const stage of ["gags", "test_renders"] as const) {
    test(`at ${stage}: Reading is a step like the others, a re-run lands live, and Use this note adopts it`, async ({ page }) => {
      const server = await stubReading(page, stage);
      await page.goto("/admin/moderation");
      await page.getByText(`"${TEXT}"`, { exact: true }).first().click();
      await expect(page.getByTestId("workbench-phase")).toBeVisible();

      // The header opens Reading; it shows the approved note and the AI's own draft, and no first-pass Approve.
      await page.getByTestId("step-tab-reading").click();
      await expect(page.getByTestId("reading-approved-note")).toContainText("The forklift loses, and knows it.");
      await expect(page.getByTestId("reading-original-draft")).toContainText(FIRST_DRAFT);
      await expect(page.getByTestId("reading-research")).toContainText("A warehouse lifting truck.");
      await expect(page.getByTestId("approve-reading")).toHaveCount(0);

      // Back and Continue walk the steps in order.
      await page.getByTestId("continue-gags").click();
      await expect(page.getByTestId("workbench-phase")).toBeVisible();
      await page.getByTestId("back-to-reading").click();
      await expect(page.getByTestId("reading-revisit")).toBeVisible();
      await page.getByTestId("back-to-triage").click();
      await page.getByTestId("continue-reading").click();
      await expect(page.getByTestId("reading-revisit")).toBeVisible();

      // Run it again: the approved note stays, Continue stays available.
      await page.getByTestId("reading-run-again").click();
      await expect(page.getByTestId("reading-pending")).toBeVisible();
      await expect(page.getByTestId("reading-approved-note")).toBeVisible();
      await expect(page.getByTestId("continue-gags")).toBeEnabled();

      // Leave Reading and come back: the finished reading is there without a refresh, and nothing was adopted.
      await page.getByTestId("continue-gags").click();
      await page.getByTestId("step-tab-reading").click();
      await expect(page.getByTestId("reading-new-note")).toHaveValue(NEW_DRAFT, { timeout: 15_000 });
      await expect(page.getByTestId("reading-approved-note")).toContainText("The forklift loses, and knows it.");
      expect(server.saves(), "finishing a re-run adopts nothing").toEqual([]);

      await page.getByTestId("reading-new-note").fill("The forklift asks Alex for a spot.");
      await page.getByTestId("use-reading-note").click();
      await expect.poll(() => server.saves()).toEqual([{ text: "The forklift asks Alex for a spot.", readingId: 78 }]);
      await expect(page.getByTestId("reading-approved-note")).toContainText("The forklift asks Alex for a spot.");
      await expect(page.getByTestId("reading-new-draft"), "the adopted reading is the note's source now").toHaveCount(0);
      expect(server.state.stage, "the review never moved").toBe(stage);
      await expect(page.getByTestId("step-tab-reading")).toHaveAttribute("aria-current", "step");
    });
  }

  test("Use this note shows the server's refusal of a replaced reading", async ({ page }) => {
    const server = await stubReading(page, "test_renders", 409);
    await page.goto("/admin/moderation");
    await page.getByText(`"${TEXT}"`, { exact: true }).first().click();
    await page.getByTestId("step-tab-reading").click();
    await page.getByTestId("reading-run-again").click();
    await expect(page.getByTestId("reading-new-note")).toHaveValue(NEW_DRAFT, { timeout: 15_000 });
    await page.getByTestId("use-reading-note").click();
    await expect(page.getByTestId("reading-use-error")).toContainText("A newer reading replaced the one on your screen");
    await expect(page.getByTestId("reading-approved-note")).toContainText("The forklift loses, and knows it.");
    expect(server.saves()).toHaveLength(1);
  });
});
