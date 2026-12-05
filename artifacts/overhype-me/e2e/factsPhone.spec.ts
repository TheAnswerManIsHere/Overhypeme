/**
 * The Facts page on a phone, and the seen list, in a real browser (Issue
 * #1616, increment 3; plan docs/plans/PLAN_FACTS_PAGE_FOUR_TABS.md, Testing
 * Plan):
 *   - First fact visible: at 390×844 a named visitor sees the open tab's first
 *     card whole without scrolling, with and without the returning strip;
 *   - Compact cards: a tap expands one; its text then opens the fact page;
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

/** The first card sits whole between the bottom of the sticky bars and the bottom of the screen. */
async function expectFirstCardWhole(page: Page) {
  const card = page.getByTestId("compact-fact-card").first();
  await expect(card).toBeVisible();
  const box = (await card.boundingBox())!;
  const tabs = (await page.getByTestId("fact-tabs").boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(tabs.y + tabs.height);
  expect(box.y + box.height).toBeLessThanOrEqual(PHONE.height);
}

test.describe("The Facts page on a phone (Issue #1616, increment 3)", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(PHONE);
    await seedIdentity(page, "Raena", "she/her");
  });

  test("the first fact is whole on the first screen, without the strip", async ({ page }) => {
    await stubPublicFacts(page, { facts: FACTS });
    await page.goto("/goat");
    await expectFirstCardWhole(page);
    await expect(page.getByTestId("returning-strip")).toHaveCount(0);
  });

  test("the first fact is whole on the first screen, with the strip", async ({ page }) => {
    await page.addInitScript((at) => localStorage.setItem("overhype_last_display_at", String(at)), Date.now() - 8 * DAY);
    await stubPublicFacts(page, { facts: FACTS });
    const strip = factDetail({ id: 9200, text: "{NAME} is the fact you missed while away." });
    await page.route(/\/api\/fact-views\/returning-pick$/, (route) => json(route, { fact: strip }));
    await page.goto("/goat");
    await expect(page.getByTestId("returning-strip")).toContainText("Raena is the fact you missed");
    await expectFirstCardWhole(page);
  });

  test("a tap expands a card, and its text then opens the fact page", async ({ page }) => {
    await stubPublicFacts(page, { facts: FACTS });
    await page.goto("/goat");
    const first = page.getByTestId("compact-fact-card").first();
    await first.getByRole("button").click();
    await expect(first).toHaveAttribute("data-open", "true");
    await first.getByRole("link", { name: /Raena phone fact 1,/ }).click();
    await expect(page).toHaveURL(/\/facts\/9100$/);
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
