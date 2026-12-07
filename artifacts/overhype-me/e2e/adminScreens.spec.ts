/**
 * Admin described screens (#631, Phase 2 increment 8, plan D1 and D8).
 *
 * Each test answers one UAT step's screen clause that used to be deferred to
 * "increment 8 (capture and read)", asserting the elements, text and layout
 * the step's Expect names, in a real browser signed in with the dev-admin
 * login. The step cites its test by name.
 *
 * Pages that need no fact (the admin shell, Email Queue) run against the real
 * dev server. A screen that needs a fact or a review in moderation reads it
 * from typed stubs (`helpers/adminStubs.ts`), because the dev stack's database
 * has neither and making one takes the AI pipeline. Saves are never stubbed:
 * the over-budget refusal a test reads comes from the real server's
 * prompt-budget gate.
 *
 * Run: `pnpm --filter @workspace/overhype-me run e2e:screens`, with the dev
 * stack up and the dev admin seeded (see `routeLoadSmoke.spec.ts`).
 */
import { expect, test, type Locator, type Page } from "@playwright/test";
import { adminFactRow, enrichmentWithConcept, stubAdminFacts, stubConceptReview } from "./helpers/adminStubs";
import { brandOrangeRgb } from "./helpers/brandTokens";

const DESKTOP = { width: 1280, height: 900 };

/** The sidebar's entries, in order (`components/admin/AdminLayout.tsx`, NAV_ITEMS). */
/** The menu in its groups' order (Review, People, Money, System, Reference; launch Phase 13, increment 1). */
const SIDEBAR = [
  "Dashboard", "Moderation", "Safety", "Reports", "Facts", "Users", "Invites", "Billing", "Costs", "Refunds & Disputes",
  "Operations", "Queue Health", "Email Queue", "Trace an image", "Eval", "AI Settings", "Features", "Configuration", "Help",
];
/** Each entry's text: its label, then the count it carries when it has one. */
const SIDEBAR_TEXT = SIDEBAR.map((label) => new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\d*$`));

/** 2,750 characters dense with {NAME}: fits the box (3,000), but past the 3,500-character pooled budget once names are filled in. */
const OVER_BUDGET_CONCEPT = "{NAME} leaps the canyon. ".repeat(110);

/** The server's refusal sentence for an over-budget Concept, N being the worst-case filled-in length. */
const BUDGET_SENTENCE =
  /^The Visual Concept expands to up to (\d+) characters once names\/pronouns are filled in; the maximum is 3500\. Shorten it or use fewer personalization tokens\.$/;

/** The colour Tailwind's `text-red-500` resolves to on this page, read through a probe element. */
async function red500(page: Page): Promise<string> {
  return page.evaluate(() => {
    const probe = document.createElement("span");
    probe.style.color = "var(--color-red-500)";
    document.body.appendChild(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  });
}

/** The Visual Concept card shows its required marker: a red `*` titled "Required" in its header line. */
async function expectRequiredMarker(page: Page, card: Locator): Promise<void> {
  const header = card.getByText(/visual concept — describe the picture/i);
  await expect(header).toBeVisible();
  const star = header.getByTitle("Required");
  await expect(star).toHaveText("*");
  await expect(star).toBeVisible();
  const red = await red500(page);
  const bodyText = await page.evaluate(() => getComputedStyle(document.body).color);
  expect(red, "the --color-red-500 token should resolve to its own colour, not the inherited text colour").not.toBe(bodyText);
  await expect(star).toHaveCSS("color", red);
  await expect(header).not.toHaveCSS("color", red);
}

/** Open a stubbed fact's sheet from the Facts list, on its Gags tab. */
async function openFactEnrichment(page: Page, id: number, text: string): Promise<Locator> {
  await page.goto("/admin/facts");
  await page.getByTestId(`fact-row-${id}`).click();
  const sheet = page.getByTestId("fact-sheet");
  await expect(sheet.getByTestId("sheet-wording")).toHaveText(text);
  await sheet.getByTestId("sheet-tab-gags").click();
  await expect(sheet.getByTestId("visual-concept-card")).toBeVisible();
  return sheet;
}

/** Open a stubbed review that is waiting at moderation Step 2. */
async function openConceptReview(page: Page, text: string): Promise<Locator> {
  await page.goto("/admin/moderation");
  await page.getByText(`"${text}"`, { exact: true }).first().click();
  const card = page.getByTestId("visual-concept-card");
  await expect(card).toBeVisible();
  return card;
}

test.describe("Admin described screens", () => {
  test.beforeEach(async ({ context, page }) => {
    const login = await context.request.post("/api/auth/dev-admin-login");
    expect(login.ok(), `dev-admin-login should be 200, got ${login.status()}`).toBe(true);
    await page.setViewportSize(DESKTOP);
  });

  // PR472 R6 — admin screens keep their sidebar, header and content.
  const PAGES: { path: string; title: string; nav: string; content: (page: Page) => Promise<void> }[] = [
    {
      path: "/admin",
      title: "Dashboard",
      nav: "Dashboard",
      content: async (page) => {
        // The operations home (launch Phase 13, increment 1): the strip, then its sections.
        await expect(page.getByTestId("dashboard-strip")).toBeVisible();
        for (const section of [/^Needs you/, /^Moderation pipeline/, /^Spending today/]) {
          await expect(page.getByRole("heading", { name: section })).toBeVisible();
        }
      },
    },
    {
      path: "/admin/facts",
      title: "Facts Management",
      nav: "Facts",
      content: async (page) => {
        for (const tab of ["Facts", "Utilities"]) {
          await expect(page.locator("main").getByRole("button", { name: tab, exact: true })).toBeVisible();
        }
        await expect(page.getByRole("textbox", { name: "Search facts" })).toBeVisible();
        const show = page.getByRole("combobox", { name: "Show facts" });
        await expect(show).toHaveValue("active");
        await expect(show.locator("option")).toHaveText(["Live", "Deactivated", "Both"]);
        // The override filters went with the override system (PLAN_FACT_LIFECYCLE_REBUILD.md, 2A).
        for (const toggle of ["Overridden", "Needs review"]) {
          await expect(page.getByRole("button", { name: toggle, exact: true })).toHaveCount(0);
        }
      },
    },
    {
      path: "/admin/users",
      title: "Users",
      nav: "Users",
      content: async (page) => {
        // The support desk (PLAN_ADMIN_USERS_SUPPORT.md): a search box and three tabs, no Add User.
        await expect(page.getByRole("textbox", { name: "Find a member" })).toBeVisible();
        for (const tab of ["Find a member", "Account deletions", "Administrators"]) {
          await expect(page.getByRole("tab", { name: new RegExp(`^${tab}`) })).toBeVisible();
        }
        await expect(page.getByRole("button", { name: /add user/i })).toHaveCount(0);
      },
    },
    {
      // Seed invites (launch Phase 13, increment 4): the send form, then every invite.
      path: "/admin/invites",
      title: "Invites",
      nav: "Invites",
      content: async (page) => {
        for (const section of [/^Send invites/, /^Every invite/]) {
          await expect(page.getByRole("heading", { name: section })).toBeVisible();
        }
        await expect(page.getByRole("textbox", { name: "Addresses to invite" })).toBeVisible();
      },
    },
    {
      path: "/admin/moderation",
      title: "Moderation",
      nav: "Moderation",
      content: async (page) => {
        for (const tab of ["Fact Reviews", "Comment Reviews"]) {
          await expect(page.getByRole("button", { name: tab, exact: true })).toBeVisible();
        }
        for (const status of ["Pending", "Approved", "Rejected", "All"]) {
          await expect(page.getByRole("button", { name: status, exact: true })).toBeVisible();
        }
      },
    },
    {
      path: "/admin/ai",
      title: "AI Settings",
      nav: "AI Settings",
      content: async (page) => {
        await expect(page.getByTestId("ai-settings-steps")).toBeVisible();
        await expect(page.getByText("Gag writer (visual gags and joke read)")).toBeVisible();
        await expect(page.getByRole("textbox")).toHaveCount(0);
      },
    },
    {
      path: "/admin/config",
      title: "Configuration",
      nav: "Configuration",
      content: async (page) => {
        await expect(page.getByText("The settings you may need to change quickly when something goes wrong.")).toBeVisible();
      },
    },
  ];
  for (const { path, title, nav, content } of PAGES) {
    test(`${title} (${path}) shows the admin sidebar, its header and its content`, async ({ page }) => {
      const orange = brandOrangeRgb();
      await page.goto(path);

      const sidebar = page.locator("aside").filter({ visible: true });
      await expect(sidebar.getByText("Admin", { exact: true })).toBeVisible();
      const entries = sidebar.getByRole("link");
      await expect(entries).toHaveText(SIDEBAR_TEXT);
      // The current page's entry is the one highlighted in the brand orange.
      await expect(sidebar.getByRole("link", { name: nav, exact: true }).locator("> div")).toHaveCSS("background-color", orange);
      await expect(sidebar.getByRole("link", { name: "Help", exact: true }).locator("> div")).not.toHaveCSS("background-color", orange);

      const header = page.locator("main header");
      await expect(header.getByRole("heading", { level: 1 })).toHaveText(title);
      await expect(header.getByLabel("Help for this screen")).toBeVisible();
      await expect(header.getByText("View Site", { exact: true })).toBeVisible();
      await expect(header.getByRole("button", { name: /sign out/i })).toBeVisible();

      await content(page);
      await expect(page.getByText("Access Denied")).toHaveCount(0);
      await expect(page.getByText("Something broke")).toHaveCount(0);
    });
  }

  // PR288 R1 — the Email Queue page, untouched by the queue health work.
  test("Email Queue shows its filters, its actions and its table", async ({ page }) => {
    await page.goto("/admin/email-queue");
    await expect(page.locator("main header").getByRole("heading", { level: 1 })).toHaveText("Email Queue");
    for (const filter of ["All", "Pending", "Sending", "Finished", "Abandoned"]) {
      await expect(page.getByRole("button", { name: filter, exact: true })).toBeVisible();
    }
    await expect(page.getByText(/^[\d,]+ records?$/)).toBeVisible();
    await expect(page.getByText(/^Auto-purge: (\d+d|off)$/)).toBeVisible();
    for (const action of [/clear pending/i, /clear finished/i, /clear abandoned/i, /refresh/i]) {
      await expect(page.getByRole("button", { name: action })).toBeVisible();
    }
    const columns = page.getByRole("columnheader");
    await expect(columns).toHaveText([/recipient/i, /subject/i, /kind/i, /status/i, /attempts/i, /last error/i, /next attempt/i, /created/i]);
    // Nothing of the Queue Health page appears here: "Queue Health" is only the sidebar entry.
    await expect(page.getByText("Queue Health", { exact: true }).filter({ visible: true })).toHaveCount(1);
    await expect(page.getByText("Something broke")).toHaveCount(0);
  });

  // PR234 step 1 — the gags step shows each gag with its required Visual Concept card.
  // Since launch Phase 13, increment 2 the step is "Gags and renders" and the
  // gag ideas sit above the gags (David, 2026-12-03).
  test("Gags and renders shows the gag ideas, then the gags, each Visual Concept card with a red * in its header", async ({ page }) => {
    await stubConceptReview(page, {
      id: 98001,
      submittedText: "{NAME} makes onions cry.",
      stagingFactId: 98002,
      enrichment: enrichmentWithConcept("{NAME} slices an onion and the onion weeps."),
    });
    const card = await openConceptReview(page, "{NAME} makes onions cry.");
    await expectRequiredMarker(page, card);

    // Before the gags: the submitted fact, the step's phase ("Writing gags")
    // and the gag ideas, in that order.
    const gags = page.getByTestId("gags-panel");
    const before = await gags.evaluate((el) => {
      const out: string[] = [];
      for (let s = el.previousElementSibling; s; s = s.previousElementSibling) out.unshift((s.textContent ?? "").trim());
      return out;
    });
    expect(before).toHaveLength(3);
    expect(before[0]).toMatch(/^submitted fact/i);
    expect(before[1]).toBe("Writing gags");
    // The gag ideas come before the gags; in the gag, the concept sits above its bubbles.
    const cardTop = (await card.boundingBox())!.y;
    const gag = page.getByTestId("gag-card").first();
    const bubbles = (await gag.getByText(/speech & thought bubbles/i).first().boundingBox())!.y;
    const ideas = (await page.getByTestId("visual-concepts").getByText(/^gag ideas$/i).boundingBox())!.y;
    expect(ideas).toBeLessThan(cardTop);
    expect(cardTop).toBeLessThan(bubbles);
  });

  // PR234 step 6 — the Facts page shows the same card, required the same way.
  test("the Facts page enrichment view shows the Visual Concept card with its required marker", async ({ page }) => {
    await stubAdminFacts(page, [{
      row: adminFactRow({ id: 97001, text: "{NAME} makes onions cry." }),
      enrichment: enrichmentWithConcept("{NAME} slices an onion and the onion weeps."),
    }]);
    const panel = await openFactEnrichment(page, 97001, "{NAME} makes onions cry.");
    await expectRequiredMarker(page, panel.getByTestId("visual-concept-card"));
  });

  // Plan PLAN_FACT_LIFECYCLE_REBUILD.md, items 18–19 (Issue #1018, increment
  // 3.1): a row carries its needs-attention reasons and opens the fact sheet,
  // the one editor: four tabs, the Overview's five groups, the old editor's
  // counters, prompt diagnostics and edit history gone.
  test("a Facts row shows its reasons and opens the fact sheet: five tabs, five groups, no old editor", async ({ page }) => {
    await stubAdminFacts(page, [{
      row: adminFactRow({ id: 97101, text: "{NAME} does not sleep. {Subj} {waits|wait}.", attention: ["example_missing", "taxonomy_missing"] }),
      enrichment: enrichmentWithConcept("{NAME} sits awake at dawn while the moon yawns."),
    }]);
    await page.goto("/admin/facts");
    const row = page.getByTestId("fact-row-97101");
    await expect(row.getByTestId("fact-row-97101-reason-example_missing")).toHaveText("Example missing");
    await expect(row.getByTestId("fact-row-97101-reason-taxonomy_missing")).toHaveText("Taxonomy missing");
    await expect(page.getByText("Approved facts only.", { exact: false })).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Show facts" }).locator("option")).toHaveText(["Live", "Deactivated", "Both"]);
    await row.click();

    const sheet = page.getByTestId("fact-sheet");
    await expect(sheet.getByRole("tab")).toHaveText(["Overview", "Reading and taxonomy", "Gags", "Renders", "History"]);
    for (const g of ["identity", "scoring", "usage", "pictures", "hashtags"]) {
      await expect(sheet.getByTestId(`sheet-group-${g}`), `group ${g}`).toBeVisible();
    }
    await expect(sheet.getByTestId("sheet-attention")).toContainText("Example missing");
    // The old editor is gone: no counter boxes, no prompt diagnostics, no edit history, no Save Changes.
    await expect(page.getByRole("spinbutton")).toHaveCount(0);
    for (const gone of ["Prompt Diagnostics", "Approved text edit history", "Save Changes"]) {
      await expect(page.getByRole("button", { name: gone, exact: true }), gone).toHaveCount(0);
    }
    await expect(page.getByText(/^edit fact #/i)).toHaveCount(0);
    await sheet.getByTestId("sheet-tab-reading").click();
    await expect(sheet.getByRole("textbox", { name: "Humor note" })).toBeVisible();
    await expect(sheet.getByTestId("fact-taxonomy-panel")).toBeVisible();
    await sheet.getByTestId("sheet-tab-renders").click();
    await expect(sheet.getByTestId("sheet-renders-note")).toBeVisible();
    await expect(page.getByText("Something broke")).toHaveCount(0);
  });

  // Plan 3D (Issue #1018, increment 3.3): the needs-attention counts filter the
  // list; the sheet steps through the filtered set; a bulk run states its cost
  // before it starts and is tracked once it has.
  test("the needs-attention strip filters, the sheet steps through the set, and a bulk run states its cost first", async ({ page }) => {
    await stubAdminFacts(page, [
      { row: adminFactRow({ id: 97151, text: "{NAME} outran the sunrise.", attention: ["example_stale"] }), enrichment: enrichmentWithConcept("{NAME} sprints past the dawn.") },
      { row: adminFactRow({ id: 97152, text: "{NAME} taught gravity to fall.", attention: ["example_stale", "taxonomy_missing"] }), enrichment: enrichmentWithConcept("{NAME} points; an apple drops.") },
      { row: adminFactRow({ id: 97153, text: "{NAME} needs nothing." }), enrichment: enrichmentWithConcept("{NAME} rests.") },
    ]);
    const batchId = "00000000-0000-4000-8000-000000003300";
    let accepted: number | null = null;
    await page.route(/\/api\/admin\/facts\/bulk\/estimate$/, (route) => route.fulfill({
      status: 200, contentType: "application/json",
      body: JSON.stringify({ action: "redraw_examples", selected: 2, eligible: 2, skipped: [], paidCalls: 2, worstCaseUsd: 0.4 }),
    }));
    await page.route(/\/api\/admin\/facts\/bulk$/, (route) => {
      if (route.request().method() === "GET") return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ runs: [] }) });
      accepted = (route.request().postDataJSON() as { acceptedUsd: number }).acceptedUsd;
      return route.fulfill({ status: 202, contentType: "application/json", body: JSON.stringify({ batchId, queued: 2, alreadyQueued: [] }) });
    });
    await page.route(new RegExp(`/api/admin/facts/bulk/${batchId}$`), (route) => route.fulfill({
      status: 200, contentType: "application/json",
      body: JSON.stringify({
        batchId, action: "redraw_examples", startedAt: new Date().toISOString(),
        facts: { queued: 0, running: 0, done: 2, failed: 0, skipped: 0 },
        items: [{ factId: 97151, state: "done", reason: null, error: null }, { factId: 97152, state: "done", reason: null, error: null }],
        pictures: { drawing: 0, done: 2, failed: 0 },
      }),
    }));

    await page.goto("/admin/facts");
    const strip = page.getByTestId("attention-strip");
    await expect(strip.getByTestId("attention-count-example_stale")).toContainText("2");
    await expect(strip.getByTestId("attention-count-taxonomy_missing")).toContainText("1");
    await strip.getByTestId("attention-count-example_stale").click();
    await expect(page.getByTestId("facts-total")).toHaveText("2");
    await expect(page.getByTestId("fact-row-97153")).toHaveCount(0);

    await page.getByTestId("fact-row-97151").click();
    const sheet = page.getByTestId("fact-sheet");
    await expect(sheet.getByTestId("sheet-step-position")).toHaveText("1 of 2");
    await expect(sheet.getByTestId("sheet-step-prev")).toBeDisabled();
    await sheet.getByTestId("sheet-tab-history").click();
    await sheet.getByTestId("sheet-step-next").click();
    await expect(page.getByTestId("fact-sheet")).toHaveAttribute("aria-label", "Fact #97152");
    await expect(page.getByTestId("sheet-step-position")).toHaveText("2 of 2");
    await expect(page.getByTestId("sheet-tab-history"), "the tab it was on").toHaveAttribute("aria-selected", "true");
    await page.getByRole("button", { name: "Close the fact sheet" }).click();

    await page.getByTestId("select-page").check();
    await expect(page.getByTestId("bulk-selected")).toHaveText("2 facts selected");
    await page.getByTestId("bulk-action-redraw_examples").click();
    await expect(page.getByTestId("bulk-cost")).toHaveText("2 facts: up to 2 paid AI calls, at most $0.40.");
    await expect(page.getByTestId("bulk-confirm")).toContainText("Nothing is approved or published");
    await page.getByTestId("bulk-start").click();
    expect(accepted, "the start carries the cost that was shown").toBe(0.4);
    const run = page.getByTestId("bulk-run-redraw_examples");
    await expect(run.getByTestId("bulk-run-done")).toHaveText("2");
    await expect(run.getByTestId("bulk-run-pictures")).toContainText("approve its new pictures");
    await expect(page.getByText("Something broke")).toHaveCount(0);
  });

  // Plan Phase 3 Definition of Done: "the sheet is usable at phone width".
  test("the fact sheet fills a phone's screen and its tabs and close button are reachable", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await stubAdminFacts(page, [{
      row: adminFactRow({ id: 97102, text: "{NAME} counted to infinity. Twice." }),
      enrichment: enrichmentWithConcept("{NAME} writes the last number on a chalkboard."),
    }]);
    await page.goto("/admin/facts");
    await page.getByTestId("fact-row-97102").click();
    const sheet = page.getByTestId("fact-sheet");
    const box = await sheet.boundingBox();
    expect(box, "the sheet is on screen").not.toBeNull();
    expect(Math.round(box!.width), "full width").toBe(390);
    expect(Math.round(box!.height), "full height").toBe(844);
    const scrollWidth = await sheet.evaluate((el) => el.scrollWidth);
    expect(scrollWidth, "nothing in the sheet runs off the side").toBeLessThanOrEqual(390);
    for (const t of ["reading", "gags", "renders", "history", "overview"]) {
      await sheet.getByTestId(`sheet-tab-${t}`).click();
      await expect(sheet.getByTestId(`sheet-panel-${t}`)).toBeVisible();
    }
    await sheet.getByRole("button", { name: "Close the fact sheet" }).click();
    await expect(sheet).toHaveCount(0);
  });

  // Issue #1283: on a tablet the sheet is pinned near the top, so a short tab
  // (History with nothing recorded) never moves the title or the tab row.
  test("on a tablet the fact sheet stays pinned near the top: switching to a short tab never moves the tabs", async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 1366 });
    await stubAdminFacts(page, [{
      row: adminFactRow({ id: 97104, text: "{NAME} taught the tide to wait." }),
      enrichment: enrichmentWithConcept("{NAME} holds up a hand at the shoreline."),
    }]);
    await page.goto("/admin/facts");
    await page.getByTestId("fact-row-97104").click();
    const sheet = page.getByTestId("fact-sheet");
    const tabRow = sheet.getByRole("tablist");
    await expect(sheet.getByTestId("sheet-panel-overview")).toBeVisible();
    const sheetTop = (await sheet.boundingBox())!.y;
    const tabsTop = (await tabRow.boundingBox())!.y;
    expect(sheetTop, "the sheet sits near the top, not centred").toBeLessThan(1366 * 0.1);
    for (const t of ["history", "reading", "renders", "gags", "overview"]) {
      await sheet.getByTestId(`sheet-tab-${t}`).click();
      await expect(sheet.getByTestId(`sheet-panel-${t}`)).toBeVisible();
      expect((await sheet.boundingBox())!.y, `sheet top on ${t}`).toBe(sheetTop);
      expect((await tabRow.boundingBox())!.y, `tab row on ${t}`).toBe(tabsTop);
    }
  });

  // PR #1217 round 1 (Codex 4684437665): a fact at the 2,000-character limit
  // keeps the tabs, the panel and Deactivate on a phone's screen; its wording
  // scrolls in its own box.
  test("a 2,000-character fact keeps the sheet's tabs, panel and Deactivate on a phone's screen", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const LONG = `{NAME} ${"outlasted every clock in the building, then the building. ".repeat(40)}`.slice(0, 2000);
    await stubAdminFacts(page, [{
      row: adminFactRow({ id: 97103, text: LONG }),
      enrichment: enrichmentWithConcept("{NAME} stands beside a pile of stopped clocks."),
    }]);
    await page.goto("/admin/facts");
    await page.getByTestId("fact-row-97103").click();
    const sheet = page.getByTestId("fact-sheet");
    const wording = sheet.getByTestId("sheet-wording");
    await expect(wording).toHaveText(LONG);
    for (const t of ["overview", "reading", "gags", "renders", "history"]) {
      await expect(sheet.getByTestId(`sheet-tab-${t}`), `tab ${t} is on screen`).toBeInViewport({ ratio: 1 });
    }
    await expect(sheet.getByTestId("deactivate-fact-button"), "Deactivate is on screen").toBeInViewport({ ratio: 1 });
    const panel = await sheet.getByTestId("sheet-panel-overview").boundingBox();
    expect(panel!.height, "the panel keeps a workable height").toBeGreaterThan(300);
    // The whole wording is readable: its box scrolls.
    const scroll = await wording.evaluate((el) => ({ sh: el.scrollHeight, ch: el.clientHeight }));
    expect(scroll.sh, "the wording scrolls inside its box").toBeGreaterThan(scroll.ch);
  });

  // PR687 step 4 (mechanical half) — the moderation page shows the server's refusal and saves nothing.
  test("an over-budget Visual Concept saved on the moderation page shows the budget sentence and is refused", async ({ page }) => {
    await stubConceptReview(page, {
      id: 98101,
      submittedText: "{NAME} leaps canyons.",
      stagingFactId: 98102,
      enrichment: enrichmentWithConcept("{NAME} leaps a canyon in one stride."),
    });
    const card = await openConceptReview(page, "{NAME} leaps canyons.");
    await card.getByTestId("visual-concept-textarea").fill(OVER_BUDGET_CONCEPT);
    await expect(card.getByText(`${OVER_BUDGET_CONCEPT.length}/3000`)).toBeVisible();

    // The gag save (PUT /api/admin/facts/:id/gags/:gagId) reaches the real server.
    const saved = page.waitForResponse((r) => r.request().method() === "PUT" && /\/api\/admin\/facts\/98102\/gags\/\d+$/.test(r.url()));
    await page.getByTestId("gag-save").click();
    const response = await saved;
    expect(response.status(), "the real server refuses the save").toBe(400);
    expect(((await response.json()) as { code?: string }).code).toBe("CONTENT_OVER_BUDGET");

    const message = page.getByTestId("gag-error");
    await expect(message).toHaveText(BUDGET_SENTENCE);
    await expect(page.getByText("CONTENT_OVER_BUDGET")).toHaveCount(0);
    // The refused edit stays in the box so it can be shortened.
    await expect(card.getByTestId("visual-concept-textarea")).toHaveValue(OVER_BUDGET_CONCEPT);
  });

  // Plan PLAN_FACT_LIFECYCLE_REBUILD.md, 1F and 3B (increment 3.2a): a live
  // fact's gags are edited on the fact sheet as a draft members never see.
  // Plan PLAN_FACT_SHEET_GAG_IDEAS.md: its Gags tab offers the gag ideas
  // panel. The save refusal's wording and wrapping are the moderation test's
  // above.
  test("the fact sheet edits a live fact's gags as a draft, with the gag ideas panel", async ({ page }) => {
    await stubAdminFacts(page, [{
      row: adminFactRow({ id: 97201, text: "{NAME} leaps canyons." }),
      enrichment: enrichmentWithConcept("{NAME} leaps a canyon in one stride."),
    }]);
    const panel = await openFactEnrichment(page, 97201, "{NAME} leaps canyons.");
    await expect(panel.getByTestId("sheet-gags-note")).toContainText("Members keep seeing the published gags");
    const gag = panel.getByTestId("gag-card").first();
    await expect(gag).toBeVisible();
    await expect(gag.getByTestId("visual-concept-textarea")).toBeEnabled();
    await expect(gag.getByTestId("gag-save")).toBeVisible();
    const ideas = panel.getByTestId("sheet-gag-ideas");
    await expect(ideas).toBeVisible();
    await expect(ideas.getByTestId("visual-concepts-generate")).toBeEnabled();
  });

  // Plan 3B (increment 3.2a): a fact with unpublished changes says so on its
  // row and in the sheet, which offers Publish changes and Discard changes.
  test("unpublished changes show on the row and the sheet, with Publish and Discard", async ({ page }) => {
    await stubAdminFacts(page, [{
      row: adminFactRow({ id: 97202, text: "{NAME} taught gravity to sit.", hasUnpublishedChanges: true }),
      enrichment: enrichmentWithConcept("{NAME} points at an apple hovering mid-air."),
    }]);
    await page.goto("/admin/facts");
    const row = page.getByTestId("fact-row-97202");
    await expect(row.getByTestId("fact-row-97202-unpublished")).toHaveText("Unpublished changes");
    await row.click();
    const sheet = page.getByTestId("fact-sheet");
    await expect(sheet.getByTestId("sheet-unpublished")).toBeVisible();
    await expect(sheet.getByTestId("publish-changes-button")).toBeVisible();
    await expect(sheet.getByTestId("discard-changes-button")).toBeVisible();
    await expect(sheet.getByTestId("deactivate-fact-button")).toBeVisible();
  });

  // Launch Phase 4, removal 7: the orphaned comments page file is deleted;
  // its old address still lands on the live screen. (/admin/ai redirected to
  // config until 2026-11-14; it is now the read-only AI settings page.)
  test("the retired comments address redirects to moderation", async ({ page }) => {
    await page.goto("/admin/comments");
    await expect(page).toHaveURL(/\/admin\/moderation$/);
  });
});
