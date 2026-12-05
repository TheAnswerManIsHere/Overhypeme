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
