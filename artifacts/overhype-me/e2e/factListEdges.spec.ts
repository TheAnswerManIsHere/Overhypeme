/**
 * The edges of the one-fact-at-a-time lists (Issue #2202;
 * docs/plans/PLAN_FACT_LIST_ONE_AT_A_TIME_LIVE.md) that the locked tests in
 * acceptance/factListOneAtATime.spec.ts do not hold: arriving a hair above the
 * first fact, coming back from the foot of the page, a picture that arrives
 * late, and a try-out's old link. Real touch input, so it runs alone like
 * factsPhone. Every answer is stubbed; nothing is written.
 */
import { expect, test, type Page } from "@playwright/test";
import { factSummary, json, stubPublicFacts } from "./helpers/apiStubs";
import { boxOf } from "./helpers/box";
import { seedIdentity } from "./helpers/identity";

const FACTS = Array.from({ length: 7 }, (_, i) => factSummary({ id: 9700 + i, text: `{NAME} parallel parked moon number ${i}.` }));
const CREATOR = "/@parker";

/** `pictures`: once it resolves, the first fact's landscape picture arrives. */
async function serve(page: Page, pictures?: Promise<void>): Promise<void> {
  await seedIdentity(page);
  await stubPublicFacts(page, { facts: [] });
  await page.route(/\/api\/facts\/hero-pictures\?/, async (r) => {
    await pictures;
    return json(r, { pictures: (new URL(r.request().url()).searchParams.get("ids") ?? "").split(",").map((id) => pictures && id === "9700"
      ? { factId: 9700, imageUrl: "/api/member-pictures/examples/1/image", source: "example", shape: "landscape", faceMask: null }
      : { factId: Number(id), imageUrl: null, source: null, shape: null }) });
  });
  await page.route(/\/api\/member-pictures\/examples\/\d+\/image/, (r) => r.fulfill({ status: 200, contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800"><rect width="1200" height="800" fill="#3a6"/></svg>' }));
  await page.route(/\/api\/creators\/parker$/, (r) => json(r, { creator: { handle: "parker", displayName: "Parker", avatarUrl: null, pronouns: null, memberSince: "2026-01-01T00:00:00.000Z", counts: { memes: 0, overhypes: 0, facts: FACTS.length }, reactionsReceived: 0, isYou: false } }));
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
/** Puts the page `by` px from card `i`'s resting place. */
const placeAt = async (page: Page, i: number, by = 0) => { const d = (await offsets(page))[i]! + by; await page.evaluate((y) => window.scrollBy(0, y), d); };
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

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

test("a swipe begun a hair above the first fact counts as begun at it, and moves on to the second", async ({ page }) => {
  await serve(page);
  await open(page, CREATOR);
  await placeAt(page, 0, -30);
  await settled(page);
  await swipe(page, 700, 560);
  await settled(page);
  expect(await resting(page)).toBe(1);
});

test("a swipe begun further above is the page's own: nothing takes the finger's moves", async ({ page }) => {
  await serve(page);
  await open(page, CREATOR);
  await page.evaluate(() => {
    (window as unknown as { taken: number }).taken = 0;
    window.addEventListener("touchmove", (e) => { if (e.defaultPrevented) (window as unknown as { taken: number }).taken++; }, { passive: true });
  });
  const taken = () => page.evaluate(() => (window as unknown as { taken: number }).taken);
  await placeAt(page, 0, -70);
  await settled(page);
  await swipe(page, 700, 560);
  expect(await taken()).toBe(0);
  await settled(page);
  expect(await resting(page), "and where it stops, a fact settles").toBeGreaterThanOrEqual(0);
  await swipe(page, 700, 560);
  expect(await taken(), "a swipe among the facts is the list's").toBeGreaterThan(0);
});

test("a flick back from the foot of the page coasts into the facts, settles on one, and each swipe moves one again", async ({ page }) => {
  await serve(page);
  await open(page, CREATOR);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await settled(page);
  await swipe(page, 300, 700);
  await settled(page);
  const at = await resting(page);
  expect(at, "settled on a fact").toBeGreaterThanOrEqual(0);
  await swipe(page, 700, 560);
  await settled(page);
  expect(await resting(page)).toBe(at + 1);
});

test("once the reader has gone back above the facts, a picture arriving late moves nothing", async ({ page }) => {
  let arrive!: () => void;
  await serve(page, new Promise<void>((r) => { arrive = r; }));
  await open(page, CREATOR);
  await placeAt(page, 0);
  await settled(page);
  await swipe(page, 700, 560); // the list has a fact at rest …
  await settled(page);
  await swipe(page, 400, 540);
  await settled(page);
  expect(await resting(page)).toBe(0);
  await swipe(page, 300, 560); // … and is left upward
  await settled(page);
  const first = page.getByTestId("hero-fact-card").first();
  const [y, height] = [await scrollY(page), (await boxOf(first)).height];
  arrive();
  await expect.poll(async () => (await boxOf(first)).height, { message: "the landscape picture changes the card's height" }).not.toBe(height);
  await settled(page);
  expect(await scrollY(page)).toBe(y);
});

test("the page drawing itself again mid-glide neither stops nor hurries the glide", async ({ page }) => {
  await serve(page);
  await open(page, CREATOR);
  await placeAt(page, 1);
  await settled(page);
  // Load more is asked for as the finger lifts: the page draws again, busy, while the fact glides.
  let release!: () => void;
  const held = new Promise<void>((r) => { release = r; });
  await page.route(/\/api\/creators\/parker\/facts\?/, async (r) => { await held; return json(r, { items: [], next: null }); });
  await page.evaluate(() => {
    const more = [...document.querySelectorAll("button")].find((b) => /load more/i.test(b.textContent ?? ""))!;
    const w = window as unknown as { ys: [number, number][] };
    w.ys = [];
    window.addEventListener("touchend", () => {
      const t0 = performance.now();
      const tick = () => { w.ys.push([performance.now() - t0, scrollY]); if (performance.now() - t0 < 1500) requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
      setTimeout(() => more.click(), 80);
    }, { once: true });
  });
  await swipe(page, 700, 560);
  await page.waitForTimeout(1600);
  // When it came within 2px of where it landed. A glide takes about a third of a second; one cut short jumps there at the redraw.
  const landed = await page.evaluate(() => {
    const ys = (window as unknown as { ys: [number, number][] }).ys, end = ys.at(-1)![1];
    return ys.find(([, y]) => Math.abs(y - end) <= 2)![0];
  });
  release();
  expect(landed, "ms from the finger lifting").toBeGreaterThan(200);
  expect(landed, "ms from the finger lifting").toBeLessThan(900);
  expect(await resting(page)).toBe(2);
});

test("a try-out link opens the ordinary page", async ({ page }) => {
  await serve(page);
  await page.route(/\/api\/search\?/, (r) => json(r, { groups: { facts: { items: FACTS, total: FACTS.length, next: null } } }));
  await open(page, "/search?q=moon&oneFact=1");
  await placeAt(page, 2, 60);
  const y = await scrollY(page);
  await settled(page);
  expect(await scrollY(page), "mixed results settle on nothing, whatever the address says").toBe(y);
});
