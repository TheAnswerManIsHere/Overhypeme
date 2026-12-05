/**
 * The member help "?" button and Sentry's "Report a Bug" button share the
 * bottom-right corner of every member page. Each must stay visible and
 * tappable, at phone and desktop widths (#1611: Sentry's button sat on top of
 * the help button at both widths, so members could not open help).
 *
 * CI's dev servers run without a Sentry DSN, so monitoring never mounts the
 * widget on its own. The test mounts Sentry's real feedback widget from the
 * app's own Sentry module (the same `Sentry.feedbackIntegration` the app
 * starts), so the positioning under test is the shipped CSS in
 * src/index.css acting on the real widget, not a stand-in.
 *
 * Runs in the `surfaces` shard against the dev servers, like its neighbours.
 */
import { expect, test, type Locator, type Page } from "@playwright/test";

const WIDTHS = [
  { name: "phone", viewport: { width: 390, height: 844 } },
  { name: "desktop", viewport: { width: 1280, height: 800 } },
] as const;

const PATHS = ["/", "/pricing", "/facts/1"];

async function mountFeedbackWidget(page: Page): Promise<Locator> {
  await page.evaluate(async () => {
    if (document.getElementById("sentry-feedback")) return;
    const { Sentry } = await import(/* @vite-ignore */ "/src/lib/sentry.ts");
    Sentry.feedbackIntegration({ colorScheme: "system", autoInject: false }).createWidget();
  });
  const actor = page.locator("#sentry-feedback .widget__actor");
  await expect(actor, "Sentry's feedback button is shown").toBeVisible();
  return actor;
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
      test(`${path}: neither button covers the other`, async ({ page }) => {
        await page.goto(path);
        const help = page.getByTestId("member-help-control");
        await expect(help, `${path} shows the help control`).toBeVisible();
        const actor = await mountFeedbackWidget(page);

        const helpBox = await help.boundingBox();
        const actorBox = await actor.boundingBox();
        expect(helpBox).not.toBeNull();
        expect(actorBox).not.toBeNull();
        if (!helpBox || !actorBox) return;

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
      });
    }
  });
}

for (const { name, viewport } of WIDTHS) {
  test.describe(`Sentry's feedback at ${name} width`, () => {
    test.use({ viewport });

    test("the Report a Bug form still opens", async ({ page }) => {
      await page.goto("/");
      await expect(page.getByTestId("member-help-control")).toBeVisible();
      const actor = await mountFeedbackWidget(page);
      await actor.click();
      await expect(page.locator("#sentry-feedback form"), "the feedback form opens").toBeVisible();
    });
  });
}
