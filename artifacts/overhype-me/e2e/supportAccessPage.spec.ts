/**
 * The standalone Allow and Stop pages of sign in as a member (plan
 * docs/plans/PLAN_ADMIN_USERS_SUPPORT.md, increment 5): one file,
 * public/support-access.html, at /support-access/allow and /stop. Opening a
 * page reads only (a POST with the token alone); only its button acts. The
 * token rides in the fragment, so it is never in a request line. No other
 * request is made: no app shell, so no account state can redirect a member
 * away, and no analytics. The token endpoint is answered here by a stand-in;
 * what the real endpoint does with a token is asserted in the API suite,
 * `supportViewing.test.ts`.
 *
 * Run: `pnpm --filter @workspace/overhype-me run e2e:surfaces`, with the dev
 * stack up (same prerequisites as the other suites; see `routeLoadSmoke.spec.ts`).
 */
import { expect, test, type Page } from "@playwright/test";

type Body = { token?: string; approve?: boolean; stop?: boolean };

async function standIn(page: Page, kind: "allow" | "stop", answers: { read: object; act?: object }) {
  const seen = { bodies: [] as Body[], urls: [] as string[], other: [] as string[] };
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    seen.urls.push(url.pathname + url.search);
    if (url.pathname === `/support-access/${kind}`) return route.continue();
    if (url.pathname !== `/api/support-access/${kind}`) { seen.other.push(url.href); return route.abort("blockedbyclient"); }
    const body = route.request().postDataJSON() as Body;
    seen.bodies.push(body);
    const acting = body.approve === true || body.stop === true;
    return route.fulfill({ status: 200, json: acting ? answers.act : answers.read });
  });
  return seen;
}

test("Allow: opening reads only and names who asked; the button approves", async ({ page }) => {
  const seen = await standIn(page, "allow", {
    read: { state: "pending", adminName: "Sam", requestExpiresAt: "2099-01-01T00:00:00Z" },
    act: { state: "allowed", accessExpiresAt: "2099-01-02T00:00:00Z" },
  });
  await page.goto("/support-access/allow#t=tok-1");
  await expect(page.getByText(/Sam, from the Overhype\.me team, would like to see your account/)).toBeVisible();
  expect(seen.bodies).toEqual([{ token: "tok-1" }]);
  await page.getByRole("button", { name: "Allow for 24 hours" }).click();
  await expect(page.getByRole("heading", { name: "You allowed it" })).toBeVisible();
  expect(seen.bodies[1]).toEqual({ token: "tok-1", approve: true });
  expect(seen.urls.some((u) => u.includes("tok-1")), "the token is never in a request line").toBe(false);
  expect(seen.other, "no request beyond the page and its endpoint").toEqual([]);
});

test("Allow: an ended link says so and offers nothing", async ({ page }) => {
  await standIn(page, "allow", { read: { state: "unavailable" } });
  await page.goto("/support-access/allow#t=tok-2");
  await expect(page.getByRole("heading", { name: "This link has ended" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Allow for 24 hours" })).toBeHidden();
});

test("Stop: says until when, and stops on the button", async ({ page }) => {
  const seen = await standIn(page, "stop", {
    read: { state: "active", accessExpiresAt: "2099-01-02T00:00:00Z" },
    act: { state: "stopped" },
  });
  await page.goto("/support-access/stop#t=tok-3");
  await page.getByRole("button", { name: "Stop access now" }).click();
  await expect(page.getByRole("heading", { name: "Stopped" })).toBeVisible();
  expect(seen.bodies).toEqual([{ token: "tok-3" }, { token: "tok-3", stop: true }]);
});
