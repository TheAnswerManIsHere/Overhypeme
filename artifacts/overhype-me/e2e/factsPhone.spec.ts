/**
 * The Facts page on a phone, and the seen list, in a real browser (Issue
 * #1616, increment 3; plan docs/plans/PLAN_FACTS_PAGE_FOUR_TABS.md, Testing
 * Plan):
 *   - First fact visible: at 390×844 a named visitor sees the open tab's first
 *     card whole without scrolling, with and without the returning strip;
 *   - The hero-card prototype (Issue #1673, plan PLAN_FACTS_HERO_CARD.md §3
 *     `scripted` lane): the hero fills about half the screen with a compact
 *     fact visible below it, with and without the strip; a tap makes a fact
 *     the hero at the top slot; scrolling settles one hero; the three picture
 *     cases on either side; the hero's text opens the fact page; desktop
 *     keeps its two columns;
 *   - Name editing: signed out, the name changes from the top bar on a phone,
 *     on the Facts page and on a fact page, and the name row is gone;
 *   - Seen list: a fact shown on a fact page counts as seen in this browser;
 *     a card merely mounted below the fold does not, until scrolled to; a
 *     signed-in member's account reads its last visit and records through the
 *     real server's gates (origin, CSRF, eligibility).
 */
import { expect, test, type Page } from "@playwright/test";
import { factDetail, json, stubPublicFacts } from "./helpers/apiStubs";
import { seedIdentity } from "./helpers/identity";
import { FREE_ACCOUNT, TEST_ACCOUNT_PASSWORD, signInThroughForm } from "./helpers/testAccounts";

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 900 };
const DAY = 86_400_000;

const FACTS = Array.from({ length: 12 }, (_, i) =>
  factDetail({ id: 9100 + i, text: `{NAME} phone fact ${i + 1}, which runs on for a line or two so the card has a real height.` }));

async function seen(page: Page): Promise<number[]> {
  return page.evaluate(() => JSON.parse(localStorage.getItem("overhype_seen_facts") ?? "[]") as number[]);
}

/** The hero sits whole below the sticky bars, takes about half the screen, and a compact fact shows below it. */
async function expectFirstCardWhole(page: Page) {
  const card = page.getByTestId("hero-fact-card");
  await expect(card).toBeVisible();
  const box = (await card.boundingBox())!;
  const tabs = (await page.getByTestId("fact-tabs").boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(tabs.y + tabs.height);
  expect(box.y + box.height).toBeLessThanOrEqual(PHONE.height);
  expect(box.height).toBeGreaterThan(PHONE.height * 0.4);
  const next = (await page.getByTestId("hero-compact-card").first().boundingBox())!;
  expect(next.y).toBeLessThan(PHONE.height - 24);
}

/** The picture each fact gets: the first the member's own, the second an example, the rest none. */
async function stubHeroPictures(page: Page) {
  await page.route(/\/api\/facts\/hero-pictures\?/, (route) => {
    const ids = (new URL(route.request().url()).searchParams.get("ids") ?? "").split(",").map(Number);
    return json(route, { pictures: ids.map((id) => ({
      factId: id,
      ...(id === 9100 ? { imageUrl: "/api/memes/ai-user/image?storagePath=%2Fobjects%2Fmine.png", source: "own" }
        : id === 9101 ? { imageUrl: "/api/member-pictures/examples/1/image", source: "example" }
        : { imageUrl: null, source: null }),
    })) });
  });
  // A small orange square stands in for both pictures.
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64");
  await page.route(/\/api\/(memes\/ai-user\/image|member-pictures\/examples\/\d+\/image)/, (route) => route.fulfill({ status: 200, contentType: "image/png", body: png }));
}

/** The hero's top sits at the slot: just below the sticky tabs-and-filter bar. */
async function expectHeroAtSlot(page: Page, factId: number) {
  const hero = page.getByTestId("hero-fact-card");
  await expect(hero).toHaveAttribute("data-fact-id", String(factId));
  const bar = page.getByTestId("fact-tabs").locator("xpath=ancestor::div[contains(@class,'sticky')][1]");
  await expect.poll(async () => {
    const h = (await hero.boundingBox())!;
    const b = (await bar.boundingBox())!;
    return Math.abs(h.y - (b.y + b.height));
  }).toBeLessThan(24);
}

test.describe("The Facts page on a phone (Issue #1616, increment 3)", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(PHONE);
    await seedIdentity(page, "Raena", "she/her");
  });

  test("the first fact is whole on the first screen, without the strip", async ({ page }) => {
    await stubPublicFacts(page, { facts: FACTS });
    await stubHeroPictures(page);
    await page.goto("/goat");
    await expectFirstCardWhole(page);
    await expect(page.getByTestId("returning-strip")).toHaveCount(0);
  });

  test("the first fact is whole on the first screen, with the strip", async ({ page }) => {
    await page.addInitScript((at) => localStorage.setItem("overhype_last_display_at", String(at)), Date.now() - 8 * DAY);
    await stubPublicFacts(page, { facts: FACTS });
    const strip = factDetail({ id: 9200, text: "{NAME} is the fact you missed while away." });
    await page.route(/\/api\/fact-views\/returning-pick$/, (route) => json(route, { fact: strip }));
    await stubHeroPictures(page);
    await page.goto("/goat");
    await expect(page.getByTestId("returning-strip")).toContainText("Raena is the fact you missed");
    await expectFirstCardWhole(page);
  });

  test("a tap makes a fact the hero at the top slot, and the hero's text opens the fact page", async ({ page }) => {
    await stubPublicFacts(page, { facts: FACTS });
    await stubHeroPictures(page);
    await page.goto("/goat");
    await expect(page.getByTestId("hero-fact-card")).toHaveAttribute("data-fact-id", "9100");
    await page.getByTestId("hero-compact-card").filter({ hasText: /phone fact 4,/ }).click();
    await expectHeroAtSlot(page, 9103);
    await page.getByTestId("hero-fact-card").getByRole("link", { name: /Raena phone fact 4,/ }).click();
    await expect(page).toHaveURL(/\/facts\/9103$/);
  });

  test("scrolling settles one hero at the slot, and it stays put", async ({ page }) => {
    await stubPublicFacts(page, { facts: FACTS });
    await stubHeroPictures(page);
    await page.goto("/goat");
    await expect(page.getByTestId("hero-fact-card")).toBeVisible();
    await page.mouse.move(195, 600);
    await page.mouse.wheel(0, 900);
    await expect.poll(async () => page.getByTestId("hero-fact-card").getAttribute("data-fact-id")).not.toBe("9100");
    const settled = Number(await page.getByTestId("hero-fact-card").getAttribute("data-fact-id"));
    await expectHeroAtSlot(page, settled);
    // Still, it stays the same hero.
    await page.waitForTimeout(600);
    await expect(page.getByTestId("hero-fact-card")).toHaveAttribute("data-fact-id", String(settled));
    await expect(page.getByTestId("hero-fact-card")).toHaveCount(1);
  });

  test("the picture: the member's own, else the example, else the placeholder, on either side", async ({ page }, info) => {
    await stubPublicFacts(page, { facts: FACTS });
    await stubHeroPictures(page);
    await page.goto("/goat");
    const hero = page.getByTestId("hero-fact-card");
    await expect(hero).toHaveAttribute("data-picture-source", "own");
    await expect(hero).toHaveAttribute("data-picture-side", "right");
    const pic = (await hero.getByTestId("hero-picture").boundingBox())!;
    const card = (await hero.boundingBox())!;
    expect(pic.x).toBeGreaterThan(card.x + card.width / 2 - 1);
    expect(pic.height).toBeGreaterThan(card.height * 0.6);
    await page.screenshot({ path: info.outputPath("hero-own-right.png") });
    // The switch sits at the foot of the list; back at the top, the first fact is the hero again.
    await page.getByTestId("hero-footer").getByRole("button", { name: "left" }).click();
    await page.evaluate(() => window.scrollTo(0, 0));
    await expectHeroAtSlot(page, 9100);
    await expect(page.getByTestId("hero-fact-card")).toHaveAttribute("data-picture-side", "left");
    await page.getByTestId("hero-compact-card").filter({ hasText: /phone fact 2,/ }).click();
    await expectHeroAtSlot(page, 9101);
    await expect(page.getByTestId("hero-fact-card")).toHaveAttribute("data-picture-source", "example");
    const pic2 = (await page.getByTestId("hero-picture").boundingBox())!;
    const card2 = (await page.getByTestId("hero-fact-card").boundingBox())!;
    expect(pic2.x).toBeLessThan(card2.x + 2);
    await page.screenshot({ path: info.outputPath("hero-example-left.png") });
    await page.getByTestId("hero-compact-card").filter({ hasText: /phone fact 3,/ }).click();
    await expectHeroAtSlot(page, 9102);
    await expect(page.getByTestId("hero-fact-card")).toHaveAttribute("data-picture-source", "placeholder");
    await expect(page.getByTestId("hero-placeholder")).toBeVisible();
    await page.screenshot({ path: info.outputPath("hero-placeholder-left.png") });
  });

  for (const path of ["/hot", "/goat", "/fresh", "/discover"]) {
    test(`the hero list loads on ${path}`, async ({ page }) => {
      await stubPublicFacts(page, { facts: FACTS });
      await stubHeroPictures(page);
      await page.route(/\/api\/facts\?.*sort=trending/, (route) => json(route, { facts: FACTS.map((f, i) => ({ ...f, rank: i + 1, hashtags: [] })), total: FACTS.length }));
      await page.goto(path);
      await expect(page.getByTestId("hero-fact-card")).toBeVisible();
      await expect(page.getByTestId("hero-compact-card").first()).toBeVisible();
    });
  }

  test("desktop keeps its two columns of full cards", async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await stubPublicFacts(page, { facts: FACTS });
    await page.goto("/goat");
    await expect(page.getByTestId("hero-fact-card")).toHaveCount(0);
    const cards = page.locator('[data-testid="fact-list"] .grid > *');
    await expect(cards.first()).toBeVisible();
    const a = (await cards.nth(0).boundingBox())!;
    const b = (await cards.nth(1).boundingBox())!;
    expect(Math.abs(a.y - b.y)).toBeLessThan(4);
  });

  for (const path of ["/goat", "/facts/9100"]) {
    test(`signed out, the name changes from the top bar on ${path}, and the name row is gone`, async ({ page }) => {
      await stubPublicFacts(page, { facts: FACTS });
      await page.goto(path);
      const header = page.locator("header").first();
      await expect(header.locator('[data-action="edit-name"]')).toBeVisible();
      // The top bar is one row: nothing under it but the page.
      expect((await header.boundingBox())!.height).toBeLessThanOrEqual(60);
      await header.locator('[data-action="edit-name"]').click();
      await page.getByPlaceholder("Your name").fill("Marisol");
      await page.getByRole("button", { name: "Apply" }).click();
      await expect(page.getByText(/Marisol phone fact 1,/).first()).toBeVisible();
    });
  }
});

// PR #1652, round 3: the compact editor is a signed-out phone visitor's only
// way to change the name, so it must open wholly on screen on narrow phones.
for (const width of [320, 360, 390]) {
  test(`signed out at ${width}px wide, the name editor opens wholly on screen and changes the name`, async ({ page }) => {
    await page.setViewportSize({ width, height: 740 });
    await seedIdentity(page, "Raena", "she/her");
    await stubPublicFacts(page, { facts: FACTS });
    await page.goto("/goat");
    await page.locator("header").first().locator('[data-action="edit-name"]').click();
    const field = page.getByPlaceholder("Your name");
    const panel = field.locator("xpath=ancestor::div[contains(@class,'shadow-lg')][1]");
    const box = (await panel.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    await field.fill("Marisol");
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page.getByText(/Marisol phone fact 1,/).first()).toBeVisible();
  });
}

test.describe("The seen list in this browser (Issue #1616, increment 3)", () => {
  test("a fact shown on its page counts as seen; a card mounted below the fold does not until it is scrolled to", async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await seedIdentity(page, "Raena", "she/her");
    await stubPublicFacts(page, { facts: FACTS });

    await page.goto("/goat");
    await expect(page.getByText(/Raena phone fact 1,/).first()).toBeVisible();
    await expect.poll(() => seen(page)).toContain(9100);
    const last = 9100 + FACTS.length - 1;
    expect(await seen(page)).not.toContain(last);
    await page.getByText(/Raena phone fact 12,/).first().scrollIntoViewIfNeeded();
    await expect.poll(() => seen(page)).toContain(last);

    await page.goto("/facts/9105");
    await expect.poll(() => seen(page)).toContain(9105);
  });
});

test.describe("The seen list on a member's account (Issue #1616, increment 3)", () => {
  test("a signed-in member's account reads its last visit, then records what is shown", async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await signInThroughForm(page, FREE_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
    await stubPublicFacts(page, { facts: FACTS });
    const lastVisit = page.waitForResponse((r) => r.url().endsWith("/api/fact-views/last-visit"));
    const recorded = page.waitForResponse((r) => r.url().endsWith("/api/fact-views") && r.request().method() === "POST");
    await page.goto("/goat");
    const visit = await lastVisit;
    expect(await visit.json()).toMatchObject({ recording: true });
    // The stub's facts are not in this database, so none is kept; the write passes every gate.
    const write = await recorded;
    expect(write.status()).toBe(200);
    expect(await write.json()).toEqual({ recorded: 0 });
    expect((JSON.parse(write.request().postData() ?? "{}") as { factIds: number[] }).factIds).toContain(9100);
  });
});
