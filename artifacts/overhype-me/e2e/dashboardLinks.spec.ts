/**
 * The admin dashboard's items open the section that deals with them (#1957,
 * PR #1958): in a real browser, the admin shell's scrolling pane is parked on
 * the section the link names. What each link points at is
 * `dashboardModel.test.ts`; waiting for a section that arrives late, or for a
 * late sign-in, is `useLandOnFragment.test.tsx` and
 * `AdminLayout.landing.test.tsx`; the filtered queue and Comment Reviews are
 * `emailQueue.test.tsx` and `moderation.section.test.tsx`.
 *
 * Run: `pnpm --filter @workspace/overhype-me run e2e:surfaces`, with the dev
 * stack up and the dev admin seeded (see `routeLoadSmoke.spec.ts`).
 */
import { expect, test, type Locator } from "@playwright/test";

test.use({ viewport: { width: 1280, height: 900 } });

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
  await expect(section, `${step}: the section should be rendered`).toBeVisible();
  await expect
    .poll(async () => {
      const { scrollTop, offset } = await paneScroll(section);
      return scrollTop > 0 && offset > -2 && offset < 64 ? "parked" : `scrollTop ${scrollTop}, offset ${offset}`;
    }, { message: `${step}: the section should be at the top of the pane` })
    .toBe("parked");
}

test("a dashboard tile, an incident link and a missed-payments link each land on their section", async ({ page }) => {
  const login = await page.context().request.post("/api/auth/dev-admin-login");
  expect(login.ok(), `dev-admin-login should be 200, got ${login.status()}`).toBe(true);

  await page.goto("/admin");
  await page.getByTestId("strip-readOnly").click();
  await expect(page).toHaveURL(/\/admin\/operations#read-only$/);
  await expectParkedOn(page.locator("#read-only"), "the read-only tile");

  // Opened as a new tab opens them: a full page load.
  await page.goto("/admin/billing#missed-stripe-events");
  await expectParkedOn(page.locator("#missed-stripe-events"), "missed Stripe events");
  await page.goto("/admin/operations#incidents");
  await expectParkedOn(page.locator("#incidents"), "incidents");
});
