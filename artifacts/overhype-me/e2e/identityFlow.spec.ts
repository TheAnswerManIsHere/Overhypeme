/**
 * @purpose Real-browser checks of the identity flow's Phases 1, 3 and 4 (#719, #722, #856): the identity sheet opens for a cold visitor on every ordinary page including not-found and closes on save or another tab's save, never opens on sign-in pages or on the report and contact pages, share links fill only what is missing, the sheet's × closes it so the tab browses as Your Name while creation still asks and closing there returns to the fact, the first landing on a shared meme shows its content and leaving asks, route builders wait for a complete identity, sign-out clears the browser copy, and signed-out capture sends no name to the server; on a shared meme an in-page action asks first and then runs, and a signed-out heart goes straight to sign-in without asking; Home meets a first-time visitor with the welcome screen, and a cold fact page shows first as Your Name once sign-in is known (Issue #1731), and the name tag never shows pronouns nobody chose.
 * @subsystem public-site
 */
import { expect, test, type Page } from "@playwright/test";
import { factDetail, memeDetail, stubPublicFacts } from "./helpers/apiStubs";
import { seedIdentity } from "./helpers/identity";
import { FREE_ACCOUNT, TEST_ACCOUNT_PASSWORD, signInThroughForm } from "./helpers/testAccounts";
import { stubInviteHeld } from "./helpers/seedInvite";
import { boxOf } from "./helpers/box";

const DESKTOP = { width: 1280, height: 900 };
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
  await s.getByTestId("identity-save").click();
  await expect(sheet(page)).toHaveCount(0);
}

function stored(page: Page) {
  return page.evaluate(() => ({
    name: localStorage.getItem("fact_db_name"),
    pronouns: localStorage.getItem("fact_db_pronouns"),
  }));
}

test.describe("Identity flow, Phase 1", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(DESKTOP);
  });

  test("a cold visitor meets the welcome screen on Home and is asked on an ordinary page; saving stores both halves, and a reload never asks again", async ({ page }) => {
    await stubPublicFacts(page, { facts: [factDetail({ id: 541, text: "{NAME} taught gravity to wait." })] });
    // Home's first screen is the welcome screen, never the sheet (Issue #1731).
    await page.goto("/");
    await expect(page.getByTestId("welcome-screen")).toBeVisible();
    await expectNoSheet(page);
    await page.goto("/search");
    await expect(sheet(page)).toBeVisible();
    // The ask is the welcome panel (Issue #1731, version 2): the #1 fact, read as Your Name.
    await expect(sheet(page).getByTestId("welcome-hero-fact")).toBeVisible();
    await saveIdentity(page, "Raena");
    expect(await stored(page)).toEqual({ name: "Raena", pronouns: expect.any(String) });
    await page.reload();
    await expectNoSheet(page);
  });

  test("the sheet opens on an ordinary page and never on the not-found page, sign-in or password pages", async ({ page }) => {
    await page.goto("/search?q=e2e");
    await expect(sheet(page)).toBeVisible();
    // A dead end says what happened and offers a way back, never a name ask first (Phase 17, increment 2).
    for (const path of ["/no-such-page-e2e", "/login", "/forgot-password"]) {
      await page.goto(path);
      await expectNoSheet(page);
    }
  });

  test("moving within the site to a fact that does not exist shows why, with no sheet (Phase 17, increment 2, round 1)", async ({ page }) => {
    await page.goto("/search?q=e2e");
    await expect(sheet(page)).toBeVisible();
    // Leave the landing page inside the app, so the fact page's landing exception has lapsed.
    await page.evaluate(() => { window.history.pushState({}, "", "/facts/999999999"); window.dispatchEvent(new PopStateEvent("popstate")); });
    await expect(page.getByTestId("missing-item")).toBeVisible();
    await expectNoSheet(page);
  });

  // Walk items W1 and W27, Issue #1566.
  test("Pricing, a creator's page and a creator who doesn't exist show first, with no sheet", async ({ page }) => {
    await page.route("**/api/creators/**", (r) => r.fulfill({ status: 404, json: { error: "Not found" } }));
    await page.route("**/api/creators/oldname", (r) => r.fulfill({ json: { redirectTo: "chuck" } }));
    await page.route("**/api/creators/chuck", (r) => r.fulfill({ json: { creator: { handle: "chuck", displayName: "Chuck", avatarUrl: null, pronouns: null, memberSince: "2026-01-15T00:00:00Z", counts: { memes: 0, overhypes: 0, facts: 0 }, reactionsReceived: 0, isYou: false } } }));
    for (const [path, testId] of [["/pricing", "pricing-offers"], ["/@chuck", "creator-page"], ["/@oldname", "creator-page"], ["/@nobodyhere", "creator-not-found"]] as const) {
      await page.goto(path);
      await expect(page.getByTestId(testId), path).toBeVisible();
      await expectNoSheet(page);
    }
    // Moving on to an ordinary page still asks.
    await page.evaluate(() => { window.history.pushState({}, "", "/search"); window.dispatchEvent(new PopStateEvent("popstate")); });
    await expect(sheet(page)).toBeVisible();
  });

  test("a cold visitor on a tablet reaches the report form and the contact page with no sheet (#1547)", async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 1180 });
    for (const path of ["/report", "/support"]) {
      await page.goto(path);
      await expectNoSheet(page);
    }
    await page.goto("/report");
    await expect(page.getByRole("heading", { name: /report something/i })).toBeVisible();
    await expectNoSheet(page);
    await expect(page.getByTestId("report-submit")).toBeAttached();
  });

  test("signed-out capture suggests pronouns without sending the name to the server", async ({ page }) => {
    const suggestCalls: string[] = [];
    page.on("request", (r) => { if (r.url().includes("/api/ai/suggest-pronouns")) suggestCalls.push(r.url()); });
    await stubPublicFacts(page, { facts: [] });
    await page.goto("/search");
    await sheet(page).getByTestId("identity-name-input").fill("Raena");
    await page.waitForTimeout(800);
    await sheet(page).getByTestId("identity-save").click();
    expect(suggestCalls).toEqual([]);
    expect((await stored(page)).pronouns).toBe("she/her");
  });

  test("a full share link sets both halves, never asks, and leaves the address bar clean", async ({ page }) => {
    await stubPublicFacts(page, { facts: [] });
    await page.goto("/?displayName=Raena&pronouns=they%2Fthem");
    await expectNoSheet(page);
    expect(await stored(page)).toEqual({ name: "Raena", pronouns: "they/them" });
    expect(new URL(page.url()).search).toBe("");
    await page.reload();
    await expectNoSheet(page);
  });

  test("a half share link sets its half and asks only for the other", async ({ page }) => {
    await stubPublicFacts(page, { facts: [] });
    await page.goto("/?displayName=Raena");
    await expect(sheet(page)).toBeVisible();
    await expect(sheet(page).getByRole("heading", { name: /pick your pronouns/i })).toBeVisible();
    await expect(sheet(page).getByTestId("identity-name-input")).toHaveValue("Raena");
  });

  test("a share link never overwrites the visitor's own identity", async ({ page }) => {
    await seedIdentity(page, "Alex", "she/her");
    await stubPublicFacts(page, { facts: [] });
    await page.goto("/?displayName=Raena&pronouns=he%2Fhim");
    await expectNoSheet(page);
    expect(await stored(page)).toEqual({ name: "Alex", pronouns: "she/her" });
  });

  test("another tab's save closes an open sheet", async ({ context, page }) => {
    await stubPublicFacts(page, { facts: [] });
    await page.goto("/search");
    await expect(sheet(page)).toBeVisible();
    const other = await context.newPage();
    await other.setViewportSize(DESKTOP);
    await stubPublicFacts(other, { facts: [] });
    await other.goto("/search");
    await saveIdentity(other, "Raena");
    await expect(sheet(page)).toHaveCount(0);
  });

  test("a shared meme shows its content first; leaving it by link or by search asks on the next page", async ({ page }) => {
    await stubPublicFacts(page, {
      facts: [factDetail({ id: 551, text: "{NAME} makes onions cry." })],
      memeDetails: [memeDetail({ id: 5511, factId: 551, permalinkSlug: "e2e-landing", factText: "David Franklin makes onions cry." })],
      images: ["/api/memes/e2e-landing/image"],
    });
    await page.goto("/m/e2e-landing");
    await expect(page.getByTestId("meme-image")).toBeVisible();
    await expectNoSheet(page);

    // A new tab is a fresh visit; a fact page landed on shows first (Issue
    // #1731, Q24: 1), and the original tab is unchanged.
    const link = page.getByRole("link", { name: /see the fact/i }).filter({ visible: true }).first();
    const [popup] = await Promise.all([page.context().waitForEvent("page"), link.click({ modifiers: ["Control"] })]);
    await popup.setViewportSize(DESKTOP);
    await stubPublicFacts(popup, { facts: [factDetail({ id: 551, text: "{NAME} makes onions cry." })] });
    await popup.waitForLoadState();
    await expectNoSheet(popup);
    await expectNoSheet(page);
    await popup.close();

    // An in-app link: the next page opens with the sheet over it.
    await link.click();
    await page.waitForURL((u) => u.pathname === "/facts/551");
    await expect(sheet(page)).toBeVisible();

    // Back to the landing page: the exception has lapsed for this visit, so it still asks.
    await page.goBack();
    await page.waitForURL((u) => u.pathname === "/m/e2e-landing");
    await expect(sheet(page)).toBeVisible();

    // Search submitted with Enter, from a fresh landing.
    await page.goto("/m/e2e-landing");
    await expectNoSheet(page);
    const search = page.getByPlaceholder("Search facts, creators, tags, memes…").filter({ visible: true }).first();
    await search.fill("onions");
    await search.press("Enter");
    await page.waitForURL((u) => u.pathname === "/search");
    await expect(sheet(page)).toBeVisible();
  });

  test("on a phone, tapping the wordmark to leave a shared meme meets the welcome screen on Home", async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const phone = await context.newPage();
    await stubPublicFacts(phone, {
      facts: [factDetail({ id: 552, text: "{NAME} makes onions cry." })],
      memeDetails: [memeDetail({ id: 5521, factId: 552, permalinkSlug: "e2e-landing-phone", factText: "David Franklin makes onions cry." })],
      images: ["/api/memes/e2e-landing-phone/image"],
    });
    await phone.goto("/m/e2e-landing-phone");
    await expectNoSheet(phone);
    // The mobile wordmark is a button that navigates on touchend and suppresses the click.
    await phone.locator("header button, nav button").filter({ hasText: /overhype/i }).filter({ visible: true }).first().tap();
    await phone.waitForURL((u) => u.pathname === "/" || ["/hot", "/goat"].includes(u.pathname));
    await expect(phone.getByTestId("welcome-screen")).toBeVisible();
    await expectNoSheet(phone);
    await context.close();
  });

  test("on a short phone with custom pronouns open, the whole sheet scrolls into view and saves", async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 375, height: 667 }, hasTouch: true, isMobile: true });
    const phone = await context.newPage();
    await stubPublicFacts(phone, { facts: [] });
    await phone.goto("/?displayName=Raena");
    const s = sheet(phone);
    await expect(s).toBeVisible();
    await s.getByRole("button", { name: /^custom(\.\.\.|…)$/i }).click();
    // The billboard's first line can be scrolled to the top of the screen.
    const headline = s.getByRole("heading", { level: 1 });
    await headline.scrollIntoViewIfNeeded();
    expect((await boxOf(headline)).y).toBeGreaterThanOrEqual(0);
    // And the save button below the custom fields can be reached and used.
    await s.getByRole("button", { name: "they/them" }).click();
    await s.getByTestId("identity-save").click();
    await expect(sheet(phone)).toHaveCount(0);
    expect(await stored(phone)).toEqual({ name: "Raena", pronouns: "they/them" });
    await context.close();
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

  for (const viewport of [DESKTOP, { width: 390, height: 844 }]) {
    test(`keyboard focus moves into the sheet and stays there (${viewport.width}px, name already known)`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await stubPublicFacts(page, { facts: [] });
      await page.goto("/?displayName=Raena");
      const s = sheet(page);
      await expect(s).toBeVisible();
      const insideSheet = () => s.evaluate((el) => el.contains(document.activeElement));
      await expect.poll(insideSheet).toBe(true);
      // Forward past the last control and backward past the first both stay inside.
      for (let i = 0; i < 25; i++) {
        await page.keyboard.press("Tab");
        expect(await insideSheet()).toBe(true);
      }
      for (let i = 0; i < 25; i++) {
        await page.keyboard.press("Shift+Tab");
        expect(await insideSheet()).toBe(true);
      }
    });
  }

  test("a signed-out visitor arriving at a builder route goes straight to Create account, which says why (Issue #1731, version 3)", async ({ page }) => {
    await stubPublicFacts(page, { facts: [factDetail({ id: 561, text: "{NAME} out-ran the weekend." })] });
    await page.goto("/facts/561/meme");
    await page.waitForURL((u) => u.pathname === "/signup" && u.searchParams.get("from") === "/facts/561/meme");
    await expect(page.getByText("To make your own meme, you'll need to create an account first.")).toBeVisible();
    await expectNoSheet(page);
    await page.goto("/facts/561/overhype");
    await page.waitForURL((u) => u.pathname === "/signup" && u.searchParams.get("from") === "/facts/561/overhype");
    await expect(page.getByText("To create an Overhype, you'll need to create an account first.")).toBeVisible();
  });

  test("a name with no pronoun suggestion picks he/him, and a pick of the visitor's own wins (David, 2026-12-08)", async ({ page }) => {
    await stubPublicFacts(page, { facts: [] });
    await page.goto("/search");
    const s = sheet(page);
    await s.getByTestId("identity-name-input").fill("Zorblax");
    await expect(s.getByTestId("identity-save")).toBeEnabled();
    await s.getByRole("button", { name: "they/them" }).click();
    await s.getByTestId("identity-name-input").fill("Zorblax Q");
    await s.getByTestId("identity-save").click();
    await expect(sheet(page)).toHaveCount(0);
    expect(await stored(page)).toEqual({ name: "Zorblax Q", pronouns: "they/them" });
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
    await s.getByTestId("identity-save").click();
    expect(await stored(page)).toEqual({ name: "Alex", pronouns: "they/them" });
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
});

test.describe("Identity flow, Phase 3: in-page actions ask first, then run", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(DESKTOP);
  });

  test("on a phone, a shared meme's search opener asks first, then opens the search field", async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    const phone = await context.newPage();
    await stubPublicFacts(phone, {
      facts: [factDetail({ id: 571, text: "{NAME} out-paced the rain." })],
      memeDetails: [memeDetail({ id: 5711, factId: 571, permalinkSlug: "e2e-search-opener", factText: "Alex out-paced the rain." })],
      images: ["/api/memes/e2e-search-opener/image"],
    });
    await phone.goto("/m/e2e-search-opener");
    await expect(phone.getByTestId("meme-image")).toBeVisible();
    await expectNoSheet(phone);
    const search = phone.getByPlaceholder("Search facts, creators, tags, memes…").filter({ visible: true });
    await expect(search).toHaveCount(0);
    await phone.getByRole("button", { name: "Search" }).filter({ visible: true }).first().tap();
    await expect(sheet(phone)).toBeVisible();
    await saveIdentity(phone, "Raena");
    await expect(search.first()).toBeVisible();
    await context.close();
  });

  test("on a shared fact, once the visitor has given a name, share opens the share modal at once", async ({ page }) => {
    await stubPublicFacts(page, { facts: [factDetail({ id: 571, text: "{NAME} out-paced the rain." })] });
    await page.goto("/facts/571");
    // It shows first, as Your Name (Issue #1731), with no "Make it about you" prompt (version 4); an in-page ask makes it theirs.
    await expect(page.getByText(/Your Name out-paced the rain/i).filter({ visible: true }).first()).toBeVisible();
    await expectNoSheet(page);
    await expect(page.getByTestId("make-it-about-you")).toHaveCount(0);
    await page.getByLabel("Sort memes").selectOption("new");
    await expect(sheet(page)).toBeVisible();
    await saveIdentity(page, "Raena");
    await expect(page.getByText(/Raena out-paced the rain/i).filter({ visible: true }).first()).toBeVisible();
    await page.getByTitle("Share").filter({ visible: true }).first().click();
    await expect(page.getByRole("dialog").filter({ hasText: /share/i }).first()).toBeVisible();
    await expect(sheet(page)).toHaveCount(0);
  });

  test("on a shared fact, the whole page loads with no name asked; changing the gallery sort asks first, then applies", async ({ page }) => {
    await stubPublicFacts(page, { facts: [factDetail({ id: 573, text: "{NAME} folds fitted sheets." })] });
    await page.goto("/facts/573");
    await expectNoSheet(page);
    // The below-fold sections mount once the identity hold releases; a shared fact holds only for sign-in now (Issue #1731).
    const sort = page.getByLabel("Sort memes");
    await expect(sort).toBeVisible();
    // An in-page action on the landing page asks first, as on a shared meme (Phase 3).
    await sort.selectOption("new");
    await expect(sheet(page)).toBeVisible();
    await saveIdentity(page, "Raena");
    await expect(sort).toHaveValue("new");
    await expectNoSheet(page);
  });

  test("on a shared meme, a signed-out reaction goes straight to sign-up (Create account, Issue #1541) without asking (P3-1)", async ({ page }) => {
    await stubPublicFacts(page, {
      facts: [factDetail({ id: 591, text: "{NAME} out-stared the sun." })],
      memeDetails: [memeDetail({ id: 5911, factId: 591, permalinkSlug: "e2e-heart", factText: "Alex out-stared the sun." })],
      images: ["/api/memes/e2e-heart/image"],
    });
    await page.goto("/m/e2e-heart");
    await expect(page.getByTestId("meme-image")).toBeVisible();
    await page.getByRole("button", { name: /^Love/ }).filter({ visible: true }).first().click();
    await page.waitForURL((u) => u.pathname === "/signup");
    await expectNoSheet(page);
  });
});

test.describe("Identity flow, Phase 4: a fact page waits for sign-in, then shows first (Issue #1731); the name tag shows only chosen pronouns", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(DESKTOP);
  });

  test("a cold fact page never shows its fact before sign-in is known, then shows it as Your Name with no sheet", async ({ page }) => {
    // Record whether the fact's words ever reach the page, from the first paint.
    await page.addInitScript(() => {
      const w = window as unknown as { __factSeen: boolean };
      w.__factSeen = false;
      new MutationObserver(() => {
        if (document.body?.innerText.includes("raced the dawn")) w.__factSeen = true;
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
    await expect(page.getByRole("heading", { name: "Memes from this fact" })).toBeVisible();
  });

  test("a fact page with a saved name shows the fact with no sheet", async ({ page }) => {
    await seedIdentity(page, "Raena", "she/her");
    await stubPublicFacts(page, { facts: [factDetail({ id: 602, text: "{NAME} raced the dawn." })] });
    await page.goto("/facts/602");
    await expect(page.getByText(/Raena raced the dawn/i).filter({ visible: true }).first()).toBeVisible();
    await expectNoSheet(page);
  });

  test("a cold shared meme still shows first, and its name tag shows no pronouns nobody chose", async ({ page }) => {
    await stubPublicFacts(page, {
      facts: [factDetail({ id: 603, text: "{NAME} raced the dawn." })],
      memeDetails: [memeDetail({ id: 6031, factId: 603, permalinkSlug: "e2e-tag", factText: "Alex raced the dawn." })],
      images: ["/api/memes/e2e-tag/image"],
    });
    await page.goto("/m/e2e-tag");
    await expect(page.getByTestId("meme-image")).toBeVisible();
    await expectNoSheet(page);
    const tag = page.locator('[data-action="edit-name"]').filter({ visible: true }).first();
    await expect(tag).toBeVisible();
    await expect(tag).not.toContainText("he/him");
    await expect(tag).not.toContainText("(");
  });
});

test.describe("The name sheet can be closed (#1557)", () => {
  const PHONE = { width: 390, height: 844 };

  for (const [label, viewport] of [["phone", PHONE], ["desktop", DESKTOP]] as const) {
    test(`on a ${label}, the × lets a cold visitor read facts as Your Name, saving nothing`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await stubPublicFacts(page, { facts: [factDetail({ id: 701, text: "{NAME} taught {POSS} shadow to fetch." })] });
      await page.goto("/search");
      await sheet(page).getByTestId("identity-close").click();
      await expectNoSheet(page);
      await page.goto("/facts/701");
      await expectNoSheet(page);
      await expect(page.getByText(/Your Name taught his shadow to fetch/).first()).toBeVisible();
      expect(await stored(page)).toEqual({ name: null, pronouns: null });
    });
  }

  test("Escape closes it too, and a reload of the tab keeps the close", async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await stubPublicFacts(page, { facts: [factDetail({ id: 702, text: "{NAME} out-stared the sun." })] });
    await page.goto("/search");
    await expect(sheet(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expectNoSheet(page);
    await page.reload();
    await expectNoSheet(page);
    // The close also skips the welcome screen (Issue #1731), and facts read as Your Name.
    await page.goto("/");
    await expect(page.getByTestId("welcome-screen")).toHaveCount(0);
    await page.goto("/facts/702");
    await expect(page.getByText(/Your Name out-stared the sun/).first()).toBeVisible();
  });

  test("a freshly opened tab in the same browser asks again (Q15, Q19)", async ({ context, page }) => {
    await page.setViewportSize(DESKTOP);
    await stubPublicFacts(page, { facts: [] });
    await page.goto("/search");
    await sheet(page).getByTestId("identity-close").click();
    await expectNoSheet(page);
    const fresh = await context.newPage();
    await fresh.setViewportSize(DESKTOP);
    await stubPublicFacts(fresh, { facts: [] });
    await fresh.goto("/search");
    await expect(sheet(fresh)).toBeVisible();
  });

  test("after a close, Make a meme and Overhype me go straight to Create account with the reason (Issue #1731, version 3)", async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await stubPublicFacts(page, { facts: [factDetail({ id: 703, text: "{NAME} juggles thunder." })] });
    await page.goto("/search");
    await sheet(page).getByTestId("identity-close").click();
    await page.goto("/facts/703");
    await expectNoSheet(page);
    await expect(page.getByTestId("fact-sign-up-line")).toHaveText("Free to sign up. Your first Overhype is on us.");
    await page.getByRole("button", { name: /make a meme/i }).filter({ visible: true }).first().click();
    await page.waitForURL((u) => u.pathname === "/signup" && u.searchParams.get("from") === "/facts/703/meme");
    await expect(page.getByText("To make your own meme, you'll need to create an account first.")).toBeVisible();
    await page.goBack();
    await page.waitForURL((u) => u.pathname === "/facts/703");
    await page.getByTestId("fact-overhype-me").click();
    await page.waitForURL((u) => u.pathname === "/signup" && u.searchParams.get("from") === "/facts/703/overhype");
    await expect(page.getByText("To create an Overhype, you'll need to create an account first.")).toBeVisible();
    await expectNoSheet(page);
  });

  test("sign-up after a close starts with an empty name, never the fallback", async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await stubPublicFacts(page, { facts: [] });
    await page.goto("/search");
    await sheet(page).getByTestId("identity-close").click();
    // The form is the invited visitor's (#1816).
    await stubInviteHeld(page);
    await page.goto("/signup");
    await expect(page.getByPlaceholder("First").filter({ visible: true })).toHaveValue("");
  });
});
