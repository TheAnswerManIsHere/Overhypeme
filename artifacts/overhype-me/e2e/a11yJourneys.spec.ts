/**
 * Keyboard journeys (Issue #1596, plan PLAN_ACCESSIBILITY.md, increment 2a): the forms and flows
 * where something of ours decides what happens to a keyboard user after a key is pressed — where
 * focus goes when a form is replaced by its result, a step changes or a window closes, and what
 * Escape does — completed with the keyboard alone.
 *
 * What every other screen needs is held once for all of them: each control is reached by Tab on
 * every page (`a11yGuard.spec.ts`), and a click's action also answers Enter and Space, and each tab
 * list and radio group the arrow keys (`src/__tests__/keyboardHandlers.guard.test.ts`). What each
 * journey was seen to catch is in docs/tests/BROWSER_TEST_PROOF.md.
 *
 * A journey never clicks. It reaches each control with Tab or Shift+Tab (`a11y/journey.ts`
 * fails if focus falls to the page body on the way), uses the keys the WAI-ARIA Authoring
 * Practices give each control — typing, Space on a checkbox, arrows in a radio group or a
 * select, Enter to submit — and after each submit, step or window closing checks that focus
 * is still on something on screen. A control only the pointer can operate cannot be reached
 * this way, so it fails the journey: the negative case.
 *
 * Run: `pnpm --filter @workspace/overhype-me
 * run e2e:surfaces`, with the dev stack up and the E2E accounts seeded (it moved
 * from e2e:smoke in CI Phase 2a, Issue #1971, to even out the shards).
 */
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { expectFocusIn, expectFocusKept, startOfPage, tabTo } from "./a11y/journey";
import { passingTurnstile } from "./helpers/turnstile";
import { INVENTORY } from "./a11y/inventory";
import { openEntry, signedIn } from "./a11y/open";
import { factDetail, stubPublicFacts } from "./helpers/apiStubs";
import { stubEvaluations } from "./helpers/evalStubs";
import { seedIdentity } from "./helpers/identity";
import { FREE_ACCOUNT, TEST_ACCOUNT_PASSWORD, csrfToken, signInThroughForm } from "./helpers/testAccounts";

const DESKTOP = { width: 1280, height: 900 };

async function visitor(page: Page): Promise<void> {
  await page.setViewportSize(DESKTOP);
  await seedIdentity(page);
}

test.describe("keyboard journeys: signed-out forms", () => {
  test("contact support: email, a category from the list, a message, the challenge, send", async ({ page }) => {
    await visitor(page);
    await passingTurnstile(page);
    let sent: Record<string, unknown> | null = null;
    await page.route("**/api/support/contact", async (route) => { sent = route.request().postDataJSON(); await route.fulfill({ json: { acknowledged: true } }); });
    await page.goto("/support");
    await expect(page.getByRole("heading", { level: 1, name: /contact support/i })).toBeVisible();
    await startOfPage(page);

    await tabTo(page, page.locator("#support-email"));
    await page.keyboard.type("keyboard@example.test");
    await page.keyboard.press("Tab");
    await expect(page.locator("#support-category")).toBeFocused();
    // A closed select takes the arrow keys.
    await page.keyboard.press("ArrowDown");
    await expect(page.locator("#support-category")).not.toHaveValue("");
    await page.keyboard.press("Tab");
    await expect(page.locator("#support-message")).toBeFocused();
    await page.keyboard.type("I only use a keyboard and want to tell you about it.");
    await tabTo(page, page.getByRole("button", { name: /send message/i }));
    await page.keyboard.press("Enter");

    await expect(page.getByTestId("support-sent")).toBeVisible();
    expect(sent).toMatchObject({ email: "keyboard@example.test", captchaToken: "e2e-token" });
    await expectFocusKept(page, "sending");
  });

  test("forgot password: email, then Enter", async ({ page }) => {
    await visitor(page);
    await page.route("**/api/auth/forgot-password", (route) => route.fulfill({ json: { ok: true } }));
    await page.goto("/forgot-password");
    await expect(page.getByRole("heading", { level: 1, name: /forgot password/i })).toBeVisible();
    await startOfPage(page);
    await tabTo(page, page.getByPlaceholder("your@email.com"));
    await page.keyboard.type("keyboard@example.test");
    await page.keyboard.press("Enter");
    await expect(page.getByText(/check your inbox/i)).toBeVisible();
    await expectFocusKept(page, "asking for the link");
  });

  test("report: the link, a reason chosen with the arrow keys, the challenge, send", async ({ page }) => {
    await visitor(page);
    await passingTurnstile(page);
    let sent: Record<string, unknown> | null = null;
    // Signed out, every reason is a legal one, which goes to its own address.
    await page.route(/\/api\/reports\/legal$/, async (route) => { sent = route.request().postDataJSON(); await route.fulfill({ json: { reference: "R-KEYBOARD" } }); });
    await page.goto("/report");
    await expect(page.getByRole("heading", { level: 1, name: /report something/i })).toBeVisible();
    await startOfPage(page);
    await tabTo(page, page.getByPlaceholder(/overhype\.me\/m\//));
    await page.keyboard.type(`${new URL(page.url()).origin}/m/a11y-meme`);
    // The reasons are one radio group: Tab enters it, Space chooses, the arrows move the choice.
    const radios = page.getByRole("radio");
    await tabTo(page, radios.first());
    await page.keyboard.press("Space");
    await expect(radios.first()).toBeChecked();
    await page.keyboard.press("ArrowDown");
    await expect(radios.nth(1)).toBeChecked();
    await expect(radios.nth(1)).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(radios.first()).toBeChecked();
    const chosen = await radios.first().getAttribute("value");
    await tabTo(page, page.getByTestId("report-submit"));
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("report-done")).toBeVisible();
    expect(sent).toMatchObject({ kind: "meme", category: chosen });
    await expectFocusKept(page, "sending the report");
  });

  test("sign in: email, password, Enter", async ({ page }) => {
    await visitor(page);
    await page.goto("/login");
    await expect(page.getByRole("heading", { level: 1, name: /sign in/i })).toBeVisible();
    await startOfPage(page);
    await tabTo(page, page.getByPlaceholder("your@email.com"));
    await page.keyboard.type(FREE_ACCOUNT.email);
    await tabTo(page, page.getByPlaceholder("Enter your password"));
    await page.keyboard.type(TEST_ACCOUNT_PASSWORD);
    await page.keyboard.press("Enter");
    await page.waitForURL((u) => u.pathname !== "/login", { timeout: 20_000 });
    // Signing in loads a fresh page, which starts at its top like any page load: the first Tab is the skip link.
    await page.waitForLoadState("load");
    await expect(page.getByTestId("skip-link")).toBeAttached();
    await page.keyboard.press("Tab");
    await expect(page.getByTestId("skip-link")).toBeFocused();
  });

});

test.describe("keyboard journeys: first visit and the meme builder", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("the name sheet on a first visit: type a name, choose pronouns, save, and focus stays on the page", async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await stubPublicFacts(page, { facts: [factDetail({ id: 801, text: "{NAME} counted to infinity. Twice." })] });
    // Home's first visit is the welcome screen (Issue #1731); the sheet asks on an ordinary page.
    await page.goto("/search");
    const sheet = page.getByTestId("identity-sheet").filter({ visible: true });
    await expect(sheet).toBeVisible();
    await expectFocusIn(sheet, "the sheet opening");
    await tabTo(page, sheet.getByTestId("identity-name-input"));
    await page.keyboard.type("Zorblax");
    await tabTo(page, sheet.getByRole("button", { name: "they/them" }));
    await page.keyboard.press("Space");
    await tabTo(page, sheet.getByTestId("identity-save"));
    await page.keyboard.press("Enter");
    await expect(sheet).toBeHidden();
    await expectFocusKept(page, "the sheet closing");
  });

  test("the meme builder: ratio and font by the arrow keys, the caption sliders by the keys, Escape leaves", async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    // A builder is for members: signed out, it opens Create account (Issue #1731, version 3).
    await signInThroughForm(page, FREE_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
    await seedIdentity(page, "David Franklin", "he/him");
    await stubPublicFacts(page, { facts: [factDetail({ id: 802, text: "{NAME} out-ran the weekend." })] });
    await page.goto("/facts/802");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.goto("/facts/802/meme");
    const builder = page.getByRole("dialog", { name: "Meme builder" });
    await expect(builder).toBeVisible();
    await expectFocusIn(builder, "the builder opening");

    // The Layout choice is one radio group, one Tab stop: the arrow keys change it.
    const ratios = builder.getByRole("radiogroup", { name: "Layout" }).getByRole("radio");
    const checked = builder.getByRole("radiogroup", { name: "Layout" }).locator('[aria-checked="true"]');
    await tabTo(page, checked);
    const before = await checked.getAttribute("data-testid");
    await page.keyboard.press("ArrowRight");
    await expect(checked).not.toHaveAttribute("data-testid", before!);
    await expect(checked).toBeFocused();
    await page.keyboard.press("Home");
    await expect(ratios.first()).toHaveAttribute("aria-checked", "true");

    // The caption controls open from their button, and each slider takes Home, End and the arrows.
    await tabTo(page, builder.getByTestId("adjust-text-trigger"));
    await page.keyboard.press("Enter");
    const font = builder.getByRole("slider").nth(1);
    await expect(font).toBeVisible();
    await tabTo(page, font);
    await page.keyboard.press("End");
    const max = await font.getAttribute("aria-valuemax");
    await expect(font).toHaveAttribute("aria-valuenow", max!);
    await page.keyboard.press("ArrowLeft");
    await expect(font).not.toHaveAttribute("aria-valuenow", max!);

    // Escape leaves the builder from wherever focus is in it.
    await page.keyboard.press("Escape");
    await expect(builder).toBeHidden();
    await expectFocusKept(page, "leaving the builder");
  });
});

test.describe("keyboard journeys: signed in", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await seedIdentity(page);
  });

  // Its Save button is off while it saves, which drops focus in a browser: the one journey that
  // shows `lib/focusKeeper.ts` at work on every page's behalf.
  test("profile: change the display name and save, by keyboard, then put it back", async ({ page }) => {
    await signedIn(page, "free");
    // Slow enough to see the button off: the journey waits for "Saved.", never for the button alone.
    await page.route("**/api/users/me", async (r) => { if (r.request().method() === "PATCH") await new Promise((d) => setTimeout(d, 1500)); await r.fallback(); });
    await page.goto("/profile");
    const name = page.locator("#profile-display-name");
    await expect(name).toBeVisible({ timeout: 20_000 });
    const original = await name.inputValue();
    // The account is shared by every suite: its name is put back even if a step fails.
    try {
      await saveNamesByKeyboard(page, name, [`${original} K`, original]);
    } finally {
      await page.request.patch("/api/users/me", { data: { displayName: original }, headers: { "x-csrf-token": await csrfToken(page) } });
    }
  });

  async function saveNamesByKeyboard(page: Page, name: Locator, names: string[]): Promise<void> {
    for (const next of names) {
      await startOfPage(page);
      await tabTo(page, name);
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.type(next);
      await tabTo(page, page.getByTestId("profile-identity-save"));
      await page.keyboard.press("Enter");
      // Focus is kept while the save is in flight, and again once it has finished.
      await expectFocusKept(page, "saving");
      await expect(page.getByTestId("profile-identity-status")).toHaveText(/^\s*Saved\.\s*$/, { timeout: 20_000 });
      await expect(name).toHaveValue(next);
      await expectFocusKept(page, "the save finishing");
    }
  }

  test("onboarding: the terms tick by Space, then Finish set-up by Enter reaches the photo step", async ({ page }) => {
    await signedIn(page, "free");
    await passingTurnstile(page);
    await page.route("**/api/auth/onboarding", (route) => route.fulfill({
      json: {
        completed: false, emailVerified: true, marketingDefault: false, lists: [{ topic: "fact_of_the_day", checked: false }, { topic: "product_news", checked: false }], listWordingVersion: "e2e",
        accountPronouns: "he/him", displayName: "Keyboard Tester", providerFirstName: null, draft: null, dateOfBirth: "1990-06-15",
      },
    }));
    await page.route("**/api/users/me/onboarding/draft", (route) => route.fulfill({ json: { ok: true } }));
    await page.route("**/api/users/me/onboarding", (route) => route.request().method() === "POST" ? route.fulfill({ json: { ok: true } }) : route.fallback());
    await page.goto("/onboard");
    const agree = page.getByTestId("onboard-legal-agree");
    await expect(agree).toBeVisible();
    await startOfPage(page);
    await tabTo(page, agree);
    await page.keyboard.press("Space");
    await expect(agree).toBeChecked();
    const finish = page.getByRole("button", { name: "Finish set-up" });
    await expect(finish).toBeEnabled();
    await tabTo(page, finish);
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: /add a real photo of you/i })).toBeVisible();
    await expectFocusKept(page, "finishing set-up");
  });
});

test.describe("keyboard journeys: the help panel", () => {
  // On a phone it is a window over the page, which holds focus until it has closed; beside the page
  // on a desktop it closes through the same code.
  test("Esc gives focus back to the help button; Contact us gives it to the page it opens", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await seedIdentity(page);
    await page.goto("/report");
    await expect(page.getByRole("heading", { level: 1, name: /report something/i })).toBeVisible();
    const control = page.getByTestId("member-help-control");
    const panel = page.getByTestId("member-help-panel");
    await startOfPage(page);
    await tabTo(page, control);
    await page.keyboard.press("Enter");
    await expect(panel).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(control).toBeFocused();

    await page.keyboard.press("Enter");
    await expect(panel).toBeVisible();
    await tabTo(page, panel.getByTestId("member-help-contact"));
    await page.keyboard.press("Enter");
    await page.waitForURL((u) => u.pathname === "/support");
    await expect(page.getByRole("heading", { level: 1, name: /contact support/i })).toBeFocused();
    // Still there once the panel has finished closing: nothing takes it back.
    await expect(panel).toBeHidden();
    await expect(page.getByRole("heading", { level: 1, name: /contact support/i })).toBeFocused();
  });
});

test.describe("keyboard journeys: email choices", () => {
  test("unsubscribe page: a list's button by Enter and Space, Unsubscribe from all by Space", async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    const TOKEN = "T".repeat(32);
    let choices: Record<string, boolean> = { fact_of_the_day: true, product_news: true };
    await page.route("**/api/email/unsubscribe", async (route) => {
      const body = route.request().postDataJSON() as { topic?: string; subscribed?: boolean; choices?: Record<string, boolean> };
      const previous = { ...choices };
      if (body.topic && typeof body.subscribed === "boolean") choices = { ...choices, [body.topic]: body.subscribed };
      if (body.choices) choices = { ...choices, ...body.choices };
      await route.fulfill({ json: body.choices ? { choices, address: "k@example.test", previous } : { choices, address: "k@example.test" } });
    });
    await page.goto(`/unsubscribe#t=${TOKEN}&topic=fact_of_the_day`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(/unsubscribe from fact of the day\?/i);
    await startOfPage(page);
    await tabTo(page, page.locator("#confirm"));
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(/unsubscribed from fact of the day/i);
    await startOfPage(page);
    await tabTo(page, page.getByRole("button", { name: "Unsubscribe from Product news" }));
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: "Subscribe to Product news" })).toBeFocused();
    await page.keyboard.press("Space");
    await expect(page.getByRole("button", { name: "Unsubscribe from Product news" })).toBeFocused();
    await startOfPage(page);
    await tabTo(page, page.getByRole("button", { name: "Unsubscribe from all" }));
    await page.keyboard.press("Space");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(/unsubscribed from all/i);
    await expectFocusKept(page, "unsubscribing from all");
  });
});

test.describe("keyboard journeys: an admin wizard (Q2: 1, keyboard operability)", () => {
  test.beforeEach(async ({ page, context }) => {
    await page.setViewportSize(DESKTOP);
    expect((await context.request.post("/api/auth/dev-admin-login")).ok(), "dev admin sign-in").toBe(true);
  });

  test("Eval: the models wizard from fact search to Generate Images, by keyboard", async ({ page }) => {
    const { generated } = await stubEvaluations(page);
    await page.goto("/admin/eval", { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("eval-tab-models")).toHaveAttribute("aria-selected", "true", { timeout: 30_000 });
    await startOfPage(page);
    await tabTo(page, page.getByTestId("wizard-fact-search"));
    await page.keyboard.type("mountain");
    await tabTo(page, page.getByTestId("wizard-fact-11"));
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("wizard-gag-501")).toBeChecked();
    const next = page.getByTestId("wizard-next");
    await tabTo(page, next);
    await page.keyboard.press("Enter");
    // The new step takes focus at its step list; Tab goes on into its choices, ticked with Space.
    for (const engine of ["gpt-image-2-6", "nano-banana-2-1"]) {
      await tabTo(page, page.getByTestId(`wizard-engine-${engine}`));
      await page.keyboard.press("Space");
      await expect(page.getByTestId(`wizard-engine-${engine}`)).toBeChecked();
    }
    // Photo types, looks, then the confirmation.
    for (let step = 0; step < 3; step++) {
      await tabTo(page, next);
      await page.keyboard.press("Enter");
      await expectFocusKept(page, `step ${step + 2}`);
    }
    await tabTo(page, page.getByTestId("wizard-description"));
    await page.keyboard.type("Keyboard only");
    await tabTo(page, page.getByTestId("wizard-generate"));
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("evaluation-9")).toBeVisible();
    expect(generated()).toHaveLength(1);
    await expectFocusKept(page, "Generate Images");
  });

});

test.describe("keyboard journeys: submitting and answering", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await seedIdentity(page);
  });

  test("submit a fact: the wording, Preview by Enter, back out of a duplicate, then Submit anyway", async ({ page, context }) => {
    expect((await context.request.post("/api/auth/dev-admin-login")).ok(), "dev admin sign-in").toBe(true);
    const MATCH = "Alex out-stared a lighthouse until it blinked.";
    await page.route("**/api/ai/tokenize-fact", (route) => route.fulfill({ json: { template: "{NAME} out-stared a lighthouse." } }));
    await page.route("**/api/ai/check-duplicate", (route) => route.fulfill({ json: { outcome: "duplicate", isDuplicate: true, confidence: 82, matchingFactId: 4242, matchingFactText: "{NAME} out-stared a lighthouse.", matchingCanonicalText: MATCH, llmChecked: true } }));
    await page.route("**/api/ai/suggest-hashtags", (route) => route.fulfill({ json: { hashtags: [] } }));
    await page.route("**/api/facts/submit-review", (route) => route.fulfill({ status: 409, json: { error: "This exact fact is already waiting for review.", code: "IDENTICAL_FACT", matchingReviewId: 77, matchingCanonicalText: MATCH } }));
    await page.goto("/submit", { waitUntil: "domcontentloaded" });
    const wording = page.getByPlaceholder(/When David does pushups/);
    await expect(wording).toBeVisible();
    await startOfPage(page);
    await tabTo(page, wording);
    await page.keyboard.type("Alex out-stared a lighthouse, and it looked away first.");
    await tabTo(page, page.getByRole("button", { name: /Preview/ }));
    await page.keyboard.press("Enter");
    const warning = page.getByTestId("duplicate-warning");
    await expect(warning).toBeVisible();
    await expectFocusKept(page, "the preview");
    // Backing out by keyboard returns to the wording.
    await startOfPage(page);
    await tabTo(page, warning.getByTestId("duplicate-back-out"));
    await page.keyboard.press("Enter");
    await expect(wording).toBeVisible();
    await expectFocusKept(page, "backing out");
    // Preview again and send it anyway; the server's refusal keeps focus on the page.
    await tabTo(page, page.getByRole("button", { name: /Preview/ }));
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("submit-fact")).toHaveText(/Submit anyway/);
    await startOfPage(page);
    await tabTo(page, page.getByTestId("submit-fact"));
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("identical-refusal")).toBeVisible();
    await expectFocusKept(page, "the refusal");
  });

  test("counter-notice: every field and statement by keyboard, then send", async ({ page }) => {
    await page.route("**/api/copyright/counter-notice/lookup", (r) => r.fulfill({ json: { reference: "CN-KEY", kind: "meme", removedOn: "2026-12-01", what: "A meme", work: "A photo", open: true } }));
    let sent: Record<string, unknown> | null = null;
    await page.route(/\/api\/copyright\/counter-notice$/, async (r) => { sent = r.request().postDataJSON(); await r.fulfill({ json: { ok: true } }); });
    await page.goto("/copyright/counter-notice#t=keyboard-token");
    await expect(page.getByTestId("counter-submit")).toBeVisible();
    await startOfPage(page);
    // Every text field is a Tab stop in the form's order; each gets a value.
    const fields = page.locator("form").locator("input:not([type=checkbox]), textarea");
    const count = await fields.count();
    for (let i = 0; i < count; i++) {
      await tabTo(page, fields.nth(i));
      await page.keyboard.type(i === count - 1 ? "Keyboard Tester" : `Answer ${i + 1}`);
    }
    await startOfPage(page);
    const boxes = page.locator("form").locator("input[type=checkbox]");
    for (let i = 0; i < await boxes.count(); i++) {
      await tabTo(page, boxes.nth(i));
      await page.keyboard.press("Space");
      await expect(boxes.nth(i)).toBeChecked();
    }
    await tabTo(page, page.getByTestId("counter-submit"));
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("counter-done")).toBeVisible();
    expect(sent).not.toBeNull();
    await expectFocusKept(page, "sending the counter-notice");
  });

  test("the Report control on a meme: a reason by Space, Send by Enter, then Escape gives focus back (Issue #1634)", async ({ page }) => {
    await signedIn(page, "free");
    let sent: Record<string, unknown> | null = null;
    await page.route(/\/api\/reports$/, async (r) => { sent = r.request().postDataJSON(); await r.fulfill({ status: 201, json: { reference: "R-KEYS" } }); });
    await openEntry(page, INVENTORY.find((e) => e.id === "meme")!);
    const control = page.getByTestId("report-meme");
    const win = page.getByTestId("report-window");
    await startOfPage(page);
    await tabTo(page, control);
    await page.keyboard.press("Enter");
    await expect(win).toBeVisible();
    await expectFocusIn(win, "opening the report window");
    // The window itself is held to WCAG 2.2 AA. It is a window, not a route, so it has no guard
    // entry: the guard would re-report the page behind it, whose findings are baselined once.
    await page.waitForTimeout(400);
    const axe = await new AxeBuilder({ page }).include('[data-testid="report-window"]')
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
    const radios = win.getByRole("radio");
    await tabTo(page, radios.first());
    await page.keyboard.press("Space");
    await expect(radios.first()).toBeChecked();
    const chosen = await radios.first().getAttribute("value");
    await tabTo(page, win.getByTestId("report-send"));
    await page.keyboard.press("Enter");
    await expect(win.getByTestId("report-result")).toBeVisible();
    expect(sent).toMatchObject({ kind: "meme", category: chosen });
    await expectFocusIn(win, "sending the report");
    await page.keyboard.press("Escape");
    await expect(win).toBeHidden();
    await expect(control).toBeFocused();
  });

  test("a feed card's comments stay open when Escape closes a window opened inside it, and close on Escape pressed in the card (PR #1648)", async ({ page }) => {
    const feed = INVENTORY.find((e) => e.id === "top-facts")!;
    await feed.prepare!(page);
    // After the shared stubs, so this one answers: the later route wins.
    await page.route(/\/api\/facts\/501\/comments/, (r) => r.fulfill({ json: {
      comments: [{ id: 77, text: "This one is legendary.", authorName: "Sam", authorHandle: null, authorImage: null, authorId: "someone-else", createdAt: "2026-12-01T10:00:00Z", reactionCounts: {}, viewerReactions: [] }],
      total: 1,
    } }));
    await page.goto(feed.url);
    await feed.ready(page);
    const toggle = page.locator('button[title="Comments"][aria-expanded]').first();
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    const report = page.getByTestId("report-comment").first();
    await expect(report).toBeVisible();

    // The comment's Report window: Escape closes it, the comments stay, focus is back on Report.
    await report.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("report-window")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("report-window")).toBeHidden();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(report).toBeFocused();

    // The card's Share window: the same.
    await page.locator('button[title="Share"]').first().click();
    const share = page.getByRole("dialog");
    await expect(share).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(share).toBeHidden();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");

    // Escape pressed in the card itself still folds the comments away.
    await report.focus();
    await page.keyboard.press("Escape");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
  });

});
