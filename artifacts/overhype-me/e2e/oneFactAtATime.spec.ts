/**
 * PROTOTYPE checks (Issue #2202; docs/plans/PLAN_FACT_LIST_ONE_AT_A_TIME.md):
 * the one-fact-at-a-time try-out works on its four preview links, both ways out
 * are the page's own scrolling, and it is off everywhere the address does not
 * ask for it. Real touch and wheel input, so it runs alone like factsPhone.
 * Every answer is stubbed; nothing is written.
 */
import { expect, test, type Page } from "@playwright/test";
import { factSummary, json, stubPublicFacts } from "./helpers/apiStubs";
import { seedIdentity } from "./helpers/identity";
import { FREE_ACCOUNT, TEST_ACCOUNT_PASSWORD, signInThroughForm } from "./helpers/testAccounts";

const PHONE = { width: 390, height: 844 };
const SIDEWAYS = { width: 844, height: 390 };
const COMPUTER = { width: 1440, height: 900 };
const FACTS = Array.from({ length: 7 }, (_, i) => factSummary({ id: 9700 + i, text: `{NAME} parallel parked moon number ${i}.` }));
const LINKS = {
  liked: "/library?tab=liked&oneFact=1",
  submissions: "/library?tab=submitted&status=live&oneFact=1",
  creator: "/@parker?oneFact=1",
  search: "/search?q=moon&type=facts&oneFact=1",
};

async function serve(page: Page): Promise<void> {
  await seedIdentity(page);
  await stubPublicFacts(page, { facts: [] });
  await page.route(/\/api\/facts\/hero-pictures\?/, (r) => json(r, { pictures: (new URL(r.request().url()).searchParams.get("ids") ?? "").split(",").map((id) => ({ factId: Number(id), imageUrl: null, source: null, shape: null })) }));
  await page.route(/\/api\/users\/me\/liked/, (r) => json(r, { facts: FACTS, nextCursor: "more" }));
  await page.route(/\/api\/users\/me\/submissions\/counts/, (r) => json(r, { totals: { facts: { review: 0, live: FACTS.length, declined: 0, gone: 0 }, comments: { review: 0, live: 0, declined: 0, gone: 0 } } }));
  await page.route(/\/api\/users\/me\/submissions(\?.*)?$/, (r) => json(r, { items: FACTS.map((f) => ({ kind: "fact", id: f.id, text: f.text, hashtags: f.hashtags, createdAt: "2026-10-01T00:00:00.000Z", fact: f })), nextCursor: "more" }));
  await page.route(/\/api\/search\?/, (r) => json(r, { groups: { facts: { items: FACTS, total: 20, next: 24 } } }));
  // The creator has a meme too, so the ordinary page would open Memes.
  await page.route(/\/api\/creators\/parker$/, (r) => json(r, { creator: { handle: "parker", displayName: "Parker", avatarUrl: null, pronouns: null, memberSince: "2026-01-01T00:00:00.000Z", counts: { memes: 1, overhypes: 0, facts: FACTS.length }, reactionsReceived: 0, isYou: false } }));
  await page.route(/\/api\/creators\/parker\/facts/, (r) => json(r, { items: FACTS, next: "more" }));
}

/** Where card `i` sits relative to its resting place, and the scroll it would take to put it there. */
const offsets = (page: Page) => page.evaluate(() => {
  const short = window.matchMedia("(max-height: 500px)").matches;
  let foot = 0;
  for (const el of document.querySelectorAll<HTMLElement>("[data-sticky-nav]")) {
    const s = getComputedStyle(el);
    if (["sticky", "fixed"].includes(s.position) && s.display !== "none") foot = Math.max(foot, (parseFloat(s.top) || 0) + el.offsetHeight);
  }
  return [...document.querySelectorAll('[data-testid="hero-fact-card"]')].map((c) => c.getBoundingClientRect().top - foot - (short ? 8 : 12));
});
const resting = async (page: Page) => (await offsets(page)).findIndex((d) => Math.abs(d) < 3);
const scrollY = (page: Page) => page.evaluate(() => window.scrollY);
const rests = (page: Page, i: number, why?: string) => expect.poll(() => resting(page), { timeout: 4000, message: why }).toBe(i);
/** Puts the page `by` px from card `i`'s resting place. */
const placeAt = async (page: Page, i: number, by = 0) => { const d = (await offsets(page))[i]! + by; await page.evaluate((y) => window.scrollBy(0, y), d); };
async function stays(page: Page): Promise<void> {
  await page.waitForTimeout(400);
  const y = await scrollY(page);
  await page.waitForTimeout(700); // longer than the settle takes
  expect(await scrollY(page)).toBe(y);
}
/** A flick's coast has ended and nothing has moved the page for a while: where it stopped is where it settled. */
async function settled(page: Page): Promise<void> {
  await page.evaluate(() => new Promise<void>((done) => {
    let y = window.scrollY, since = performance.now();
    const tick = (now: number) => {
      if (window.scrollY !== y) { y = window.scrollY; since = now; }
      if (now - since > 700) done(); else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }));
}
async function open(page: Page, address: string): Promise<void> {
  await page.goto(address);
  await expect(page.getByTestId("hero-fact-card")).toHaveCount(FACTS.length);
}

async function swipe(page: Page, y0: number, y1: number) {
  const cdp = await page.context().newCDPSession(page);
  const point = (y: number) => [{ x: 195, y, id: 1 }];
  const t0 = Date.now() / 1000;
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: point(y0), timestamp: t0 });
  for (let i = 1; i <= 6; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: point(y0 + ((y1 - y0) * i) / 6), timestamp: t0 + 0.016 * i });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [], timestamp: t0 + 0.096 });
  await cdp.detach();
}

test.describe("on a phone", () => {
  test.use({ viewport: PHONE, hasTouch: true, isMobile: true });

  for (const [name, address] of Object.entries(LINKS)) {
    test(`${name}: each swipe moves one fact, and both ends are the page's own scrolling`, async ({ page }) => {
      if (name === "liked" || name === "submissions") await signInThroughForm(page, FREE_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
      await serve(page);
      await open(page, address);
      await placeAt(page, 0);
      await rests(page, 0);
      await swipe(page, 650, 510);
      await rests(page, 1, "a modest swipe");
      await swipe(page, 700, 250);
      await rests(page, 2, "a hard flick is still one");
      await swipe(page, 400, 540);
      await rests(page, 1, "back one");
      await swipe(page, 400, 540);
      await rests(page, 0);
      // Up and out: the page above, not pulled back.
      const first = await scrollY(page);
      await swipe(page, 300, 600);
      await expect.poll(() => scrollY(page)).toBeLessThan(first - 100);
      await settled(page);
      expect(await scrollY(page), "not pulled back").toBeLessThan(first - 100);
      // Down and out past the last fact: Load more and the foot of the page.
      await placeAt(page, FACTS.length - 1);
      await page.waitForTimeout(500);
      const last = await scrollY(page);
      await swipe(page, 700, 400);
      await swipe(page, 700, 200);
      await settled(page);
      const atFoot = await page.evaluate(() => window.scrollY >= document.documentElement.scrollHeight - innerHeight - 2);
      expect(atFoot || (await scrollY(page)) > last + 100, "past the last fact").toBe(true);
      await expect(page.getByRole("button", { name: /load more/i })).toBeInViewport();
      // And from the foot, a flick back coasts into the facts, settles on one, and each swipe moves one again.
      await swipe(page, 300, 700);
      await settled(page);
      const at = await resting(page);
      expect(at, "settled on a fact").toBeGreaterThanOrEqual(0);
      await swipe(page, 650, 510);
      await rests(page, at + 1, "one on from there");
    });
  }

  test("a fast scroll begun above the facts keeps its momentum and settles on the nearest, beyond the first", async ({ page }) => {
    await serve(page);
    await open(page, LINKS.creator);
    expect((await offsets(page))[0]!, "the first fact is still well down the page").toBeGreaterThan(200);
    await swipe(page, 700, 250);
    await settled(page);
    expect(await resting(page), "settled on a fact beyond the first").toBeGreaterThan(0);
  });
});

test.describe("with a mouse and keys", () => {
  for (const [name, size] of [["computer", COMPUTER], ["phone held sideways", SIDEWAYS]] as const) {
    test(`${name}: a wheel click and an arrow key each move one fact; both ends let go`, async ({ page }) => {
      await page.setViewportSize(size);
      await serve(page);
      await open(page, LINKS.search);
      await page.mouse.move(size.width / 2, size.height / 2);
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await placeAt(page, 0);
      await rests(page, 0);
      await page.mouse.wheel(0, 120);
      await rests(page, 1);
      await page.keyboard.press("ArrowDown");
      await rests(page, 2);
      await page.keyboard.press("ArrowUp");
      await rests(page, 1);
      await placeAt(page, 0);
      await rests(page, 0);
      const first = await scrollY(page);
      await page.waitForTimeout(300);
      await page.mouse.wheel(0, -120);
      await expect.poll(() => scrollY(page)).toBe(first - 120);
      await stays(page);
      for (let i = 0; i < 14; i++) { await page.mouse.wheel(0, 240); await page.waitForTimeout(450); }
      await expect(page.getByRole("button", { name: /load more/i })).toBeInViewport();
      await stays(page);
    });
  }

  test("with comments open the wheel scrolls freely", async ({ page }) => {
    await page.setViewportSize(COMPUTER);
    await serve(page);
    await page.route(/\/api\/facts\/\d+\/comments/, (r) => json(r, { comments: [], total: 0 }));
    await open(page, LINKS.search);
    await placeAt(page, 1);
    await rests(page, 1);
    await page.getByTestId("hero-fact-card").nth(1).getByTitle("Comments").click();
    await page.waitForTimeout(600);
    await page.mouse.move(COMPUTER.width / 2, COMPUTER.height / 2);
    const from = await scrollY(page);
    await page.mouse.wheel(0, 90);
    await expect.poll(() => scrollY(page)).toBe(from + 90);
    await stays(page);
  });

  test("leaving the preview switches it off without a reload, and going back switches it on", async ({ page }) => {
    await page.setViewportSize(COMPUTER);
    await serve(page);
    await open(page, LINKS.search);
    const trial = page.locator("[data-one-at-a-time]");
    await expect(trial).toHaveCount(1);
    await page.evaluate(() => { (window as unknown as { kept: boolean }).kept = true; history.pushState(null, "", "/search?q=moon&type=facts"); });
    await expect(trial).toHaveCount(0);
    await placeAt(page, 1, 40);
    await page.waitForTimeout(700);
    expect(await resting(page), "an ordinary address settles on nothing").toBe(-1);
    await page.goBack();
    await expect(trial).toHaveCount(1);
    expect(await page.evaluate(() => (window as unknown as { kept?: boolean }).kept)).toBe(true);
    // Mixed results never have it, whatever the address says.
    await page.goto("/search?q=moon&oneFact=1");
    await expect(page.getByTestId("fact-card-list")).toHaveCount(1);
    await expect(trial).toHaveCount(0);
  });
});
