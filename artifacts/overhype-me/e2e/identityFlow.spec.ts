/**
 * @purpose The identity flow in a real browser, holding only what no unit test can see (Issue #1971; the evidence is docs/tests/BROWSER_TEST_PROOF.md). Which page asks, and who is asked, is decided by `lib/identity.ts` and tested there and in `use-identity-gate`; the welcome panel's own promises are locked in `acceptance/welcomeScreen.spec.ts`. Here: the ask opens over a page, saves and stays saved, and sends no name to the server; a dead end shows with no ask; share links and sign-out against real storage and a real address bar; a second tab; keyboard focus; the panel's scroll on a short phone; an in-page action that waits for a name; and closing the ask.
 * @subsystem public-site
 */
import { expect, test, type Page } from "@playwright/test";
import { factDetail, overhypeDetail, stubPublicFacts } from "./helpers/apiStubs";
import { FREE_ACCOUNT, TEST_ACCOUNT_PASSWORD, signInThroughForm } from "./helpers/testAccounts";
import { stubInviteHeld } from "./helpers/seedInvite";
import { wheelDownTo } from "./helpers/wheel";

const DESKTOP = { width: 1280, height: 900 };
const SHORT_PHONE = { width: 375, height: 667 };
/** The sheet opens ~600 ms after the decision turns true; wait well past it before asserting absence. */
const PAST_OPEN_DELAY_MS = 1500;

function sheet(page: Page) {
  return page.getByTestId("identity-sheet").filter({ visible: true });
}

async function expectNoSheet(page: Page): Promise<void> {
  await page.waitForTimeout(PAST_OPEN_DELAY_MS);
  await expect(sheet(page)).toHaveCount(0);
}

async function saveIdentity(page: Page, name: string): Promise<void> {
  const s = sheet(page);
  await s.getByTestId("identity-name-input").fill(name);
  await page.getByTestId("identity-save").click();
  await expect(sheet(page)).toHaveCount(0);
}

function stored(page: Page) {
  return page.evaluate(() => ({
    name: localStorage.getItem("fact_db_name"),
    pronouns: localStorage.getItem("fact_db_pronouns"),
  }));
}

test.describe.configure({ mode: "parallel" });

test.beforeEach(async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await stubPublicFacts(page, { facts: [] });
});

test("an ordinary page asks for a name: saving stores it with its pronouns, a reload never asks again, and the name is not sent to the server", async ({ page }) => {
  const sent: string[] = [];
  page.on("request", (r) => { if (/raena/i.test(r.url() + (r.postData() ?? ""))) sent.push(r.url()); });
  await page.goto("/search");
  await expect(sheet(page)).toBeVisible();
  await saveIdentity(page, "Raena");
  expect(await stored(page)).toEqual({ name: "Raena", pronouns: "she/her" });
  await page.reload();
  await expectNoSheet(page);
  expect(sent).toEqual([]);
});

test("a fact that does not exist says so, with no ask over it (Phase 17, increment 2)", async ({ page }) => {
  await page.goto("/search?q=e2e");
  await expect(sheet(page)).toBeVisible();
  // Leave the landing page inside the app, so the fact page's landing exception has lapsed.
  await page.evaluate(() => { window.history.pushState({}, "", "/facts/999999999"); window.dispatchEvent(new PopStateEvent("popstate")); });
  await expect(page.getByTestId("missing-item")).toBeVisible();
  await expectNoSheet(page);
});

test("a full share link sets both halves, never asks, and leaves the address bar clean", async ({ page }) => {
  await page.goto("/?displayName=Raena&pronouns=they%2Fthem");
  await expectNoSheet(page);
  expect(await stored(page)).toEqual({ name: "Raena", pronouns: "they/them" });
  expect(new URL(page.url()).search).toBe("");
  await page.reload();
  await expectNoSheet(page);
});

test("a nameless signed-in account never keeps a share link's identity, even across a reload before sign-in resolves", async ({ page }) => {
  // A signed-in account with no name, answered only once we release it.
  let release: () => void = () => {};
  let gate = new Promise<void>((r) => { release = r; });
  await page.route("**/api/auth/user", async (route) => {
    await gate;
    await route.fulfill({
      json: {
        user: { id: "e2e-nameless", email: "nameless@example.test", displayName: null, pronouns: null, role: "user" },
        entitlements: {},
      },
    });
  });
  await page.route("**/api/users/me", (route) => route.fulfill({ json: { displayName: null, pronouns: null } }));
  await stubPublicFacts(page, { facts: [] });

  await page.goto("/?displayName=Raena&pronouns=she%2Fher");
  await page.waitForTimeout(800);
  // Nothing from the link is written while sign-in is unresolved, and the link stays in the address bar.
  expect(await stored(page)).toEqual({ name: null, pronouns: null });
  expect(new URL(page.url()).searchParams.get("displayName")).toBe("Raena");

  // Reload in that window, then let sign-in resolve.
  gate = Promise.resolve();
  await page.reload();
  release();
  await expect.poll(() => new URL(page.url()).search).toBe("");
  expect(await stored(page)).toEqual({ name: null, pronouns: null });
  // The nameless account is asked for its own name rather than shown the recipient's.
  await expect(sheet(page)).toBeVisible();
  await expect(sheet(page).getByTestId("identity-name-input")).toHaveValue("");
});

test("an open sheet takes up a name another tab stores, and saving keeps it", async ({ context, page }) => {
  await stubPublicFacts(page, { facts: [] });
  await page.goto("/search");
  await expect(sheet(page)).toBeVisible();
  const other = await context.newPage();
  await stubPublicFacts(other, { facts: [] });
  await other.goto("/?displayName=Alex");
  await expect.poll(() => stored(other).then((v) => v.name)).toBe("Alex");
  const s = sheet(page);
  await expect(s.getByRole("heading", { name: /pick your pronouns/i })).toBeVisible();
  await expect(s.getByTestId("identity-name-input")).toHaveValue("Alex");
  await s.getByRole("button", { name: "they/them" }).click();
  await page.getByTestId("identity-save").click();
  expect(await stored(page)).toEqual({ name: "Alex", pronouns: "they/them" });
});

test("keyboard focus moves into the ask and cannot leave it", async ({ page }) => {
  await page.goto("/?displayName=Raena");
  const s = sheet(page);
  await expect(s).toBeVisible();
  const insideSheet = () => s.evaluate((el) => el.contains(document.activeElement));
  await expect.poll(insideSheet).toBe(true);
  // Forward past the last control and backward past the first both stay inside.
  for (const key of ["Tab", "Shift+Tab"]) {
    for (let i = 0; i < 25; i++) {
      await page.keyboard.press(key);
      expect(await insideSheet(), `${key} ${i + 1}`).toBe(true);
    }
  }
});

test("on a short phone with custom pronouns open, the save button is on screen throughout and the ask scrolls by hand to its last choice", async ({ page }) => {
  await page.setViewportSize(SHORT_PHONE);
  await page.goto("/?displayName=Raena");
  const s = sheet(page);
  await expect(s).toBeVisible();
  await s.getByRole("button", { name: /^custom(\.\.\.|…)$/i }).click();
  // Its button is at the foot of the screen, outside the part that scrolls (Issue #2286).
  const save = page.getByTestId("identity-save");
  await expect(save).toBeInViewport({ ratio: 1 });
  const headline = s.getByRole("heading", { level: 1 });
  // A wheel turn over it, as a hand would: scrolling from code also moves a panel that a hand cannot.
  await page.mouse.move(SHORT_PHONE.width / 2, SHORT_PHONE.height / 2);
  await wheelDownTo(page, s.getByTestId("identity-close"));
  await expect(headline).not.toBeInViewport();
  await expect(save).toBeInViewport({ ratio: 1 });
  await page.mouse.wheel(0, -3000);
  await expect(headline).toBeInViewport({ ratio: 1 });
});

test("when the sign-in check fails on a short phone's first visit, the welcome screen's button is over both notices", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 320, height: 568 }, storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await stubPublicFacts(page, { facts: [] });
  await page.route("**/api/auth/user", (r) => r.fulfill({ status: 500, json: { error: "down" } }));
  await page.goto("/");
  await expect(page.getByTestId("welcome-screen")).toBeVisible();
  await expect(page.getByTestId("auth-failed-banner")).toBeVisible();
  await expect(page.getByTestId("analytics-notice")).toBeVisible();
  const topmost = (name: RegExp) => page.getByRole("button", { name }).evaluate((el) => {
    const r = el.getBoundingClientRect();
    return [r.top + 3, r.bottom - 3].every((y) => el.contains(document.elementFromPoint(r.left + r.width / 2, y)));
  });
  for (const name of [/^hype me$/i, /^retry$/i, /^got it$/i]) await expect.poll(() => topmost(name), { message: String(name) }).toBe(true);
  await context.close();
});

test("signing out clears the browser copy, so Home is a first visit again", async ({ page }) => {
  await signInThroughForm(page, FREE_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
  await page.goto("/profile");
  // Stored once (not by an init script, which would re-seed after the sign-out redirect).
  await page.evaluate(() => {
    localStorage.setItem("fact_db_name", "Alex");
    localStorage.setItem("fact_db_pronouns", "she/her");
  });
  await page.getByRole("button", { name: /sign out/i }).first().click();
  await page.waitForURL((u) => u.pathname === "/");
  await page.waitForLoadState("load");
  expect(await stored(page)).toEqual({ name: null, pronouns: null });
  await expect(page.getByTestId("welcome-screen")).toBeVisible();
});

test("on a shared fact, once the visitor has given a name, share opens the share modal at once", async ({ page }) => {
  await stubPublicFacts(page, { facts: [factDetail({ id: 571, text: "{NAME} out-paced the rain." })] });
  await page.goto("/facts/571");
  // It shows first, as Your Name (Issue #1731), with no "Make it about you" prompt (version 4); an in-page ask makes it theirs.
  await expect(page.getByText(/Your Name out-paced the rain/i).filter({ visible: true }).first()).toBeVisible();
  await expectNoSheet(page);
  await expect(page.getByTestId("make-it-about-you")).toHaveCount(0);
  await page.getByLabel("Sort Overhypes").selectOption("new");
  await expect(sheet(page)).toBeVisible();
  await saveIdentity(page, "Raena");
  await expect(page.getByText(/Raena out-paced the rain/i).filter({ visible: true }).first()).toBeVisible();
  await page.getByTitle("Share").filter({ visible: true }).first().click();
  await expect(page.getByRole("dialog").filter({ hasText: /share/i }).first()).toBeVisible();
  await expect(sheet(page)).toHaveCount(0);
});

test("on a shared Overhype, a signed-out reaction goes straight to sign-up (Create account, Issue #1541) without asking (P3-1)", async ({ page }) => {
  await stubPublicFacts(page, {
    facts: [factDetail({ id: 591, text: "{NAME} out-stared the sun." })],
    overhypeDetails: [overhypeDetail({ id: 5911, factId: 591, permalinkSlug: "e2e-heart", factText: "Alex out-stared the sun." })],
    images: ["/api/overhypes/e2e-heart/image"],
  });
  await page.goto("/o/e2e-heart");
  await expect(page.getByTestId("overhype-image")).toBeVisible();
  await page.getByRole("button", { name: /^Love/ }).filter({ visible: true }).first().click();
  await page.waitForURL((u) => u.pathname === "/signup");
  await expectNoSheet(page);
});

test("a cold fact page never shows its fact before sign-in is known, then shows it as Your Name with no sheet", async ({ page }) => {
  // Record whether the fact's words ever reach the page, from the first paint.
  await page.addInitScript(() => {
    const w = window as unknown as { __factSeen: boolean };
    w.__factSeen = false;
    new MutationObserver(() => {
      // Any case: a fact is shown in capitals.
      if (/raced the dawn/i.test(document.body?.innerText ?? "")) w.__factSeen = true;
    }).observe(document, { childList: true, subtree: true, characterData: true });
  });
  const factSeen = () => page.evaluate(() => (window as unknown as { __factSeen: boolean }).__factSeen);
  await stubPublicFacts(page, { facts: [factDetail({ id: 601, text: "{NAME} raced the dawn." })] });
  // The fact answers at once; the sign-in read is held back until released.
  let releaseAuth!: () => void;
  const authHeld = new Promise<void>((r) => (releaseAuth = r));
  await page.route("**/api/auth/user", async (route) => {
    await authHeld;
    await route.continue();
  });
  await page.goto("/facts/601");
  await page.waitForTimeout(PAST_OPEN_DELAY_MS);
  expect(await factSeen()).toBe(false);
  releaseAuth();
  await expect(page.getByText(/Your Name raced the dawn/i).filter({ visible: true }).first()).toBeVisible();
  await expectNoSheet(page);
  await expect(page.getByRole("heading", { name: "Overhypes of this fact" })).toBeVisible();
});

test("closing the ask lets the tab browse as Your Name, saves nothing, lasts a reload, and leaves sign-up's name empty (#1557)", async ({ page }) => {
  await page.setViewportSize(SHORT_PHONE);
  await stubPublicFacts(page, { facts: [factDetail({ id: 701, text: "{NAME} taught {POSS} shadow to fetch." })] });
  await page.goto("/search");
  await sheet(page).getByTestId("identity-close").click();
  await expectNoSheet(page);
  await page.reload();
  await expectNoSheet(page);
  await page.goto("/facts/701");
  await expect(page.getByText(/Your Name taught his shadow to fetch/).first()).toBeVisible();
  expect(await stored(page)).toEqual({ name: null, pronouns: null });
  // The form is the invited visitor's (#1816).
  await stubInviteHeld(page);
  await page.goto("/signup");
  await expect(page.getByPlaceholder("First").filter({ visible: true })).toHaveValue("");
});
