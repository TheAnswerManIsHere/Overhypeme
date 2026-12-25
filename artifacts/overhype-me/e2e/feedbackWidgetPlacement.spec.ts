/**
 * The member help "?" button and Sentry's "Report a Bug" button, in a real
 * browser (#1611: Sentry's button sat on top of the help button, so members
 * could not open help; David: "Can we move the Sentry button the left side?").
 * Help keeps the bottom-right corner and Sentry's button has the bottom-left
 * one. On a phone Sentry's button is hidden while the first-visit analytics
 * notice is open, so it never covers the notice's "Got it" (David's choice on
 * #1611, Q1). While a making page is open the button is in that page's top
 * bar and the floating one is gone, so nothing sits over the make button
 * (launch Phase 17, increment 7; David's F49), and the form the bar opens can
 * be filled in by keyboard alone (PR #1907 round 1).
 *
 * CI's dev servers run without a Sentry DSN, so monitoring never mounts the
 * widget by itself: each test starts Sentry's real widget from the app's own
 * Sentry module, so what is tested is our CSS and our bar button acting on it.
 * Which pages have the help button is `memberHelpMap.test.ts`'s. The Overhype
 * builder stands for both making pages: `MakingShell` draws their one bar.
 *
 * What each test was seen to notice: docs/tests/BROWSER_TEST_PROOF.md.
 */
import { expect, test, type Page } from "@playwright/test";
import { seedIdentity } from "./helpers/identity";
import { factDetail, stubPublicFacts } from "./helpers/apiStubs";
import { ANALYTICS_NOTICE_STORAGE } from "./helpers/dismissedNotices";
import { PAID_ACCOUNT, TEST_ACCOUNT_PASSWORD, signInThroughForm } from "./helpers/testAccounts";
import { focusInForm, navigateInApp, startSentryFeedback, tappableAcross } from "./helpers/sentryFeedback";
import { boxOf } from "./helpers/box";

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 800 };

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

test.describe("on a first visit, with the analytics notice open", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  for (const { name, viewport, besideNotice } of [
    { name: "phone", viewport: PHONE, besideNotice: false },
    { name: "desktop", viewport: DESKTOP, besideNotice: true },
  ]) {
    test(`${name}: Report a Bug ${besideNotice ? "shows beside" : "waits for"} the notice, then help is bottom right and it is bottom left, both tappable`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await seedIdentity(page);
      await page.goto("/");
      const notice = page.getByTestId("analytics-notice");
      await expect(notice).toBeVisible();
      const { actor } = await startSentryFeedback(page);
      if (besideNotice) await expect(actor).toBeVisible();
      else await expect(actor, "hidden while the notice is open").toBeHidden();
      const gotIt = notice.getByRole("button", { name: "Got it" });
      expect(await isOnTopAtCentre(page, await boxOf(gotIt, "Got it"), '[data-testid="analytics-notice"]'), "Got it is tappable").toBe(true);
      await gotIt.click();
      await expect(notice).toBeHidden();
      await expect(actor, "shown once the notice is gone").toBeVisible();

      const help = page.getByTestId("member-help-control");
      const helpBox = await boxOf(help, "the help button");
      const actorBox = await boxOf(actor, "Sentry's feedback button");
      expect(actorBox.x + actorBox.width, "Report a Bug is on the left half").toBeLessThanOrEqual(viewport.width / 2);
      expect(helpBox.x, "help is on the right half").toBeGreaterThanOrEqual(viewport.width / 2);
      // On a phone the tab bar is along the bottom, and neither button may sit on it.
      const nav = page.locator("[data-bottom-nav]");
      const floor = (await nav.isVisible()) ? (await boxOf(nav, "the tab bar")).y : viewport.height;
      for (const [what, box] of [["help", helpBox], ["Report a Bug", actorBox]] as const) {
        expect(box.y, `${what} is on the screen`).toBeGreaterThanOrEqual(0);
        expect(box.y + box.height, `${what} is above the tab bar and the screen's end`).toBeLessThanOrEqual(floor + 0.5);
      }
      expect(await isOnTopAtCentre(page, actorBox, "#sentry-feedback"), "Report a Bug is tappable").toBe(true);
      await help.click();
      await expect(page.getByTestId("member-help-panel"), "the help panel opens").toBeVisible();
    });
  }
});

test("on a phone, a making page has Report a Bug in its bar and nothing over its button; the form works by keyboard, first visit or not", async ({ page }) => {
  await page.setViewportSize(PHONE);
  const factId = 4242;
  await signInThroughForm(page, PAID_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
  await seedIdentity(page);
  await stubPublicFacts(page, { facts: [factDetail({ id: factId, text: "{NAME} out-ran the weekend." })] });
  // Signed in, then a first visit again: the notice's dismissal forgotten.
  await page.evaluate((key) => localStorage.removeItem(key), ANALYTICS_NOTICE_STORAGE.name);
  await page.goto(`/facts/${factId}`);
  const notice = page.getByTestId("analytics-notice");
  await expect(notice).toBeVisible();
  const { actor } = await startSentryFeedback(page);
  await navigateInApp(page, `/facts/${factId}/overhype`);
  const inBar = page.getByTestId("wizard-report-bug");
  await expect(inBar, "Report a Bug is in the builder's top bar").toBeVisible();

  // The form, by keyboard, with the notice still up.
  const form = page.locator("#sentry-feedback form");
  await inBar.focus();
  await page.keyboard.press("Enter");
  await expect(form, "the form shows").toBeVisible();
  await expect.poll(() => focusInForm(page), { message: "focus is inside the form once it opens" }).not.toBeNull();
  const seen: string[] = [];
  for (let i = 0; i < 12 && !/send bug report/i.test(seen.at(-1) ?? ""); i++) {
    await page.keyboard.press("Tab");
    const at = await focusInForm(page);
    expect(at, `Tab ${i + 1} keeps focus inside the form`).not.toBeNull();
    seen.push(at!);
  }
  expect(seen.at(-1), `Tab reaches Send Bug Report (${seen.join(" → ")})`).toMatch(/send bug report/i);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("overhype-builder-wizard"), "Escape in the form never closes the builder").toBeVisible();
  if (await form.isVisible()) {
    await page.locator("#sentry-feedback").getByRole("button", { name: "Cancel" }).focus();
    await page.keyboard.press("Enter");
  }
  await expect(form).toBeHidden();
  await expect(inBar, "focus is back on the bar button").toBeFocused();

  // The notice gone, the floating button still stays away from the make button, until the builder closes.
  await notice.getByRole("button", { name: "Got it" }).click();
  await expect(notice).toHaveCount(0);
  await expect(actor, "the floating button is hidden while the builder is open").toBeHidden();
  expect(await tappableAcross(page, page.getByRole("button", { name: "Make my Overhype" })), "nothing covers Make my Overhype").toBe(true);
  await page.getByRole("button", { name: "Close Overhype builder" }).click();
  await expect(inBar).toHaveCount(0);
  await expect(actor, "the floating button is back once the builder closes").toBeVisible();
});
