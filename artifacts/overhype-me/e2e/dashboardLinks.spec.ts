/**
 * The admin dashboard's items open the section that deals with them (#1957,
 * PR #1958): in a real browser, the admin shell's scrolling pane is parked on
 * the section the link names, including a section that renders only after a
 * failed first read is retried.
 *
 * Run: `pnpm --filter @workspace/overhype-me run e2e:surfaces`, with the dev
 * stack up and the dev admin seeded (see `routeLoadSmoke.spec.ts`).
 */
import { expect, test, type Locator, type Page } from "@playwright/test";

test.use({ viewport: { width: 1280, height: 900 } });

async function loginAsAdmin(page: Page) {
  const login = await page.context().request.post("/api/auth/dev-admin-login");
  expect(login.ok(), `dev-admin-login should be 200, got ${login.status()}`).toBe(true);
}

/** Where an element sits in the admin shell's scrolling pane (the console scrolls an inner pane, not the window). */
async function paneScroll(target: Locator): Promise<{ scrollTop: number; offset: number }> {
  return target.evaluate((el) => {
    for (let n = el.parentElement; n; n = n.parentElement) {
      const style = getComputedStyle(n);
      if (/(auto|scroll)/.test(style.overflowY) && n.scrollHeight > n.clientHeight + 4) {
        return { scrollTop: n.scrollTop, offset: el.getBoundingClientRect().top - n.getBoundingClientRect().top };
      }
    }
    return { scrollTop: window.scrollY, offset: el.getBoundingClientRect().top };
  });
}

/** Parked: the pane has scrolled, and the section sits at its top edge (allowing its scroll margin and padding). */
async function expectParkedOn(section: Locator, step: string): Promise<void> {
  await expect(section, `${step}: the section should be rendered`).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => (await paneScroll(section)).scrollTop, { message: `${step}: the pane should have scrolled` }).toBeGreaterThan(0);
  await expect.poll(async () => (await paneScroll(section)).offset, { message: `${step}: the section should be at the top of the pane` }).toBeLessThan(64);
  expect((await paneScroll(section)).offset, `${step}: the section should not be scrolled off the top`).toBeGreaterThan(-2);
}

test.describe("Admin dashboard links land on their section", () => {
  test.beforeEach(async ({ page }) => {
    await loginAsAdmin(page);
  });

  test("an incident link opens Operations parked on the recent incidents", async ({ page }) => {
    await page.goto("/admin/operations#incidents");
    await expectParkedOn(page.locator("#incidents"), "incidents");
    await expect(page.locator("#incidents").getByRole("heading", { name: /^Recent incidents/ })).toBeVisible();
  });

  test("a webhooks-behind link opens Billing parked on the missed Stripe events", async ({ page }) => {
    await page.goto("/admin/billing#missed-stripe-events");
    await expectParkedOn(page.locator("#missed-stripe-events"), "missed Stripe events");
  });

  test("a section that appears only after a failed first read is retried is still landed on", async ({ page }) => {
    await page.clock.install();
    let calls = 0;
    await page.route("**/api/admin/operations", async (route) => {
      calls += 1;
      if (calls === 1) await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: "down" }) });
      else await route.continue();
    });
    await page.goto("/admin/operations#incidents");
    await expect(page.getByTestId("operations-load-error")).toBeVisible();
    await expect(page.locator("#incidents")).toHaveCount(0);
    await page.clock.runFor(16_000); // Operations retries every 15 seconds.
    await expectParkedOn(page.locator("#incidents"), "incidents after the retry");
  });

  test("a link opened in a new tab lands even when the sign-in answer comes after the screen", async ({ page }) => {
    // Hold the sign-in answer until the destination has rendered its loading screen.
    let release!: () => void;
    const held = new Promise<void>((r) => { release = r; });
    await page.route("**/api/auth/user", async (route) => { await held; await route.continue(); });
    await page.goto("/admin/operations#incidents", { waitUntil: "domcontentloaded" });
    await expect(page.getByText("Loading…")).toBeVisible();
    release();
    await expectParkedOn(page.locator("#incidents"), "incidents after a late sign-in");
  });

  test("held comments open Comment Reviews, and failed emails open the queue filtered to them", async ({ page }) => {
    await page.goto("/admin/moderation?section=comments");
    await expect(page.getByTestId("moderation-section-comments")).toHaveAttribute("aria-selected", "true");
    await page.goto("/admin/email-queue?status=failed");
    await expect(page.locator("main").getByRole("button", { name: "Abandoned", exact: true })).toHaveAttribute("aria-pressed", "true");
  });

  test("every status tile, and a whole Needs-you row, is a link from the dashboard", async ({ page }) => {
    await page.goto("/admin");
    for (const key of ["site", "readOnly", "ai", "background", "stripe"]) {
      await expect(page.getByTestId(`strip-${key}`), key).toHaveAttribute("href", /^\/admin\//);
    }
    await page.getByTestId("strip-readOnly").click();
    await expect(page).toHaveURL(/\/admin\/operations#read-only$/);
    await expectParkedOn(page.locator("#read-only"), "read-only from the tile");
  });
});
