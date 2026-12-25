/**
 * An admin viewing the site as a user, end to end (PR425 steps 6 to 12): the
 * server withdraws the Admin row's features, a real screen follows, the console
 * says what is going on instead of refusing, and Resume admin brings both back.
 *
 * The pieces are held closer to the code: who sees the console and what stands
 * in for it (`AdminLayout.shell.test.tsx`), Profile's way in, admin alerts and
 * photo (`Profile.header.test.tsx`, `AdminNotificationsCard.test.tsx`), the
 * Features grid (`features.test.tsx`; its refusal of a write,
 * `routes.adminConfig.levers.test.ts`), and which row the resolver reads
 * (`featureAccess.integration.test.ts`). What only this sees is that they meet:
 * the toggle, the reload and the next page agree about who is looking.
 *
 * No assertion depends on database state it did not establish: the grid is in
 * code (`ENTITLEMENT_GRID`), and the one account-row fact this rests on, that
 * the admin's stored tier does not grant the feature by itself, is checked.
 */
import { expect, test, type Page } from "@playwright/test";

import { csrfToken } from "./helpers/testAccounts";
import { factDetail, stubPublicFacts } from "./helpers/apiStubs";

/** The feature the server's answer is read by: the Overhype builder's Private option. */
const FEATURE = "overhype_private_visibility";

/** The server's answer for this session, through the context's own client: a page's fetch is aborted by a reload. */
async function session(page: Page): Promise<{ tier: string; allowed: boolean }> {
  const body = await (await page.context().request.get("/api/auth/user")).json();
  return { tier: body.user?.membershipTier, allowed: body.entitlements?.[FEATURE]?.allowed === true };
}

/** The builder's Private option. The fact is stubbed, so the check needs no fact row. */
async function builderPrivateOption(page: Page) {
  await page.goto("/facts/551/overhype");
  const option = page.getByTestId("overhype-visibility-private");
  // Gate on the control itself, so an unrendered page cannot read as "not greyed".
  await expect(option).toBeVisible();
  return option;
}

test("viewing as a user withdraws the admin's features, the console explains it, and Resume admin restores both", async ({ page }) => {
  const login = await page.context().request.post("/api/auth/dev-admin-login");
  expect(login.ok(), `dev-admin-login should be 200, got ${login.status()}`).toBe(true);
  await stubPublicFacts(page, { facts: [factDetail({ id: 551, text: "{NAME} makes onions cry." })] });

  // The premise: the Admin row grants the feature and the account's own tier does not.
  const { permissions } = (await (await page.context().request.get("/api/admin/feature-flags")).json()) as { permissions: Array<{ tier: string; featureKey: string; enabled: boolean }> };
  const { tier } = await session(page);
  const grants = (t: string) => permissions.find((p) => p.tier === t && p.featureKey === FEATURE)?.enabled;
  expect([grants("admin"), grants("registered"), grants(tier)], `the grid, for admin, registered and this account's own ${tier}`).toEqual([true, false, false]);

  expect((await session(page)).allowed, "in admin mode the Admin row grants it").toBe(true);
  await expect(await builderPrivateOption(page), "and Private is offered").not.toHaveAttribute("aria-disabled", "true");

  const toggled = await page.context().request.post("/api/auth/toggle-admin-mode", { headers: { "X-CSRF-Token": await csrfToken(page) } });
  expect((await toggled.json()).adminModeActive, "the session now views as a user").toBe(false);
  expect((await session(page)).allowed, "the server withdraws it, not only the page").toBe(false);
  await expect(await builderPrivateOption(page), "Private is greyed, as a registered member sees it").toHaveAttribute("aria-disabled", "true");

  // The way back an admin takes: Profile's Admin Panel, then Resume admin.
  await page.goto("/profile");
  await page.getByTestId("profile-admin-panel").click();
  await expect(page.getByRole("heading", { name: "Viewing as a user" })).toBeVisible();
  await expect(page.getByText("Access Denied"), "never told they are refused").toHaveCount(0);
  await page.getByTestId("admin-resume").click();
  await expect(page.getByRole("link", { name: /Queue Health/ }), "the console is back").toBeVisible();
  expect((await session(page)).allowed, "and so is the feature").toBe(true);
});
