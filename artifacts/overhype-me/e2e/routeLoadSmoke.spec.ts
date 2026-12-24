/**
 * Dev route-load smoke test — the regression net for the crash/reload-loop
 * bug class (see docs/ai-context/known-failure-patterns.md →
 * "Self-retriggering recovery with no bounded exit").
 *
 * What this guards:
 *   The July 2026 crash loop was two infra bugs neither safety net caught:
 *     - a lazy-route chunk failing to load (Vite dev server flapping under an
 *       esbuild OS-thread panic on heavy admin deps), and
 *     - `lazyWithRetry` turning that into an infinite `window.location.reload()`
 *       loop, sometimes settling into the Sentry "Something broke" boundary.
 *   Neither diff review nor product-testing exercises "does every route
 *   actually load in the dev server without looping or erroring." This does.
 *
 * For each heavy route it asserts, against the running dev server:
 *   1. The navigation is served (no 5xx).
 *   2. The lazy chunk actually resolved — the route rendered real content, not
 *      the empty Suspense fallback (`<div aria-busy="true">`).
 *   3. No reload loop — the page does not keep issuing full document loads
 *      after it settles (this is the direct `lazyWithRetry`-loop detector).
 *   4. No Sentry error boundary ("Something broke").
 *   5. No dynamic-import failure surfaced to the console / as a page error
 *      ("Failed to fetch dynamically imported module" and friends).
 *
 * If someone regresses `vite.config.ts` optimizeDeps (dropping recharts /
 * lucide-react back to on-demand), loading /admin/moderation will again trip
 * the esbuild burst and this test fails on assertions 1–2. If someone weakens
 * the `lazyWithRetry` cooldown, assertion 3 fails.
 *
 * Prereqs to run (same shape as the other e2e specs):
 *   1. Both dev workflows up:
 *        - artifacts/api-server: API Server  (port 8080, proxied via /api)
 *        - artifacts/overhype-me: web         (Vite dev server)
 *   2. Chromium installed once: `pnpm exec playwright install chromium`
 *   3. Run: `pnpm --filter @workspace/overhype-me run e2e:smoke`
 *
 * Auth: same dev-only bypass the other specs use — `POST /api/auth/dev-admin-login`
 * sets the `sid` session cookie so the admin routes render past the AdminLayout
 * gate instead of "Access Denied".
 */

import { expect, test, type Page } from "@playwright/test";

interface SmokeRoute {
  path: string;
  name: string;
  /** Admin routes render inside AdminLayout and require the admin session. */
  admin: boolean;
}

/**
 * The heavy routes that matter for this bug class. The admin pages import
 * recharts (a forest of d3-* subpackages) and lucide-react (thousands of icon
 * modules) — exactly the on-demand-transform burst that panicked esbuild.
 * /admin/moderation is the specific page the incident was reported on.
 */
const ROUTES: SmokeRoute[] = [
  { path: "/", name: "Home", admin: false },
  { path: "/goat", name: "Facts · G.O.A.T", admin: false },
  { path: "/admin/moderation", name: "Admin · Moderation", admin: true },
  { path: "/admin/facts", name: "Admin · Facts", admin: true },
  { path: "/admin/billing", name: "Admin · Billing", admin: true },
  { path: "/admin/eval", name: "Admin · Eval Dashboard", admin: true },
  // Help carries the largest generated payload in the console (the manual is
  // ~160 KB of prose across 13 dynamically-imported chunks), so it is exactly
  // the shape that trips the lazy-chunk failure class this spec guards.
  { path: "/admin/help", name: "Admin · Help", admin: true },
  { path: "/admin/help/11-admin-console", name: "Admin · Help chapter", admin: true },
];

/** Console / pageerror strings that mean a lazy chunk failed to load. */
const DYNAMIC_IMPORT_FAILURE =
  /failed to fetch dynamically imported module|error loading dynamically imported module|importing a module script failed|unable to preload/i;

/**
 * Attaches listeners that record any dynamic-import failure surfaced either as
 * a console error or an uncaught page error. Returns a live array of matches.
 */
function collectChunkFailures(page: Page): string[] {
  const failures: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error" && DYNAMIC_IMPORT_FAILURE.test(msg.text())) {
      failures.push(`console: ${msg.text()}`);
    }
  });
  page.on("pageerror", (err) => {
    if (DYNAMIC_IMPORT_FAILURE.test(err.message)) {
      failures.push(`pageerror: ${err.message}`);
    }
  });
  return failures;
}

test.describe("Taxonomy Health is gone (plan PLAN_FACT_LIFECYCLE_REBUILD.md, 2A)", () => {
  test("its address answers Page Not Found and no admin link leads to it", async ({ page, context }) => {
    expect((await context.request.post("/api/auth/dev-admin-login")).ok()).toBe(true);
    await page.goto("/admin/facts", { waitUntil: "domcontentloaded" });
    await expect(page.locator("nav").first(), "the admin console renders").toBeVisible({ timeout: 20_000 });
    await expect(page.locator('a[href="/admin/taxonomy-health"]'), "no link to Taxonomy Health").toHaveCount(0);
    await expect(page.getByText("Taxonomy Health", { exact: true }), "no Taxonomy Health label").toHaveCount(0);

    await page.goto("/admin/taxonomy-health", { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("not-found"), "the old address is not a page").toBeVisible({ timeout: 20_000 });
    const api = await context.request.get("/api/admin/taxonomy-health/summary");
    expect(api.status(), "its API is gone too").toBe(404);
  });

  test("the Facts page's Utilities tab holds the gag fold, and no taxonomy backfill", async ({ page, context }) => {
    expect((await context.request.post("/api/auth/dev-admin-login")).ok()).toBe(true);
    await page.goto("/admin/facts", { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Utilities", exact: true }).click();
    const utilities = page.getByTestId("facts-utilities");
    await expect(utilities.getByTestId("gag-fold-panel"), "the gag fold moved here").toBeVisible({ timeout: 20_000 });
    await expect(utilities.getByRole("button", { name: /backfill enrichment/i }), "the taxonomy backfill is gone").toHaveCount(0);
  });
});

test.describe("Route-load smoke — no crash/reload loop, no error boundary", () => {
  test.beforeEach(async ({ context }) => {
    // Authenticate as admin so the admin routes render their real content
    // rather than the AdminLayout "Access Denied" gate.
    const loginRes = await context.request.post("/api/auth/dev-admin-login");
    expect(
      loginRes.ok(),
      `dev-admin-login should be 200, got ${loginRes.status()}`,
    ).toBe(true);
  });

  for (const route of ROUTES) {
    test(`${route.name} (${route.path}) loads without looping or erroring`, async ({ page }) => {
      const chunkFailures = collectChunkFailures(page);

      // Count full document loads. The initial navigation fires one; a
      // lazyWithRetry reload loop fires many. SPA client-side navigation does
      // NOT fire 'load', so this only ever counts real full-page (re)loads.
      let loadCount = 0;
      page.on("load", () => { loadCount += 1; });

      // 1. The navigation itself must be served (the SPA index; the route is
      //    then client-rendered). A 5xx here means the dev server is down.
      const resp = await page.goto(route.path, { waitUntil: "domcontentloaded" });
      expect(
        resp?.status() ?? 0,
        `${route.path} should be served, got HTTP ${resp?.status()}`,
      ).toBeLessThan(400);
      // The initial navigation's own 'load' fires only once every subresource
      // has settled, which can be after the content check below. Wait for it,
      // so it is counted before the sample and never read as a reload inside
      // the observation window (#744: the Taxonomy Health flake, #758 and #765).
      await page.waitForLoadState("load");

      // 4. No Sentry error boundary. Check early and again after settling.
      await expect(
        page.getByText("Something broke"),
        `${route.path} hit the Sentry error boundary`,
      ).toHaveCount(0);

      // 2. The lazy chunk resolved and the route rendered real content — not
      //    the empty Suspense fallback (`<div aria-busy="true">` has no text).
      //    For admin routes, the AdminLayout <nav> is the stable signal and
      //    "Access Denied" must be absent.
      if (route.admin) {
        await expect(
          page.locator("nav").first(),
          `${route.path} should render the AdminLayout nav`,
        ).toBeVisible({ timeout: 20_000 });
        await expect(
          page.getByText("Access Denied"),
          `${route.path} should be authorized (admin session)`,
        ).toHaveCount(0);
      }
      await expect
        .poll(async () => (await page.locator("body").innerText()).trim().length, {
          timeout: 20_000,
          message: `${route.path} rendered no content — likely stuck in the Suspense fallback (chunk never loaded)`,
        })
        .toBeGreaterThan(20);

      // 3. Reload-loop detector: sample the load count, wait, and assert no
      //    NEW full loads happened in the observation window. A settled page
      //    stays flat; an active lazyWithRetry loop keeps incrementing at its
      //    ~1.3s cadence. (Tolerates a single legitimate settling reload by
      //    only requiring *stability*, not loadCount === 1.)
      const settledLoads = loadCount;
      await page.waitForTimeout(4_000);
      expect(
        loadCount,
        `${route.path} kept reloading (${settledLoads} → ${loadCount} full loads in 4s) — reload loop not contained`,
      ).toBe(settledLoads);

      // 4 (again) + 5. No error boundary appeared while we watched, and no
      //    dynamic-import failure was ever surfaced.
      await expect(
        page.getByText("Something broke"),
        `${route.path} fell into the Sentry error boundary after settling`,
      ).toHaveCount(0);
      expect(
        chunkFailures,
        `${route.path} surfaced dynamic-import failures:\n${chunkFailures.join("\n")}`,
      ).toEqual([]);
    });
  }
});

// ── #631 7b — the Facts page and the fact lifecycle (PR228, PR242) ──────────
//
// The dev stack's database holds no live fact and cannot make one: going live
// takes the AI prep pipeline, and a staging fact's prep never finishes with no
// AI key. So the facts these tests open are stubbed reads, and their writes
// are answered by `stubFactWrites` the way `routes/admin.ts` answers them.
// Bulk import is the exception: it runs against the real server.
import type { Route } from "@playwright/test";
import { adminFactRow, enrichmentWithConcept, stubAdminFacts, type AdminFactRow } from "./helpers/adminStubs";

function fulfill(route: Route, body: unknown, status = 200): Promise<void> {
  return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
}

/**
 * Answers the fact sheet's writes for stubbed facts as the server does
 * (routes/admin.ts; lib/factSheet.ts; lib/factLifecycle.ts): the hashtag and
 * humor-note saves, and Deactivate and Reactivate, which turn the row off and
 * on so the sheet reads it back.
 * Register after `stubAdminFacts`.
 */
async function stubFactWrites(page: Page, rows: AdminFactRow[]) {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const writes: { id: number; method: string; sub: string; body: unknown }[] = [];
  await page.route(/\/api\/admin\/facts\/(\d+)(\/[a-z-]+)?(\?.*)?$/, async (route) => {
    const req = route.request();
    const m = /\/api\/admin\/facts\/(\d+)(\/[a-z-]+)?$/.exec(new URL(req.url()).pathname)!;
    const row = byId.get(Number(m[1]));
    const method = req.method();
    if (!row || method === "GET") return route.fallback();
    const sub = m[2] ?? "";
    const body = req.postData() ? req.postDataJSON() : undefined;
    writes.push({ id: row.id, method, sub, body });
    if (method === "PUT" && sub === "/hashtags") return fulfill(route, { hashtags: [...(body as { hashtags: string[] }).hashtags].sort() });
    if (method === "PUT" && sub === "/humor-note") return fulfill(route, { humorNote: { text: (body as { text: string }).text, approvedAt: new Date().toISOString() } });
    if (method === "POST" && sub === "/deactivate") { row.isActive = false; return fulfill(route, { isActive: false }); }
    if (method === "POST" && sub === "/reactivate") { row.isActive = true; return fulfill(route, { isActive: true }); }
    return route.fallback();
  });
  return { writes };
}

async function openSheet(page: Page, id: number, text: string) {
  await page.getByTestId(`fact-row-${id}`).click();
  const sheet = page.getByTestId("fact-sheet");
  await expect(sheet.getByTestId("sheet-wording")).toHaveText(text);
  return sheet;
}

test.describe("7b — Facts page and fact lifecycle (PR228, PR242)", () => {
  test.beforeEach(async ({ context, page }) => {
    const login = await context.request.post("/api/auth/dev-admin-login");
    expect(login.ok(), `dev-admin-login should be 200, got ${login.status()}`).toBe(true);
    await page.setViewportSize({ width: 1280, height: 900 });
  });

  test("the fact sheet: the wording is read-only; hashtags and the humor note save at once; the taxonomy keeps Re-run and its history", async ({ page }) => {
    const LIVE = "{NAME} w1 outran the sunrise.";
    const live = adminFactRow({ id: 96201, text: LIVE });
    await stubAdminFacts(page, [{ row: live, enrichment: enrichmentWithConcept("{NAME} sprints past the rising sun.") }]);
    const server = await stubFactWrites(page, [live]);
    // Its taxonomy run history (increment 2.1b): a failed Re-run after the stored one.
    await page.route("**/api/admin/facts/96201/taxonomy-runs", (route) => route.fulfill({ json: { runs: [
      { id: 2, outcome: "failed", origin: "rerun", output: null, error: "the classifier timed out", requestedByName: "Raena Admin", createdAt: "2026-11-21T10:00:00Z" },
      { id: 1, outcome: "ok", origin: "provisional_approval", output: null, error: null, requestedByName: null, createdAt: "2026-11-20T10:00:00Z" },
    ] } }));

    await page.goto("/admin/facts");
    const sheet = await openSheet(page, 96201, LIVE);

    // The wording is shown, and no box anywhere on the Overview edits it.
    const identity = sheet.getByTestId("sheet-group-identity");
    await expect(identity.locator("input, textarea, select"), "no box edits the wording or the counters").toHaveCount(0);

    // A hashtag added saves at once (plan item 20).
    const tags = sheet.getByTestId("sheet-group-hashtags");
    await tags.getByPlaceholder("Add hashtag…").fill("sunrise");
    await tags.getByRole("button", { name: "Add", exact: true }).click();
    await expect(sheet.getByTestId("sheet-hashtags-status")).toHaveText("Saved");
    expect(server.writes.at(-1), "the save sends the whole list").toMatchObject({ method: "PUT", sub: "/hashtags", body: { hashtags: ["legend", "sunrise"] } });

    // The humor note saves at once, and says the gags stay as they are.
    await sheet.getByTestId("sheet-tab-reading").click();
    await expect(sheet.getByTestId("sheet-humor-note")).toContainText("the published gags stay as they are");
    await sheet.getByRole("textbox", { name: "Humor note" }).fill("The sun is the one losing.");
    await sheet.getByTestId("sheet-save-note").click();
    await expect(sheet.getByTestId("sheet-humor-note")).toContainText("Saved");
    expect(server.writes.at(-1)).toMatchObject({ method: "PUT", sub: "/humor-note", body: { text: "The sun is the one losing." } });

    // The AI taxonomy is read-only and keeps Re-run (plan 2A) and its history.
    const taxonomy = sheet.getByTestId("fact-taxonomy-panel");
    await expect(taxonomy.getByTestId("taxonomy-summary"), "the stored taxonomy is shown").toBeVisible();
    await expect(taxonomy.getByTestId("taxonomy-rerun"), "the taxonomy keeps Re-run").toBeEnabled();
    const runs = taxonomy.getByTestId("taxonomy-run");
    await expect(runs, "every run is listed, failures included").toHaveCount(2);
    await expect(runs.first(), "newest first, with who asked").toContainText("Failed");
    await expect(runs.first()).toContainText("Re-run, by Raena Admin");
    await expect(runs.first().getByTestId("taxonomy-run-error")).toHaveText("the classifier timed out");
    await expect(taxonomy.getByRole("button", { name: /save enrichment|revert to ai/i }), "nothing saves or overrides the taxonomy").toHaveCount(0);
  });

  test("PR242 7 — a live fact's sheet offers Deactivate, a deactivated one Reactivate, and neither offers Send Back or Resubmit (plan 1H, 3B)", async ({ page }) => {
    const ROOT = "{NAME} w1 juggles thunderstorms.";
    const INACTIVE = "{NAME} w1 once out-stared a glacier.";
    const root = adminFactRow({ id: 96301, text: ROOT });
    const inactive = adminFactRow({ id: 96302, text: INACTIVE, isActive: false });
    await stubAdminFacts(page, [
      { row: root, enrichment: enrichmentWithConcept("{NAME} tosses three storm clouds.") },
      { row: inactive, enrichment: enrichmentWithConcept("{NAME} glares at an iceberg.") },
    ]);
    const server = await stubFactWrites(page, [root, inactive]);

    await page.goto("/admin/facts");
    let sheet = await openSheet(page, 96301, ROOT);
    await expect(sheet.getByTestId("sheet-status")).toHaveText("Live");
    await expect(page.getByTestId("send-back-button"), "Send Back to Review is removed").toHaveCount(0);
    await expect(page.getByTestId("resubmit-for-moderation-button"), "Resubmit for Moderation is removed").toHaveCount(0);
    // The confirmation says what Deactivate keeps and that it can be undone, before the admin presses it.
    await sheet.getByTestId("deactivate-fact-button").click();
    await expect(sheet.getByTestId("sheet-deactivate-confirm")).toContainText("It can be reactivated later.");
    await sheet.getByTestId("deactivate-fact-confirm").click();
    await expect(sheet.getByTestId("sheet-status"), "the sheet reads the fact back deactivated").toHaveText("Deactivated");
    expect(server.writes.at(-1)).toMatchObject({ id: 96301, method: "POST", sub: "/deactivate" });
    await expect(sheet.getByTestId("deactivate-fact-button"), "a deactivated fact is not offered Deactivate").toHaveCount(0);
    await sheet.getByRole("button", { name: "Close the fact sheet" }).click();

    sheet = await openSheet(page, 96302, INACTIVE);
    await expect(sheet.getByTestId("sheet-status")).toHaveText("Deactivated");
    await expect(sheet.getByTestId("deactivate-fact-button")).toHaveCount(0);
    await expect(page.getByTestId("resubmit-for-moderation-button")).toHaveCount(0);
    await expect(page.getByText(/through moderation|re-moderate/i), "no hint points at a removed route").toHaveCount(0);
    await expect(page.getByRole("button", { name: /add variant/i })).toHaveCount(0);
    // Reactivate brings it back (oracle item 21); the server's rule-12 refusal is the API tests'.
    await sheet.getByTestId("reactivate-fact-button").click();
    await expect(sheet.getByTestId("sheet-status"), "the sheet reads the fact back live").toHaveText("Live");
    expect(server.writes.at(-1)).toMatchObject({ id: 96302, method: "POST", sub: "/reactivate" });
  });

  // Plan PLAN_FACT_LIFECYCLE_REBUILD.md, item 1 (Issue #1018, increment 1.4):
  // the submission form is the only way a fact enters; the three imports are gone.
  test("the Facts page offers no bulk import, and the import routes are gone", async ({ page, context }) => {
    await page.goto("/admin/facts");
    await page.locator("main").getByRole("button", { name: "Utilities", exact: true }).click();
    await expect(page.getByText("Bulk Import", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Import Facts" })).toHaveCount(0);
    await expect(page.getByPlaceholder(/can sneeze with their eyes open/)).toHaveCount(0);
    const csrf = (await context.cookies()).find((c) => c.name === "csrf_token")?.value ?? "";
    for (const [path, data] of [["/api/admin/facts/import", { facts: ["{NAME} gone."] }], ["/api/admin/facts/import-csv", { csv: "{NAME} gone." }], ["/api/admin/import/facts", [{ text: "{NAME} is gone for good." }]]] as const) {
      const res = await context.request.post(path, { headers: { "x-csrf-token": csrf }, data });
      expect(res.status(), `${path} no longer exists`).toBe(404);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// #631 increment 7b: the admin screens in regular use, asserted in the terms
// their UAT steps use. Each test names the steps it answers. State is set up
// through the real API as the dev admin; the only stubs are the grace-sweep
// status (whose Healthy / amber / drifted states a fresh stack cannot honestly
// reach) and one injected Email Queue row (a real job would need an email
// send), each said where it is made.
// ─────────────────────────────────────────────────────────────────────────────

import { FREE_ACCOUNT, PAID_ACCOUNT, csrfToken } from "./helpers/testAccounts";
import { followSeededInvite } from "./helpers/seedInvite";

/**
 * Non-2xx answers an ordinary load gets on this stack by design: none since
 * the home page's random fact, which answered 404 on an empty catalogue, was
 * removed (Issue #1616). Kept as the one place to name such an answer.
 */
const EXPECTED_NON_2XX: { method: string; path: string; status: number }[] = [];

/**
 * Records every /api/ response, every uncaught page error and every console
 * error, and how many /api/ requests are still in flight, windowed per
 * navigation: `begin()` before each `goto` opens a route's window, so a route
 * is judged only on what happened while it loaded and cannot borrow an earlier
 * route's.
 */
function trackApi(page: Page) {
  const responses: { method: string; url: string; status: number }[] = [];
  const pageErrors: string[] = [];
  const consoleErrors: { text: string; url: string }[] = [];
  let inFlight = 0;
  let mark = { responses: 0, pageErrors: 0, consoleErrors: 0 };
  const isApi = (url: string) => new URL(url).pathname.startsWith("/api/");
  const expected = (r: { method: string; url: string; status: number }) =>
    EXPECTED_NON_2XX.some((e) => e.method === r.method && e.path === new URL(r.url).pathname && e.status === r.status);
  page.on("request", (r) => { if (isApi(r.url())) inFlight += 1; });
  page.on("requestfinished", (r) => { if (isApi(r.url())) inFlight -= 1; });
  page.on("requestfailed", (r) => { if (isApi(r.url())) inFlight -= 1; });
  page.on("response", (r) => { if (isApi(r.url())) responses.push({ method: r.request().method(), url: r.url(), status: r.status() }); });
  page.on("pageerror", (e) => pageErrors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error") consoleErrors.push({ text: m.text(), url: m.location().url }); });
  const mine = () => responses.slice(mark.responses);
  return {
    begin: () => { mark = { responses: responses.length, pageErrors: pageErrors.length, consoleErrors: consoleErrors.length }; },
    /**
     * Waits until this route has answered at least one API call and nothing has
     * been in flight across three consecutive polls — a single zero can be the
     * gap before the page's effects issue their fetches — or a 429 or another
     * unexpected failure arrived, which a client may retry forever.
     */
    settled: () => {
      let quiet = 0;
      return expect
        .poll(() => {
          if (mine().some((r) => r.status === 429 || (r.status >= 400 && !expected(r)))) return true;
          quiet = inFlight === 0 && mine().length > 0 ? quiet + 1 : 0;
          return quiet >= 3;
        }, { timeout: 30_000, intervals: [250], message: "this route's API requests never started, or never settled" })
        .toBe(true);
    },
    throttled: () => mine().filter((r) => r.status === 429).map((r) => r.url),
    /** API calls this route made that failed (4xx or 5xx), other than the expected ones above. */
    failed: () => mine().filter((r) => r.status >= 400 && !expected(r)).map((r) => `${r.status} ${r.method} ${r.url}`),
    pageErrors: () => pageErrors.slice(mark.pageErrors),
    /**
     * Console errors from the app's own origin. Third-party scripts (analytics,
     * ads) are left out: they can fail on a CI runner for reasons unrelated to
     * the app. The browser's own "Failed to load resource" line for an expected
     * answer is left out too; for any other failed call it stays, beside `failed()`.
     */
    consoleErrors: () => {
      const origin = new URL(page.url()).origin;
      const expectedUrls = new Set(mine().filter(expected).map((r) => r.url));
      return consoleErrors
        .slice(mark.consoleErrors)
        .filter((c) => !c.url || new URL(c.url).origin === origin)
        .filter((c) => !(c.text.startsWith("Failed to load resource") && expectedUrls.has(c.url)))
        .map((c) => `${c.text} (${c.url || "no source"})`);
    },
  };
}

/** PR425 R7: an admin screen renders inside the AdminLayout, authorized, with no error boundary. */
async function expectAdminScreen(page: Page, path: string) {
  await page.goto(path, { waitUntil: "domcontentloaded" });
  await expect(page.locator("nav").first(), `PR425 R7: ${path} should render the AdminLayout nav`).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("heading", { name: "Access Denied" }), `PR425 R7: ${path} should be authorized`).toHaveCount(0);
  await expect
    .poll(async () => (await page.locator("main").innerText()).trim().length, { message: `PR425 R7: ${path} rendered no content` })
    .toBeGreaterThan(20);
  await expect(page.getByText("Something broke"), `PR425 R7: ${path} hit the error boundary`).toHaveCount(0);
}

test.describe("7b — admin screens in regular use (PR287, PR288, PR293, PR308, PR425)", () => {
  // PR425 R1, PR308 step 1 and R2. Deliberately NOT signed in: the smoke above
  // signs in as admin before every route, so it never sees what a visitor sees.
  test("logged out, the ordinary and feed routes load with no sign-in wall, no error and no redirect", async ({ page }) => {
    const api = trackApi(page);
    for (const path of ["/", "/goat", "/library"]) {
      api.begin();
      await page.goto(path, { waitUntil: "domcontentloaded" });
      if (path === "/") {
        // A first-time visitor meets the welcome screen, with the live #1 fact (Issue #1731).
        await expect(page.getByTestId("welcome-screen").first(), "PR425 R1: / should render the welcome screen for a first-time logged-out visitor").toBeVisible({ timeout: 20_000 });
        await expect(page.getByPlaceholder("Enter your password"), "PR425 R1: / should not put a sign-in wall in front of a logged-out visitor").toHaveCount(0);
        await api.settled();
        expect(new URL(page.url()).pathname, "PR308 step 1: / should stay on its own address behind the welcome screen").toBe("/");
        // Leaving it loads the Facts page, whose bare address opens a tab (Issue #1616): G.O.A.T on this stack, where nothing is hot.
        await page.getByRole("button", { name: "Just look around" }).click();
        await expect(page.getByTestId("fact-list"), "PR425 R1: / should open the Facts page once the visitor leaves the welcome screen").toBeVisible({ timeout: 20_000 });
        await page.waitForURL((u) => u.pathname === "/goat");
      }
      await expect
        .poll(async () => (await page.locator("body").innerText()).trim().length, { message: `${path} rendered no content` })
        .toBeGreaterThan(20);
      await api.settled();
      expect(api.throttled(), `PR308 step 1 / R2: no API response while loading ${path} should be a 429`).toEqual([]);
      expect(api.failed(), `PR308 step 1: no API call made while loading ${path} should fail`).toEqual([]);
      expect(api.pageErrors(), `PR308 step 1: loading ${path} should raise no page error`).toEqual([]);
      expect(api.consoleErrors(), `PR308 step 1: loading ${path} should log no console error from the app`).toEqual([]);
      expect(new URL(page.url()).pathname, `PR308 step 1: ${path} should stay on its own address`).toBe(path === "/" ? "/goat" : path);
    }
  });

  // PR308 step 3 and R6.
  test("the admin moderation screen loads with no error and no API response answered 429", async ({ page, context }) => {
    expect((await context.request.post("/api/auth/dev-admin-login")).ok()).toBe(true);
    const api = trackApi(page);
    for (const path of ["/admin/moderation"]) {
      api.begin();
      await page.goto(path, { waitUntil: "domcontentloaded" });
      await expect(page.locator("nav").first(), `${path} should render the AdminLayout nav`).toBeVisible({ timeout: 20_000 });
      await api.settled();
      expect(api.throttled(), `PR308 step 3 / R6: no API response while ${path} loads should be a 429`).toEqual([]);
      expect(api.failed(), `PR308 step 3: no API call made while ${path} loads should fail`).toEqual([]);
      expect(api.pageErrors(), `PR308 step 3: ${path} should raise no page error while it loads`).toEqual([]);
      expect(api.consoleErrors(), `PR308 step 3: ${path} should log no console error from the app while it loads`).toEqual([]);
    }
  });

  // PR287 steps 6, 8, 23 and PR425 R7 for Users, on the support desk
  // (PLAN_ADMIN_USERS_SUPPORT.md, increment 1). The grant is read on the seeded
  // paid account; the grant and revoke run on an account this test signs up
  // (and deletes), never on the seeded one the other suites depend on. Admins
  // no longer create accounts: members sign up.
  test("Users finds each tier, shows an admin grant as a grant, and keeps a revoked grant", async ({ page, context, browser }) => {
    expect((await context.request.post("/api/auth/dev-admin-login")).ok()).toBe(true);
    await expectAdminScreen(page, "/admin/users");
    const adminName = String((await (await context.request.get("/api/auth/user")).json()).user.displayName ?? "");
    expect(adminName, "the dev admin needs a display name for its grant label").not.toBe("");

    await expect(page.getByRole("button", { name: /add user/i }), "Add User is gone: members sign up").toHaveCount(0);
    await expect(page.getByTestId("member-search-prompt"), "the page lists nobody until a search is typed").toBeVisible();

    const search = page.getByTestId("member-search");
    const row = (email: string) => page.getByTestId("member-result").filter({ hasText: email });
    await search.fill("e2e-");
    const paidRow = row(PAID_ACCOUNT.email);
    const freeRow = row(FREE_ACCOUNT.email);
    await expect(paidRow.locator('[aria-label="Legendary"]'), "PR287 step 23: the paid account's result should show the Legendary icon").toBeVisible();
    await expect(paidRow.locator('[aria-label="Registered"]'), "PR287 step 23: ...and not the Registered one").toHaveCount(0);
    await expect(freeRow.locator('[aria-label="Registered"]'), "PR287 step 23: the free account's result should show the Registered icon").toBeVisible();
    await expect(freeRow.locator('[aria-label="Legendary"]'), "PR287 step 23: ...and not the Legendary one").toHaveCount(0);

    const sheet = page.getByTestId("member-sheet");
    const membership = sheet.getByTestId("member-billing-membership");
    const closeSheet = () => sheet.getByRole("button", { name: "Close the member" }).click();

    // PR287 step 6 — the seeded grant reads as a grant: who and why, no amount, no payment id.
    await paidRow.click();
    await sheet.getByTestId("member-tab-billing").click();
    await expect(membership.getByText(/^Granted by /), "PR287 step 6: the paid account's lifetime reads as a grant").toBeVisible();
    await expect(membership.locator('a[title="Open payment in Stripe"]'), "PR287 step 6: an admin grant shows no payment-intent link").toHaveCount(0);
    await expect(membership, "PR287 step 6: an admin grant shows no amount").not.toContainText(/[$£€]\s?\d|\d\.\d{2}\s?(USD|GBP|EUR)/i);
    await expect(membership, "PR287 step 6: the grant names who granted it").toContainText(`Granted by ${adminName}`);
    await expect(
      membership,
      "PR287 step 6: the grant shows why, quoted",
    ).toContainText("“E2E paid test account (seeded by scripts/seed-e2e-test-accounts.ts)”");
    await closeSheet();

    // A member who signed up, in a browser of their own.
    const email = `e2e-7b-${Date.now()}@example.test`;
    let createdId: string | null = null;
    try {
      const signup = await browser.newContext();
      try {
        const own = await signup.newPage();
        await own.goto("/login", { waitUntil: "domcontentloaded" });
        // Sign-up is by invite (launch Phase 18).
        await followSeededInvite(own);
        const registered = await own.evaluate(async (address) => {
          const csrf = document.cookie.split("; ").find((c) => c.startsWith("csrf_token="))?.slice("csrf_token=".length);
          const res = await fetch("/api/auth/register", {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json", ...(csrf ? { "X-CSRF-Token": csrf } : {}) },
            body: JSON.stringify({ email: address, password: "e2e-7b-password", displayName: "E2E 7b Signed Up", firstName: "E2E", lastName: "Signed Up" }),
          });
          return { status: res.status, body: (await res.json()) as { user?: { id: string }; error?: string } };
        }, email);
        expect(registered.status, `signing up ${email}: ${registered.body.error ?? ""}`).toBe(201);
        createdId = registered.body.user!.id;
      } finally {
        await signup.close();
      }

      await search.fill(email);
      await row(email).click();
      await sheet.getByTestId("member-tab-billing").click();

      // PR287 step 8 — grant, then revoke, each asking why (increment 2); the record stays, marked revoked, naming who revoked it and why.
      await sheet.getByTestId("member-lifetime-grant").click();
      await expect(sheet.getByTestId("member-lifetime-confirm"), "increment 2: a grant needs a reason").toBeDisabled();
      await sheet.getByTestId("member-lifetime-reason").fill("e2e grant reason");
      await sheet.getByTestId("member-lifetime-confirm").click();
      await expect(membership).toContainText(`Granted by ${adminName}: “e2e grant reason”`);
      await sheet.getByTestId("member-lifetime-revoke").click();
      await sheet.getByTestId("member-lifetime-reason").fill("e2e revoke reason");
      await sheet.getByTestId("member-lifetime-confirm").click();
      await expect(
        membership.getByText(new RegExp(`^Revoked .+ by ${adminName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}: “e2e revoke reason”`)),
        "PR287 step 8: the revoked grant stays listed, naming who revoked it and why",
      ).toBeVisible();

      // Launch Phase 5, Increment 6b — the withdrawn NSFW opt-in has no toggle anywhere in the sheet.
      await expect(page.getByText("NSFW Mode"), "6b: the sheet offers no NSFW opt-in").toHaveCount(0);

      // Issue #1110 (PR #1216 round 1) — a suspension draft never outlives its account:
      // a note typed, the sheet left without saving and the member reopened, opens empty.
      await sheet.getByTestId("member-tab-content").click();
      await sheet.getByRole("button", { name: "Suspend", exact: true }).click();
      await page.locator("#suspend-member-note").fill("a note for someone else");
      await closeSheet();
      await expect(sheet.getByTestId("member-leave-confirm"), "leaving with a typed note asks first").toBeVisible();
      await sheet.getByTestId("member-leave-confirm-button").click();
      await row(email).click();
      await sheet.getByTestId("member-tab-content").click();
      await sheet.getByRole("button", { name: "Suspend", exact: true }).click();
      await expect(page.locator("#suspend-member-note"), "1110: a left draft's note is discarded").toHaveValue("");
      await expect(page.locator("#suspend-reason"), "1110: a left draft's reason is discarded").toHaveValue("");

      // Support desk, increment 4 — Content and safety reads the real server: a new member's
      // pictures, attempts and safety records are each said to be empty, in words.
      await expect(sheet.getByTestId("member-pictures").getByText("No pictures."), "inc4: pictures read").toBeVisible();
      await expect(sheet.getByTestId("member-reports-about").getByText("No reports about their content."), "inc4: safety records read").toBeVisible();

      // Launch Phase 5, Increment 6a — suspend with a reason, shown to the admin with a tag; unsuspend clears it.
      const suspend = sheet.getByTestId("member-suspension").getByRole("button", { name: "Suspend", exact: true });
      await expect(suspend, "6a: suspending needs a reason").toBeDisabled();
      await page.locator("#suspend-reason").fill("e2e suspension check");
      await suspend.click();
      await expect(page.getByText("Reason (admins only): e2e suspension check"), "6a: the admin sees the reason").toBeVisible();
      await expect(row(email).getByText("SUSPENDED"), "6a: the result is marked suspended").toBeAttached();
      await sheet.getByRole("button", { name: "Unsuspend" }).click();
      await expect(sheet.getByText("Not suspended."), "6a: unsuspending clears it").toBeVisible();
      await expect(row(email).getByText("SUSPENDED"), "6a: unsuspending clears the mark").toHaveCount(0);

      // Support desk, increment 3 — the four tabs read the real server: what they agreed to at sign-up,
      // their sign-ins (none live after the suspension), their email lists, and History naming each admin change.
      await sheet.getByTestId("member-tab-account").click();
      await expect(sheet.getByTestId("member-legal-list"), "increment 3: the Account tab lists what they agreed to").toBeVisible();
      await expect(sheet.getByTestId("member-first-name"), "increment 3: first name is edited in the form").toHaveValue("E2E");
      await sheet.getByTestId("member-tab-signin").click();
      // The suspension above signed them out everywhere (plan, Must Not Change), so no sign-in is live.
      await expect(sheet.getByTestId("member-sessions"), "increment 3: the suspension above ended the registration's sign-in").toContainText("Not signed in anywhere.");
      await expect(sheet.getByTestId("member-last-password-sign-in"), "increment 3: no password sign-in yet").toHaveText("Not recorded");
      await sheet.getByTestId("member-tab-email").click();
      await expect(sheet.getByTestId("member-email-choices"), "increment 3: each list is shown").toContainText("Fact of the Day");
      await sheet.getByTestId("member-tab-history").click();
      const historyList = sheet.getByTestId("member-history-list");
      for (const said of ["Legendary for Life granted", "Legendary for Life revoked", "Suspended", "Unsuspended"]) {
        await expect(historyList.getByText(said, { exact: true }).first(), `increment 3: History says "${said}"`).toBeVisible();
      }
      await expect(historyList, "increment 3: History names who acted").toContainText(`by ${adminName}`);
      await sheet.getByTestId("member-tab-content").click();

      await sheet.getByTestId("member-delete").click();
      const confirm = page.locator("div.max-w-sm").filter({ hasText: "Confirm Hard Delete" });
      await expect(confirm.getByText(/this overrides that request/), "6a: the delete confirmation says it overrides a member's own request").toBeVisible();
      // The tab scrolls under it, and the tab's fade cuts off whatever is drawn inside: the window covers the screen, whole.
      const size = page.viewportSize()!;
      await page.setViewportSize({ width: 844, height: 420 });
      expect(await confirm.evaluate((el) => {
        const { left, top, right, bottom } = el.getBoundingClientRect();
        const over = (x: number, y: number) => el.parentElement!.contains(document.elementFromPoint(x, y));
        return { backdrop: over(4, 4) && over(innerWidth - 4, innerHeight - 4), window: over(left + 8, top + 8) && over(right - 8, bottom - 8), faded: Boolean(el.closest("[data-scroller]")) };
      }), "the delete confirmation is over the whole screen").toEqual({ backdrop: true, window: true, faded: false });
      await page.setViewportSize(size);
      await page.keyboard.press("Escape");
      await expect(confirm, "Escape closes the confirmation").toHaveCount(0);
      await expect(sheet, "and leaves the member open").toBeVisible();
      await expect(sheet.getByTestId("member-delete"), "with focus back on the button").toBeFocused();
      await sheet.getByTestId("member-delete").click();
      await confirm.getByRole("button", { name: "Cancel" }).click();
      await expect(confirm).toHaveCount(0);
      await expect(sheet.getByTestId("member-delete"), "Cancel gives focus back too").toBeFocused();
    } finally {
      if (createdId) {
        const del = await context.request.delete(`/api/admin/users/${createdId}?hard=true`, {
          headers: { "X-CSRF-Token": await csrfToken(page) },
        });
        expect(del.ok(), `cleanup: hard-deleting ${email} -> ${del.status()}`).toBe(true);
      }
    }
  });

  // PR287 steps 30-34, and PR425 R7 for Refunds & Disputes. The first status
  // read is the real server's (a clean database: nobody pending). The later
  // ones are stubbed, because a fresh stack has never swept and cannot honestly
  // be made Healthy, stale or drifting; each is delivered by the strip's own
  // 30-second poll on a fake clock, which is what step 32 is about.
  test("the Refunds & Disputes convergence strip reads each state honestly and refreshes itself", async ({ page, context }) => {
    expect((await context.request.post("/api/auth/dev-admin-login")).ok()).toBe(true);
    const base = {
      intervalSeconds: 3600, alertAfterSeconds: 21600, lastRunAt: null, lastSuccessAt: null,
      lastConvergedCount: null, lastError: null, consecutiveFailures: 0,
    };
    const drifted = { id: "e2e-drift", email: "drifted@example.test", storedTier: "legendary", effectiveTier: "registered" };
    const stubbed = [
      { health: { ...base, staleSeconds: 300, alerting: false, neverRun: true, neverSucceeded: true }, drifted: [], driftedCount: 0, driftedTruncated: false },
      { health: { ...base, staleSeconds: 120, alerting: false, neverRun: false, neverSucceeded: false, lastRunAt: "2026-10-01T12:00:00.000Z", lastSuccessAt: "2026-10-01T12:00:00.000Z", lastConvergedCount: 0 }, drifted: [], driftedCount: 0, driftedTruncated: false },
      { health: { ...base, staleSeconds: 7 * 3600, alerting: true, neverRun: false, neverSucceeded: false, consecutiveFailures: 7 }, drifted: [drifted], driftedCount: 1, driftedTruncated: false },
    ];
    let reads = 0;
    await page.route("**/api/admin/membership/grace-sweep", async (route) => {
      reads += 1;
      if (reads === 1) return route.fulfill({ response: await route.fetch() });
      return route.fulfill({ json: stubbed[Math.min(reads - 2, stubbed.length - 1)] });
    });
    let loads = 0;
    page.on("load", () => { loads += 1; });
    await page.clock.install();
    await expectAdminScreen(page, "/admin/refunds-disputes");
    // Count the initial navigation's own 'load' before asserting there is
    // exactly one: it can land after the screen renders (#765).
    await page.waitForLoadState("load");

    const strip = page.locator("div.bg-card").filter({ has: page.getByText("Membership grace sweep", { exact: true }) });
    const status = strip.locator("span").nth(1);
    const grey = strip.getByText(/^every /);
    const amber = await page.evaluate(() => {
      const probe = document.createElement("span");
      probe.style.color = "var(--color-amber-500)";
      document.body.appendChild(probe);
      const color = getComputedStyle(probe).color;
      probe.remove();
      return color;
    });

    // PR287 step 33, the normal case — read from the real server.
    await expect(strip.getByText("No users pending convergence", { exact: true }), "PR287 step 33: a clean database reads No users pending convergence").toBeVisible();

    // PR287 step 31 — right after a deploy: honest, never Healthy. Delivered by the poll (step 32).
    await page.clock.runFor(30_000);
    await expect.poll(() => reads, { message: "PR287 step 32: the strip should refetch its status on its own after 30 s" }).toBe(2);
    await expect(status, "PR287 step 31: before any sweep the strip reads Not yet run · waiting Nm since start").toHaveText("Not yet run · waiting 5m since start");
    await expect(strip.getByText(/Healthy/), "PR287 step 31: ...and never Healthy").toHaveCount(0);

    // PR287 step 30 — healthy is grey, not alarming. Also delivered by the poll.
    await page.clock.runFor(30_000);
    await expect.poll(() => reads, { message: "PR287 step 32: ...and again 30 s later" }).toBe(3);
    await expect(status, "PR287 step 30: after a sweep the strip reads Healthy · last converged N ago").toHaveText("Healthy · last converged 2m ago");
    const greyColor = await grey.evaluate((el) => getComputedStyle(el).color);
    expect(greyColor, "the grey reference should not itself be amber").not.toBe(amber);
    await expect(status, "PR287 step 30: Healthy is grey text").toHaveCSS("color", greyColor);
    expect(loads, "PR287 step 32: the strip refreshed without the page reloading").toBe(1);

    // PR287 steps 33 (lagging) and 34 — amber, drifting, and access still correct.
    await page.clock.runFor(30_000);
    await expect(strip.getByText("1 user pending convergence", { exact: true }), "PR287 step 33: a lagging user is counted").toBeVisible();
    await expect(status, "PR287 step 34: the amber strip says stored tiers are drifting").toHaveText("Failing for 7h — stored tiers are drifting");
    await expect(status, "PR287 step 34: ...in amber").toHaveCSS("color", amber);
    await expect(
      strip.getByText("Their stored tier is stale; access is already enforced correctly on every request."),
      "PR287 step 34: the strip says access is still correct",
    ).toBeVisible();
  });

  // PR293 step 4, R1 and R2, and PR425 R7, as Issue #1707 left them: the
  // Configuration page is gone and its address opens Billing; the levers are
  // the payment check's brake and Stripe live mode; the brake is edited under
  // the check on Billing, saved, read back after a reload, and set back.
  test("the payment check's brake is set on Billing, and the old Configuration address opens Billing", async ({ page, context }) => {
    expect((await context.request.post("/api/auth/dev-admin-login")).ok()).toBe(true);
    const rowsRes = await context.request.get("/api/admin/config");
    expect(rowsRes.ok()).toBe(true);
    const rows = (await rowsRes.json()) as { key: string; value: string }[];
    expect(rows.map((r) => r.key), "the server lists the two levers").toEqual(["stripe_check_removal_brake", "stripe_live_mode"]);

    await page.goto("/admin/config", { waitUntil: "domcontentloaded" });
    await expect(page, "the Configuration address opens Billing").toHaveURL(/\/admin\/billing$/);
    await expectAdminScreen(page, "/admin/billing");
    await expect(page.getByRole("link", { name: "Configuration" }), "the menu has no Configuration entry").toHaveCount(0);

    const key = "stripe_check_removal_brake";
    const card = page.getByTestId("stripe-check-brake-setting");
    await expect(card.getByRole("heading", { name: "Payment check: members one run may remove" }), "PR293 R1: the brake is on Billing").toBeVisible();
    const original = rows.find((r) => r.key === key)!.value;
    const next = String(Number(original) === 1000 ? 999 : Number(original) + 1);
    try {
      await card.locator("input").first().fill(next);
      const saved = page.waitForResponse((r) => r.url().endsWith(`/api/admin/config/${key}`) && r.request().method() === "PATCH");
      await card.getByRole("button", { name: "Save" }).first().click();
      expect((await saved).status(), "PR293 R2: saving the brake should succeed").toBe(200);
      await expect(card.getByRole("button", { name: "Saved" }), "PR293 R2: it should show Saved").toBeVisible();
      await page.reload({ waitUntil: "domcontentloaded" });
      await expect(page.getByTestId("stripe-check-brake-setting").locator("input").first(), "PR293 step 4: the saved value survives a reload").toHaveValue(next);
    } finally {
      const res = await context.request.patch(`/api/admin/config/${key}`, {
        headers: { "X-CSRF-Token": await csrfToken(page) },
        data: { value: original },
      });
      expect(res.ok(), `cleanup: restoring ${key} -> ${res.status()}`).toBe(true);
    }
  });

  // PR288 R1, and PR425 R7 for Email Queue and Engines. The queue's list read
  // goes to the real server, which must answer 200; one job is appended to its
  // answer because a real one needs an email send, which this stack must not make.
  test("Email Queue loads and lists its jobs with no error, and Engines loads", async ({ page, context }) => {
    expect((await context.request.post("/api/auth/dev-admin-login")).ok()).toBe(true);
    const job = {
      id: 987001, to: "e2e-7b-queue@example.test", subject: "E2E 7b queued job", text: "body", html: null,
      kind: "e2e", status: "pending", attempts: 0, maxAttempts: 5, lastError: null,
      nextAttemptAt: "2026-10-01T12:00:00.000Z", createdAt: "2026-10-01T12:00:00.000Z", updatedAt: "2026-10-01T12:00:00.000Z",
    };
    const realStatuses: number[] = [];
    await page.route(/\/api\/admin\/email-queue\?/, async (route) => {
      const real = await route.fetch();
      realStatuses.push(real.status());
      if (!real.ok()) return route.fulfill({ response: real });
      const body = await real.json();
      return route.fulfill({ response: real, json: { ...body, rows: [job, ...body.rows], total: body.total + 1 } });
    });
    await expectAdminScreen(page, "/admin/email-queue");
    await expect(page.getByText(job.subject).filter({ visible: true }), "PR288 R1: the Email Queue should list its jobs").toBeVisible();
    expect(realStatuses.length, "the list should have been read from the real server").toBeGreaterThan(0);
    expect(realStatuses.every((s) => s === 200), `PR288 R1: the real list read should succeed, got ${realStatuses.join(",")}`).toBe(true);
    await expect(page.locator("div.bg-destructive\\/10"), "PR288 R1: the Email Queue should show no error").toHaveCount(0);
    await expect(page.getByText("Email queue failed to render"), "PR288 R1: ...and not its render-error panel").toHaveCount(0);

    // Image tracing (#907): the trace screen loads, authorized, with its form.
    await expectAdminScreen(page, "/admin/trace");
    await expect(page.getByLabel("Record id or link"), "the trace screen should show its id-or-link field").toBeVisible();
  });
});
