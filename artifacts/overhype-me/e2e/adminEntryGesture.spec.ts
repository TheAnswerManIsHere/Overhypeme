/**
 * Launch Phase 15, increment 2 — David's admin entry made safe, gesture
 * unchanged: triple-tap the wordmark and land on /admin, signed in as the
 * bootstrap admin.
 *
 * The session is now minted only by `POST /api/auth/dev-admin-login`, made
 * through the app's own fetch (so it passes the origin and CSRF checks), and
 * the route returns the session token in its body for the Replit canvas
 * iframe, which drops the cookie. The second test stands in for that iframe by
 * removing the session cookie from every response: the admin screens must still
 * open on the stored Bearer token alone.
 *
 * Run: `pnpm --filter @workspace/overhype-me run e2e:surfaces`, with the dev
 * stack up (ENABLE_DEV_ADMIN_LOGIN=true, ALLOWED_ORIGINS naming the app's
 * origin) and the dev admin seeded (see `routeLoadSmoke.spec.ts`).
 */
import { expect, test, type Page } from "@playwright/test";
import { seedIdentity } from "./helpers/identity";

const DESKTOP = { width: 1280, height: 900 };

async function tripleTapWordmark(page: Page): Promise<void> {
  await page.goto("/", { waitUntil: "domcontentloaded" });
  const wordmark = page.getByRole("link", { name: "Overhype.me" }).filter({ visible: true }).first();
  await expect(wordmark).toBeVisible();
  await wordmark.click({ clickCount: 3 });
}

async function expectAdminDashboard(page: Page): Promise<void> {
  await expect(page).toHaveURL(/\/admin\/?$/, { timeout: 30_000 });
  await expect(page.getByRole("heading", { name: "Access Denied" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: /^Needs you/ })).toBeVisible({ timeout: 30_000 });
}

test.describe("Admin entry: the wordmark triple-tap (Phase 15, increment 2)", () => {
  test("triple-tapping the wordmark signs in through the POST and lands on /admin", async ({ browser }) => {
    const context = await browser.newContext({ viewport: DESKTOP });
    const page = await context.newPage();
    await seedIdentity(page);

    const methods: string[] = [];
    page.on("request", (req) => {
      if (new URL(req.url()).pathname === "/api/auth/dev-admin-login") methods.push(req.method());
    });

    await tripleTapWordmark(page);
    await expectAdminDashboard(page);

    expect(methods, "the gesture makes exactly one POST and never a GET").toEqual(["POST"]);
    const stored = await page.evaluate(() => localStorage.getItem("auth_token"));
    expect(stored, "the token from the body is stored in the Bearer slot").toBeTruthy();
    await context.close();
  });

  test("with the cookie dropped, as in the Replit canvas, the stored Bearer token still opens /admin", async ({ browser, playwright }) => {
    const context = await browser.newContext({ viewport: DESKTOP });
    const page = await context.newPage();
    await seedIdentity(page);

    // Answer every API call from a request context of its own, so no
    // Set-Cookie reaches this browser (route.fetch() would share the
    // context's cookie jar), and hand the page the response without the
    // session cookie. Every call, not the sign-in alone: the pane drops the
    // cookie each time, and an admin request sets it again (Issue #2117).
    let dropped = 0;
    await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
      const req = route.request();
      const outside = await playwright.request.newContext();
      try {
        const response = await outside.fetch(req.url(), { method: req.method(), headers: await req.allHeaders(), data: req.postDataBuffer() ?? undefined });
        const headers = { ...response.headers() };
        const cookies = (headers["set-cookie"] ?? "").split("\n").filter(Boolean);
        const kept = cookies.filter((c) => !c.startsWith("sid="));
        dropped += cookies.length - kept.length;
        delete headers["set-cookie"];
        if (kept.length) headers["set-cookie"] = kept.join("\n");
        await route.fulfill({ status: response.status(), headers, body: await response.body() });
      } catch {
        // The page moved on while this call was in flight.
        await route.abort().catch(() => {});
      } finally {
        await outside.dispose();
      }
    });

    await tripleTapWordmark(page);
    await expectAdminDashboard(page);

    const sid = (await context.cookies()).find((c) => c.name === "sid");
    expect(sid, "the test really dropped the session cookie").toBeUndefined();
    await expect.poll(() => dropped, "the sign-in and at least one admin request each had their cookie dropped").toBeGreaterThan(1);
    await context.close();
  });

  test("a browser that lost the cookie but kept the token gets the same session's cookie back from an admin page (Issue #2117)", async ({ browser }) => {
    const context = await browser.newContext({ viewport: DESKTOP });
    const page = await context.newPage();
    await seedIdentity(page);
    await tripleTapWordmark(page);
    await expectAdminDashboard(page);
    const token = await page.evaluate(() => localStorage.getItem("auth_token"));
    expect(token).toBeTruthy();

    await context.clearCookies({ name: "sid" });
    await page.goto("/admin", { waitUntil: "domcontentloaded" });
    await expectAdminDashboard(page);
    await expect.poll(async () => (await context.cookies()).find((c) => c.name === "sid")?.value, "pictures send only the cookie, so it must be the token's session").toBe(token);
    await context.close();
  });
});
