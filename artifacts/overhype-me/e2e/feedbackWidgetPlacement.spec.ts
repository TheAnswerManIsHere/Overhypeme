/**
 * The member help "?" button and Sentry's "Report a Bug" button must both be
 * visible and tappable on every member page, at phone and desktop widths
 * (#1611: Sentry's button sat on top of the help button at both widths, so
 * members could not open help). Sentry's button now sits in the bottom-left
 * corner and the help button keeps the bottom-right one (David: "Can we move
 * the Sentry button the left side?"). On phones, Sentry's button stays hidden
 * while the first-visit analytics notice is open, so it never covers the
 * notice's "Got it" button (David's choice on #1611, Q1).
 *
 * CI's dev servers run without a Sentry DSN, so monitoring never mounts the
 * widget on its own. The test mounts Sentry's real feedback widget from the
 * app's own Sentry module (the same `Sentry.feedbackIntegration` the app
 * starts), so the positioning under test is the shipped CSS in
 * src/index.css acting on the real widget, not a stand-in.
 *
 * Every test seeds a complete visitor identity first: the routes visited ask
 * a new visitor for their name with a full-screen sheet that would otherwise
 * cover both buttons part-way through a check.
 *
 * Runs in the `surfaces` shard against the dev servers, like its neighbours.
 */
import { expect, test, type Locator, type Page } from "@playwright/test";
import { seedIdentity } from "./helpers/identity";
import { factDetail, stubPublicFacts } from "./helpers/apiStubs";
import { ANALYTICS_NOTICE_STORAGE } from "./helpers/dismissedNotices";
import { PAID_ACCOUNT, TEST_ACCOUNT_PASSWORD, signInThroughForm } from "./helpers/testAccounts";
import { focusInForm, navigateInApp, scrollLevelWith, startSentryFeedback, tappableAcross } from "./helpers/sentryFeedback";
import { FACT_ID, FACT_TEXT, stubOverhypes } from "./helpers/overhypeStubs";

const WIDTHS = [
  { name: "phone", viewport: { width: 390, height: 844 } },
  { name: "desktop", viewport: { width: 1280, height: 800 } },
] as const;

const PATHS = ["/", "/pricing", "/facts/1"];

/** Mounts Sentry's real feedback widget and returns its host and its button. */
async function mountFeedbackWidget(page: Page): Promise<{ host: Locator; actor: Locator }> {
  await page.evaluate(async () => {
    if (document.getElementById("sentry-feedback")) return;
    const { Sentry } = await import(/* @vite-ignore */ "/src/lib/sentry.ts");
    Sentry.feedbackIntegration({ colorScheme: "system", autoInject: false }).createWidget();
  });
  const host = page.locator("#sentry-feedback");
  await expect(host, "Sentry's feedback widget is mounted").toHaveCount(1);
  return { host, actor: host.locator(".widget__actor") };
}

/** Whether the element at the centre of `box` is `selector` (or inside it), i.e. nothing covers it there. */
async function isOnTopAtCentre(page: Page, box: { x: number; y: number; width: number; height: number }, selector: string): Promise<boolean> {
  return page.evaluate(
    ({ x, y, selector }) => {
      const target = document.querySelector(selector);
      const hit = document.elementFromPoint(x, y);
      return !!target && !!hit && (hit === target || target.contains(hit));
    },
    { x: box.x + box.width / 2, y: box.y + box.height / 2, selector },
  );
}

for (const { name, viewport } of WIDTHS) {
  test.describe(`help and feedback buttons at ${name} width`, () => {
    test.use({ viewport });

    for (const path of PATHS) {
      test(`${path}: help bottom-right, Report a Bug bottom-left, neither covered`, async ({ page }) => {
        await seedIdentity(page);
        await page.goto(path);
        const help = page.getByTestId("member-help-control");
        await expect(help, `${path} shows the help control`).toBeVisible();
        const { actor } = await mountFeedbackWidget(page);
        await expect(actor, "Sentry's feedback button is shown").toBeVisible();

        const helpBox = await help.boundingBox();
        const actorBox = await actor.boundingBox();
        expect(helpBox).not.toBeNull();
        expect(actorBox).not.toBeNull();
        if (!helpBox || !actorBox) return;

        expect(actorBox.x + actorBox.width, "Report a Bug is on the left half").toBeLessThanOrEqual(viewport.width / 2);
        expect(helpBox.x, "help is on the right half").toBeGreaterThanOrEqual(viewport.width / 2);

        const overlaps =
          helpBox.x < actorBox.x + actorBox.width &&
          actorBox.x < helpBox.x + helpBox.width &&
          helpBox.y < actorBox.y + actorBox.height &&
          actorBox.y < helpBox.y + helpBox.height;
        expect(overlaps, `help ${JSON.stringify(helpBox)} and feedback ${JSON.stringify(actorBox)} overlap`).toBe(false);

        for (const box of [helpBox, actorBox]) {
          expect(box.y, "button is inside the viewport").toBeGreaterThanOrEqual(0);
          expect(box.y + box.height, "button is inside the viewport").toBeLessThanOrEqual(viewport.height);
        }

        expect(await isOnTopAtCentre(page, helpBox, '[data-testid="member-help-control"]'), "the help button is tappable").toBe(true);
        expect(await isOnTopAtCentre(page, actorBox, "#sentry-feedback"), "the feedback button is tappable").toBe(true);

        await help.click();
        await expect(page.getByTestId("member-help-panel"), "the help panel opens").toBeVisible();
        await expect(page.getByTestId("identity-sheet"), "the name sheet never opened").toHaveCount(0);
      });
    }

    test("the Report a Bug form still opens", async ({ page }) => {
      await seedIdentity(page);
      await page.goto("/");
      await expect(page.getByTestId("member-help-control")).toBeVisible();
      const { actor } = await mountFeedbackWidget(page);
      await actor.click();
      await expect(page.locator("#sentry-feedback form"), "the feedback form opens").toBeVisible();
    });
  });
}

test.describe("Report a Bug and the first-visit analytics notice", () => {
  // A first visit: the analytics notice has not been dismissed.
  test.use({ storageState: { cookies: [], origins: [] } });

  test("on a phone, Report a Bug is hidden until the notice is dismissed, and never covers Got it", async ({ page }) => {
    await page.setViewportSize(WIDTHS[0].viewport);
    await seedIdentity(page);
    await page.goto("/");
    const notice = page.getByTestId("analytics-notice");
    await expect(notice).toBeVisible();
    const { actor } = await mountFeedbackWidget(page);
    await expect(actor, "hidden while the notice is open").toBeHidden();

    const gotIt = notice.getByRole("button", { name: "Got it" });
    const gotItBox = await gotIt.boundingBox();
    expect(gotItBox).not.toBeNull();
    if (gotItBox) expect(await isOnTopAtCentre(page, gotItBox, '[data-testid="analytics-notice"]'), "Got it is tappable").toBe(true);

    await gotIt.click();
    await expect(notice).toBeHidden();
    await expect(actor, "shown once the notice is dismissed").toBeVisible();
  });

  test("on a desktop, Report a Bug stays shown beside the open notice", async ({ page }) => {
    await page.setViewportSize(WIDTHS[1].viewport);
    await seedIdentity(page);
    await page.goto("/");
    const notice = page.getByTestId("analytics-notice");
    await expect(notice).toBeVisible();
    const { actor } = await mountFeedbackWidget(page);
    await expect(actor).toBeVisible();
    const gotItBox = await notice.getByRole("button", { name: "Got it" }).boundingBox();
    expect(gotItBox).not.toBeNull();
    if (gotItBox) expect(await isOnTopAtCentre(page, gotItBox, '[data-testid="analytics-notice"]'), "Got it is tappable").toBe(true);
  });
});

/**
 * The full-screen flows (launch Phase 17, increment 7; David's F49: Sentry's
 * round button sat over the left end of "Make it" on a phone). While the meme
 * builder is open, "Report a Bug" is a button in its top bar, Sentry's
 * floating one is hidden, and the main action is tappable end to end. The
 * Overhype page's twin of this check is at the end of this file.
 */
test.describe("Report a Bug in the meme builder", () => {
  test.use({ viewport: WIDTHS[0].viewport });

  test("on a phone it moves into the top bar, never over Make my meme, and comes back when the builder closes", async ({ page }) => {
    const factId = 4242;
    await signInThroughForm(page, PAID_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
    await seedIdentity(page);
    await stubPublicFacts(page, { facts: [factDetail({ id: factId, text: "{NAME} out-ran the weekend." })] });
    await page.goto(`/facts/${factId}`);
    const { actor } = await startSentryFeedback(page);
    await expect(actor, "the floating button shows on the fact page").toBeVisible();

    await navigateInApp(page, `/facts/${factId}/meme`);
    const make = page.getByRole("button", { name: "Make my meme" });
    await expect(make).toBeVisible();
    const inBar = page.getByTestId("wizard-report-bug");
    await expect(inBar, "Report a Bug is in the builder's top bar").toBeVisible();
    await expect(actor, "the floating button is hidden while the builder is open").toBeHidden();
    expect(await tappableAcross(page, make), "nothing covers Make my meme").toBe(true);

    await inBar.click();
    await expect(page.locator("#sentry-feedback form"), "the top bar's button opens the report form").toBeVisible();
    await page.locator("#sentry-feedback").getByRole("button", { name: "Cancel" }).click();
    await expect(page.locator("#sentry-feedback form")).toBeHidden();

    await page.getByRole("button", { name: "Close meme builder" }).click();
    await expect(inBar).toHaveCount(0);
    await expect(actor, "the floating button is back once the builder closes").toBeVisible();
  });
});

/**
 * The Overhype page (launch Phase 17, increment 7; David's F49). Here, with
 * the meme builder's twin above, because both start Sentry from the app's own
 * source module, which only the dev server serves: the production-build CSP
 * shard runs aiPictureFlow.spec.ts and has no /src.
 */
test("on a phone, Report a Bug sits in the Overhype page's top bar and never over Make it (launch Phase 17, increment 7; David's F49)", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signInThroughForm(page, PAID_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
  await stubPublicFacts(page, { facts: [factDetail({ id: FACT_ID, text: FACT_TEXT, canOverhype: true })] });
  await stubOverhypes(page);
  await page.goto(`/facts/${FACT_ID}`);
  const { actor } = await startSentryFeedback(page);
  await expect(actor, "the floating button shows on the fact page").toBeVisible();

  await navigateInApp(page, `/facts/${FACT_ID}/overhype`);
  const flow = page.getByTestId("ai-picture-flow");
  await expect(flow).toBeVisible();
  const make = page.getByTestId("ai-picture-confirm");
  await expect(make).toBeVisible();
  await expect(page.getByTestId("ai-picture-report-bug"), "Report a Bug is in the top bar").toBeVisible();
  await expect(actor, "the floating button is hidden while the page is open").toBeHidden();
  // Make it level with where the floating button sits, which covered its left end.
  await scrollLevelWith(flow, make, actor);
  expect(await tappableAcross(page, make), "nothing covers Make it").toBe(true);

  await page.getByTestId("ai-picture-back").click();
  await expect(flow).toHaveCount(0);
  await expect(actor, "the floating button is back once the page closes").toBeVisible();
});

/**
 * The report form from a full-screen flow, by keyboard alone (PR #1907 round
 * 1, Codex 4925391562): Sentry's form is in a shadow root outside the flow's
 * window, so the flow's Tab containment and Escape used to act on keys typed
 * in it. Now focus goes in, Tab stays in, Escape leaves the flow open, and
 * Cancel gives focus back to the bar button.
 */
test.describe("the Report a Bug form from the meme builder, by keyboard", () => {
  test.use({ viewport: WIDTHS[0].viewport });

  test("focus enters the form, Tab reaches Send without leaving it, Escape keeps the builder, Cancel returns focus", async ({ page }) => {
    const factId = 4243;
    await signInThroughForm(page, PAID_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
    await seedIdentity(page);
    await stubPublicFacts(page, { facts: [factDetail({ id: factId, text: "{NAME} out-ran the weekend." })] });
    await page.goto(`/facts/${factId}`);
    await startSentryFeedback(page);
    await navigateInApp(page, `/facts/${factId}/meme`);
    await expect(page.getByRole("button", { name: "Make my meme" })).toBeVisible();

    const inBar = page.getByTestId("wizard-report-bug");
    await inBar.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#sentry-feedback form")).toBeVisible();
    await expect.poll(() => focusInForm(page), { message: "focus is inside the form once it opens" }).not.toBeNull();

    const seen: string[] = [];
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press("Tab");
      const at = await focusInForm(page);
      expect(at, `Tab ${i + 1} keeps focus inside the form`).not.toBeNull();
      seen.push(at!);
      if (/send bug report/i.test(at!)) break;
    }
    expect(seen.some((s) => /send bug report/i.test(s)), `Tab reaches Send Bug Report (${seen.join(" → ")})`).toBe(true);

    await page.keyboard.press("Escape");
    await expect(page.getByTestId("meme-builder-wizard"), "Escape in the form never closes the builder").toBeVisible();

    if (await page.locator("#sentry-feedback form").isVisible()) {
      await page.locator("#sentry-feedback").getByRole("button", { name: "Cancel" }).focus();
      await page.keyboard.press("Enter");
    }
    await expect(page.locator("#sentry-feedback form")).toBeHidden();
    await expect(inBar, "focus is back on the bar button").toBeFocused();
    await expect(page.getByTestId("meme-builder-wizard")).toBeVisible();
  });
});

test.describe("the Report a Bug form from a flow on a first visit", () => {
  test.use({ viewport: WIDTHS[0].viewport });

  test("on a phone, the bar button opens a form you can see while the notice is still up (PR #1907 round 1)", async ({ page }) => {
    const factId = 4244;
    await signInThroughForm(page, PAID_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
    await seedIdentity(page);
    await stubPublicFacts(page, { facts: [factDetail({ id: factId, text: "{NAME} out-ran the weekend." })] });
    // Signed in, then a first visit again: the notice's dismissal forgotten.
    await page.goto(`/facts/${factId}`);
    await page.evaluate((key) => localStorage.removeItem(key), ANALYTICS_NOTICE_STORAGE.name);
    await page.reload();
    await expect(page.getByTestId("analytics-notice")).toBeAttached();
    await startSentryFeedback(page);
    await navigateInApp(page, `/facts/${factId}/meme`);
    await expect(page.getByRole("button", { name: "Make my meme" })).toBeVisible();
    await expect(page.getByTestId("analytics-notice"), "the notice is still on the page").toBeAttached();
    await page.getByTestId("wizard-report-bug").click();
    await expect(page.locator("#sentry-feedback form"), "the form shows").toBeVisible();
  });
});
