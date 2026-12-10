/**
 * Dev cold-load request budget — the regression net for "the dev site hangs on
 * a white screen in a private window until it is reloaded a few times".
 *
 * The Vite dev server serves modules unbundled, and `optimizeDeps.noDiscovery`
 * (vite.config.ts) means a package is pre-bundled into one file only when it is
 * named in `optimizeDeps.include`. Every other package is served one file per
 * module: date-fns, framer-motion (with motion-dom and motion-utils), Sentry
 * and zod alone came to over a thousand requests on the home page. A browser
 * with a cold cache (a private window always has one) has to fetch all of them
 * before the first render, and iOS Safari over a phone connection stalls on a
 * graph that size; a reload gets further each time because part of it is now
 * cached.
 *
 * The invariant: a cold load of the home page requests a bounded number of
 * scripts. Measured 2026-12-10 on the dev site: about 1,390 before the fix;
 * about 250 after. The budget sits well above the fixed count, so ordinary
 * growth of the app's own source does not trip it, and well below the broken
 * count, so dropping a heavy package back to on-demand serving does.
 *
 * Runs against the Vite dev server like the rest of the smoke group; a fresh
 * browser context has an empty cache, which is what a private window has.
 */
import { test, expect } from "@playwright/test";

const SCRIPT_BUDGET = 500;

test("a cold load of the home page fetches a bounded number of scripts", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  const scripts: string[] = [];
  page.on("request", (request) => {
    if (request.resourceType() === "script") scripts.push(request.url());
  });

  await page.goto("/");
  // The app has mounted: the root holds rendered content, not nothing.
  await expect.poll(async () => page.locator("#root").evaluate((el) => el.childElementCount)).toBeGreaterThan(0);
  await page.waitForLoadState("networkidle");

  const byPackage = new Map<string, number>();
  for (const url of scripts) {
    const match = url.match(/node_modules\/(?:\.pnpm\/[^/]+\/node_modules\/)?((?:@[^/]+\/)?[^/?]+)/);
    const key = match ? match[1] : "(app source)";
    byPackage.set(key, (byPackage.get(key) ?? 0) + 1);
  }
  const heaviest = [...byPackage.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  expect(scripts.length, `scripts on a cold load; heaviest: ${JSON.stringify(heaviest)}`).toBeLessThanOrEqual(SCRIPT_BUDGET);

  await context.close();
});
