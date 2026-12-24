/**
 * Launch Phase 15, increment 2 — David's admin entry made safe, gesture
 * unchanged: triple-tap the wordmark and land on /admin, signed in as the
 * bootstrap admin.
 *
 * The session is minted only by `POST /api/auth/dev-admin-login`, made through
 * the app's own fetch (so it passes the origin and CSRF checks), and the route
 * returns the session token in its body for the Replit canvas iframe, which
 * drops the cookie. This test stands in for that iframe by removing the
 * session cookie from every response: the admin screens must still open on the
 * stored Bearer token alone. A browser that keeps the cookie needs less, so it
 * has no test of its own.
 *
 * Elsewhere: the three taps on a phone, `Navbar.phone.test.tsx`; the cookie the
 * server gives back beside a token (Issue #2117), `devAdminCookie.security.test.ts`.
 *
 * Run: `pnpm --filter @workspace/overhype-me run e2e:surfaces`, with the dev
 * stack up (ENABLE_DEV_ADMIN_LOGIN=true, ALLOWED_ORIGINS naming the app's
 * origin) and the dev admin seeded (see `routeLoadSmoke.spec.ts`).
 */
import { expect, test } from "@playwright/test";
import { seedIdentity } from "./helpers/identity";

test.use({ viewport: { width: 1280, height: 900 } });

test("triple-tapping the wordmark signs in by one POST and opens /admin on the stored token, with every session cookie dropped", async ({ context, page, playwright }) => {
  await seedIdentity(page);

  // Answer every API call from a request context of its own, so no
  // Set-Cookie reaches this browser (route.fetch() would share the
  // context's cookie jar), and hand the page the response without the
  // session cookie. Every call, not the sign-in alone: the pane drops the
  // cookie each time, and an admin request sets it again (Issue #2117).
  let dropped = 0;
  const signIns: string[] = [];
  await page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
    const req = route.request();
    if (new URL(req.url()).pathname === "/api/auth/dev-admin-login") signIns.push(req.method());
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

  await page.goto("/", { waitUntil: "domcontentloaded" });
  const wordmark = page.getByRole("link", { name: "Overhype.me" }).filter({ visible: true }).first();
  await expect(wordmark).toBeVisible();
  await wordmark.click({ clickCount: 3 });

  await expect(page).toHaveURL(/\/admin\/?$/);
  // The dashboard's own read answered as the admin, not only the frame.
  await expect(page.getByRole("heading", { name: /^Needs you/ })).toBeVisible();
  expect(signIns, "the gesture makes exactly one POST and never a GET").toEqual(["POST"]);
  expect((await context.cookies()).find((c) => c.name === "sid"), "the test really dropped the session cookie").toBeUndefined();
  await expect.poll(() => dropped, "the sign-in and at least one admin request each had their cookie dropped").toBeGreaterThan(1);
});
