/**
 * @purpose The heavy pages against the running stack: each is opened as its reader opens it, and must draw its own content with no failed or throttled API answer, no page error, no console error from the app and no reload; and the Users support desk's grant, suspension and deletion, against the real server.
 * @subsystem tooling
 *
 * What it guards: the July 2026 crash loop was two infra bugs neither safety net
 * caught (docs/ai-context/known-failure-patterns.md, "Self-retriggering recovery
 * with no bounded exit"): a page whose code failed to load, and `lazyWithRetry`
 * turning that into endless reloads. `lazyWithRetry.test.ts` holds the bound on
 * reloading; this and the page guard (`a11yGuard.spec.ts`) hold that each page's
 * code loads, and the guard's longer visit sees a drawn page that keeps
 * reloading. What this one alone sees is a page that draws and is still broken
 * underneath: a call that fails, an error thrown after the page is up.
 *
 * It runs twice: on the dev stack (`e2e:smoke`), and on the production build
 * under the published site's enforced security policy (`e2e:csp`), where it is
 * the only thing that opens these admin pages.
 *
 * Prerequisites, which the other suites share: both dev servers up
 * (artifacts/api-server on 8080, artifacts/overhype-me's Vite proxying /api to
 * it), the dev admin and the E2E accounts seeded, and Chromium. The admin
 * session comes from `POST /api/auth/dev-admin-login`. Run it with
 * `pnpm --filter @workspace/overhype-me run e2e:smoke` (docs/tests/TESTING.md).
 */
import { expect, test, type Page } from "@playwright/test";
import { PAID_ACCOUNT, csrfToken } from "./helpers/testAccounts";
import { followSeededInvite } from "./helpers/seedInvite";


/**
 * What a page did since `begin()`: its /api/ answers and those still in flight,
 * its uncaught errors, its console errors and its full document loads. Windowed
 * per navigation, so a page cannot borrow an earlier one's.
 */
function watch(page: Page) {
  let answers: { url: string; line: string; status: number }[] = [];
  let errors: string[] = [];
  let loads = 0;
  let inFlight = 0;
  const isApi = (url: string) => new URL(url).pathname.startsWith("/api/");
  page.on("load", () => { loads += 1; });
  page.on("request", (r) => { if (isApi(r.url())) inFlight += 1; });
  page.on("requestfinished", (r) => { if (isApi(r.url())) inFlight -= 1; });
  page.on("requestfailed", (r) => { if (isApi(r.url())) inFlight -= 1; });
  page.on("response", (r) => { if (isApi(r.url())) answers.push({ url: r.url(), status: r.status(), line: `${r.status()} ${r.request().method()} ${r.url()}` }); });
  page.on("pageerror", (e) => errors.push(`page error: ${e.message}`));
  // Third-party scripts can fail on a CI runner for reasons of their own.
  page.on("console", (m) => {
    const from = m.location().url;
    if (m.type() === "error" && (!from || new URL(from).origin === new URL(page.url()).origin)) errors.push(`console: ${m.text()} (${from || "no source"})`);
  });
  const failed = () => answers.filter((a) => a.status >= 400).map((a) => a.line);
  return {
    begin: () => { answers = []; errors = []; loads = 0; },
    /**
     * Waits until the page has had an answer and nothing has been in flight for
     * three looks running (one zero can be the gap before its effects ask), or a
     * call failed, which a client may retry forever.
     */
    settled: () => {
      let quiet = 0;
      return expect.poll(() => {
        if (failed().length > 0) return true;
        quiet = inFlight === 0 && answers.length > 0 ? quiet + 1 : 0;
        return quiet >= 3;
      }, { timeout: 30_000, intervals: [250], message: "this page's API requests never started, or never settled" }).toBe(true);
    },
    seen: () => ({ failed: failed(), errors, loads }),
  };
}

const CLEAN = { failed: [], errors: [], loads: 1 };

/** Opens `path`, waits for its own words, and holds it to a clean load. */
async function expectCleanLoad(page: Page, seen: ReturnType<typeof watch>, path: string, words: RegExp) {
  seen.begin();
  await page.goto(path);
  await expect(page.getByText(words).filter({ visible: true }).first(), `${path} draws its own content`).toBeVisible({ timeout: 20_000 });
  await seen.settled();
  expect(seen.seen(), `${path}: no failed or throttled API answer, no error, and loaded once`).toEqual(CLEAN);
}

/** Each page an admin leaves open, and words only its own content has. */
const ADMIN_PAGES: [path: string, words: RegExp][] = [
  ["/admin/moderation", /No pending reviews found/],
  ["/admin/facts", /No facts found/],
  ["/admin/billing", /Payment check: members one run may remove/],
  ["/admin/refunds-disputes", /Membership grace sweep/],
  ["/admin/email-queue", /Auto-purge: \d+d/],
  ["/admin/eval", /Draw the same facts with several engines/],
  ["/admin/trace", /Paste a record id, an Overhype link or an image link/],
  // Help carries the console's largest generated text, in chunks loaded as they are asked for.
  ["/admin/help", /the overhype\.me manual/i],
  ["/admin/help/11-admin-console", /admin console/i],
];

test("signed out, the front door, the feed and the library load clean", async ({ page }) => {
  const seen = watch(page);
  // A first-time visitor meets the welcome screen, with the live #1 fact (Issue #1731).
  seen.begin();
  await page.goto("/");
  await expect(page.getByTestId("welcome-screen").first()).toBeVisible({ timeout: 20_000 });
  await seen.settled();
  expect(new URL(page.url()).pathname, "/ stays on its own address behind the welcome screen").toBe("/");
  // Leaving it loads the Facts page, whose bare address opens a tab (Issue #1616): G.O.A.T on this stack, where nothing is hot.
  await page.getByRole("button", { name: "Just look around" }).click();
  await expect(page.getByTestId("fact-list")).toBeVisible({ timeout: 20_000 });
  await page.waitForURL((u) => u.pathname === "/goat");
  await seen.settled();
  expect(seen.seen(), "/: no failed or throttled API answer, no error, and loaded once").toEqual(CLEAN);

  await expectCleanLoad(page, seen, "/library", /^Members only$/);
  expect(new URL(page.url()).pathname, "the library stays on its own address").toBe("/library");
});

test("every heavy admin page loads clean", async ({ page, context }) => {
  expect((await context.request.post("/api/auth/dev-admin-login")).ok()).toBe(true);
  const seen = watch(page);
  for (const [path, words] of ADMIN_PAGES) await test.step(path, () => expectCleanLoad(page, seen, path, words));
});

// The support desk against the real server (PLAN_ADMIN_USERS_SUPPORT.md, increments 1 to 4): what each
// control sends is what the server takes, and what it answers is what the sheet shows. How each part
// of the sheet behaves is its unit tests' (`users.test.tsx`, `memberSheet/*.test.tsx`). It runs on an
// account this test signs up and deletes, never on a seeded one the other suites depend on.
test("Users: a member is granted and loses Legendary for Life, is suspended and let back, and each change is on their record", async ({ page, context, browser }) => {
  expect((await context.request.post("/api/auth/dev-admin-login")).ok()).toBe(true);
  await page.goto("/admin/users");
  const adminName = String((await (await context.request.get("/api/auth/user")).json()).user.displayName ?? "");
  expect(adminName, "the dev admin needs a display name for its grant label").not.toBe("");

  const search = page.getByTestId("member-search");
  const row = (email: string) => page.getByTestId("member-result").filter({ hasText: email });
  const sheet = page.getByTestId("member-sheet");

  // The seeded grant reads as a grant: who gave it and why.
  await search.fill(PAID_ACCOUNT.email);
  await row(PAID_ACCOUNT.email).first().click();
  await sheet.getByTestId("member-tab-billing").click();
  const membership = sheet.getByTestId("member-billing-membership");
  await expect(membership).toContainText(`Granted by ${adminName}: “E2E paid test account (seeded by scripts/seed-e2e-test-accounts.ts)”`);
  await sheet.getByRole("button", { name: "Close the member" }).click();

  // A member who signed up, in a browser of their own. Sign-up is by invite (launch Phase 18).
  const email = `e2e-7b-${Date.now()}@example.test`;
  let createdId: string | null = null;
  try {
    const signup = await browser.newContext();
    try {
      const own = await signup.newPage();
      await own.goto("/login", { waitUntil: "domcontentloaded" });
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
    await sheet.getByTestId("member-lifetime-grant").click();
    await sheet.getByTestId("member-lifetime-reason").fill("e2e grant reason");
    await sheet.getByTestId("member-lifetime-confirm").click();
    await expect(membership).toContainText(`Granted by ${adminName}: “e2e grant reason”`);
    await sheet.getByTestId("member-lifetime-revoke").click();
    await sheet.getByTestId("member-lifetime-reason").fill("e2e revoke reason");
    await sheet.getByTestId("member-lifetime-confirm").click();
    await expect(membership.getByText(/^Revoked /), "the revoked grant stays listed").toContainText(`by ${adminName}: “e2e revoke reason”`);

    await sheet.getByTestId("member-tab-content").click();
    await expect(sheet.getByTestId("member-pictures").getByText("No pictures."), "their pictures are read").toBeVisible();
    await expect(sheet.getByTestId("member-reports-about").getByText("No reports about their content."), "their safety records are read").toBeVisible();
    const suspend = sheet.getByTestId("member-suspension").getByRole("button", { name: "Suspend", exact: true });
    await suspend.click();
    await page.locator("#suspend-reason").fill("e2e suspension check");
    await suspend.click();
    await expect(page.getByText("Reason (admins only): e2e suspension check")).toBeVisible();
    await sheet.getByRole("button", { name: "Unsuspend" }).click();
    await expect(sheet.getByText("Not suspended.")).toBeVisible();

    // The delete confirmation is drawn on the page, not in the scrolling tab, whose fade would cut it off: it covers the screen, whole.
    await page.setViewportSize({ width: 844, height: 420 });
    await sheet.getByTestId("member-delete").click();
    const confirm = page.getByRole("dialog", { name: "Delete member" });
    await expect(confirm).toBeVisible();
    expect(await confirm.evaluate((el) => {
      const { left, top, right, bottom } = el.getBoundingClientRect();
      const over = (x: number, y: number) => el.parentElement!.contains(document.elementFromPoint(x, y));
      return { backdrop: over(4, 4) && over(innerWidth - 4, innerHeight - 4), window: over(left + 8, top + 8) && over(right - 8, bottom - 8), faded: Boolean(el.closest("[data-scroller]")) };
    }), "the delete confirmation is over the whole screen").toEqual({ backdrop: true, window: true, faded: false });
    await confirm.getByRole("button", { name: "Cancel" }).click();

    // The other tabs read the real server too: what they agreed to, their sign-ins, their email lists, and every change above.
    await sheet.getByTestId("member-tab-account").click();
    await expect(sheet.getByTestId("member-legal-list")).toBeVisible();
    await sheet.getByTestId("member-tab-signin").click();
    await expect(sheet.getByTestId("member-sessions"), "the suspension ended their sign-in").toContainText("Not signed in anywhere.");
    await sheet.getByTestId("member-tab-email").click();
    await expect(sheet.getByTestId("member-email-choices")).toContainText("Fact of the Day");
    await sheet.getByTestId("member-tab-history").click();
    const history = sheet.getByTestId("member-history-list");
    for (const said of ["Legendary for Life granted", "Legendary for Life revoked", "Suspended", "Unsuspended"]) {
      await expect(history.getByText(said, { exact: true }).first(), `History says "${said}"`).toBeVisible();
    }
    await expect(history, "and who did it").toContainText(`by ${adminName}`);
  } finally {
    if (createdId) {
      const del = await context.request.delete(`/api/admin/users/${createdId}?hard=true`, { headers: { "X-CSRF-Token": await csrfToken(page) } });
      expect(del.ok(), `cleanup: hard-deleting ${email} -> ${del.status()}`).toBe(true);
    }
  }
});
