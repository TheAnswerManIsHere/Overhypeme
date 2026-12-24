/**
 * The Facts page on a phone, and the seen list, in a real browser (Issue
 * #1616, increment 3; plan docs/plans/PLAN_FACTS_PAGE_FOUR_TABS.md, Testing
 * Plan):
 *   - First fact visible: at 390×844 a named visitor sees the open tab's first
 *     card whole without scrolling, with and without the returning strip;
 *   - The hero cards (Issue #1673, plans PLAN_FACTS_HERO_CARD.md and
 *     PLAN_FACTS_HERO_HARDENING.md): the first card fills about half the screen
 *     with the next card visible below it, with and without the strip; every
 *     fact a hero-size card; each swipe moves exactly one card and snaps it
 *     below the bar on a smooth glide, with no momentum, even where the
 *     sticky bar's reported place lags the scroll as on iOS Safari (#1728);
 *     a wheel snaps to the
 *     nearest; the three picture cases; portrait on the right, a square or
 *     landscape picture whole under the fact (square: David, 2026-12-17), its card whole with the next
 *     peeking, on two phone sizes, with and without the strip; reduced motion
 *     places the card; a downward swipe at the first card is the browser's,
 *     and without the strip reaches the top and stays (#1730);
 *     pictures arriving late never move a swipe's landing; no build label; a
 *     card's text opens the fact page;
 *   - Every screen (Issue #1738, plan PLAN_FACTS_CARDS_EVERYWHERE.md): on a
 *     desktop one centred column of hero cards, one card per wheel click
 *     (a spin moves one a click, #1752), trackpad burst or arrow key, the list left at its ends and while
 *     comments or a dialog are open, Space kept by a focused button; on a
 *     phone held sideways the slim row (Search, help, account, Report a Bug)
 *     that hides with the tab bar while moving down, each card's actions on
 *     screen both ways, a draft kept across a turn; every page's phone
 *     layout on a short screen;
 *   - Pinch-zoomed (Issue #2079): the list makes no scroll of its own and
 *     takes no finger; zoomed back out it settles on a card; a picture
 *     opened large can be dragged around once zoomed (Issue #2080);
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
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FREE_ACCOUNT, PAID_ACCOUNT, TEST_ACCOUNT_PASSWORD, signInThroughForm } from "./helpers/testAccounts";
import { boxOf } from "./helpers/box";

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 900 };
const SIDEWAYS = { width: 844, height: 390 };
const DAY = 86_400_000;

const FACTS = Array.from({ length: 12 }, (_, i) =>
  factDetail({ id: 9100 + i, text: `{NAME} phone fact ${i + 1}, which runs on for a line or two so the card has a real height.` }));

const FACTS_20 = Array.from({ length: 20 }, (_, i) =>
  factDetail({ id: 9100 + i, text: `{NAME} phone fact ${i + 1}, which runs on for a line or two so the card has a real height.` }));

/** Wheel events recorded on a real device: [ms since the first, deltaY, deltaMode, wheelDeltaY]. */
type Recorded = [number, number, number, number][];
const REC = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures/windowsChromeWheel.json"), "utf8")) as Record<"wheelOneClick" | "wheelSpinDown" | "wheelSpinUp" | "touchpadSwipeThenSwipeWhileCoasting", Recorded>;

/** Replays recorded wheel events at their own pace, at the pointer's place, with the legacy wheelDeltaY Chrome gives them. */
async function replayWheel(page: Page, events: Recorded) {
  await page.evaluate((evs) => new Promise<void>((done) => {
    const target = document.elementFromPoint(640, 600) ?? document.body;
    const t0 = performance.now();
    let i = 0;
    const tick = () => {
      while (i < evs.length && performance.now() - t0 >= evs[i]![0]) {
        const [, deltaY, deltaMode, wheelDeltaY] = evs[i++]!;
        const e = new WheelEvent("wheel", { deltaY, deltaMode, clientX: 640, clientY: 600, bubbles: true, cancelable: true });
        Object.defineProperty(e, "wheelDeltaY", { value: wheelDeltaY });
        target.dispatchEvent(e);
      }
      if (i < evs.length) setTimeout(tick, 1); else done();
    };
    tick();
  }), events);
}

async function seen(page: Page): Promise<number[]> {
  return page.evaluate(() => JSON.parse(localStorage.getItem("overhype_seen_facts") ?? "[]") as number[]);
}

/** The first card sits whole below the sticky bars, takes about half the screen, and the next card shows below it. */
async function expectFirstCardWhole(page: Page) {
  const card = page.getByTestId("hero-fact-card").first();
  await expect(card).toBeVisible();
  const box = (await boxOf(card));
  const tabs = (await boxOf(page.getByTestId("fact-tabs")));
  expect(box.y).toBeGreaterThanOrEqual(tabs.y + tabs.height);
  expect(box.y + box.height).toBeLessThanOrEqual(PHONE.height);
  expect(box.height).toBeGreaterThan(PHONE.height * 0.4);
  const next = (await boxOf(page.getByTestId("hero-fact-card").nth(1)));
  expect(next.y).toBeLessThan(PHONE.height - 24);
}

type Shape = "portrait" | "square" | "landscape";
/**
 * The picture each fact gets: the first the member's own, the second (and any
 * other `shapes` names) an example, the rest none; each own or example picture in the shape `shapes`
 * names (portrait otherwise), answered after `delayMs` and once `gate` opens.
 */
async function stubHeroPictures(page: Page, opts: { shapes?: Record<number, Shape>; delayMs?: number; gate?: Promise<void> } = {}) {
  await page.route(/\/api\/facts\/hero-pictures\?/, async (route) => {
    const ids = (new URL(route.request().url()).searchParams.get("ids") ?? "").split(",").map(Number);
    if (opts.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs));
    if (opts.gate) await opts.gate;
    return json(route, { pictures: ids.map((id) => ({
      factId: id,
      ...(id === 9100 ? { imageUrl: "/api/memes/ai-user/image?storagePath=%2Fobjects%2Fmine.png", source: "own", shape: opts.shapes?.[id] ?? "portrait" }
        : id === 9101 || opts.shapes?.[id] ? { imageUrl: "/api/member-pictures/examples/1/image", source: "example", shape: opts.shapes?.[id] ?? "portrait" }
        : { imageUrl: null, source: null, shape: null }),
    })) });
  });
  // A small orange square stands in for both pictures.
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64");
  await page.route(/\/api\/(memes\/ai-user\/image|member-pictures\/examples\/\d+\/image)/, (route) => route.fulfill({ status: 200, contentType: "image/png", body: png }));
}


/** The card resting just below the sticky bar (within a few pixels), or null while none is. */
async function restingCard(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const bar = document.querySelector('[data-testid="fact-tabs"]')!.closest(".sticky")!.getBoundingClientRect();
    const c = [...document.querySelectorAll('[data-testid="hero-fact-card"]')].find((e) => Math.abs(e.getBoundingClientRect().top - (bar.bottom + 12)) < 3);
    return c?.getAttribute("data-fact-id") ?? null;
  });
}

/**
 * A real touch swipe on the list from y0 to y1, a move every 16 ms (`hold` ms
 * still before lifting), then lifted.
 *
 * Each event carries its own timestamp, as a finger's events do. The list
 * reads a swipe's speed from those timestamps, and the protocol delivers the
 * events one awaited call at a time, so on a loaded machine they arrived
 * spread out and a quick flick read as a slow drag that glides back: the
 * glide and burst checks failed on CI's runners, never on the code (CI Phase
 * 2a, Issue #1971). The timestamps make every run the same swipe.
 */
async function swipe(page: Page, y0: number, y1: number, hold = 0) {
  const cdp = await page.context().newCDPSession(page);
  const point = (y: number) => [{ x: 195, y, id: 1 }];
  const t0 = Date.now() / 1000;
  const at = (ms: number) => t0 + ms / 1000;
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: point(y0), timestamp: at(0) });
  for (let i = 1; i <= 6; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: point(y0 + ((y1 - y0) * i) / 6), timestamp: at(16 * i) });
  if (hold) await page.waitForTimeout(hold);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [], timestamp: at(16 * 6 + hold) });
  await cdp.detach();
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

  test.describe("a swipe on a touch screen (version 7: one card per swipe, no momentum)", () => {
    test.use({ hasTouch: true, isMobile: true });

    test("each swipe moves exactly one card and snaps it just below the bar; a short slow drag snaps back; nothing drifts after", async ({ page }, info) => {
      await stubPublicFacts(page, { facts: FACTS });
      await stubHeroPictures(page);
      await page.goto("/goat");
      await expect(page.getByTestId("hero-fact-card").first()).toBeVisible();
      // Up, a modest swipe: one card on.
      await swipe(page, 700, 560);
      await expect.poll(() => restingCard(page), { timeout: 3000 }).toBe("9101");
      // Up, a long hard flick that native momentum would carry many cards: still one.
      await swipe(page, 760, 260);
      await expect.poll(() => restingCard(page), { timeout: 3000 }).toBe("9102");
      await page.screenshot({ path: info.outputPath("hero-v7-rest.png") });
      // Nothing keeps moving after the snap.
      const y = await page.evaluate(() => scrollY);
      await page.waitForTimeout(600);
      expect(Math.abs((await page.evaluate(() => scrollY)) - y)).toBeLessThan(2);
      // Down: one card back.
      await swipe(page, 500, 640);
      await expect.poll(() => restingCard(page), { timeout: 3000 }).toBe("9101");
      // A short drag held still before lifting: back where it was.
      await swipe(page, 600, 580, 250);
      await expect.poll(() => restingCard(page), { timeout: 3000 }).toBe("9101");
    });

    test("the glide is smooth: from release to rest the list moves one way only, never overshoots, and slows into place", async ({ page }) => {
      await stubPublicFacts(page, { facts: FACTS });
      await stubHeroPictures(page);
      await page.goto("/goat");
      await expect(page.getByTestId("hero-fact-card").first()).toBeVisible();
      const track = page.evaluate(() => new Promise<number[]>((done) => {
        const ys: number[] = []; const t0 = performance.now();
        const tick = () => { ys.push(scrollY); performance.now() - t0 < 1200 ? requestAnimationFrame(tick) : done(ys); };
        requestAnimationFrame(tick);
      }));
      await swipe(page, 700, 600);
      const ys = (await track).filter((y, i, a) => i === 0 || y !== a[i - 1]);
      expect(ys.length).toBeGreaterThan(5);
      for (let i = 1; i < ys.length; i++) expect(ys[i]!).toBeGreaterThanOrEqual(ys[i - 1]! - 0.5); // one way, no overshoot back
      const steps = ys.slice(1).map((y, i) => y - ys[i]!);
      expect(steps[steps.length - 1]!).toBeLessThan(steps.reduce((a, b) => Math.max(a, b), 0)); // slows into place
      await expect.poll(() => restingCard(page), { timeout: 3000 }).toBe("9101");
    });

    // Issue #1728: on an iPhone the glide bounced 7 or 8 times before
    // settling. Safari positions sticky and fixed elements against a layout
    // viewport the browser updates after a scrollTo, not with it, so for a
    // while after the page is moved the sticky bar still reports where it sat
    // before. Desktop Chromium has no such lag, so this models it: a sticky
    // or fixed element's box is reported as of the scroll position `LAG_MS`
    // ago. The glide must still go one way, without overshooting, and rest.
    test("the glide stays smooth where the sticky bar's reported place lags the scroll, as on iOS Safari (Issue #1728)", async ({ page }) => {
      await page.addInitScript(() => {
        const LAG_MS = 120;
        const hist: [number, number][] = [];
        const note = () => hist.push([performance.now(), scrollY]);
        const scrollTo = window.scrollTo.bind(window) as (x: number, y: number) => void;
        window.scrollTo = ((x: number, y: number) => { scrollTo(x, y); note(); }) as typeof window.scrollTo;
        window.addEventListener("scroll", note, { passive: true });
        const lagged = () => {
          const at = performance.now() - LAG_MS;
          let y = hist[0]?.[1] ?? scrollY;
          for (const [t, v] of hist) { if (t <= at) y = v; else break; }
          return y;
        };
        const rect = Element.prototype.getBoundingClientRect;
        Element.prototype.getBoundingClientRect = function (this: Element) {
          const r = rect.call(this);
          const cs = getComputedStyle(this);
          const stuck = cs.position === "sticky" && Math.abs(r.top - (parseFloat(cs.top) || 0)) < 0.5;
          if (!stuck && cs.position !== "fixed") return r;
          return new DOMRect(r.x, r.y - (scrollY - lagged()), r.width, r.height);
        };
      });
      await stubPublicFacts(page, { facts: FACTS });
      await stubHeroPictures(page);
      await page.goto("/goat");
      await expect(page.getByTestId("hero-fact-card").first()).toBeVisible();
      for (const [y0, y1, rest] of [[700, 600, "9101"], [700, 560, "9102"], [560, 680, "9101"]] as const) {
        await page.waitForTimeout(400); // past the lag, so each swipe starts from a settled page
        const track = page.evaluate(() => new Promise<number[]>((done) => {
          const ys: number[] = []; const t0 = performance.now();
          const tick = () => { ys.push(scrollY); performance.now() - t0 < 1500 ? requestAnimationFrame(tick) : done(ys); };
          window.addEventListener("touchend", () => requestAnimationFrame(tick), { once: true });
        }));
        await swipe(page, y0, y1);
        const ys = (await track).filter((y, i, a) => i === 0 || y !== a[i - 1]);
        const dir = Math.sign(ys[ys.length - 1]! - ys[0]!);
        expect(dir).not.toBe(0);
        // One way only from release to rest: no bounce back past the card.
        for (let i = 1; i < ys.length; i++) expect(dir * (ys[i]! - ys[i - 1]!)).toBeGreaterThanOrEqual(-0.5);
        await page.waitForTimeout(400);
        expect(await restingCard(page)).toBe(rest);
      }
    });
  });

  test("with a mouse wheel, scrolling snaps to the nearest card once it stops", async ({ page }) => {
    await stubPublicFacts(page, { facts: FACTS });
    await stubHeroPictures(page);
    await page.goto("/goat");
    await expect(page.getByTestId("hero-fact-card").first()).toBeVisible();
    await page.mouse.move(195, 600);
    await page.mouse.wheel(0, 300);
    await expect.poll(() => restingCard(page), { timeout: 3000 }).not.toBeNull();
  });

  test("each card's picture: the member's own, else the example, else the placeholder, a portrait one on the right; its text opens the fact page", async ({ page }) => {
    await stubPublicFacts(page, { facts: FACTS });
    await stubHeroPictures(page);
    await page.goto("/goat");
    const card = (id: number) => page.locator(`[data-testid="hero-fact-card"][data-fact-id="${id}"]`);
    await expect(card(9100)).toHaveAttribute("data-picture-source", "own");
    await expect(card(9101)).toHaveAttribute("data-picture-source", "example");
    await expect(card(9102)).toHaveAttribute("data-picture-source", "placeholder");
    const pic = (await boxOf(card(9100).getByTestId("hero-picture")));
    const box = (await boxOf(card(9100)));
    expect(pic.x).toBeGreaterThan(box.x + box.width / 2 - 1);
    expect(pic.height).toBeGreaterThan(box.height * 0.6);
    await card(9100).getByRole("link", { name: /Raena phone fact 1,/ }).click();
    await expect(page).toHaveURL(/\/facts\/9100$/);
  });


  test("no build label at the foot of the list", async ({ page }) => {
    await stubPublicFacts(page, { facts: FACTS });
    await stubHeroPictures(page);
    await page.goto("/goat");
    await expect(page.getByTestId("hero-fact-card").first()).toBeVisible();
    await expect(page.getByTestId("hero-build")).toHaveCount(0);
    await expect(page.getByTestId("hero-footer")).toHaveCount(0);
  });

  for (const size of [{ width: 375, height: 667 }, PHONE]) {
    for (const withStrip of [false, true]) {
      test.describe(`picture shapes at ${size.width}×${size.height}${withStrip ? ", with the strip" : ""}`, () => {
        test.use({ hasTouch: true, isMobile: true, viewport: size });

        test("a landscape picture runs whole under the fact, above the actions; a square one runs whole under the fact too; each card rests whole with the next peeking", async ({ page }, info) => {
          await page.setViewportSize(size); // the suite's beforeEach sets 390×844
          if (withStrip) {
            await page.addInitScript((at) => localStorage.setItem("overhype_last_display_at", String(at)), Date.now() - 8 * DAY);
            await page.route(/\/api\/fact-views\/returning-pick$/, (route) => json(route, { fact: factDetail({ id: 9200, text: "{NAME} is the fact you missed while away." }) }));
          }
          await stubPublicFacts(page, { facts: FACTS });
          await stubHeroPictures(page, { shapes: { 9100: "square", 9101: "landscape" } });
          await page.goto("/goat");
          const card = (id: number) => page.locator(`[data-testid="hero-fact-card"][data-fact-id="${id}"]`);
          await expect(card(9101)).toHaveAttribute("data-picture-side", "bottom");
          await expect(card(9100)).toHaveAttribute("data-picture-side", "bottom");
          // Square: full width under the fact, whole (never cropped), no taller than wide.
          const sq = (await boxOf(card(9100).getByTestId("hero-picture")));
          const sqBox = (await boxOf(card(9100)));
          const sqText = (await boxOf(card(9100).getByRole("heading")));
          expect(sq.width).toBeGreaterThan(sqBox.width - 4);
          expect(sq.height).toBeLessThanOrEqual(sq.width + 1);
          expect(sq.y).toBeGreaterThanOrEqual(sqText.y + sqText.height - 1);
          expect(await card(9100).getByTestId("hero-picture").locator("img").evaluate((e) => getComputedStyle(e).objectFit)).toBe("contain");
          // Landscape: full width, under the fact, above the action row, 16:9.
          // With the strip, the first swipe brings the first card to rest.
          if (withStrip) {
            await swipe(page, size.height - 120, size.height - 260);
            await expect.poll(() => restingCard(page), { timeout: 3000 }).toBe("9100");
          }
          await swipe(page, size.height - 120, size.height - 260);
          await expect.poll(() => restingCard(page), { timeout: 3000 }).toBe("9101");
          const pic = (await boxOf(card(9101).getByTestId("hero-picture")));
          const box = (await boxOf(card(9101)));
          const text = (await boxOf(card(9101).getByRole("heading")));
          const actions = (await boxOf(card(9101).getByRole("button").first()));
          expect(pic.width).toBeGreaterThan(box.width - 4);
          // 16:9 where the screen has the room; on a short phone, shorter and
          // letterboxed -- never cropped.
          if (size.height >= 800) expect(Math.abs(pic.width / pic.height - 16 / 9)).toBeLessThan(0.05);
          else expect(pic.height).toBeLessThanOrEqual((pic.width * 9) / 16 + 1);
          expect(await card(9101).getByTestId("hero-picture").locator("img").evaluate((e) => getComputedStyle(e).objectFit)).toBe("contain");
          expect(pic.y).toBeGreaterThanOrEqual(text.y + text.height - 1);
          expect(actions.y).toBeGreaterThanOrEqual(pic.y + pic.height - 1);
          // At rest: the whole card above the fixed bottom navigation, about
          // three fifths of the screen, and the next card peeking below it.
          const navTop = await page.evaluate(() => Math.min(...[...document.querySelectorAll("nav")]
            .filter((n) => getComputedStyle(n).position === "fixed").map((n) => n.getBoundingClientRect().top), innerHeight));
          expect(box.y + box.height).toBeLessThanOrEqual(navTop);
          expect(box.height).toBeLessThan(size.height * 0.75);
          const next = (await boxOf(card(9102)));
          expect(next.y).toBeLessThan(navTop - 8);
          await page.screenshot({ path: info.outputPath(`landscape-${size.width}${withStrip ? "-strip" : ""}.png`) });
        });
      });
    }
  }

  test.describe("the list's edges, motion and late pictures", () => {
    test.use({ hasTouch: true, isMobile: true });

    test("with reduced motion, a swipe places the next card at once, with no glide", async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await stubPublicFacts(page, { facts: FACTS });
      await stubHeroPictures(page);
      await page.goto("/goat");
      await expect(page.getByTestId("hero-fact-card").first()).toBeVisible();
      const frames = page.evaluate(() => new Promise<number[]>((done) => {
        const ys: number[] = [];
        window.addEventListener("touchend", () => {
          const t0 = performance.now();
          const tick = () => { ys.push(scrollY); performance.now() - t0 < 500 ? requestAnimationFrame(tick) : done(ys); };
          requestAnimationFrame(tick);
        }, { once: true });
      }));
      await swipe(page, 700, 560);
      const ys = await frames;
      expect(new Set(ys).size).toBe(1); // already at rest on the first frame after release
      expect(await restingCard(page)).toBe("9101");
    });

    test("a downward swipe at the first card is the browser's: nothing cancels it, and no snap pulls the page back", async ({ page }) => {
      await page.addInitScript((at) => localStorage.setItem("overhype_last_display_at", String(at)), Date.now() - 8 * DAY);
      await page.route(/\/api\/fact-views\/returning-pick$/, (route) => json(route, { fact: factDetail({ id: 9200, text: "{NAME} is the fact you missed while away." }) }));
      await stubPublicFacts(page, { facts: FACTS });
      await stubHeroPictures(page);
      await page.goto("/goat");
      await expect(page.getByTestId("returning-strip")).toBeVisible();
      // The first card at rest, the strip scrolled away above it.
      await swipe(page, 700, 560);
      await swipe(page, 500, 640);
      await expect.poll(() => restingCard(page), { timeout: 3000 }).toBe("9100");
      const atRest = await page.evaluate(() => scrollY);
      expect(atRest).toBeGreaterThan(20);
      await page.evaluate(() => {
        (window as unknown as { cancelled: number }).cancelled = 0;
        window.addEventListener("touchmove", (e) => { if (e.defaultPrevented) (window as unknown as { cancelled: number }).cancelled++; });
      });
      await swipe(page, 400, 700);
      expect(await page.evaluate(() => (window as unknown as { cancelled: number }).cancelled)).toBe(0);
      await page.waitForTimeout(600);
      const after = await page.evaluate(() => scrollY);
      expect(after).toBeLessThan(atRest - 20); // the browser scrolled toward the top …
      await page.waitForTimeout(400);
      expect(Math.abs((await page.evaluate(() => scrollY)) - after)).toBeLessThan(2); // … and nothing snaps it back
    });

    // Issue #1730: without the strip, the first card rests a few pixels below
    // the top of the page, so a pull down reaches the top within a few pixels
    // — and the top must stay free (the browser's pull-to-refresh lives
    // there), not be snapped back to the first card.
    test("without the strip, a pull down from the first card reaches the top of the page and stays there (Issue #1730)", async ({ page }) => {
      await stubPublicFacts(page, { facts: FACTS });
      await stubHeroPictures(page);
      await page.goto("/goat");
      await expect(page.getByTestId("hero-fact-card").first()).toBeVisible();
      await expect(page.getByTestId("returning-strip")).toHaveCount(0);
      await swipe(page, 700, 560);
      await expect.poll(() => restingCard(page), { timeout: 3000 }).toBe("9101");
      await swipe(page, 500, 640);
      await expect.poll(() => restingCard(page), { timeout: 3000 }).toBe("9100");
      await page.waitForTimeout(300);
      await swipe(page, 400, 700);
      await page.waitForTimeout(300);
      expect(await page.evaluate(() => scrollY)).toBe(0); // at the top …
      await page.waitForTimeout(700);
      expect(await page.evaluate(() => scrollY)).toBe(0); // … and nothing snaps it back to the first card
    });

    // Issue #1730: on an iPhone a pull down from the first card scrolled a few
    // pixels and was snapped back, fighting the finger. A real finger is slow
    // and rests on the glass mid-pull, as here, with no strip above the list.
    test("a slow pull down from the first card, the finger resting on the glass, is never pulled back (Issue #1730)", async ({ page }) => {
      await stubPublicFacts(page, { facts: FACTS });
      await stubHeroPictures(page);
      await page.goto("/goat");
      await expect(page.getByTestId("hero-fact-card").first()).toBeVisible();
      await swipe(page, 700, 560);
      await expect.poll(() => restingCard(page), { timeout: 3000 }).toBe("9101");
      await swipe(page, 500, 640);
      await expect.poll(() => restingCard(page), { timeout: 3000 }).toBe("9100");
      await page.waitForTimeout(300);
      const track = page.evaluate(() => new Promise<number[]>((done) => {
        const ys: number[] = []; const t0 = performance.now();
        const tick = () => { ys.push(scrollY); performance.now() - t0 < 2200 ? requestAnimationFrame(tick) : done(ys); };
        requestAnimationFrame(tick);
      }));
      const cdp = await page.context().newCDPSession(page);
      const at = (y: number) => [{ x: 195, y, id: 1 }];
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(400) });
      // A few pixels, then the finger rests on the glass …
      for (let y = 403; y <= 412; y += 3) { await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(y) }); await page.waitForTimeout(16); }
      await page.waitForTimeout(400);
      // … then pulls on, slowly, and rests again before lifting.
      for (let y = 420; y <= 520; y += 10) { await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(y) }); await page.waitForTimeout(16); }
      await page.waitForTimeout(400);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await cdp.detach();
      const ys = await track;
      // The page only ever moves toward the top: nothing pulls it back toward the card.
      for (let i = 1; i < ys.length; i++) expect(ys[i]!).toBeLessThanOrEqual(ys[i - 1]! + 0.5);
      expect(ys[ys.length - 1]!).toBe(0);
    });

    for (const when of ["mid-glide", "after settling"] as const) {
      test(`pictures arriving ${when}, a card above growing, never move the swipe's landing`, async ({ page }) => {
        let open!: () => void;
        const gate = new Promise<void>((r) => { open = r; });
        await stubPublicFacts(page, { facts: FACTS });
        await stubHeroPictures(page, { shapes: { 9100: "landscape", 9101: "landscape" }, gate });
        await page.goto("/goat");
        await expect(page.getByTestId("hero-fact-card").first()).toBeVisible();
        await swipe(page, 700, 560);
        await expect.poll(() => restingCard(page), { timeout: 3000 }).toBe("9101");
        await swipe(page, 700, 560);
        if (when === "after settling") await expect.poll(() => restingCard(page), { timeout: 3000 }).toBe("9102");
        else expect(await restingCard(page)).not.toBe("9102"); // still gliding
        open(); // both cards above the landing grow
        await expect.poll(() => page.locator('[data-fact-id="9100"]').getAttribute("data-picture-side"), { timeout: 5000 }).toBe("bottom");
        await expect.poll(() => restingCard(page), { timeout: 3000 }).toBe("9102");
        await page.waitForTimeout(600); // the spring's tail (ω 13) is under a pixel by now
        const y = await page.evaluate(() => scrollY);
        await page.waitForTimeout(500);
        expect(Math.abs((await page.evaluate(() => scrollY)) - y)).toBeLessThan(2);
        expect(await restingCard(page)).toBe("9102");
      });
    }
  });

  for (const path of ["/hot", "/goat", "/fresh", "/discover"]) {
    test(`the hero list loads on ${path}`, async ({ page }) => {
      await stubPublicFacts(page, { facts: FACTS });
      await stubHeroPictures(page);
      await page.route(/\/api\/facts\?.*sort=trending/, (route) => json(route, { facts: FACTS.map((f, i) => ({ ...f, rank: i + 1, hashtags: [] })), total: FACTS.length }));
      await page.goto(path);
      await expect(page.getByTestId("hero-fact-card").first()).toBeVisible();
      await expect(page.getByTestId("hero-fact-card").nth(1)).toBeVisible();
    });
  }

  for (const path of ["/goat", "/facts/9100"]) {
    test(`signed out, the name changes from the top bar on ${path}, and the name row is gone`, async ({ page }) => {
      await stubPublicFacts(page, { facts: FACTS });
      await page.goto(path);
      const header = page.locator("header").first();
      await expect(header.locator('[data-action="edit-name"]')).toBeVisible();
      // The top bar is one row: nothing under it but the page.
      expect((await boxOf(header)).height).toBeLessThanOrEqual(60);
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
    const box = (await boxOf(panel));
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    await field.fill("Marisol");
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page.getByText(/Marisol phone fact 1,/).first()).toBeVisible();
  });
}

test.describe("A fact's own page shows its rank (Issue #1646, Q23: 1)", () => {
  for (const size of [PHONE, DESKTOP]) {
    test(`the badge carries the number the server gives the fact, at ${size.width}px wide`, async ({ page }) => {
      await page.setViewportSize(size);
      await seedIdentity(page, "Raena", "she/her");
      await stubPublicFacts(page, { facts: [factDetail({ id: 9200, text: "{NAME} ranked fact, with a badge on its own page.", rank: 7 })] });
      await page.goto("/facts/9200");
      await expect(page.getByText("Raena ranked fact", { exact: false }).first()).toBeVisible();
      await expect(page.getByText("#7", { exact: true })).toBeVisible();
    });
  }
});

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

  test.describe("on a phone", () => {
    test.use({ hasTouch: true, isMobile: true });
  test("a card whose late landscape picture moves it into the other layout still counts as seen once it is shown", async ({ page }) => {
    await page.setViewportSize(PHONE);
    await seedIdentity(page, "Raena", "she/her");
    let open!: () => void;
    const gate = new Promise<void>((r) => { open = r; });
    await stubPublicFacts(page, { facts: FACTS });
    await stubHeroPictures(page, { shapes: { 9104: "landscape" }, gate });
    await page.goto("/goat");
    const card = page.locator('[data-testid="hero-fact-card"][data-fact-id="9104"]');
    await expect(card).toHaveAttribute("data-picture-side", "right"); // mounted below the fold, before its picture
    open();
    await expect(card).toHaveAttribute("data-picture-side", "bottom"); // the layout replaced its text
    expect(await seen(page)).not.toContain(9104);
    for (let i = 0; i < 4; i++) {
      await swipe(page, 700, 560);
      await expect.poll(() => restingCard(page), { timeout: 3000 }).toBe(String(9101 + i));
    }
    await expect.poll(() => seen(page)).toContain(9104);
  });
  });
});

test.describe("The seen list on a member's account (Issue #1616, increment 3)", () => {
  test("a signed-in member's account reads its last visit, then records what is shown", async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await signInThroughForm(page, FREE_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
    await stubPublicFacts(page, { facts: FACTS });
    // The page sign-in lands on sends these same two requests (SeenRecorder is
    // on every page), and its answers are dropped when the browser moves to
    // /goat, so a waiter that caught one could not read it (Protocol error:
    // "No resource with given identifier found"). Only an answer that arrives
    // while the browser is on /goat is this test's.
    const onGoat = () => new URL(page.url()).pathname === "/goat";
    const lastVisit = page.waitForResponse((r) => onGoat() && r.url().endsWith("/api/fact-views/last-visit"));
    const recorded = page.waitForResponse((r) => onGoat() && r.url().endsWith("/api/fact-views") && r.request().method() === "POST");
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

test.describe("The Facts page on a desktop or tablet: one column of hero cards, one card per gesture (Issue #1738)", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await seedIdentity(page, "Raena", "she/her");
    await stubPublicFacts(page, { facts: FACTS });
    await stubHeroPictures(page);
    await page.goto("/goat");
    await expect(page.getByTestId("hero-fact-card").first()).toBeVisible();
    await page.mouse.move(640, 600);
  });

  test("every fact is a hero card in one centred column, and Trending Topics is gone", async ({ page }, info) => {
    await expect(page.getByTestId("fact-card")).toHaveCount(0);
    const a = (await boxOf(page.getByTestId("hero-fact-card").nth(0)));
    const b = (await boxOf(page.getByTestId("hero-fact-card").nth(1)));
    expect(b.y).toBeGreaterThan(a.y + a.height - 1);
    expect(Math.abs(a.x + a.width / 2 - DESKTOP.width / 2)).toBeLessThan(4);
    expect(a.width).toBeLessThanOrEqual(680);
    await expect(page.getByText("Trending Topics")).toHaveCount(0);
    await page.screenshot({ path: info.outputPath("desktop-column.png") });
  });

  test("one wheel notch moves one card; the arrow keys move one card each way", async ({ page }) => {
    await page.mouse.wheel(0, 100);
    await expect.poll(() => restingCard(page), { timeout: 3000 }).toBe("9101");
    await page.keyboard.press("ArrowDown");
    await expect.poll(() => restingCard(page), { timeout: 3000 }).toBe("9102");
    await page.keyboard.press("ArrowUp");
    await expect.poll(() => restingCard(page), { timeout: 3000 }).toBe("9101");
  });

  // Issue #1752 (Q5: each click moves one card). Chromium's test wheel
  // reports one click per event (a legacy delta of 120), so each 100px event
  // here is a click of a notched wheel.
  test("spinning the wheel moves a card for every click, with no dead spell; at the last card the spin stops there (Issue #1752)", async ({ page }) => {
    for (let i = 0; i < 3; i++) { await page.mouse.wheel(0, 100); await page.waitForTimeout(40); }
    await expect.poll(() => restingCard(page), { timeout: 3000 }).toBe("9103");
    // Straight on, with no pause: the next click is answered.
    await page.mouse.wheel(0, 100);
    await expect.poll(() => restingCard(page), { timeout: 3000 }).toBe("9104");
    for (let i = 0; i < 2; i++) { await page.mouse.wheel(0, -100); await page.waitForTimeout(40); }
    await expect.poll(() => restingCard(page), { timeout: 3000 }).toBe("9102");
    for (let i = 0; i < 15; i++) { await page.mouse.wheel(0, 100); await page.waitForTimeout(30); }
    await expect.poll(() => restingCard(page), { timeout: 4000 }).toBe("9111");
  });

  /**
   * Wheel clicks delivered by the page itself, each a notched wheel's (a
   * legacy delta of 120), `gapMs` apart (0: all in one task, before any frame).
   */
  async function clicks(page: Page, n: number, gapMs: number) {
    await page.evaluate(async ([n, gap]) => {
      const at = document.elementFromPoint(640, 600)!;
      for (let i = 0; i < n; i++) {
        const ev = new WheelEvent("wheel", { deltaY: 100, deltaMode: 0, bubbles: true, cancelable: true, clientX: 640, clientY: 600 });
        Object.defineProperty(ev, "wheelDeltaY", { value: -120 });
        at.dispatchEvent(ev);
        if (gap) await new Promise((r) => setTimeout(r, gap));
      }
    }, [n, gapMs] as const);
  }

  test("clicks that come before the first card has landed each still move a card, from the top of the page (PR #1759, round 1)", async ({ page }) => {
    expect(await page.evaluate(() => scrollY)).toBe(0);
    await clicks(page, 3, 0);
    await expect.poll(() => restingCard(page), { timeout: 3000 }).toBe("9103");
  });

  test("a fast run of clicks glides on to its card without running past it and coming back (PR #1759, round 1)", async ({ page }) => {
    await page.keyboard.press("ArrowDown");
    await expect.poll(() => restingCard(page), { timeout: 3000 }).toBe("9101");
    const furthest = page.evaluate(() => new Promise<number>((done) => {
      let max = scrollY;
      const t0 = performance.now();
      const tick = () => { max = Math.max(max, scrollY); if (performance.now() - t0 < 2000) requestAnimationFrame(tick); else done(max); };
      requestAnimationFrame(tick);
    }));
    await clicks(page, 8, 25);
    const max = await furthest;
    await expect.poll(() => restingCard(page), { timeout: 3000 }).toBe("9109");
    expect(max).toBeLessThanOrEqual(await page.evaluate(() => scrollY) + 1);
  });

  // A touchpad's events, replayed from a real one (Playwright's own wheel is a
  // mouse wheel's shape in Chrome: wheelDeltaY 1.2 times deltaY).
  // The recorded swipes go up the list (Windows' natural scrolling), so each
  // test starts four cards down.
  const fourDown = async (page: Page) => {
    for (const id of ["9101", "9102", "9103", "9104"]) {
      await page.keyboard.press("ArrowDown");
      await expect.poll(() => restingCard(page), { timeout: 3000 }).toBe(id);
    }
  };

  test("a touchpad swipe with its coasting tail moves exactly one card; a separate swipe moves one more", async ({ page }) => {
    await fourDown(page);
    const swipe = REC.touchpadSwipeThenSwipeWhileCoasting.filter(([t]) => t < 880); // the first swipe and its tail
    await replayWheel(page, swipe);
    await expect.poll(() => restingCard(page), { timeout: 3000 }).toBe("9103");
    await page.waitForTimeout(400);
    await replayWheel(page, swipe);
    await expect.poll(() => restingCard(page), { timeout: 3000 }).toBe("9102");
  });

  // Issue #1774: a second swipe made while the first is still coasting is a
  // new swipe, not more of the first one's tail.
  test("a touchpad swipe made while the last one is still coasting moves one more card (Issue #1774)", async ({ page }) => {
    await fourDown(page);
    await replayWheel(page, REC.touchpadSwipeThenSwipeWhileCoasting);
    await expect.poll(() => restingCard(page), { timeout: 3000 }).toBe("9102");
  });

  // Issue #1773: Chrome on Windows can deliver each click of a mouse wheel as
  // dozens of small events over half a second, a click's worth adding up to
  // a wheelDeltaY of 120. Each click still moves one card, spinning included.
  test("a mouse wheel whose clicks arrive as many small events moves one card per click, spinning included (Issue #1773)", async ({ page }) => {
    await stubPublicFacts(page, { facts: FACTS_20 });
    await page.goto("/goat");
    await expect(page.getByTestId("hero-fact-card").first()).toBeVisible();
    await page.mouse.move(640, 600);
    await replayWheel(page, REC.wheelOneClick);
    await expect.poll(() => restingCard(page), { timeout: 3000 }).toBe("9101");
    await page.waitForTimeout(400);
    await replayWheel(page, REC.wheelSpinDown); // 11 clicks' worth
    await expect.poll(() => restingCard(page), { timeout: 4000 }).toBe("9112");
    await page.waitForTimeout(400);
    await replayWheel(page, REC.wheelSpinUp); // 14 clicks' worth: stops at the first card
    await expect.poll(() => restingCard(page), { timeout: 4000 }).toBe("9100");
  });

  test("at the last card a burst stays; a new gesture down leaves the list for Load more and the foot", async ({ page }) => {
    await stubPublicFacts(page, { facts: FACTS.slice(0, 2) });
    await page.goto("/goat");
    await expect(page.getByTestId("hero-fact-card")).toHaveCount(2);
    await page.mouse.move(640, 600);
    for (let i = 0; i < 20; i++) { await page.mouse.wheel(0, 30); await page.waitForTimeout(16); }
    await expect.poll(() => restingCard(page), { timeout: 3000 }).toBe("9101");
    await page.waitForTimeout(400);
    const atLast = await page.evaluate(() => scrollY);
    await page.mouse.wheel(0, 400);
    await expect.poll(() => page.evaluate(() => scrollY), { timeout: 3000 }).toBeGreaterThan(atLast + 100);
    await page.waitForTimeout(500);
    expect(await restingCard(page)).toBeNull(); // no snap pulls it back
  });

  // Issue #1753: dragging the page's scroll bar is a mouse button held on the
  // page (Chromium sends the press and the release, measured on a drag of the
  // real bar); the browser tests hide the bar, so the press is made beside the
  // column and the drag's scrolling is the page's own.
  test("while a mouse button is held the page stays where the reader drags it, pauses included; it settles on a card once let go (Issue #1753)", async ({ page }) => {
    await page.mouse.move(60, 600);
    await page.mouse.down();
    for (const y of [300, 620, 780, 1150]) {
      await page.evaluate((to) => scrollTo(0, to), y);
      await page.waitForTimeout(400); // a pause in the drag, longer than the idle snap's wait
      expect(Math.round(await page.evaluate(() => scrollY))).toBe(y);
    }
    expect(await restingCard(page)).toBeNull();
    await page.mouse.up();
    await expect.poll(() => restingCard(page), { timeout: 3000 }).not.toBeNull();
  });

  /** A run of comments long enough to change the card's height when they arrive. */
  const COMMENTS = Array.from({ length: 6 }, (_, i) => ({
    id: 70 + i, factId: 9101, text: `Comment ${i + 1}, which says something about the fact at a little length.`, authorName: "A reader", authorImage: null,
    createdAt: "2026-12-01T00:00:00Z", reactionCounts: { like: 0, fire: 0, laugh: 0, love: 0, mindblown: 0 }, reactionTotal: 0, viewerReactions: [],
  }));

  test("comments arriving while the reader scrolls them leave the page where the reader put it (PR #1750, round 1)", async ({ page }) => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    await page.route(/\/api\/facts\/9101\/comments(\?.*)?$/, async (route) => { await gate; return json(route, { comments: COMMENTS, total: COMMENTS.length }); });
    await page.mouse.wheel(0, 100);
    await expect.poll(() => restingCard(page), { timeout: 3000 }).toBe("9101");
    await page.waitForTimeout(300);
    const card = page.locator('[data-testid="hero-fact-card"][data-fact-id="9101"]');
    await card.getByTitle("Comments").click();
    await page.waitForTimeout(300);
    await page.mouse.wheel(0, 200);
    await expect.poll(() => restingCard(page), { timeout: 2000 }).toBeNull();
    await page.waitForTimeout(400);
    const y = await page.evaluate(() => scrollY);
    release();
    await expect(card.getByText("Comment 3,")).toBeVisible();
    await page.waitForTimeout(500);
    expect(Math.abs((await page.evaluate(() => scrollY)) - y)).toBeLessThan(2);
    expect(await restingCard(page)).toBeNull();
  });

  test("posting a comment, which refreshes the list under it, leaves the page where the reader put it (PR #1750, round 1)", async ({ page }) => {
    await signInThroughForm(page, PAID_ACCOUNT.email, TEST_ACCOUNT_PASSWORD); // no challenge before posting
    await stubPublicFacts(page, { facts: FACTS });
    await stubHeroPictures(page);
    await page.route(/\/api\/facts\/9101\/comments(\?.*)?$/, (route) => route.request().method() === "POST"
      ? json(route, { ...COMMENTS[0], id: 99, text: "Posted from the test.", status: "approved" }, 201)
      : json(route, { comments: COMMENTS, total: COMMENTS.length }));
    await page.goto("/goat");
    await expect(page.getByTestId("hero-fact-card").first()).toBeVisible();
    await page.mouse.move(640, 600);
    await page.mouse.wheel(0, 100);
    await expect.poll(() => restingCard(page), { timeout: 3000 }).toBe("9101");
    await page.waitForTimeout(300);
    const card = page.locator('[data-testid="hero-fact-card"][data-fact-id="9101"]');
    await card.getByTitle("Comments").click();
    await expect(card.getByText("Comment 3,")).toBeVisible();
    await page.mouse.wheel(0, 200);
    await expect.poll(() => restingCard(page), { timeout: 2000 }).toBeNull();
    await page.waitForTimeout(400);
    const y = await page.evaluate(() => scrollY);
    await card.getByRole("textbox").first().fill("Posted from the test.");
    const refreshed = page.waitForRequest((r) => /\/api\/facts\?/.test(r.url()) && r.method() === "GET");
    await card.getByRole("button", { name: /^post/i }).click();
    await refreshed;
    await page.waitForTimeout(800);
    expect(await restingCard(page)).toBeNull();
    expect(Math.abs((await page.evaluate(() => scrollY)) - y)).toBeLessThan(40); // the new row may nudge it; never back to the card's top
  });

  test("with a fact's comments open, the wheel scrolls the page and nothing snaps", async ({ page }) => {
    await page.getByTestId("hero-fact-card").first().getByTitle("Comments").click();
    await page.waitForTimeout(300);
    const y0 = await page.evaluate(() => scrollY);
    await page.mouse.wheel(0, 120);
    await expect.poll(() => page.evaluate(() => scrollY), { timeout: 2000 }).toBeGreaterThan(y0 + 60);
    const y1 = await page.evaluate(() => scrollY);
    await page.waitForTimeout(500);
    expect(Math.abs((await page.evaluate(() => scrollY)) - y1)).toBeLessThan(2);
  });

  // The list settles 140 ms after a scroll, so a reader who pauses longer than that between two Tabs
  // meets it on every one that scrolled the page.
  for (const { what, height, facts } of [
    { what: "a desktop", height: 900, facts: FACTS },
    { what: "a list of two short facts", height: 900, facts: [factDetail({ id: 501, text: "{NAME} counted to infinity.", hashtags: ["math"] }), factDetail({ id: 502, text: "{NAME} can slam a revolving door.", hashtags: ["doors"] })] },
    { what: "a low laptop screen", height: 620, facts: FACTS },
  ]) test(`a control that Tab or Shift+Tab reaches stays on screen after a pause, on ${what} (Issue #2216)`, async ({ page }) => {
    await page.setViewportSize({ width: DESKTOP.width, height });
    await stubPublicFacts(page, { facts });
    await page.goto("/goat");
    const first = page.getByTestId("hero-fact-card").first();
    await expect(page.getByTestId("hero-fact-card")).toHaveCount(facts.length);
    await first.locator("a, button").first().focus();
    /** Presses a key, waits until the page has been still for longer than the list's own wait, and says how the focused control stands. */
    const after = async (key: string) => {
      const from = await page.evaluate(() => window.scrollY);
      await page.keyboard.press(key);
      await page.evaluate(() => new Promise<void>((done) => {
        let y = window.scrollY, since = performance.now();
        const tick = (now: number) => {
          if (window.scrollY !== y) { y = window.scrollY; since = now; }
          if (now - since > 250) done(); else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }));
      return page.evaluate((was) => {
        const el = document.activeElement!, r = el.getBoundingClientRect();
        const bar = document.querySelector('[data-testid="fact-tabs"]')!.closest(".sticky")!.getBoundingClientRect().bottom;
        const whole = r.top >= bar - 1 && r.bottom <= window.innerHeight + 1, part = r.bottom > bar + 1 && r.top < window.innerHeight - 1;
        // Where the page did not move, the reader sees what the browser judged enough.
        return { card: el.closest('[data-testid="hero-fact-card"]')?.getAttribute("data-fact-id"), name: (el.getAttribute("aria-label") ?? el.textContent ?? "").slice(0, 30), top: Math.round(r.top), shown: window.scrollY === was ? part : whole };
      }, from);
    };
    const lost: string[] = [];
    const walk = async (key: string, until: string) => {
      for (let i = 0; i < 60; i++) {
        const f = await after(key);
        if (f.card && !f.shown) lost.push(`${key} to "${f.name}" on ${f.card}, at ${f.top}`);
        if (!f.card || f.card === until) return;
      }
      throw new Error(`${key} never reached ${until}`);
    };
    await walk("Tab", facts.length > 2 ? "9103" : "none");
    await walk("Shift+Tab", String(facts[0]!.id));
    expect(lost).toEqual([]);
  });

  test("after Tab, the wheel still moves the list on, away from the focused control (Issue #2216)", async ({ page }) => {
    await page.getByTestId("hero-fact-card").first().locator("a, button").first().focus();
    await page.keyboard.press("Tab");
    for (const next of ["9101", "9102"]) {
      await page.mouse.wheel(0, 100);
      await expect.poll(() => restingCard(page), { timeout: 3000 }).toBe(next);
      await page.waitForTimeout(600);
      expect(await restingCard(page)).toBe(next);
    }
  });

  // A scroll with no press, wheel or key: how Firefox and Safari report a drag of the scroll bar.
  test("a reader who scrolls far from a focused control is not pulled back to it (Issue #2216)", async ({ page }) => {
    await page.getByTestId("hero-fact-card").first().locator("a, button").first().focus();
    await page.keyboard.press("Tab");
    await page.evaluate(() => window.scrollTo(0, document.querySelectorAll('[data-testid="hero-fact-card"]')[4]!.getBoundingClientRect().top + window.scrollY - 150));
    await expect.poll(() => restingCard(page), { timeout: 3000 }).toBe("9104");
    await page.waitForTimeout(600);
    expect(await restingCard(page)).toBe("9104");
  });

  test("Space on a focused action button is the button's, never the list's", async ({ page }) => {
    const share = page.getByTestId("hero-fact-card").first().getByTitle("Share");
    await share.focus();
    const y0 = await page.evaluate(() => scrollY);
    await page.keyboard.press("Space");
    await expect(page.getByRole("dialog")).toBeVisible();
    expect(await page.evaluate(() => scrollY)).toBe(y0);
  });

  test("a wheel inside an open Share dialog, at its scroll limit, leaves the fact behind it in place", async ({ page }) => {
    const first = page.getByTestId("hero-fact-card").first();
    const top0 = (await boxOf(first)).y;
    await first.getByTitle("Share").click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    const box = (await boxOf(dialog));
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    for (let i = 0; i < 6; i++) await page.mouse.wheel(0, 200);
    await page.waitForTimeout(500);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await page.waitForTimeout(400);
    expect(Math.abs((await boxOf(first)).y - top0)).toBeLessThan(2);
  });
});

// Issue #2079: on an iPad, a pinch-zoomed page was thrown off the picture as
// soon as a drag stopped. The list's own scrolling names the page's left edge,
// and in Safari window.scrollX/Y are the zoomed view's position (WebKit bug
// 170981), so each call sent the view there. Chromium keeps the two apart, so
// the sideways throw itself cannot show here: what is held is the cause, that
// the list makes no scroll of its own and takes no finger while zoomed.
test.describe("The Facts page pinch-zoomed on a tablet (Issue #2079)", () => {
  test.use({ hasTouch: true, viewport: { width: 1180, height: 820 } });

  type Zoomed = Window & { listScrolls: number; taken: number };

  /** Fingers go down at `from`, move to `to`, rest `hold` ms, then lift. */
  async function fingers(page: Page, from: [number, number][], to: [number, number][], hold = 0, held?: () => Promise<void>) {
    const cdp = await page.context().newCDPSession(page);
    const send = (type: "touchStart" | "touchMove" | "touchEnd", pts: [number, number][]) =>
      cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
    await send("touchStart", from);
    for (let i = 1; i <= 10; i++) {
      await send("touchMove", from.map(([x, y], n) => [x + ((to[n]![0] - x) * i) / 10, y + ((to[n]![1] - y) * i) / 10]));
      await page.waitForTimeout(16);
    }
    if (hold) await page.waitForTimeout(hold);
    await held?.();
    await send("touchEnd", []);
    await cdp.detach();
  }
  const pinchIn = (page: Page) => fingers(page, [[560, 400], [620, 460]], [[520, 360], [660, 500]], 150); // held still, or the browser flings the view on release

  const view = (page: Page) => page.evaluate(() => ({
    scale: visualViewport!.scale, x: visualViewport!.pageLeft, y: visualViewport!.pageTop,
    listScrolls: (window as unknown as Zoomed).listScrolls, taken: (window as unknown as Zoomed).taken,
  }));

  /**
   * The place in the zoomed view nearest its middle that is on a card. The
   * protocol measures a touch on a zoomed page from the zoomed view's corner,
   * in page pixels, so a place read off the unzoomed screen lands off the page.
   */
  async function onCard(page: Page, within = '[data-testid="hero-fact-list"]'): Promise<[number, number]> {
    const at = await page.evaluate((within) => {
      const v = visualViewport!;
      const places: [number, number][] = [];
      for (let i = 1; i < 20; i++) for (let j = 1; j < 20; j++) places.push([(v.width * i) / 20, (v.height * j) / 20]);
      const off = ([x, y]: [number, number]) => Math.hypot(x - v.width / 2, y - v.height / 2);
      return places.sort((a, b) => off(a) - off(b))
        .find(([x, y]) => document.elementFromPoint(v.offsetLeft + x, v.offsetTop + y)?.closest(within)) ?? null;
    }, within);
    expect(at, "a card (or `within`) is in the zoomed view").not.toBeNull();
    return at!;
  }

  /** The list on its second card, counting from here the scrolls it makes and the finger moves it takes. */
  async function openOnSecondCard(page: Page, pictures: Promise<void>) {
    await seedIdentity(page, "Raena", "she/her");
    await stubPublicFacts(page, { facts: FACTS });
    await stubHeroPictures(page, { shapes: { 9100: "landscape" }, gate: pictures });
    await page.goto("/goat");
    await expect(page.getByTestId("hero-fact-card").first()).toBeVisible();
    await fingers(page, [[590, 650]], [[590, 450]]);
    await expect.poll(() => restingCard(page), { timeout: 3000 }).toBe("9101");
    await page.waitForTimeout(300);
    await page.evaluate(() => {
      const w = window as unknown as Zoomed;
      w.listScrolls = w.taken = 0;
      const own = window.scrollTo.bind(window);
      window.scrollTo = ((...a: [number, number]) => { w.listScrolls++; own(...a); }) as typeof window.scrollTo;
      // Last on the way up, so it sees whether the list took the move.
      setTimeout(() => window.addEventListener("touchmove", (e) => { if (e.defaultPrevented) w.taken++; }, { passive: true }));
    });
  }

  test("a zoomed page stays where the reader puts it: a drag moves it with the finger, and nothing moves it after", async ({ page }) => {
    let arrive!: () => void;
    await openOnSecondCard(page, new Promise<void>((r) => { arrive = r; }));
    await pinchIn(page);
    await page.waitForTimeout(100); // the browser's own pinch settles over a few frames
    const zoomed = await view(page);
    expect(zoomed.scale).toBeGreaterThan(1.5); // accessibility zoom is available
    await page.waitForTimeout(500); // well past the idle snap
    expect(await view(page)).toMatchObject({ scale: zoomed.scale, x: zoomed.x, y: zoomed.y, listScrolls: 0, taken: 0 });

    // Up, down, across and back, each held still before lifting: the view follows and
    // stays. Where the pinch lands varies, so across is toward the roomier side.
    const across = zoomed.x > (1180 - 1180 / zoomed.scale) / 2 ? 1 : -1;
    for (const [dx, dy] of [[0, -80], [0, 60], [80 * across, 5], [-60 * across, 5]] as const) {
      const before = await view(page);
      const [x, y] = await onCard(page);
      await fingers(page, [[x, y]], [[x + dx, y + dy]], 120);
      const put = await view(page);
      if (Math.abs(dy) > 20) expect(Math.sign(put.y - before.y)).toBe(-Math.sign(dy));
      if (Math.abs(dx) > 20) expect(Math.sign(put.x - before.x)).toBe(-Math.sign(dx));
      await page.waitForTimeout(500);
      const after = await view(page);
      expect(Math.abs(after.x - put.x)).toBeLessThan(2);
      expect(Math.abs(after.y - put.y)).toBeLessThan(2);
      expect(after).toMatchObject({ listScrolls: 0, taken: 0 });
    }

    // A picture arriving above, a wheel and an arrow key: none is the list's to act on.
    const tall = () => page.getByTestId("hero-fact-card").first().evaluate((e) => (e as HTMLElement).offsetHeight);
    const h = await tall();
    arrive();
    await expect.poll(tall).not.toBe(h);
    await page.mouse.move(590, 400);
    await page.mouse.wheel(0, 100);
    await page.keyboard.press("ArrowDown");
    await page.waitForTimeout(500);
    expect((await view(page)).listScrolls).toBe(0);
  });

  test("a pinch begun while a card is gliding stops the glide", async ({ page }) => {
    await openOnSecondCard(page, Promise.resolve());
    // The scrolls made once zoomed, and whether the glide was still short of
    // the third card then: a glide already over would prove nothing.
    await page.evaluate(() => {
      const w = window as unknown as Zoomed & { short: number | null; atZoom: number };
      w.short = null;
      visualViewport!.addEventListener("resize", () => {
        if (w.short != null) return;
        w.atZoom = w.listScrolls;
        const bar = document.querySelector('[data-testid="fact-tabs"]')!.closest(".sticky")!.getBoundingClientRect().bottom;
        w.short = document.querySelector('[data-fact-id="9102"]')!.getBoundingClientRect().top - bar - 12;
      });
    });
    const cdp = await page.context().newCDPSession(page);
    const send = (type: "touchStart" | "touchMove" | "touchEnd", pts: [number, number][]) =>
      cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) });
    await send("touchStart", [[590, 650]]);
    for (let i = 1; i <= 4; i++) await send("touchMove", [[590, 650 - 15 * i]]);
    await send("touchEnd", []); // lifted early: most of the way to the third card is the glide's
    await send("touchStart", [[560, 400], [620, 460]]);
    for (let i = 1; i <= 4; i++) await send("touchMove", [[560 - 20 * i, 400 - 20 * i], [620 + 20 * i, 460 + 20 * i]]);
    await page.waitForTimeout(700);
    await send("touchEnd", []);
    await cdp.detach();
    const { short, after } = await page.evaluate(() => {
      const w = window as unknown as Zoomed & { short: number; atZoom: number };
      return { short: w.short, after: w.listScrolls - w.atZoom };
    });
    expect((await view(page)).scale).toBeGreaterThan(1.5);
    expect(short).toBeGreaterThan(5);
    expect(after).toBe(0);
  });

  // Issue #2080: an open window cancels a one-finger drag to hold the page
  // behind it, zoomed or not, so a zoomed picture could not be looked around.
  test("a picture opened large can be dragged around once zoomed; unzoomed, the page behind it is held (Issue #2080)", async ({ page }) => {
    await seedIdentity(page, "Raena", "she/her");
    await stubPublicFacts(page, { facts: FACTS });
    await stubHeroPictures(page);
    await page.goto("/facts/9100");
    await page.getByTestId("hero-picture-full").first().click();
    await expect(page.getByTestId("picture-lightbox")).toBeVisible();
    // Whether anything cancelled a drag, read after every listener has run.
    await page.evaluate(() => {
      const w = window as unknown as Zoomed;
      w.taken = 0;
      window.addEventListener("touchmove", (e) => setTimeout(() => { if (e.defaultPrevented) w.taken++; }), { passive: true, capture: true });
    });
    const y0 = await page.evaluate(() => scrollY);
    await fingers(page, [[590, 500]], [[590, 300]], 120);
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => scrollY)).toBe(y0);
    expect((await view(page)).taken).toBeGreaterThan(0);

    await pinchIn(page);
    await page.waitForTimeout(100);
    await page.evaluate(() => { (window as unknown as Zoomed).taken = 0; });
    const zoomed = await view(page);
    expect(zoomed.scale).toBeGreaterThan(1.5);
    const across = zoomed.x > (1180 - 1180 / zoomed.scale) / 2 ? 1 : -1;
    for (const [dx, dy] of [[80 * across, 5], [0, 60], [0, -60]] as const) {
      const before = await view(page);
      const [x, y] = await onCard(page, '[data-testid="picture-lightbox"]');
      await fingers(page, [[x, y]], [[x + dx, y + dy]], 120);
      const put = await view(page);
      if (dx) expect(Math.sign(put.x - before.x)).toBe(-Math.sign(dx));
      else expect(Math.sign(put.y - before.y)).toBe(-Math.sign(dy));
      expect(put.taken).toBe(0);
      await page.waitForTimeout(400);
      const after = await view(page);
      expect(Math.hypot(after.x - put.x, after.y - put.y)).toBeLessThan(2);
    }
    // A trackpad's or wheel's scroll moves the zoomed view too.
    const before = await view(page);
    const room = 820 - 820 / before.scale; // how far down the view can go
    const up = before.y - y0 > room / 2;
    await page.mouse.move(100, 100);
    await page.mouse.wheel(0, up ? -60 : 60);
    await expect.poll(async () => Math.sign((await view(page)).y - before.y)).toBe(up ? -1 : 1);
  });

  test("zoomed back out, the list settles on a card once the fingers lift, and a swipe moves one card again", async ({ page }) => {
    await openOnSecondCard(page, Promise.resolve());
    await pinchIn(page);
    const [x, y] = await onCard(page);
    await fingers(page, [[x, y]], [[x, y - 60]], 120);
    // Out again, the fingers left resting on the glass: nothing moves under them.
    await fingers(page, [[20, 20], [320, 220]], [[160, 110], [180, 130]], 400, async () => {
      const v = await view(page);
      expect(v.scale).toBeCloseTo(1, 1);
      expect(v.listScrolls).toBe(0);
    });
    await expect.poll(() => restingCard(page), { timeout: 3000 }).not.toBeNull();
    const at = Number(await restingCard(page));
    await page.waitForTimeout(300);
    await fingers(page, [[590, 650]], [[590, 450]]);
    await expect.poll(() => restingCard(page), { timeout: 3000 }).toBe(String(at + 1));
  });
});

// Issue #1751: on a tablet the list is a centred column with wide margins
// beside it, and a finger swipe there was the browser's own scroll, coasting
// on its momentum before the idle snap pulled it back.
test.describe("The Facts page on a tablet, a finger on the glass (Issue #1751)", () => {
  test.use({ hasTouch: true, viewport: { width: 1180, height: 820 } });

  test("a swipe beside the column moves exactly one card, with no coast past it, as a swipe on the column does", async ({ page }) => {
    await seedIdentity(page, "Raena", "she/her");
    await stubPublicFacts(page, { facts: FACTS });
    await stubHeroPictures(page);
    await page.goto("/goat");
    await expect(page.getByTestId("hero-fact-card").first()).toBeVisible();
    const col = (await boxOf(page.getByTestId("hero-fact-list")));
    expect(col.x).toBeGreaterThan(100); // a margin wide enough to swipe in
    const swipeAt = async (x: number) => {
      const cdp = await page.context().newCDPSession(page);
      const p = (y: number) => [{ x, y, id: 1 }];
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: p(650) });
      for (let i = 1; i <= 6; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: p(650 - (250 * i) / 6) });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await cdp.detach();
    };
    await swipeAt(col.x + col.width / 2); // the first card is in view at load: on to the second (Issue #1778)
    await expect.poll(() => restingCard(page), { timeout: 3000 }).toBe("9101");
    for (const [x, next] of [[col.x / 2, "9102"], [col.x + col.width + (1180 - col.x - col.width) / 2, "9103"]] as const) {
      // The farthest the page goes, frame by frame, until it rests.
      const furthest = page.evaluate(() => new Promise<number>((done) => {
        let max = scrollY;
        const t0 = performance.now();
        const tick = () => { max = Math.max(max, scrollY); if (performance.now() - t0 < 1500) requestAnimationFrame(tick); else done(max); };
        requestAnimationFrame(tick);
      }));
      await swipeAt(x);
      const max = await furthest;
      await expect.poll(() => restingCard(page), { timeout: 3000 }).toBe(next);
      expect(max).toBeLessThanOrEqual(await page.evaluate(() => scrollY) + 1);
    }
  });

  /** A touch swipe from y0 to y1 at x, then lifted. */
  async function swipeAt(page: Page, x: number, y0: number, y1: number) {
    const cdp = await page.context().newCDPSession(page);
    const p = (y: number) => [{ x, y, id: 1 }];
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: p(y0) });
    for (let i = 1; i <= 6; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: p(y0 + ((y1 - y0) * i) / 6) });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await cdp.detach();
  }

  // Issue #1778: on a tablet the page loads a few pixels above the first
  // card's resting place, with that card whole on screen, so the first swipe
  // only glided it those few pixels and looked like a bounce back.
  test("the first swipe after the page loads moves on to the second card (Issue #1778)", async ({ page }) => {
    await seedIdentity(page, "Raena", "she/her");
    await stubPublicFacts(page, { facts: FACTS });
    await stubHeroPictures(page);
    await page.goto("/goat");
    await expect(page.getByTestId("hero-fact-card").first()).toBeVisible();
    expect(await page.evaluate(() => scrollY)).toBe(0);
    const col = (await boxOf(page.getByTestId("hero-fact-list")));
    await swipeAt(page, col.x + col.width / 2, 650, 400);
    await expect.poll(() => restingCard(page), { timeout: 3000 }).toBe("9101");
    // The next swipe carries on one card, and one back returns to the first.
    await swipeAt(page, col.x + col.width / 2, 650, 400);
    await expect.poll(() => restingCard(page), { timeout: 3000 }).toBe("9102");
    for (const back of ["9101", "9100"]) {
      await swipeAt(page, col.x + col.width / 2, 400, 650);
      await expect.poll(() => restingCard(page), { timeout: 3000 }).toBe(back);
    }
  });

  // Issue #1771: the top navigation (the top bar, the Facts/Library/Activity
  // row and the Facts bar with its tabs) sits above the list, so a finger that
  // started there got the browser's own scroll and its long coast.
  test("a swipe that starts on the top navigation moves exactly one card, with no coast past it (Issue #1771)", async ({ page }) => {
    await seedIdentity(page, "Raena", "she/her");
    await stubPublicFacts(page, { facts: FACTS });
    await stubHeroPictures(page);
    await page.goto("/goat");
    await expect(page.getByTestId("hero-fact-card").first()).toBeVisible();
    const col = (await boxOf(page.getByTestId("hero-fact-list")));
    const mid = col.x + col.width / 2;
    for (const next of ["9101", "9102"]) { // the first card is in view at load (Issue #1778)
      await swipeAt(page, mid, 650, 400);
      await expect.poll(() => restingCard(page), { timeout: 3000 }).toBe(next);
    }
    const bar = (await boxOf(page.locator("[data-facts-bar]")));
    const tabs = (await boxOf(page.getByTestId("fact-tabs")));
    expect(bar.y).toBeGreaterThan(100); // the top bar and the row above it
    /** The page's farthest travel either way, frame by frame, until it rests. */
    const travel = () => page.evaluate(() => new Promise<{ min: number; max: number }>((done) => {
      let min = scrollY, max = scrollY;
      const t0 = performance.now();
      const tick = () => {
        min = Math.min(min, scrollY); max = Math.max(max, scrollY);
        if (performance.now() - t0 < 1500) requestAnimationFrame(tick); else done({ min, max });
      };
      requestAnimationFrame(tick);
    }));
    // [x, y0, y1, the card it rests on]: the finger going down goes back up
    // the list, going up goes on down it, one card each.
    const swipes: [number, number, number, string][] = [
      [col.x / 2, 32, 332, "9101"], // the top bar, beside the column
      [mid, 64 + 22, 386, "9100"], // the Facts/Library/Activity row, on the column
      [tabs.x + tabs.width / 2, tabs.y + tabs.height / 2, 4, "9101"], // the tabs, finger up
      [col.x + col.width + 40, bar.y + bar.height - 4, 4, "9102"], // the bar's foot, beside the column
    ];
    for (const [x, y0, y1, next] of swipes) {
      const moved = travel();
      await swipeAt(page, x, y0, y1);
      const { min, max } = await moved;
      await expect.poll(() => restingCard(page), { timeout: 3000 }).toBe(next);
      const rest = await page.evaluate(() => scrollY);
      if (y1 > y0) expect(min).toBeGreaterThanOrEqual(rest - 1);
      else expect(max).toBeLessThanOrEqual(rest + 1);
    }
    // A tap on a tab still opens it.
    await page.getByTestId("fact-tabs").getByRole("link", { name: "Freshly Minted" }).tap();
    await expect(page).toHaveURL(/\/fresh/);
  });

  test("a swipe on the backdrop beside an open dialog leaves the page and the fact behind it where they were (PR #1757, round 1)", async ({ page }) => {
    await seedIdentity(page, "Raena", "she/her");
    await stubPublicFacts(page, { facts: FACTS });
    await stubHeroPictures(page);
    await page.goto("/goat");
    const col = (await boxOf(page.getByTestId("hero-fact-list")));
    await swipeAt(page, col.x + col.width / 2, 650, 400);
    await expect.poll(() => restingCard(page), { timeout: 3000 }).toBe("9101"); // the first card is in view at load (Issue #1778)
    const first = page.locator('[data-testid="hero-fact-card"][data-fact-id="9101"]');
    const y0 = await page.evaluate(() => scrollY);
    await first.getByTitle("Share").click();
    await expect(page.getByRole("dialog")).toBeVisible();
    for (const [a, b] of [[650, 350], [350, 650]] as const) {
      await swipeAt(page, col.x / 2, a, b);
      await page.waitForTimeout(600);
      expect(await page.evaluate(() => scrollY)).toBe(y0);
    }
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();
    await page.waitForTimeout(400);
    expect(await restingCard(page)).toBe("9101");
  });

  test("below the list, at the foot of the page, a swipe beside the column is the browser's either way (PR #1757, round 1)", async ({ page }) => {
    await seedIdentity(page, "Raena", "she/her");
    await stubPublicFacts(page, { facts: FACTS.slice(0, 3) });
    await stubHeroPictures(page);
    await page.goto("/goat");
    await expect(page.getByTestId("hero-fact-card")).toHaveCount(3);
    const foot = await page.evaluate(() => { scrollTo(0, document.documentElement.scrollHeight); return scrollY; });
    await page.waitForTimeout(400);
    const list = (await boxOf(page.getByTestId("hero-fact-list")));
    const x = list.x / 2;
    const y = Math.max(list.y + list.height + 20, 500); // below the list's box
    expect(y).toBeLessThan(800);
    // Finger down: the page goes back up by the browser's own scroll, and is
    // never carried to a card by the list (which glides, then rests on one).
    await swipeAt(page, x, y - 200, y);
    await page.waitForTimeout(800);
    const up = await page.evaluate(() => scrollY);
    expect(up).toBeLessThan(foot - 50);
    expect(await restingCard(page)).toBeNull();
    // Finger up: back down to the foot, the browser's again.
    await swipeAt(page, x, y, y - 200);
    await page.waitForTimeout(800);
    expect(await page.evaluate(() => scrollY)).toBeGreaterThan(up + 50);
    expect(await restingCard(page)).toBeNull();
  });
});

// A short window that is not a phone held sideways keeps PR #1750's short
// layout: here a touch screen whose screen is large (a tablet or a touch
// laptop, its window 390px tall), so no rotate message (plan
// PLAN_FACTS_ROTATE_MESSAGE.md, Must Not Change).
test.describe("The Facts page in a short window that is not a phone (Issue #1738)", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: SIDEWAYS });

  test.beforeEach(async ({ page }) => {
    // A large screen. (Playwright's own screen option is replaced by the
    // viewport's size once the page navigates, so the screen is set here.)
    await page.addInitScript(() => {
      Object.defineProperty(Screen.prototype, "width", { get: () => 1280 });
      Object.defineProperty(Screen.prototype, "height", { get: () => 800 });
    });
    await seedIdentity(page, "Raena", "she/her");
    await stubPublicFacts(page, { facts: FACTS });
  });

  /** The card resting just below the slim row when shown, or at the top when the row is hidden. */
  async function restingShort(page: Page): Promise<string | null> {
    return page.evaluate(() => {
      const hidden = document.documentElement.dataset.chrome === "hidden";
      const bar = document.querySelector("[data-facts-bar]") as HTMLElement;
      const slot = hidden ? 0 : bar.offsetHeight;
      const c = [...document.querySelectorAll('[data-testid="hero-fact-card"]')].find((e) => Math.abs(e.getBoundingClientRect().top - (slot + 12)) < 3);
      return c?.getAttribute("data-fact-id") ?? null;
    });
  }

  for (const shape of ["portrait", "landscape"] as const) {
    test(`the slim row stands in for the header; swiping down the list hides it and the tab bar, up brings them back; the ${shape} card's actions are on screen both ways`, async ({ page }, info) => {
      await stubHeroPictures(page, { shapes: { 9100: shape, 9101: shape } });
      await page.goto("/goat");
      await expect(page.getByTestId("facts-slim-row")).toBeVisible();
      await expect(page.locator("[data-phone-header]")).toBeHidden();
      await expect(page.getByTestId("member-help-control")).toBeHidden();
      const bar = (await boxOf(page.locator("[data-facts-bar]")));
      expect(bar.height).toBeLessThan(80);
      const actionsInView = async (id: string) => {
        const card = page.locator(`[data-testid="hero-fact-card"][data-fact-id="${id}"]`);
        const share = (await boxOf(card.getByTitle("Share")));
        const nav = (await boxOf(page.locator("[data-bottom-nav]")));
        const hidden = await page.evaluate(() => document.documentElement.dataset.chrome === "hidden");
        expect(share.y).toBeGreaterThanOrEqual(0);
        expect(share.y + share.height).toBeLessThanOrEqual(hidden ? SIDEWAYS.height : nav.y);
      };
      await actionsInView("9100");
      await page.screenshot({ path: info.outputPath(`sideways-${shape}-shown.png`) });
      await swipe(page, 300, 180);
      await expect.poll(() => restingShort(page), { timeout: 3000 }).toBe("9101");
      expect(await page.evaluate(() => document.documentElement.dataset.chrome)).toBe("hidden");
      await expect.poll(async () => (await boxOf(page.locator("[data-facts-bar]"))).y + bar.height, { timeout: 2000 }).toBeLessThanOrEqual(1);
      await actionsInView("9101");
      await page.screenshot({ path: info.outputPath(`sideways-${shape}-hidden.png`) });
      await swipe(page, 150, 270);
      await expect.poll(() => restingShort(page), { timeout: 3000 }).toBe("9100");
      expect(await page.evaluate(() => document.documentElement.dataset.chrome ?? "")).toBe("");
      await actionsInView("9100");
    });
  }

  test("the slim row's Search, help and signed-out account open what the phone header's do", async ({ page }) => {
    await stubHeroPictures(page);
    await page.goto("/goat");
    await page.getByTestId("slim-search").click();
    await expect(page.getByRole("combobox").or(page.getByRole("searchbox")).first()).toBeVisible();
    await page.getByTestId("slim-account").click();
    await expect(page.getByTestId("slim-account-menu")).toBeVisible();
    await expect(page.getByTestId("slim-account-menu").getByRole("button", { name: /sign in/i })).toBeVisible();
    await page.getByTestId("slim-help").click();
    await expect(page.getByTestId("member-help-panel")).toBeVisible();
  });

  test("Report a Bug moves into the slim row on the Facts page and back to its corner elsewhere", async ({ page }) => {
    await stubHeroPictures(page);
    await page.goto("/pricing");
    // CI runs without a DSN: start the app's own Sentry with its feedback
    // integration and a placeholder DSN that never receives anything here.
    await page.evaluate(async () => {
      const { Sentry } = await import(/* @vite-ignore */ "/src/lib/sentry.ts");
      Sentry.init({ dsn: "https://public@example.invalid/1", integrations: [Sentry.feedbackIntegration({ colorScheme: "system" })], sendDefaultPii: false, beforeSend: () => null });
    });
    await expect(page.locator("#sentry-feedback .widget__actor")).toBeVisible();
    await page.evaluate(() => { history.pushState({}, "", "/goat"); dispatchEvent(new PopStateEvent("popstate")); });
    await expect(page.getByTestId("slim-report-bug")).toBeVisible();
    await expect(page.locator("#sentry-feedback .widget__actor")).toBeHidden();
    await page.getByTestId("slim-report-bug").click();
    await expect(page.locator("#sentry-feedback form")).toBeVisible();
    await page.keyboard.press("Escape");
    await page.evaluate(() => { history.pushState({}, "", "/pricing"); dispatchEvent(new PopStateEvent("popstate")); });
    await expect(page.locator("#sentry-feedback .widget__actor")).toBeVisible();
  });

  test("turning the phone keeps a comment draft and the fact in view", async ({ page }) => {
    await stubHeroPictures(page);
    await page.setViewportSize(PHONE);
    await signInThroughForm(page, FREE_ACCOUNT.email, TEST_ACCOUNT_PASSWORD); // a member, so the comment box is there
    await page.goto("/goat");
    await expect(page.getByTestId("hero-fact-card").first()).toBeVisible();
    await swipe(page, 700, 560);
    await expect.poll(() => restingCard(page), { timeout: 3000 }).toBe("9101");
    const card = page.locator('[data-testid="hero-fact-card"][data-fact-id="9101"]');
    await card.getByTitle("Comments").click();
    const box = card.getByRole("textbox").first();
    await box.fill("still here after the turn");
    // The fact stays on screen through each turn: its top within the screen.
    const inView = async (h: number) => {
      await page.waitForTimeout(500);
      const top = (await boxOf(card)).y;
      expect(top).toBeGreaterThanOrEqual(0);
      expect(top).toBeLessThan(h / 2);
    };
    await page.setViewportSize(SIDEWAYS);
    await expect(page.getByTestId("facts-slim-row")).toBeVisible();
    await expect(card.getByRole("textbox").first()).toHaveValue("still here after the turn");
    await inView(SIDEWAYS.height);
    await page.setViewportSize(PHONE);
    await expect(card.getByRole("textbox").first()).toHaveValue("still here after the turn");
    await inView(PHONE.height);
  });
});

test.describe("A short screen is a phone on every page (Issue #1738)", () => {
  for (const viewport of [SIDEWAYS, { width: 1100, height: 450 }]) {
    for (const path of ["/library", "/profile", "/pricing"]) {
      test(`${path} at ${viewport.width}×${viewport.height} has the phone's tab bar and none of the tablet's rows`, async ({ page }) => {
        await page.setViewportSize(viewport);
        await seedIdentity(page, "Raena", "she/her");
        await page.goto(path);
        await expect(page.locator("[data-bottom-nav]")).toBeVisible();
        await expect(page.locator("[data-phone-header]")).toBeVisible();
      });
    }
  }

  test("the Share dialog takes its phone placement sideways", async ({ page }) => {
    await page.setViewportSize(SIDEWAYS);
    await seedIdentity(page, "Raena", "she/her");
    await stubPublicFacts(page, { facts: FACTS });
    await stubHeroPictures(page);
    await page.goto("/goat");
    await page.getByTestId("hero-fact-card").first().getByTitle("Share").click();
    const box = (await boxOf(page.getByRole("dialog")));
    expect(Math.round(box.y)).toBe(16);
  });
});

const IPAD_UA = "Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const MAC_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15";

/** Whether an element lies wholly inside the screen's height. */
async function inView(page: Page, testId: string, height: number) {
  const box = await page.getByTestId(testId).boundingBox();
  return !!box && box.y >= 0 && box.y + box.height <= height;
}

// Issue #1738, plan docs/plans/PLAN_FACTS_ROTATE_MESSAGE.md: on a phone held
// sideways the list's place holds a message with a way past it. Playwright's
// screen follows the viewport here, so 844×390 with touch is a phone's screen
// turned landscape.
test.describe("The Facts page on a phone held sideways: turn your phone upright (Issue #1738)", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: SIDEWAYS });

  test.beforeEach(async ({ page }) => {
    await seedIdentity(page, "Raena", "she/her");
    await stubPublicFacts(page, { facts: FACTS });
    await stubHeroPictures(page, { shapes: { 9100: "portrait", 9101: "landscape" } });
  });

  test("the message stands in the list's place, with the slim row's controls working above it", async ({ page }, info) => {
    await page.goto("/goat");
    await expect(page.getByText("Hold your phone vertically for the best Overhype.me viewing experience")).toBeVisible();
    await expect(page.getByRole("button", { name: "I'm stubborn. I want to view it horizontally!" })).toBeVisible();
    await expect(page.getByTestId("hero-fact-card")).toHaveCount(0);
    await expect(page.getByTestId("facts-slim-row")).toBeVisible();
    await page.screenshot({ path: info.outputPath("rotate-message.png") });
    await page.getByTestId("fact-tabs").getByRole("link", { name: "Freshly Minted" }).click();
    await expect(page).toHaveURL(/\/fresh/);
    await expect(page.getByTestId("rotate-message")).toBeVisible();
    await page.getByTestId("slim-search").click();
    await expect(page.getByRole("combobox").or(page.getByRole("searchbox")).first()).toBeVisible();
  });

  test("\"Show them anyway\" gives upright-size cards that scroll freely, never snapping, with nothing drawn over the fact", async ({ page }, info) => {
    await page.goto("/goat");
    await page.getByRole("button", { name: "I'm stubborn. I want to view it horizontally!" }).click();
    const cards = page.getByTestId("hero-fact-card");
    await expect(cards.first()).toBeVisible();
    // Upright-size: the portrait card's body is 44% of the phone's upright height (844), not of the sideways screen.
    const body = (await boxOf(cards.first().getByTestId("hero-body")));
    expect(body.height).toBeGreaterThan(360);
    // A phone-width column.
    expect((await boxOf(cards.first())).width).toBeLessThanOrEqual(390);
    // The fact's text ends above its hashtags and its actions, on both picture shapes.
    for (const id of ["9100", "9101"]) {
      const card = page.locator(`[data-testid="hero-fact-card"][data-fact-id="${id}"]`);
      const h3 = (await boxOf(card.locator("h3")));
      const share = (await boxOf(card.getByTitle("Share")));
      expect(h3.y + h3.height).toBeLessThanOrEqual(share.y);
    }
    const wideText = (await boxOf(page.locator('[data-testid="hero-fact-card"][data-fact-id="9101"]').getByTestId("hero-text")));
    expect(wideText.height).toBeGreaterThan(190); // 24% of 844, not of 390
    await page.screenshot({ path: info.outputPath("rotate-anyway.png") });
    // The page follows the finger and stays where it is put: no snap.
    await swipe(page, 300, 180, 200);
    await page.waitForTimeout(600);
    const y = await page.evaluate(() => scrollY);
    expect(y).toBeGreaterThan(60);
    await page.waitForTimeout(600);
    expect(await page.evaluate(() => scrollY)).toBe(y);
    expect(await page.evaluate(() => document.documentElement.dataset.chrome ?? "")).toBe("");
    await expect(page.locator("[data-facts-bar]")).toBeInViewport();
  });

  test("the choice holds through turning upright and back, and through a reload; upright is the snapping list as before", async ({ page }) => {
    await page.goto("/goat");
    await page.getByRole("button", { name: "I'm stubborn. I want to view it horizontally!" }).click();
    await expect(page.getByTestId("hero-fact-card").first()).toBeVisible();
    await page.setViewportSize(PHONE);
    await expect(page.getByTestId("rotate-message")).toHaveCount(0);
    await expect(page.getByTestId("fact-list")).not.toHaveAttribute("data-free", "");
    await swipe(page, 700, 560);
    await expect.poll(() => restingCard(page), { timeout: 3000 }).toBe("9101");
    await page.setViewportSize(SIDEWAYS);
    await expect(page.getByTestId("hero-fact-card").first()).toBeVisible();
    await expect(page.getByTestId("rotate-message")).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId("hero-fact-card").first()).toBeVisible();
    await expect(page.getByTestId("rotate-message")).toHaveCount(0);
  });

  test("turning sideways part-way down the upright list brings the message into view", async ({ page }) => {
    await page.setViewportSize(PHONE);
    await page.goto("/goat");
    await expect(page.getByTestId("hero-fact-card").first()).toBeVisible();
    for (let i = 0; i < 3; i++) {
      await swipe(page, 700, 560);
      await page.waitForTimeout(500);
    }
    expect(await page.evaluate(() => scrollY)).toBeGreaterThan(600);
    await page.setViewportSize(SIDEWAYS);
    await expect(page.getByTestId("rotate-message")).toBeVisible();
    await expect.poll(() => inView(page, "rotate-message", SIDEWAYS.height)).toBe(true);
    await expect.poll(() => inView(page, "rotate-show-anyway", SIDEWAYS.height)).toBe(true);
    await expect(page).toHaveURL(/\/goat/);
  });

  test("iPhone Safari moving the page after the turn still leaves the message in view (Issue #1777)", async ({ page }) => {
    await page.setViewportSize(PHONE);
    await page.goto("/goat");
    await expect(page.getByTestId("hero-fact-card").first()).toBeVisible();
    for (let i = 0; i < 3; i++) {
      await swipe(page, 700, 560);
      await page.waitForTimeout(500);
    }
    await page.setViewportSize(SIDEWAYS);
    await expect(page.getByTestId("rotate-message")).toBeVisible();
    // Safari keeps the old scroll position after the turn, clamped to the now-short page.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
    await expect.poll(() => inView(page, "rotate-message", SIDEWAYS.height)).toBe(true);
    await expect.poll(() => inView(page, "rotate-show-anyway", SIDEWAYS.height)).toBe(true);
  });
});

test.describe("No rotate message off a phone (Issue #1738)", () => {
  test.beforeEach(async ({ page }) => {
    await seedIdentity(page, "Raena", "she/her");
    await stubPublicFacts(page, { facts: FACTS });
    await stubHeroPictures(page);
  });

  test.describe("a laptop window 390px tall", () => {
    test.use({ viewport: SIDEWAYS });
    test("keeps the short layout's list", async ({ page }) => {
      await page.goto("/goat");
      await expect(page.getByTestId("hero-fact-card").first()).toBeVisible();
      await expect(page.getByTestId("rotate-message")).toHaveCount(0);
      await expect(page.getByTestId("facts-slim-row")).toBeVisible();
    });
  });

  test.describe("an iPad held sideways, full screen", () => {
    test.use({ hasTouch: true, isMobile: true, viewport: { width: 1180, height: 820 }, userAgent: IPAD_UA });
    test("shows the list", async ({ page }) => {
      await page.goto("/goat");
      await expect(page.getByTestId("hero-fact-card").first()).toBeVisible();
      await expect(page.getByTestId("rotate-message")).toHaveCount(0);
    });
  });

  test.describe("an iPad in a small window whose screen reads phone-sized (as Safari's fingerprinting protection can make it)", () => {
    test.use({ hasTouch: true, isMobile: true, viewport: SIDEWAYS });
    for (const [identity, ua] of [["mobile", IPAD_UA], ["desktop", MAC_UA]] as const) {
      test.describe(`in its ${identity} identity`, () => {
        test.use({ userAgent: ua });
        test("shows the list", async ({ page }) => {
          // iPadOS reports five touch points; Chromium's touch emulation reports one.
          await page.addInitScript(() => Object.defineProperty(Navigator.prototype, "maxTouchPoints", { get: () => 5 }));
          await page.goto("/goat");
          await expect(page.getByTestId("hero-fact-card").first()).toBeVisible();
          await expect(page.getByTestId("rotate-message")).toHaveCount(0);
        });
      });
    }
  });
});
