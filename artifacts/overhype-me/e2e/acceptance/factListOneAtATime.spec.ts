/**
 * Acceptance tests for one fact at a time in four fact lists (Issue #2202;
 * docs/plans/PLAN_FACT_LIST_ONE_AT_A_TIME_LIVE.md). LOCKED once merged: each
 * test maps to one plan item in .agents/acceptance/fact-list-one-at-a-time.json.
 *
 * Ordinary addresses only. The dev database holds no facts, so each list is
 * answered in the server's own shapes. Touches are real ones carrying their own
 * timestamps, a trackpad is a recorded one, and nothing is judged until the
 * page has stopped by itself.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { expect as baseExpect, obligation, test } from "./fixture";
import { factDetail, factSummary, json, stubPublicFacts } from "../helpers/apiStubs";
import { boxOf } from "../helpers/box";
import { seedIdentity } from "../helpers/identity";
import { FREE_ACCOUNT, TEST_ACCOUNT_PASSWORD, signInThroughForm } from "../helpers/testAccounts";

const expect = baseExpect.configure({ timeout: 10_000 });
test.use({ actionTimeout: 10_000 });
test.describe.configure({ mode: "parallel" });

const PHONE = { width: 390, height: 844 };
const SIDEWAYS = { width: 844, height: 390 };
const TABLET = { width: 820, height: 1180 };
const COMPUTER = { width: 1280, height: 800 };

const FIRST = 9700;
const fact = (i: number) => factSummary({ id: FIRST + i, text: `{NAME} parallel parked moon number ${i}.`, rank: i + 1 });
/** The first page of each list, and what Load more brings. */
const FACTS = Array.from({ length: 7 }, (_, i) => fact(i));
const LATER = Array.from({ length: 3 }, (_, i) => fact(7 + i));
/** More than the hardest flick can pass: past the last fact the page is its own (PI-3), so a flick that got there settles on nothing. */
const A_LONG_LIST = Array.from({ length: 20 }, (_, i) => fact(i));

type ListName = "Liked Facts" | "approved Submissions" | "a creator's Facts tab" | "facts-only search";
const LISTS: Record<ListName, string> = {
  "Liked Facts": "/library?tab=liked",
  "approved Submissions": "/library?tab=submitted&status=live",
  "a creator's Facts tab": "/@parker",
  "facts-only search": "/search?q=moon&type=facts",
};
const NAMES = Object.keys(LISTS) as ListName[];

/** Every list's answers: `first`, then (asked for by cursor or offset) `later`. */
async function serve(page: Page, first = FACTS, later = LATER): Promise<void> {
  await seedIdentity(page);
  await stubPublicFacts(page, { facts: [factDetail({ id: 9601, text: "{NAME} lit the sun with a match." })], related: { 9601: FACTS.map((f) => factDetail({ ...f })) } });
  await page.route(/\/api\/facts\/hero-pictures\?/, (r) => json(r, { pictures: (new URL(r.request().url()).searchParams.get("ids") ?? "").split(",").map((id) => ({ factId: Number(id), imageUrl: `/api/member-pictures/examples/${id}/image`, source: "example", shape: "portrait", faceMask: null })) }));
  await page.route(/\/api\/member-pictures\/examples\/\d+\/image/, (r) => r.fulfill({ status: 200, contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1200"><rect width="800" height="1200" fill="#3a6"/></svg>' }));
  await page.route(/\/api\/facts\/\d+\/comments(\?.*)?$/, (r) => json(r, { comments: [], total: 0 }));
  const next = later.length ? "more" : null;
  const asked = (url: string, p: string) => new URL(url).searchParams.get(p);
  await page.route(/\/api\/users\/me\/liked/, (r) => json(r, asked(r.request().url(), "cursor") ? { facts: later, nextCursor: null } : { facts: first, nextCursor: next }));
  await page.route(/\/api\/users\/me\/submissions\/counts/, (r) => json(r, { totals: { facts: { review: 0, live: first.length, declined: 0, gone: 0 }, comments: { review: 0, live: 0, declined: 0, gone: 0 } } }));
  const submitted = (facts: typeof FACTS) => facts.map((f) => ({ kind: "fact", id: f.id, text: f.text, hashtags: f.hashtags, createdAt: "2026-10-01T00:00:00.000Z", fact: f }));
  await page.route(/\/api\/users\/me\/submissions(\?.*)?$/, (r) => json(r, asked(r.request().url(), "cursor") ? { items: submitted(later), nextCursor: null } : { items: submitted(first), nextCursor: next }));
  await page.route(/\/api\/search\?/, (r) => {
    const offset = Number(asked(r.request().url(), "offset") ?? 0);
    return json(r, { groups: { facts: offset ? { items: later, total: 40, next: null } : { items: first, total: 40, next: later.length ? 24 : null } } });
  });
  await page.route(/\/api\/creators\/parker$/, (r) => json(r, { creator: { handle: "parker", displayName: "Parker", avatarUrl: null, pronouns: null, memberSince: "2026-01-01T00:00:00.000Z", counts: { overhypes: 0, "ai-images": 0, facts: 10 }, reactionsReceived: 0, isYou: false } }));
  await page.route(/\/api\/creators\/parker\/facts/, (r) => json(r, asked(r.request().url(), "before") ? { items: later, next: null } : { items: first, next }));
}

async function open(page: Page, name: ListName, first = FACTS, later = LATER): Promise<void> {
  if (name === "Liked Facts" || name === "approved Submissions") await signInThroughForm(page, FREE_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
  await serve(page, first, later);
  await goTo(page, LISTS[name], first.length);
}
async function goTo(page: Page, address: string, count: number): Promise<void> {
  await page.goto(address);
  await expect(page.getByTestId("hero-fact-card")).toHaveCount(count);
  await expect.poll(() => page.locator('[data-testid="hero-fact-card"] img').first().evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await settled(page);
}

/** Nothing has moved the page for longer than any settling takes. */
async function settled(page: Page): Promise<void> {
  await page.evaluate(() => new Promise<void>((done) => {
    let y = window.scrollY, since = performance.now();
    const tick = (now: number) => {
      if (window.scrollY !== y) { y = window.scrollY; since = now; }
      if (now - since > 600) done(); else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }));
}
const scrollY = (page: Page) => page.evaluate(() => window.scrollY);

/** Each card's distance below the foot of the bars fixed to the top of the screen. */
const belowBars = (page: Page) => page.evaluate(() => {
  let foot = 0;
  for (const el of document.querySelectorAll<HTMLElement>("header, nav, [data-sticky-nav]")) {
    const s = getComputedStyle(el), top = parseFloat(s.top);
    if ((s.position === "sticky" || s.position === "fixed") && s.display !== "none" && Number.isFinite(top) && top < innerHeight / 2 && !el.matches("[data-bottom-nav]")) foot = Math.max(foot, top + el.offsetHeight);
  }
  return [...document.querySelectorAll<HTMLElement>('[data-testid="hero-fact-card"]')].map((c) => ({ id: Number(c.dataset.factId), y: c.getBoundingClientRect().top - foot }));
});
/** The number of the fact resting at the top, just under the bars; null while none is. */
async function atTop(page: Page): Promise<number | null> {
  await settled(page);
  const card = (await belowBars(page)).find((c) => c.y >= 2 && c.y <= 20);
  return card ? card.id - FIRST : null;
}
const isAtTop = async (page: Page, i: number, why: string) => expect(await atTop(page), why).toBe(i);
/** Scrolls so that fact `i` is 12px under the bars, give or take the list's own settling. */
async function bringToTop(page: Page, i: number): Promise<void> {
  const y = (await belowBars(page)).find((c) => c.id === FIRST + i)!.y - 12;
  await page.evaluate((d) => window.scrollBy(0, d), y);
  await settled(page);
}

/** One finger from y0 to y1 in 96 ms, at the screen's middle, then lifted. */
async function swipe(page: Page, y0: number, y1: number): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  const x = page.viewportSize()!.width / 2, t0 = Date.now() / 1000;
  const at = (y: number) => [{ x, y, id: 1 }];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(y0), timestamp: t0 });
  for (let i = 1; i <= 6; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(y0 + ((y1 - y0) * i) / 6), timestamp: t0 + 0.016 * i });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [], timestamp: t0 + 0.096 });
  await cdp.detach();
}
/** A swipe over `part` of the screen's height: up the glass moves on, down the glass moves back. */
const swipeOn = (page: Page, part = 0.3) => { const h = page.viewportSize()!.height; return swipe(page, h * 0.7, h * (0.7 - part)); };
const swipeBack = (page: Page, part = 0.3) => { const h = page.viewportSize()!.height; return swipe(page, h * 0.35, h * (0.35 + part)); };

/** The first swipe of a real trackpad, its coasting tail included, as Chrome on Windows delivered it. */
type Recorded = [number, number, number, number][];
const TRACKPAD = (JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../fixtures/windowsChromeWheel.json"), "utf8")) as { touchpadSwipeThenSwipeWhileCoasting: Recorded })
  .touchpadSwipeThenSwipeWhileCoasting.filter(([t]) => t < 880);
/** Plays it over the page at its own pace; the page scrolls by whatever the site leaves to the browser. */
async function trackpad(page: Page, dir: 1 | -1): Promise<void> {
  await page.evaluate(([evs, dir]) => new Promise<void>((done) => {
    const x = innerWidth / 2, y = innerHeight / 2, target = document.elementFromPoint(x, y) ?? document.body;
    const sign = -dir; // the recorded swipe moved up the page
    const t0 = performance.now();
    let i = 0;
    const tick = () => {
      while (i < evs.length && performance.now() - t0 >= evs[i]![0]) {
        const [, deltaY, deltaMode, wheelDeltaY] = evs[i++]!;
        const e = new WheelEvent("wheel", { deltaY: deltaY * sign, deltaMode, clientX: x, clientY: y, bubbles: true, cancelable: true });
        Object.defineProperty(e, "wheelDeltaY", { value: wheelDeltaY * sign });
        if (target.dispatchEvent(e)) window.scrollBy(0, deltaY * sign); // a made event scrolls nothing itself
      }
      if (i < evs.length) setTimeout(tick, 1); else done();
    };
    tick();
  }), [TRACKPAD, dir] as const);
}

const loadMore = (page: Page) => page.getByRole("button", { name: /load more/i });

// ── PI-1: one gesture, one fact ──────────────────────────────────────

for (const [screen, size] of [["a phone", PHONE], ["a phone held sideways", SIDEWAYS], ["a tablet", TABLET]] as const) {
  test.describe(`by touch on ${screen}`, () => {
    test.use({ viewport: size, hasTouch: true, isMobile: true });
    for (const name of NAMES) {
      test(`${name}: each swipe moves one fact, however hard, and back`, async ({ page }) => {
        await open(page, name);
        await bringToTop(page, 1);
        await obligation("PI-1", async () => {
          await isAtTop(page, 1, "the second fact is at the top");
          await swipeOn(page, 0.2);
          await isAtTop(page, 2, "a modest swipe moves one");
          await swipeOn(page, 0.55);
          await isAtTop(page, 3, "a hard flick still moves one");
          await swipeBack(page);
          await isAtTop(page, 2, "and one back");
        });
      });
    }
  });
}

test.describe("on a computer", () => {
  test.use({ viewport: COMPUTER });

  for (const name of NAMES) {
    test(`${name}: a wheel click and the arrow, Page and space keys each move one fact`, async ({ page }) => {
      await open(page, name);
      await page.mouse.move(COMPUTER.width / 2, COMPUTER.height / 2);
      await bringToTop(page, 1);
      await obligation("PI-1", async () => {
        await isAtTop(page, 1, "the second fact is at the top");
        await page.mouse.wheel(0, 120);
        await isAtTop(page, 2, "a wheel click");
        for (const [key, to] of [["ArrowDown", 3], ["PageDown", 4], ["ArrowUp", 3], ["PageUp", 2], ["Space", 3], ["Shift+Space", 2]] as const) {
          await page.keyboard.press(key);
          await isAtTop(page, to, key);
        }
        await page.mouse.wheel(0, -120);
        await isAtTop(page, 1, "a wheel click back");
      });
    });

    test(`${name}: a trackpad flick, its coasting tail included, moves one fact`, async ({ page }) => {
      await open(page, name);
      await bringToTop(page, 1);
      await obligation("PI-1", async () => {
        await isAtTop(page, 1, "the second fact is at the top");
        await trackpad(page, 1);
        await isAtTop(page, 2, "one flick");
        await trackpad(page, -1);
        await isAtTop(page, 1, "one flick back");
      });
    });

    // ── PI-2: arriving ───────────────────────────────────────────────

    test(`${name}: a scroll begun above the facts is the page's own, and where it stops the nearest fact settles at the top`, async ({ page }) => {
      await open(page, name);
      await page.mouse.move(COMPUTER.width / 2, COMPUTER.height / 2);
      // Where each fact would have to be scrolled to, read before anything moves.
      const tops = (await belowBars(page)).map((c) => c.y - 12);
      const pitch = tops[3]! - tops[2]!;
      await obligation("PI-2", async () => {
        for (const [stop, nearest] of [[tops[2]! + pitch * 0.3, 2], [tops[3]! - pitch * 0.3, 3]] as const) {
          await page.evaluate(() => window.scrollTo(0, 0));
          await settled(page);
          await page.mouse.wheel(0, stop); // one long turn from the very top
          await expect.poll(() => scrollY(page), { message: "the page travels past the first fact" }).toBeGreaterThan(tops[1]!);
          await isAtTop(page, nearest, `stopping ${Math.round(stop)}px down`);
        }
      });
    });
  }
});

test.describe("arriving by touch", () => {
  test.use({ viewport: PHONE, hasTouch: true, isMobile: true });

  for (const name of NAMES) {
    test(`${name}: a flick begun above the facts keeps its momentum and settles on a fact beyond the first`, async ({ page }) => {
      await open(page, name, A_LONG_LIST, []);
      expect((await belowBars(page))[0]!.y, "the facts start down the page").toBeGreaterThan(100);
      await obligation("PI-2", async () => {
        // Two strengths, so that ordinary scrolling cannot stop on a fact by luck.
        for (const to of [140, 260]) {
          await page.evaluate(() => window.scrollTo(0, 0));
          await settled(page);
          await swipe(page, 740, to);
          const i = await atTop(page);
          expect(i, "a fact is at the top").not.toBeNull();
          expect(i!, "carried past the first").toBeGreaterThan(0);
        }
      });
    });

    // ── PI-3: leaving ────────────────────────────────────────────────

    test(`${name}: one swipe back from the first fact is the page's own, and is not pulled back`, async ({ page }) => {
      await open(page, name);
      await bringToTop(page, 1);
      await obligation("PI-3", async () => {
        await swipeBack(page, 0.2);
        await isAtTop(page, 0, "the list is moving one fact at a time");
        const first = await scrollY(page);
        await swipeBack(page, 0.35);
        await settled(page);
        expect(await scrollY(page), "the page above the facts").toBeLessThan(first - 80);
      });
    });

    test(`${name}: one swipe on from the last fact reaches what is below, and Load more's facts carry on one at a time`, async ({ page }) => {
      await open(page, name);
      const last = FACTS.length - 1;
      await bringToTop(page, last - 1);
      await obligation("PI-3", async () => {
        await isAtTop(page, last - 1, "the list is at the fact before the last");
        await swipeOn(page, 0.2);
        await isAtTop(page, last, "the last fact");
        const y = await scrollY(page);
        const room = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight - scrollY);
        expect(room, "this screen has page below the last fact").toBeGreaterThan(40);
        // The finger on the last fact itself: this card ends above where the other swipes begin.
        const card = await boxOf(page.locator(`[data-testid="hero-fact-card"][data-fact-id="${FIRST + last}"]`));
        const from = card.y + card.height - 30;
        await swipe(page, from, from - PHONE.height * 0.35);
        await settled(page);
        expect(await scrollY(page), "past the last fact").toBeGreaterThan(y + 30);
        await expect(loadMore(page)).toBeInViewport();
        await loadMore(page).tap();
        await expect(page.getByTestId("hero-fact-card")).toHaveCount(FACTS.length + LATER.length);
        await bringToTop(page, last);
        await swipeOn(page, 0.2);
        await isAtTop(page, last + 1, "the first fact Load more brought");
      });
    });
  }
});

test.describe("where the page ends before the last fact can reach the top", () => {
  test.use({ viewport: TABLET, hasTouch: true, isMobile: true });

  test("the foot of the page is the last fact's place: Load more works there, and one swipe back returns to the fact before", async ({ page }) => {
    await open(page, "facts-only search");
    const last = FACTS.length - 1;
    // The last fact that can still reach the top; from there one more swipe ends at the foot.
    const reach = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
    const at = (await belowBars(page)).map((c) => c.y - 12 + 0);
    const start = await scrollY(page);
    expect(at[last]! + start, "the last fact cannot reach the top on this screen").toBeGreaterThan(reach + 4);
    const lastFree = at.findLastIndex((y) => y + start < reach - 20);
    await bringToTop(page, lastFree);
    await obligation("PI-3", async () => {
      await isAtTop(page, lastFree, "the last fact with room to reach the top");
      await swipeOn(page, 0.12);
      await settled(page);
      expect(Math.abs((await scrollY(page)) - reach), "at the foot of the page").toBeLessThan(3);
      await expect(loadMore(page)).toBeInViewport();
      await swipeOn(page, 0.12);
      await settled(page);
      expect(Math.abs((await scrollY(page)) - reach), "still at the foot").toBeLessThan(3);
      await swipeBack(page, 0.12);
      await isAtTop(page, lastFree, "one swipe back");
      await swipeOn(page, 0.12);
      await settled(page);
      await loadMore(page).tap();
      await expect(page.getByTestId("hero-fact-card")).toHaveCount(FACTS.length + LATER.length);
    });
  });
});

test.describe("leaving with a mouse, a trackpad and keys", () => {
  test.use({ viewport: COMPUTER });

  for (const [how, back, on] of [
    ["a wheel click", (p: Page) => p.mouse.wheel(0, -120), (p: Page) => p.mouse.wheel(0, 120)],
    ["a trackpad flick", (p: Page) => trackpad(p, -1), (p: Page) => trackpad(p, 1)],
    ["an arrow key", (p: Page) => p.keyboard.press("ArrowUp"), (p: Page) => p.keyboard.press("ArrowDown")],
  ] as const) {
    test(`${how} outward from the first or last fact moves the page, which stays where it is left`, async ({ page }) => {
      await open(page, "a creator's Facts tab");
      await page.mouse.move(COMPUTER.width / 2, COMPUTER.height / 2);
      await bringToTop(page, 1);
      await obligation("PI-3", async () => {
        await back(page);
        await isAtTop(page, 0, "the list is moving one fact at a time");
        const first = await scrollY(page);
        await back(page);
        await settled(page);
        expect(await scrollY(page), "above the facts").toBeLessThan(first - 20);
        await bringToTop(page, FACTS.length - 2);
        await on(page);
        await isAtTop(page, FACTS.length - 1, "the last fact");
        const last = await scrollY(page);
        await on(page);
        await settled(page);
        expect(await scrollY(page), "below the facts").toBeGreaterThan(last + 20);
      });
    });
  }
});

// ── PI-4: comments by touch, and reduced motion ──────────────────────

test.describe("on a phone", () => {
  test.use({ viewport: PHONE, hasTouch: true, isMobile: true });

  test("with a fact's comments open, a swipe still moves to the next fact", async ({ page }) => {
    await open(page, "a creator's Facts tab");
    await bringToTop(page, 1);
    const card = page.locator(`[data-testid="hero-fact-card"][data-fact-id="${FIRST + 1}"]`);
    await card.getByTitle("Comments").tap();
    await expect(card.getByRole("link", { name: /view all/i })).toBeAttached();
    await bringToTop(page, 1);
    await obligation("PI-4", async () => {
      await swipeOn(page, 0.2);
      await isAtTop(page, 2, "the next fact");
    });
  });

  test("with reduced motion, the next fact is placed at once, with no glide", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page, "a creator's Facts tab");
    await bringToTop(page, 1);
    await obligation("PI-4", async () => {
      const frames = page.evaluate(() => new Promise<number[]>((done) => {
        window.addEventListener("touchend", () => {
          const ys: number[] = [], t0 = performance.now();
          const tick = () => { ys.push(scrollY); if (performance.now() - t0 < 500) requestAnimationFrame(tick); else done(ys); };
          requestAnimationFrame(tick);
        }, { once: true });
      }));
      await swipeOn(page, 0.2);
      expect(new Set(await frames).size, "the page is at rest from the first frame after the finger lifts").toBe(1);
      await isAtTop(page, 2, "on the next fact");
    });
  });
});

// ── Must not change ──────────────────────────────────────────────────

test("mixed search results and More facts you'll like scroll normally and settle on nothing", async ({ page }) => {
  await page.setViewportSize(COMPUTER);
  await serve(page);
  for (const address of ["/search?q=moon", "/facts/9601"]) {
    await page.goto(address);
    await expect(page.getByTestId("fact-card-list").getByTestId("hero-fact-card")).toHaveCount(FACTS.length);
    await obligation("MNC-1", async () => {
      await page.locator(`[data-fact-id="${FIRST + 3}"]`).first().scrollIntoViewIfNeeded();
      await settled(page);
      await page.mouse.move(COMPUTER.width / 2, COMPUTER.height / 2);
      for (const by of [-130, -70, 90]) {
        const from = await scrollY(page);
        await page.mouse.wheel(0, by);
        await settled(page);
        expect(await scrollY(page), `${address} moves by the wheel's travel and stays`).toBe(from + by);
      }
    });
  }
});

test.describe("the Facts page", () => {
  test.use({ hasTouch: true, isMobile: true });

  const hot = Array.from({ length: 6 }, (_, i) => factDetail({ id: FIRST + i, text: `{NAME} parallel parked moon number ${i}.` }));

  test("still moves one card a swipe from the first to the last, which rests at the top", async ({ page }) => {
    await page.setViewportSize(PHONE);
    await serve(page);
    await stubPublicFacts(page, { facts: hot });
    await page.goto("/goat");
    await expect(page.getByTestId("hero-fact-card")).toHaveCount(hot.length);
    await obligation("MNC-2", async () => {
      const top = async () => {
        await settled(page);
        return page.evaluate(() => {
          const foot = document.querySelector<HTMLElement>('[data-testid="fact-tabs"]')!.closest(".sticky")!.getBoundingClientRect().bottom;
          const at = [...document.querySelectorAll('[data-testid="hero-fact-card"]')].findIndex((c) => Math.abs(c.getBoundingClientRect().top - foot - 12) < 3);
          return at;
        });
      };
      for (let i = 1; i < hot.length; i++) {
        await swipe(page, 700, 560);
        expect(await top(), `swipe ${i}`).toBe(i);
      }
      await swipe(page, 450, 590);
      expect(await top(), "and back one").toBe(hot.length - 2);
    });
  });

  test("in a short window its bars still slide away moving down and return moving up", async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(Screen.prototype, "width", { get: () => 1280 });
      Object.defineProperty(Screen.prototype, "height", { get: () => 800 });
    });
    await page.setViewportSize(SIDEWAYS);
    await serve(page);
    await stubPublicFacts(page, { facts: hot });
    await page.goto("/goat");
    await expect(page.getByTestId("hero-fact-card").first()).toBeVisible();
    await obligation("MNC-2", async () => {
      const bar = page.locator("[data-facts-bar]");
      await swipe(page, 300, 180);
      await expect(bar).not.toBeInViewport();
      await settled(page);
      await swipe(page, 150, 270);
      await expect(bar).toBeInViewport();
    });
  });

  test("on a phone held sideways, Show them anyway still scrolls freely", async ({ page }) => {
    await page.setViewportSize(SIDEWAYS);
    await serve(page);
    await stubPublicFacts(page, { facts: hot });
    await page.goto("/goat");
    await page.getByRole("button", { name: "I'm stubborn. I want to view it horizontally!" }).click();
    await expect(page.getByTestId("hero-fact-card").first()).toBeVisible();
    await obligation("MNC-2", async () => {
      const at: number[] = [];
      for (const by of [130, 70]) {
        await page.evaluate((d) => window.scrollBy(0, d), by);
        const y = await scrollY(page);
        await settled(page);
        expect(await scrollY(page), "stays where it is put").toBe(y);
        at.push(y);
      }
      expect(at[1]! - at[0]!).toBe(70);
      await expect(page.locator("[data-facts-bar]")).toBeInViewport();
    });
  });
});

test("the four lists keep the Facts page's card, its picture and the server's order, with no rank number", async ({ page }) => {
  test.setTimeout(90_000);
  await signInThroughForm(page, FREE_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
  await serve(page);
  for (const name of NAMES) {
    await goTo(page, LISTS[name], FACTS.length);
    await obligation("MNC-3", async () => {
      expect((await belowBars(page)).map((c) => c.id), name).toEqual(FACTS.map((f) => f.id));
      await expect(page.locator(`[data-fact-id="${FIRST}"] img[src*="/examples/${FIRST}/"]`), name).toBeVisible();
      await expect(page.getByTestId("fact-card-list").getByText(/^#\d+$/), name).toHaveCount(0);
    });
  }
});

test("a creator's page opens on the first tab with something in it, not on Facts", async ({ page }) => {
  await serve(page);
  await page.route(/\/api\/creators\/parker$/, (r) => json(r, { creator: { handle: "parker", displayName: "Parker", avatarUrl: null, pronouns: null, memberSince: "2026-01-01T00:00:00.000Z", counts: { overhypes: 1, "ai-images": 0, facts: FACTS.length }, reactionsReceived: 0, isYou: false } }));
  await page.route(/\/api\/creators\/parker\/overhypes/, (r) => json(r, { items: [{ id: 1, imageUrl: "/api/member-pictures/examples/1/image", permalinkSlug: "parked", madeWithAi: false }], next: null }));
  await page.goto("/@parker");
  await obligation("MNC-3", async () => {
    await expect(page.getByTestId("creator-overhype")).toHaveCount(1);
    await expect(page.getByTestId("hero-fact-card")).toHaveCount(0);
  });
});

test.describe("standing aside on a computer", () => {
  test.use({ viewport: COMPUTER });

  test("with a fact's comments open, the wheel and keys scroll freely and nothing settles", async ({ page }) => {
    await open(page, "a creator's Facts tab");
    const card = page.locator(`[data-testid="hero-fact-card"][data-fact-id="${FIRST + 1}"]`);
    await card.scrollIntoViewIfNeeded();
    await settled(page);
    await card.getByTitle("Comments").click();
    await expect(card.getByRole("link", { name: /view all/i })).toBeAttached();
    await settled(page);
    await page.mouse.move(COMPUTER.width / 2, COMPUTER.height / 2);
    await obligation("MNC-4", async () => {
      for (const by of [90, 60, -70]) {
        const from = await scrollY(page);
        await page.mouse.wheel(0, by);
        await settled(page);
        expect(await scrollY(page), "the wheel's own travel").toBe(from + by);
      }
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      const from = await scrollY(page);
      await page.keyboard.press("ArrowDown");
      await settled(page);
      const moved = (await scrollY(page)) - from;
      expect(moved, "an arrow key's small step, not a fact's height").toBeGreaterThan(0);
      expect(moved).toBeLessThan(120);
    });
  });

  test("a list of one fact scrolls normally", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 500 }); // short enough that the page scrolls
    await open(page, "a creator's Facts tab", FACTS.slice(0, 1), []);
    await page.mouse.move(640, 250);
    await obligation("MNC-4", async () => {
      for (const by of [110, 70, -50]) {
        const from = await scrollY(page);
        await page.mouse.wheel(0, by);
        await settled(page);
        expect(await scrollY(page)).toBe(from + by);
      }
    });
  });

  test("with a dialog open, a wheel in it leaves the facts behind it where they were", async ({ page }) => {
    await open(page, "a creator's Facts tab");
    await bringToTop(page, 1);
    const card = page.locator(`[data-testid="hero-fact-card"][data-fact-id="${FIRST + 1}"]`);
    await card.getByTitle("Share").click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await obligation("MNC-4", async () => {
      const top = await card.evaluate((el) => el.getBoundingClientRect().top);
      const box = await boxOf(dialog);
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      for (let i = 0; i < 4; i++) await page.mouse.wheel(0, 200);
      await page.keyboard.press("PageDown");
      await settled(page);
      expect(Math.abs((await card.evaluate((el) => el.getBoundingClientRect().top)) - top)).toBeLessThan(2);
    });
  });
});

test.describe("zoomed in on a tablet", () => {
  test.use({ hasTouch: true, viewport: { width: 1180, height: 820 } });

  test("a drag moves the zoomed page with the finger, and nothing moves it after", async ({ page }) => {
    await open(page, "a creator's Facts tab");
    await bringToTop(page, 2);
    const cdp = await page.context().newCDPSession(page);
    const fingers = async (from: [number, number][], to: [number, number][]) => {
      const send = (type: "touchStart" | "touchMove" | "touchEnd", pts: [number, number][]) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
      await send("touchStart", from);
      for (let i = 1; i <= 10; i++) {
        await send("touchMove", from.map(([x, y], n) => [x + ((to[n]![0] - x) * i) / 10, y + ((to[n]![1] - y) * i) / 10]));
        await page.waitForTimeout(16);
      }
      await page.waitForTimeout(150); // held still, so the browser does not fling the view
      await send("touchEnd", []);
    };
    await fingers([[560, 400], [620, 460]], [[520, 360], [660, 500]]);
    await page.waitForTimeout(300);
    const view = () => page.evaluate(() => ({ scale: visualViewport!.scale, y: visualViewport!.pageTop }));
    expect((await view()).scale, "the page is zoomed").toBeGreaterThan(1.3);
    await obligation("MNC-4", async () => {
      for (const dy of [-80, 60]) {
        const before = await view();
        await fingers([[250, 200]], [[250, 200 + dy]]);
        const put = await view();
        expect(Math.sign(put.y - before.y), "follows the finger").toBe(-Math.sign(dy));
        await page.waitForTimeout(700);
        expect(Math.abs((await view()).y - put.y), "stays").toBeLessThan(2);
      }
    });
  });
});
