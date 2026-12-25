/**
 * Acceptance tests for "anything that scrolls looks like it does, and the two
 * making pages are pages" (docs/plans/PLAN_MAKING_PAGES.md, Issue #1566: W15,
 * W14, W11, W5, W9, W10, W16). LOCKED once merged: each test maps to one plan
 * item in .agents/acceptance/making-pages.json.
 *
 * The dev database holds no facts, photos or gags, so what a page reads is
 * answered here in the server's own shapes; signing in, the membership and the
 * balance are the real server's. What needs a real save or a real purchase is
 * in makingPagesReal.spec.ts.
 */
import type { Page } from "@playwright/test";
import { expect as baseExpect, obligation, test } from "./fixture";
import { factDetail, factSummary, json, memeDetail, stubPublicFacts } from "../helpers/apiStubs";
import { boxOf } from "../helpers/box";
import { seedIdentity } from "../helpers/identity";
import { navigateInApp, startSentryFeedback } from "../helpers/sentryFeedback";
import {
  COMPUTER, FACT, PAGES, PHONE, SIDEWAYS, SMALL_PHONE, SOON, closePage, expectCueAllAlong, expectCues, footCue, gag, makeIt, makeMeme, memePage, open, overhypePage, pageY,
  picture, preview, scrollerOf, serveMaking, signIn, swipe, swipeAt, tappableAcross, toFoot,
} from "./makingPagesKit";

const expect = baseExpect.configure(SOON);
test.use({ actionTimeout: SOON.timeout, viewport: PHONE, hasTouch: true, isMobile: true });
test.describe.configure({ mode: "parallel" });

const id = (page: Page, testId: string) => page.getByTestId(testId);
const photo = (page: Page, n = 0) => page.locator(`button:has(img[src*="/objects/uploads/p${n}-"])`).first();
const adjustText = (page: Page) => id(page, "adjust-text-trigger");
const FIVE_PHOTOS: Array<[number, number]> = [[800, 1200], [900, 1200], [1000, 1000], [1200, 800], [1280, 720]];

// ── PI-1, PI-2 · the cue ─────────────────────────────────────────────

/** Search suggestions: as many facts as asked for. */
async function serveSuggestions(page: Page): Promise<void> {
  await page.route(/\/api\/search\?/, (r) => {
    const many = new URL(r.request().url()).searchParams.get("q") === "many";
    const items = Array.from({ length: many ? 30 : 1 }, (_, i) => factSummary({ id: 7500 + i, text: `{NAME} counted star number ${i + 1}, and then counted it again to be quite sure.` }));
    return json(r, { groups: { facts: { items, total: items.length, next: null } } });
  });
}

test("a member's row, panel, list and dialog show a fade and an arrow exactly where there is more, as they fill, empty and scroll", async ({ page }) => {
  test.setTimeout(150_000);
  await signIn(page);
  await serveMaking(page);
  await serveSuggestions(page);
  await obligation("PI-1", async () => {
    // A row: the Library's tabs.
    await page.goto("/library");
    const tabs = page.getByRole("button", { name: /my overhypes/i }).first();
    await expectCueAllAlong(page, await scrollerOf(tabs, "x"), "x", "the Library's tabs");
    // A panel: help, over a page.
    await page.goto("/support");
    await id(page, "member-help-control").click();
    const help = id(page, "member-help-scroll");
    await expect(help).toBeVisible();
    await expectCueAllAlong(page, await scrollerOf(help.locator(":scope *").first(), "y"), "y", "the help panel");
    // A list that fills and empties while it is open.
    await page.goto("/search");
    const box = page.getByRole("main").getByRole("combobox");
    await box.fill("one");
    const rows = id(page, "suggestion-facts");
    await expect(rows).toHaveCount(1);
    await expect(page.locator("[data-scroll-cue]").filter({ visible: true }), "one suggestion: nothing more to show").toHaveCount(0);
    // As short as a phone's screen is with its keyboard up.
    await page.setViewportSize({ width: PHONE.width, height: 480 });
    await box.fill("many");
    await expect.poll(() => rows.count()).toBeGreaterThan(5);
    const list = await scrollerOf(rows.first(), "y");
    await expectCues(page, list, "y", ["bottom"], "the suggestions once there are many");
    await expectCueAllAlong(page, list, "y", "the suggestions");
    await box.fill("one");
    await expect(rows).toHaveCount(1);
    await expectCues(page, list, "y", [], "the suggestions back to one");
    // A dialog taller than the screen.
    await page.setViewportSize(SIDEWAYS);
    await page.goto(`/facts/${FACT}`);
    await page.getByTitle("Share").first().click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expectCueAllAlong(page, await scrollerOf(dialog.getByRole("button").first(), "y"), "y", "the share dialog");
  });
});

test.describe("on a computer", () => {
  test.use({ viewport: { width: 1280, height: 600 }, hasTouch: false, isMobile: false });
  test("the help panel shows the same cue on a computer", async ({ page }) => {
    await signIn(page);
    await page.goto("/support");
    await id(page, "member-help-control").click();
    const help = id(page, "member-help-scroll");
    await expect(help).toBeVisible();
    await obligation("PI-1", async () => expectCueAllAlong(page, await scrollerOf(help.locator(":scope *").first(), "y"), "y", "the help panel"));
  });
});

test("an admin table wider than its screen shows the same cue", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 900 });
  await seedIdentity(page);
  expect((await page.context().request.post("/api/auth/dev-admin-login")).ok()).toBe(true);
  await page.goto("/admin/features");
  const grid = page.getByRole("region", { name: "Feature permission grid" });
  await expect(grid).toBeVisible();
  // Wider than the screen whatever the grid holds today.
  await page.addStyleTag({ content: '[aria-label="Feature permission grid"] table { min-width: 1400px !important; }' });
  await obligation("PI-1", async () => expectCueAllAlong(page, await scrollerOf(grid.locator("table"), "x"), "x", "the permission grid"));
});

test("the My photos row in both making pages and Profile's photo row show the cue on a phone, and only when there are more", async ({ page }) => {
  test.setTimeout(120_000);
  await signIn(page);
  const stubs = await serveMaking(page, { photos: FIVE_PHOTOS });
  await obligation("PI-2", async () => {
    for (const { name, address } of PAGES) {
      stubs.set({ photos: FIVE_PHOTOS });
      await page.goto(address);
      await expectCueAllAlong(page, await scrollerOf(photo(page), "x"), "x", `My photos in ${name}`);
      stubs.set({ photos: [[800, 1200]] });
      await page.goto(address);
      await expect(photo(page)).toBeVisible();
      const row = await photo(page).evaluateHandle((el) => el.parentElement as HTMLElement);
      await expectCues(page, row, "x", [], `one photo in ${name}`);
    }
    stubs.set({ photos: [...FIVE_PHOTOS, ...FIVE_PHOTOS] });
    await page.goto("/profile");
    const uploads = page.getByRole("button", { name: /use as profile photo/i }).or(page.getByTitle("Use as profile photo"));
    await expect(uploads.first()).toBeVisible();
    await expectCueAllAlong(page, await scrollerOf(uploads.first(), "x"), "x", "Profile's photo row");
  });
});

test("a swipe that starts on a card's own scrolling words still moves the Facts page one card, and a tap on them opens the fact", async ({ page }) => {
  const long = Array.from({ length: 14 }, () => "and then arm-wrestled the tide until it apologised").join(" ");
  const facts = [1, 2, 3, 4].map((i) => factDetail({ id: 7600 + i, text: `{NAME} won round ${i} ${long}.` }));
  await seedIdentity(page);
  await stubPublicFacts(page, { facts });
  await page.goto("/goat");
  const words = (i: number) => page.getByRole("heading", { name: new RegExp(`won round ${i} `, "i") });
  await expect(words(1)).toBeVisible();
  await obligation("MNC-6", async () => {
    const top = async (i: number) => (await boxOf(page.locator(`[data-testid="hero-fact-card"][data-fact-id="${7600 + i}"]`))).y;
    await swipe(page, words(1), 260, { y: 0.15 });
    await expect.poll(async () => Math.abs((await top(2)) - (await top(1))) > 0 && (await top(1)) < 0, "the first card has gone").toBe(true);
    let rest = NaN;
    await expect.poll(async () => { const was = rest; rest = await top(2); return Math.abs(rest - was) < 1 && rest >= 0 && rest < 400; }, { message: "the second card comes to rest at the top", intervals: [400] }).toBe(true);
    expect(rest).toBeGreaterThanOrEqual(0);
    expect(await top(3), "one card, not two").toBeGreaterThan(rest + 100);
    await words(2).tap({ position: { x: 20, y: 12 } });
    await expect(page).toHaveURL(/\/facts\/7602$/);
  });
});

// ── PI-3 … PI-5 · one page, one scroll ───────────────────────────────

/** Everything in the page that a reader can scroll up and down inside, the page itself aside. */
const innerScrollers = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLElement>("body *")].filter((el) => {
  if (el.matches("textarea, select")) return false;
  return /auto|scroll/.test(getComputedStyle(el).overflowY) && el.scrollHeight - el.clientHeight > 1 && el.getClientRects().length > 0;
}).map((el) => el.dataset["testid"] ?? el.className));

/** The site's own furniture: its header (a phone's or a computer's), its tab bar or navigation row, and its footer. */
const FURNITURE = [
  ["the header", "[data-phone-header], nav[data-sticky-nav]"],
  ["the tab bar or navigation row", "[data-bottom-nav], div[data-sticky-nav]"],
  ["the footer", '[data-testid="footer-pricing"]'],
] as const;
async function furniture(page: Page, there: boolean, where: string): Promise<void> {
  for (const [what, selector] of FURNITURE) await expect(page.locator(selector).filter({ visible: true }), `${where}: ${what} is ${there ? "there" : "not there"}`).toHaveCount(there ? 1 : 0);
}

test("each making page has one scroll, the page's own, with none of the fact page or the site's header, tab bar and footer", async ({ page }) => {
  test.setTimeout(150_000);
  await signIn(page);
  const stubs = await serveMaking(page, { photos: FIVE_PHOTOS });
  for (const screen of [PHONE, COMPUTER]) {
    await page.setViewportSize(screen);
    await page.goto(`/facts/${FACT}`);
    await furniture(page, true, `the fact page at ${screen.width}`);
  }
  await obligation("PI-3", async () => {
    for (const { name, address } of PAGES) {
      for (const screen of [PHONE, COMPUTER]) {
        await page.setViewportSize(screen);
        stubs.asked.length = 0;
        await open(page, address);
        await furniture(page, false, `${name} at ${screen.width}`);
        await page.waitForTimeout(1_500); // the fact page starts its own reads when idle
        expect(stubs.asked.filter((a) => /\/(memes|related|comments)\?/.test(a)), `${name}: nothing of the fact page runs`).toEqual([]);
        await expect(id(page, "hero-fact-card"), `${name}: no fact card behind it`).toHaveCount(0);
        if (screen === COMPUTER) {
          await closePage(page).click();
          await expect(page).toHaveURL(new RegExp(`/facts/${FACT}$`));
          await furniture(page, true, `the fact page, from ${name}`);
          continue;
        }
        expect(await innerScrollers(page), `${name}: nothing else scrolls up and down`).toEqual([]);
        await toFoot(page);
        const foot = await pageY(page);
        expect(foot, `${name}: the page itself scrolls`).toBeGreaterThan(100);
        await swipeAt(page, PHONE.width / 2, PHONE.height * 0.55, -300);
        await expect.poll(() => pageY(page), `${name}: one swipe goes back up`).toBeLessThan(foot - 150);
      }
      await page.setViewportSize(PHONE);
    }
  });
});

/** The page has stopped: a swipe leaves it coasting, which bringing something into view does not end, so what is aimed at next would slide from under the finger. */
const atRest = (page: Page) => page.evaluate(() => new Promise<void>((done) => {
  let [y, still] = [window.scrollY, 0];
  const look = () => {
    if (window.scrollY === y) still += 1; else [y, still] = [window.scrollY, 0];
    if (still >= 10) done(); else requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}));

test("in the meme builder a swipe up or down moves the page even when it starts on a slider or on a preview that cannot move that way", async ({ page }) => {
  await signIn(page);
  await serveMaking(page, { photos: [[1280, 720]] });
  await open(page, memePage);
  await photo(page).click();
  await adjustText(page).click();
  const slider = page.getByRole("slider").nth(1);
  await expect(slider).toBeVisible();
  await obligation("PI-3", async () => {
    await toFoot(page);
    await slider.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" as ScrollBehavior }));
    const [was, from] = [await slider.getAttribute("aria-valuenow"), await pageY(page)];
    // On its track, away from the thumb.
    const track = slider.locator("xpath=ancestor::*[@data-orientation][last()]");
    const at = Number(was) > 60 ? 0.1 : 0.9;
    await swipe(page, track, -220, { x: at });
    await expect.poll(() => pageY(page), "a swipe on the slider scrolls the page").toBeLessThan(from - 100);
    await expect(slider, "and leaves the slider alone").toHaveAttribute("aria-valuenow", was!);
    // And the other way.
    await atRest(page);
    await slider.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" as ScrollBehavior }));
    const higher = await pageY(page);
    await swipe(page, track, 160, { x: at });
    await expect.poll(() => pageY(page), "up as well as down").toBeGreaterThan(higher + 60);
    await expect(slider).toHaveAttribute("aria-valuenow", was!);
    // It is still a slider: a tap on its track moves it.
    await atRest(page);
    await slider.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" as ScrollBehavior }));
    const t = await boxOf(track);
    await page.touchscreen.tap(t.x + t.width * at, t.y + t.height / 2);
    await expect(slider).not.toHaveAttribute("aria-valuenow", was!);
    await toFoot(page);
    const foot = await pageY(page);
    await swipe(page, preview(page), -300, { y: 0.3 });
    await expect.poll(() => pageY(page), "a swipe on the preview scrolls the page").toBeLessThan(foot - 100);
  });
});

test("X on either page goes to the fact, and the unfinished work is there on coming back", async ({ page }) => {
  test.setTimeout(90_000);
  await signIn(page);
  await serveMaking(page);
  // The Overhype page first: the lock reads a test's first obligation step, and the meme builder has an X already.
  for (const { name, address } of [...PAGES].reverse()) {
    await open(page, address);
    await id(page, "aspect-square").click();
    await obligation("PI-4", async () => {
      await closePage(page).click();
      await expect(page, name).toHaveURL(new RegExp(`/facts/${FACT}$`));
      await expect(id(page, "hero-fact-card")).toBeVisible();
      await page.goto(address);
      await expect(id(page, "aspect-square"), name).toHaveAttribute("aria-checked", "true");
    });
  }
});

test("the top row, the preview and the make button stay put while everything else scrolls, and nothing ends up under them", async ({ page }) => {
  test.setTimeout(150_000);
  await signIn(page, "paid");
  await serveMaking(page, { photos: FIVE_PHOTOS, gags: [gag(1), gag(2)] });
  await obligation("PI-5", async () => {
    for (const { name, address, make } of PAGES) {
      await open(page, address);
      const meme = address === memePage;
      const locked = [closePage(page), make(page), ...(meme ? [preview(page)] : [])];
      const at = async () => Promise.all(locked.map(async (l) => { const b = await boxOf(l); return [Math.round(b.x), Math.round(b.y)]; }));
      const before = await at();
      const visibility = await boxOf(id(page, "meme-visibility-public"));
      const watermark = await boxOf(id(page, "watermark-checkbox-input"));
      // More below: a fade and an arrow over the button.
      await expect.poll(() => footCue(page, make(page)), `${name}: there is more below`).toEqual({ arrow: true, fade: true });
      await toFoot(page);
      const moved = await pageY(page);
      expect(moved).toBeGreaterThan(50);
      expect(await at(), `${name}: the locked parts have not moved`).toEqual(before);
      expect(Math.round((await boxOf(id(page, "meme-visibility-public"))).y), "Public or Private scrolls").toBeLessThan(Math.round(visibility.y));
      expect(Math.round((await boxOf(id(page, "watermark-checkbox-input"))).y), "the watermark scrolls").toBeLessThan(Math.round(watermark.y));
await expect.poll(() => footCue(page, make(page)), `${name}: nothing more at the end`).toEqual({ arrow: false, fade: false });
      // Every control, reached by Tab from the top, is between the locked parts, and has a name.
      if (meme) await adjustText(page).click();
      const roof = Math.max(...(await Promise.all(locked.filter((l) => l !== locked[1]).map((l) => boxOf(l)))).map((x) => x.y + x.height));
      const floor = (await boxOf(make(page))).y;
      // From the page's first stop: with nothing focused, a browser goes on from what was last clicked.
      await id(page, "skip-link").focus();
      await page.evaluate(() => window.scrollTo(0, 0));
      const hidden: string[] = [];
      const visited = new Set<string>();
      for (let i = 0; i < 120; i += 1) {
        await page.keyboard.press("Tab");
        const f = await page.evaluate(() => {
          const el = document.activeElement as HTMLElement | null;
          if (!el || el === document.body) return null;
          const r = el.getBoundingClientRect();
          return { what: el.dataset["testid"] ?? el.getAttribute("aria-label") ?? el.textContent?.trim().slice(0, 40) ?? el.tagName, top: r.top, bottom: r.bottom, form: !!el.closest("main") };
        });
        if (!f) break;
        visited.add(f.what);
        const isLocked = await page.evaluate(() => { let n = document.activeElement; while (n && n !== document.body) { if (["fixed", "sticky"].includes(getComputedStyle(n).position)) return true; n = n.parentElement; } return false; });
        if (isLocked || !f.form) continue;
        if (f.top < roof - 1 || f.bottom > floor + 1) hidden.push(`${f.what} (${Math.round(f.top)} to ${Math.round(f.bottom)}, open space ${Math.round(roof)} to ${Math.round(floor)})`);
      }
      // Down the whole form, not a part of it.
      for (const must of [meme ? "caption-who-me" : "ai-picture-who-me", "aspect-landscape", "meme-visibility-public", "watermark-checkbox-input"]) {
        const there = [...visited].some((v) => v === must || (must === "aspect-landscape" && v.startsWith("aspect-")));
        expect(there, `${name}: Tab reaches ${must} (it went: ${[...visited].join(", ")})`).toBe(true);
      }
      expect(hidden, `${name}: controls under a locked part`).toEqual([]);
      if (meme) for (const label of [/split position/i, /font size/i, /top position/i, /bottom position/i]) {
        const slider = page.getByRole("slider", { name: label });
        await expect(slider, `the ${label.source} slider has its name`).toHaveCount(1);
        await slider.focus();
        const was = Number(await slider.getAttribute("aria-valuenow"));
        const down = was > Number(await slider.getAttribute("aria-valuemin"));
        for (let k = 0; k < (label.source.startsWith("split") ? 600 : 3) && Math.round(Number(await slider.getAttribute("aria-valuenow"))) === Math.round(was); k += 1) await page.keyboard.press(label.source.startsWith("split") ? (down ? "PageDown" : "PageUp") : down ? "ArrowLeft" : "ArrowRight");
        expect(Math.round(Number(await slider.getAttribute("aria-valuenow"))), `the keys move ${label.source}`).not.toBe(Math.round(was));
      }
    }
  });
});

// ── PI-6, PI-7, PI-8 · the button and the top row ────────────────────

/** The button's own explanation, as a screen reader is given it, seen beside it. */
async function reasonOf(page: Page, words: RegExp): Promise<void> {
  const button = makeMeme(page);
  await expect(button).toBeDisabled();
  const text = await button.evaluateHandle((el) => {
    const holder = el.closest("[aria-describedby]") ?? el;
    return (holder.getAttribute("aria-describedby") ?? "").split(/\s+/).map((i) => document.getElementById(i)).find((n) => n && n.getClientRects().length > 0) ?? null;
  });
  const line = text.asElement();
  expect(line, "the button names the line that explains it").not.toBeNull();
  expect(await line!.textContent()).toMatch(words);
  const [r, b] = [await line!.evaluate((el) => { const q = (el as Element).getBoundingClientRect(); return { y: q.y, height: q.height }; }), await boxOf(button)];
  expect(Math.min(Math.abs(b.y - (r.y + r.height)), Math.abs(r.y - (b.y + b.height))), "beside the button").toBeLessThan(40);
  expect(r.y).toBeGreaterThanOrEqual(0);
  expect(r.y + r.height).toBeLessThanOrEqual(PHONE.height);
}

test("while Make my meme cannot be pressed one line beside it says why, and the line goes when it can", async ({ page }) => {
  await signIn(page);
  const stubs = await serveMaking(page, { photos: [] });
  await page.goto(memePage);
  await expect(makeMeme(page)).toBeVisible();
  await obligation("PI-6", async () => {
    await reasonOf(page, /photo/i);
    stubs.set({ photos: [[800, 1200]] });
    await page.reload();
    await expect(makeMeme(page)).toBeEnabled();
    await id(page, "caption-who-someone").click();
    await reasonOf(page, /name/i);
    await id(page, "caption-someone-name").fill("Sam");
    await expect(makeMeme(page)).toBeEnabled();
    await expect(page.getByText(/to make (your|the) meme/i)).toHaveCount(0);
  });
});

test("Make it says what it costs, or that it is free, and is there only while there is something to make", async ({ page }) => {
  await signIn(page);
  const stubs = await serveMaking(page);
  await open(page, overhypePage);
  await obligation("PI-7", async () => {
    await expect(makeIt(page)).toBeInViewport({ ratio: 1 });
    await expect(makeIt(page)).toHaveText(/make it\W+1 Hy/i);
    stubs.set({ nextIsFree: true });
    await open(page, overhypePage);
    await expect(makeIt(page)).toHaveText(/make it\W+.*free/i);
    await makeIt(page).click();
    await expect(id(page, "ai-picture-drawing-progress")).toBeVisible();
    await expect(makeIt(page), "nothing to make while it draws").toHaveCount(0);
    expect(stubs.commands).toHaveLength(1);
  });
});

test.describe("on a first visit", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("the balance, Help and Report a Bug share the top row with X at 320 pixels, and nothing floating covers the make button", async ({ page }) => {
    test.setTimeout(90_000);
    await seedIdentity(page);
    await signIn(page);
    await serveMaking(page);
    await page.setViewportSize(SMALL_PHONE);
    await page.goto(`/facts/${FACT}`);
    await expect(id(page, "analytics-notice"), "the privacy notice is up").toBeVisible();
    await obligation("PI-8", async () => {
      for (const { name, address, make } of PAGES) {
        // Monitoring is off here, and Report a Bug shows only with it: started, then into the page without a reload.
        await page.goto(`/facts/${FACT}`);
        await expect(id(page, "fact-make-meme")).toBeVisible();
        await startSentryFeedback(page);
        await navigateInApp(page, address);
        await expect(make(page)).toBeEnabled();
        const row = await boxOf(closePage(page));
        const bug = page.locator('button[aria-label="Report a Bug"]').filter({ visible: true });
        const chip = id(page, "nav-credits-chip").filter({ visible: true });
        const help = page.getByRole("button", { name: /^help for this page/i }).filter({ visible: true });
        for (const [what, control] of [["the balance", chip], ["Help", help], ["Report a Bug", bug]] as const) {
          await expect(control, `${name}: ${what}`).toHaveCount(1);
          const b = await boxOf(control);
          expect(Math.abs(b.y + b.height / 2 - (row.y + row.height / 2)), `${name}: ${what} is level with X`).toBeLessThan(8);
          expect(b.x).toBeGreaterThanOrEqual(0);
          expect(b.x + b.width, `${name}: ${what} is left of X`).toBeLessThanOrEqual(row.x + 1);
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth), "nothing is wider than the phone").toBeLessThanOrEqual(SMALL_PHONE.width);
        expect(await tappableAcross(make(page)), `${name}: nothing covers the make button`).toBe(true);
        await help.click();
        await expect(id(page, "member-help-panel")).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(id(page, "member-help-panel")).toHaveCount(0);
        await expect(make(page), "Escape closed the help, not the page").toBeVisible();
      }
    });
  });
});

// ── PI-9 · the drag line ─────────────────────────────────────────────

test("Drag the photo to reposition shows only when the photo can move in the chosen layout", async ({ page }) => {
  await signIn(page);
  await serveMaking(page, { photos: [[1280, 720], [1000, 1000], [900, 1600]] });
  await open(page, memePage);
  const line = page.getByText(/drag the photo to reposition/i);
  const canMove: Array<[number, string, boolean]> = [
    [0, "landscape", false], [0, "square", true], [1, "square", false], [1, "landscape", true], [2, "portrait", false], [2, "square", true], [2, "landscape", true],
  ];
  await obligation("PI-9", async () => {
    for (const [n, layout, moves] of canMove) {
      await photo(page, n).click();
      await id(page, `aspect-${layout}`).click();
      await expect(line, `photo ${n + 1} in ${layout}`).toHaveCount(moves ? 1 : 0);
    }
    // And what it says is so: a sideways picture on Square moves sideways.
    await photo(page, 0).click();
    await id(page, "aspect-square").click();
    await expect(line).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 0));
    const shown = () => preview(page).evaluate((c) => (c as HTMLCanvasElement).toDataURL().length + (c as HTMLCanvasElement).toDataURL().slice(-400)).catch(() => "unreadable");
    const was = await shown();
    const b = await boxOf(preview(page));
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2 + 60, b.y + b.height / 2, { steps: 6 });
    await page.mouse.up();
    await expect.poll(shown, "dragging moves it").not.toBe(was);
  });
});

// ── PI-10, MNC-2, MNC-4 · signed out ─────────────────────────────────

/** Every address the browser shows, from now on. */
async function watchAddresses(page: Page): Promise<string[]> {
  const seen: string[] = [];
  await page.exposeFunction("__address", (a: string) => { seen.push(a); });
  await page.addInitScript(() => {
    const tell = () => { void (window as unknown as { __address: (a: string) => void }).__address(location.pathname); };
    for (const k of ["pushState", "replaceState"] as const) {
      const real = history[k].bind(history);
      history[k] = (...a: Parameters<History["pushState"]>) => { real(...a); tell(); };
    }
    tell();
  });
  return seen;
}

test("signed out, every make button goes to Create account without passing through the fact page", async ({ page }) => {
  test.setTimeout(120_000);
  await seedIdentity(page);
  const seen = await watchAddresses(page);
  await serveMaking(page);
  await page.route(/\/api\/memes\/shared-one(\?.*)?$/, (r) => json(r, memeDetail({ id: 1, factId: FACT, permalinkSlug: "shared-one", factText: "Alex out-lifted the forklift." })));
  await page.route(/\/api\/memes\/shared-one\/image/, (r) => r.fulfill({ status: 200, contentType: "image/svg+xml", body: picture(1200, 630) }));
  const card = page.locator(`[data-testid="hero-fact-card"][data-fact-id="${FACT}"]`);
  const ways: Array<[string, string, "meme" | "overhype", () => Promise<void>]> = [
    ["a card's Make a meme", "/goat", "meme", async () => { await id(page, "fact-card-make-meme").first().click(); }],
    ["a card's Overhype me", "/goat", "overhype", async () => { await id(page, "fact-card-overhype").first().click(); }],
    ["the button under a card's comments", "/goat", "meme", async () => { await card.getByTitle("Comments").click(); await page.getByRole("button", { name: /make a meme of this/i }).click(); }],
    ["the fact page's Make a meme", `/facts/${FACT}`, "meme", async () => { await id(page, "fact-make-meme").click(); }],
    ["the fact page's Overhype me", `/facts/${FACT}`, "overhype", async () => { await id(page, "fact-overhype-me").click(); }],
    ["a shared meme's Make your own", "/m/shared-one", "meme", async () => { await page.getByRole("link", { name: /make your own/i }).first().click(); }],
  ];
  await obligation("PI-10", async () => {
    for (const [what, from, kind, press] of ways) {
      await page.goto(from);
      seen.length = 0;
      await press();
      await page.waitForURL((u) => u.pathname === "/signup" && u.searchParams.get("from") === `/facts/${FACT}/${kind}`, SOON);
      expect(seen.filter((a) => a.startsWith("/facts/")), `${what}: straight there`).toEqual([]);
    }
  });
});

test("the making pages' own addresses still work, with what they name, and signed out they lead to Create account and back", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const other = await browser.newContext({ viewport: PHONE });
  const visitor = await other.newPage();
  await seedIdentity(visitor);
  await serveMaking(visitor);
  await signIn(page);
  await serveMaking(page, { gags: [gag(1), gag(2)] });
  await obligation("MNC-2", async () => {
    await page.goto(`${overhypePage}?gag=2`);
    await expect(id(page, "ai-picture-gag").nth(1)).toHaveAttribute("aria-current", "true");
    await page.goto(`${overhypePage}?who=someone`);
    await expect(id(page, "ai-picture-who-someone")).toHaveAttribute("aria-checked", "true");
    await page.goto(`${overhypePage}?attempt=5`);
    await expect(id(page, "ai-picture-drawing-progress")).toBeVisible();
    for (const [address, reason] of [[memePage, /to make your own meme/i], [`${overhypePage}?who=someone`, /to create an overhype/i]] as const) {
      await visitor.goto(address);
      await visitor.waitForURL((u) => u.pathname === "/signup" && u.searchParams.get("from") === address);
      await expect(visitor.getByText(reason)).toBeVisible();
    }
    // Signing in there returns to it.
    await visitor.goto(memePage);
    await visitor.waitForURL((u) => u.pathname === "/signup");
    const { FREE_ACCOUNT, TEST_ACCOUNT_PASSWORD } = await import("../helpers/testAccounts");
    await visitor.getByRole("tab", { name: /sign in/i }).click();
    await visitor.getByPlaceholder("your@email.com").fill(FREE_ACCOUNT.email);
    await visitor.getByPlaceholder("Enter your password").fill(TEST_ACCOUNT_PASSWORD);
    await visitor.locator('[type="submit"]').click();
    await visitor.waitForURL((u) => u.pathname === memePage);
    await expect(makeMeme(visitor)).toBeVisible();
  });
  await other.close();
});

test("signed out, asking to Overhype a fact with nothing to draw says so and offers a meme", async ({ page }) => {
  await seedIdentity(page);
  await serveMaking(page, { canOverhype: false });
  await obligation("MNC-4", async () => {
    for (const [from, button] of [["/goat", "fact-card-overhype"], [`/facts/${FACT}`, "fact-overhype-me"]] as const) {
      await page.goto(from);
      await id(page, button).first().click();
      await expect(id(page, "ai-picture-not-ready"), `from ${from}`).toBeVisible();
      await id(page, "ai-picture-not-ready-make-meme").click();
      await page.waitForURL((u) => u.pathname === "/signup" && u.searchParams.get("from") === memePage);
    }
  });
});

// ── MNC-5 · side by side ─────────────────────────────────────────────

test("the preview is beside the controls where it was, stays in view as the page scrolls, and turning the screen keeps every choice", async ({ page }) => {
  test.setTimeout(90_000);
  await signIn(page);
  await serveMaking(page, { photos: FIVE_PHOTOS });
  await obligation("MNC-5", async () => {
    for (const [screen, layout] of [[COMPUTER, "wide"], [SIDEWAYS, "wide"], [PHONE, "stacked"], [{ width: 820, height: 1180 }, "stacked"]] as const) {
      await page.setViewportSize(screen);
      await open(page, memePage);
      await expect(page.locator(`[data-layout="${layout}"]`), `${screen.width} by ${screen.height}`).toBeVisible();
      if (layout !== "wide") continue;
      await adjustText(page).click();
      const before = await boxOf(preview(page));
      const make = await boxOf(makeMeme(page));
      expect(before.x + before.width, "the preview is beside the button").toBeLessThanOrEqual(make.x + 1);
      // The wheel, over the controls.
      await page.mouse.move(make.x + make.width / 2, screen.height / 2);
      const row = await boxOf(id(page, "aspect-square"));
      await page.mouse.wheel(0, 260);
      await expect.poll(async () => (await boxOf(id(page, "aspect-square"))).y, "the controls scroll").toBeLessThan(row.y - 100);
      expect(Math.round((await boxOf(preview(page))).y), "the preview has not moved").toBe(Math.round(before.y));
      await expect(makeMeme(page)).toBeInViewport({ ratio: 1 });
    }
    await page.setViewportSize(PHONE);
    await open(page, memePage);
    await id(page, "aspect-square").click();
    await adjustText(page).click();
    await id(page, "caption-who-someone").click();
    await id(page, "caption-someone-name").fill("Sam");
    for (const turned of [SIDEWAYS, PHONE]) {
      await page.setViewportSize(turned);
      await expect(id(page, "aspect-square")).toHaveAttribute("aria-checked", "true");
      await expect(adjustText(page)).toHaveAttribute("aria-expanded", "true");
      await expect(id(page, "caption-someone-name")).toHaveValue("Sam");
    }
  });
});

// ── PI-11, PI-12, MNC-7 · the small pieces ───────────────────────────

test("Someone Else in the meme builder asks for pronouns only when the fact's words change with them", async ({ page }) => {
  test.setTimeout(90_000);
  await signIn(page);
  await serveMaking(page);
  let text = "";
  await page.route(new RegExp(`/api/facts/${FACT}$`), (r) => json(r, factDetail({ id: FACT, text, canOverhype: true })));
  await obligation("PI-11", async () => {
    for (const [words, asks] of [
      ["Time waits for no one. Unless that person is {NAME}.", false],
      ["{NAME} {can|can} fold a river.", false],
      ["{NAME} knows. {Subj} {knows|know} everything.", true],
      ["{NAME} {doesn't|don't} sleep.", true],
    ] as const) {
      text = words;
      await page.goto(memePage);
      await id(page, "caption-who-someone").click();
      await expect(id(page, "caption-someone-name")).toBeVisible();
      await expect(id(page, "caption-someone-pronouns"), words).toHaveCount(asks ? 1 : 0);
      await expect(page.getByText("What name should we use?", { exact: true })).toHaveCount(asks ? 0 : 1);
      await expect(page.getByText("What name and pronoun should we use?", { exact: true })).toHaveCount(asks ? 1 : 0);
    }
  });
});

test("the Overhype page asks for a friend's name and pronouns whatever the fact's words", async ({ page }) => {
  await signIn(page);
  await serveMaking(page, { text: "Time waits for no one. Unless that person is {NAME}." });
  await page.goto(overhypePage);
  await obligation("MNC-7", async () => {
    await id(page, "ai-picture-who-someone").click();
    await expect(id(page, "ai-picture-someone-name")).toBeVisible();
    await expect(id(page, "ai-picture-someone-pronouns")).toBeVisible();
  });
});

/** An example whose four edges are each a colour of their own, no two of which blend to a grey, so that any part of one cut off, however it is cut, is missed on screen. */
const EDGE = 0.06;
const edged = (w: number, h: number) => {
  const t = Math.min(w, h) * EDGE;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#888"/>` +
    `<rect width="${w}" height="${t}" fill="#f00"/><rect y="${h - t}" width="${w}" height="${t}" fill="#0ff"/>` +
    `<rect y="${t}" width="${t}" height="${h - 2 * t}" fill="#ff0"/><rect x="${w - t}" y="${t}" width="${t}" height="${h - 2 * t}" fill="#0f0"/></svg>`;
};
/** How far the corners of an example are rounded today (Tailwind's `rounded`): the only part of an edge that may be missing. */
const CORNER_PX = 4;
/**
 * What is missing of the four edges of an example `w` by `h`, read off the screen place by place: along the top and the
 * foot every column, down the sides every row, each within two pixels of where that edge ends. The band over the foot is
 * taken away for the look, so that the foot may be hidden by the band and by nothing else.
 */
async function missingOf(page: Page, img: ReturnType<Page["locator"]>, [w, h]: [number, number]): Promise<string[]> {
  const band = await img.evaluateHandle((el) => {
    let holder = el.parentElement;
    const word = () => [...holder!.querySelectorAll<HTMLElement>("*")].find((n) => n.textContent?.trim() === "EXAMPLE" && !n.contains(el));
    while (holder && holder !== document.body && !word()) holder = holder.parentElement;
    return holder && holder !== document.body ? word()! : null; // the first found is the outermost: the band itself, not only its word
  });
  const b = await boxOf(img);
  const at = { x: Math.floor(b.x), y: Math.floor(b.y) };
  const clip = { ...at, width: Math.ceil(b.x + b.width) - at.x, height: Math.ceil(b.y + b.height) - at.y };
  await band.evaluate((el) => { if (el) (el as HTMLElement).style.visibility = "hidden"; });
  let shot: Buffer;
  try { shot = await page.screenshot({ clip, scale: "css" }); } finally { await band.evaluate((el) => { if (el) (el as HTMLElement).style.visibility = ""; }); }
  return page.evaluate(async ({ data, box, w, h, EDGE, CORNER_PX }) => {
    const shown = new Image();
    shown.src = `data:image/png;base64,${data}`;
    await shown.decode();
    const c = document.createElement("canvas");
    c.width = shown.width; c.height = shown.height;
    const ctx = c.getContext("2d")!;
    ctx.drawImage(shown, 0, 0);
    const px = ctx.getImageData(0, 0, c.width, c.height).data;
    type Colour = "red" | "cyan" | "yellow" | "green" | "blend";
    const colour = (x: number, y: number): Colour | null => {
      if (x < 0 || y < 0 || x >= c.width || y >= c.height) return null;
      const [r, g, b] = [px[(y * c.width + x) * 4]!, px[(y * c.width + x) * 4 + 1]!, px[(y * c.width + x) * 4 + 2]!];
      if (r > 110 && g > 110 && b < 0.6 * r && Math.abs(r - g) < 60) return "yellow";
      if (r > 110 && g < 0.6 * r && b < 0.6 * r) return "red";
      if (g > 110 && r < 0.6 * g && b < 0.6 * g) return "green";
      if (g > 110 && b > 110 && r < 0.6 * g && Math.abs(g - b) < 60) return "cyan";
      return Math.max(r, g, b) - Math.min(r, g, b) > 90 ? "blend" : null;
    };
    // Its whole size in the room it has. With room to spare one way, it may sit anywhere along that way.
    const k = Math.min(box.width / w, box.height / h);
    const [W, H] = [w * k, h * k];
    const first = (is: Colour, across: boolean) => {
      for (let i = 0; i < (across ? c.width : c.height); i += 1) for (let j = 0; j < (across ? c.height : c.width); j += 1) if (colour(across ? i : j, across ? j : i) === is) return i;
      return 0;
    };
    const left = box.width - W > 1 ? first("yellow", true) : box.x;
    const top = box.height - H > 1 ? first("red", false) : box.y;
    const t = Math.min(W, H) * EDGE;
    const missing: string[] = [];
    /** Along one edge, `long` places of it: `from` its outer line inwards, one of `is`. */
    const walk = (name: string, long: number, is: (i: number) => Colour[], from: (i: number, deep: number) => [number, number]) => {
      const gone: number[] = [];
      for (let i = CORNER_PX; i < Math.floor(long) - CORNER_PX; i += 1) if (![0, 1, 2].some((deep) => { const seen = colour(...from(i, deep)); return seen !== null && is(i).includes(seen); })) gone.push(i);
      if (gone.length) missing.push(`${name}: ${gone.length} of ${Math.floor(long)}, from ${gone[0]} to ${gone.at(-1)}`);
    };
    const [l, tp, r, f] = [Math.floor(left), Math.floor(top), Math.ceil(left + W) - 1, Math.ceil(top + H) - 1];
    // Down a side, the top's and the foot's own colours come first and last, and blend into its own where they meet: there, any colour of an edge will do.
    const side = (own: Colour) => (i: number): Colour[] => (i < t + 2 || i > H - t - 3 ? ["red", "cyan", "yellow", "green", "blend"] : [own]);
    walk("top", W, () => ["red"], (i, deep) => [l + i, tp + deep]);
    walk("foot", W, () => ["cyan"], (i, deep) => [l + i, f - deep]);
    walk("left", H, side("yellow"), (i, deep) => [l + deep, tp + i]);
    walk("right", H, side("green"), (i, deep) => [r - deep, tp + i]);
    return missing;
  }, { data: shot.toString("base64"), box: { x: b.x - at.x, y: b.y - at.y, width: b.width, height: b.height }, w, h, EDGE, CORNER_PX });
}

/** Whether these words themselves are drawn on the screen: the same place, looked at with their ink and without it, differs. Words behind something, or in the colour of what is behind them, are on the page and not to be read. */
async function canBeRead(page: Page, words: ReturnType<Page["locator"]>, what: string): Promise<void> {
  await words.evaluate((el) => el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" as ScrollBehavior }));
  await expect.poll(async () => {
    const b = await boxOf(words);
    const look = async (ink: string) => {
      await words.evaluate((el, ink) => (el as HTMLElement).style.setProperty("-webkit-text-fill-color", ink), ink);
      return page.screenshot({ clip: b, scale: "css" });
    };
    const [there, gone, again] = [await look(""), await look("transparent"), await look("")];
    return there.equals(again) && !there.equals(gone);
  }, { message: `${what} can be read`, timeout: 10_000 }).toBe(true);
}

test("interpretations are side by side on a phone, each whole with an EXAMPLE band, and a tap still opens the larger view", async ({ page }) => {
  test.setTimeout(90_000);
  await signIn(page);
  const shapes: Array<[number, number]> = [[800, 1200], [1200, 800], [1000, 1000]];
  const stubs = await serveMaking(page);
  await page.route(/\/api\/member-pictures\/examples\//, (r) => {
    const [, w, h] = /(\d+)x(\d+)/.exec(r.request().url())!;
    return r.fulfill({ status: 200, contentType: "image/svg+xml", body: edged(Number(w), Number(h)) });
  });
  /** Nothing of it is cropped, by its own box or by anything else. Brought into view first, so done before places are compared. */
  const drawnWhole = async (inside: ReturnType<Page["locator"]>, size: [number, number], what: string) => {
    const img = inside.locator("img").first();
    await img.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" as ScrollBehavior }));
    await expect.poll(() => missingOf(page, img, size), `${what} is drawn whole, along its four edges`).toEqual([]);
  };
  /** All of them on the screen at once, in one row, none over another: the cards and the pictures in them. Nothing is scrolled to see it. */
  const inOneRow = async (cards: ReturnType<Page["locator"]>, many: number, width: number, when: string): Promise<number[]> => {
    const at: number[] = [];
    for (const [each, what] of [[cards, "card"], [cards.locator("img"), "picture"]] as const) {
      await expect(each, `${when}: one ${what} each`).toHaveCount(many);
      const boxes = [];
      for (let i = 0; i < many; i += 1) boxes.push(await boxOf(each.nth(i)));
      expect(boxes[0]!.x, `${when}: the first ${what} begins on the screen`).toBeGreaterThanOrEqual(0);
      expect(boxes.at(-1)!.x + boxes.at(-1)!.width, `${when}: and the last ends on it`).toBeLessThanOrEqual(width);
      for (let i = 1; i < many; i += 1) expect(boxes[i]!.x, `${when}: ${what} ${i + 1} is beside the one before`).toBeGreaterThanOrEqual(boxes[i - 1]!.x + boxes[i - 1]!.width);
      if (what === "card") for (const box of boxes) expect(Math.abs(box.y - boxes[0]!.y), `${when}: in one row`).toBeLessThan(2);
      at.push(...boxes.map((box) => box.x));
    }
    return at;
  };
  /** In `inside`, over the foot of its picture: a small band reading EXAMPLE; the picture whole. */
  const banded = async (inside: ReturnType<Page["locator"]>, [w, h]: [number, number], what: string) => {
    const img = inside.locator("img").first();
    await expect.poll(() => img.evaluate((el) => (el as HTMLImageElement).naturalWidth), `${what} has loaded`).toBeGreaterThan(0);
    const shown = await boxOf(img);
    const fit = await img.evaluate((el) => getComputedStyle(el).objectFit);
    if (fit !== "contain" && fit !== "scale-down") expect(Math.abs(shown.width / shown.height - w / h), `${what} is not cropped or squashed`).toBeLessThan(0.03);
    expect(await img.evaluate((el) => {
      const r = el.getBoundingClientRect();
      for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) {
        const [c, s] = [n.getBoundingClientRect(), getComputedStyle(n)];
        if (/hidden|clip/.test(s.overflowX) && (r.left < c.left - 1 || r.right > c.right + 1)) return "cut at a side";
        if (/hidden|clip/.test(s.overflowY) && (r.top < c.top - 1 || r.bottom > c.bottom + 1)) return "cut at the top or foot";
      }
      return "whole";
    }), `${what}: nothing around it cuts it`).toBe("whole");
    const word = inside.getByText("EXAMPLE", { exact: true });
    await expect(word, `${what} says EXAMPLE`).toHaveCount(1);
    expect(await word.evaluate((el) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true })), `${what}: the band can be seen`).toBe(true);
    await canBeRead(page, word, `${what}: EXAMPLE`);
    const [b, p] = [await boxOf(word), await boxOf(img)];
    expect(b.width, `${what}: a band, across it`).toBeGreaterThan(p.width * 0.9);
    expect(b.y, `${what}: the band is at the foot`).toBeGreaterThan(p.y + p.height * 0.7);
    expect(b.y + b.height).toBeLessThanOrEqual(p.y + p.height + 2);
    expect(b.height, `${what}: and small`).toBeLessThan(Math.max(24, p.height * 0.2));
  };
  await obligation("PI-12", async () => {
    for (const many of [2, 3]) {
      stubs.set({ gags: shapes.slice(0, many).map(([w, h], i) => gag(i + 1, w, h)) });
      for (const screen of [PHONE, SMALL_PHONE]) {
        await page.setViewportSize(screen);
        await page.goto(overhypePage);
        const cards = id(page, "ai-picture-gag");
        await expect(cards).toHaveCount(many);
        for (let i = 0; i < many; i += 1) await expect.poll(() => cards.nth(i).locator("img").first().evaluate((el) => (el as HTMLImageElement).naturalWidth), `card ${i + 1} has loaded`).toBeGreaterThan(0);
        // Before anything is scrolled: looking at one picture may bring it into view, and must not be what does.
        const before = await inOneRow(cards, many, screen.width, "as the page opens");
        for (let i = 0; i < many; i += 1) await drawnWhole(cards.nth(i), shapes[i]!, `card ${i + 1} of ${many}`);
        for (let i = 0; i < many; i += 1) await banded(cards.nth(i), shapes[i]!, `card ${i + 1} of ${many}`);
        const boxes = [];
        for (let i = 0; i < many; i += 1) {
          boxes.push(await boxOf(cards.nth(i)));
          expect(await cards.nth(i).evaluate((el) => el.scrollWidth - el.clientWidth), "its words fit").toBeLessThanOrEqual(1);
        }
        for (let i = 1; i < many; i += 1) {
          expect(Math.abs(boxes[i]!.y - boxes[0]!.y), "in one row").toBeLessThan(2);
          expect(boxes[i]!.x).toBeGreaterThanOrEqual(boxes[i - 1]!.x + boxes[i - 1]!.width);
        }
        expect(boxes.at(-1)!.x + boxes.at(-1)!.width, "on the screen").toBeLessThanOrEqual(screen.width);
        expect(await inOneRow(cards, many, screen.width, "having looked at each"), "nothing moved sideways to show one").toEqual(before);
      }
    }
    await page.setViewportSize(PHONE);
    await expect(page.getByText(/pick one/i)).toBeVisible();
    await expect(page.getByText(/these are examples/i)).toBeVisible();
    for (const words of [/pick one/i, /these are examples/i]) await canBeRead(page, page.getByText(words), `"${words.source}"`);
    const card = await boxOf(id(page, "ai-picture-gag").nth(1));
    for (const words of [/pick one/i, /these are examples/i]) {
      const said = await boxOf(page.getByText(words));
      expect(said.y + said.height, `"${words.source}" is over the pictures`).toBeLessThanOrEqual(card.y);
    }
    await id(page, "ai-picture-gag").nth(1).tap();
    const large = id(page, "ai-picture-gag-dialog");
    await expect(large).toBeVisible();
    await drawnWhole(large, shapes[1]!, "the larger view");
    await banded(large, shapes[1]!, "the larger view");
    expect((await boxOf(large.locator("img").first())).width, "and is larger").toBeGreaterThan(card.width * 1.2);
    await large.getByTestId("ai-picture-gag-select").tap();
    await expect(large).toHaveCount(0);
    await expect(id(page, "ai-picture-gag").nth(1)).toHaveAttribute("aria-current", "true");
  });
});

// ── MNC-8, MNC-10, MNC-11 ────────────────────────────────────────────

test("two tabs keep their own name and photo, and going on to another fact without a reload carries neither", async ({ page }) => {
  test.setTimeout(90_000);
  const elsewhere = factDetail({ id: FACT + 1, text: "{NAME} parallel parked the moon.", canOverhype: true });
  await signIn(page);
  await serveMaking(page, { facts: [elsewhere], photos: FIVE_PHOTOS });
  const two = await page.context().newPage();
  await serveMaking(two, { facts: [elsewhere], photos: FIVE_PHOTOS });
  const chosen = async (p: Page, n: number) => { await expect(photo(p, n), `photo ${n + 1} is the one chosen`).toHaveClass(/border-primary/); };
  await obligation("MNC-8", async () => {
    for (const { address } of PAGES) {
      const [who, name, me] = address === memePage ? ["caption-who-someone", "caption-someone-name", "caption-who-me"] : ["ai-picture-who-someone", "ai-picture-someone-name", "ai-picture-who-me"];
      await page.goto(address);
      await two.goto(address);
      for (const [p, words, n] of [[page, "Ana", 2], [two, "Bo", 3]] as const) {
        await id(p, who).click();
        await id(p, name).fill(words);
        await photo(p, n).click();
        await chosen(p, n);
      }
      await page.waitForTimeout(600);
      for (const p of [page, two]) await p.reload();
      await expect(id(page, name)).toHaveValue("Ana");
      await chosen(page, 2);
      await expect(id(two, name)).toHaveValue("Bo");
      await chosen(two, 3);
      // Straight on to another fact: the same document, so nothing is wiped by loading.
      await page.evaluate(() => { (window as unknown as { same: boolean }).same = true; });
      const next = address.replace(String(FACT), String(FACT + 1));
      // There and back once, so the other fact is already loaded: then nothing is taken down between the two.
      await navigateInApp(page, next);
      await expect(id(page, me)).toHaveAttribute("aria-checked", "true");
      await navigateInApp(page, address);
      await expect(id(page, name)).toHaveValue("Ana");
      await chosen(page, 2);
      await navigateInApp(page, next);
      await expect(id(page, me)).toHaveAttribute("aria-checked", "true");
      expect(await page.evaluate(() => (window as unknown as { same?: boolean }).same), "it was not a reload").toBe(true);
      await expect(photo(page, 2)).toBeVisible();
      await expect(photo(page, 2), "the other fact's photo is not chosen here").not.toHaveClass(/border-primary/);
      await id(page, who).click();
      await expect(id(page, name)).toHaveValue("");
    }
  });
});

test("both making pages work by keyboard alone, in reading order, and nothing moves by itself with less motion asked for", async ({ page }) => {
  test.setTimeout(120_000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize(COMPUTER);
  await signIn(page);
  const stubs = await serveMaking(page);
  /** Tab until the control has focus, seen on screen. Never round to the page's start again: a control passed by is out of order. */
  let begun = false;
  const reach = async (target: ReturnType<Page["locator"]>, what: string) => {
    for (let i = 0; i < 80; i += 1) {
      if (await target.evaluate((el) => el === document.activeElement || el.contains(document.activeElement)).catch(() => false)) { await expect(target, what).toBeInViewport(); begun = true; return; }
      await page.keyboard.press("Tab");
      if (begun) expect(await page.evaluate(() => document.activeElement === document.body || document.activeElement?.getAttribute("data-testid") === "skip-link"), `${what}: Tab reached the end of the page without it`).toBe(false);
    }
    throw new Error(`Tab never reached ${what}`);
  };
  // With less motion asked for, a change of colour still counts as an animation, over in a hundredth of a millisecond. Moving is lasting long enough to see.
  const still = async (where: string) => expect(await page.evaluate(() => document.getAnimations()
    .filter((a) => a.playState === "running" && Number(a.effect?.getComputedTiming().endTime ?? 0) > 20 && !(a.effect as KeyframeEffect | null)?.target?.closest?.(".animate-spin"))
    .map((a) => (a.effect as KeyframeEffect | null)?.target?.outerHTML.slice(0, 120))), `${where}: nothing is moving`).toEqual([]);
  // The arrow over the button shows only while there is more below: looked at from the top, where it is. Found by reading the
  // page, never by footCue: its screenshot ends every animation that would end by itself, before it could be looked at.
  const moreBelow = (make: ReturnType<Page["locator"]>) => expect(id(page, "making-foot").filter({ has: make }).locator('[data-scroll-cue="bottom"] svg'), "the arrow is there to look at").toBeInViewport();
  await obligation("MNC-10", async () => {
    await open(page, memePage);
    await moreBelow(makeMeme(page));
    await still("the meme builder, with more below");
    const layouts = page.getByRole("radiogroup", { name: "Layout" });
    await reach(layouts, "the layouts");
    await page.keyboard.press("ArrowRight");
    await expect(id(page, "aspect-square")).toHaveAttribute("aria-checked", "true");
    await reach(adjustText(page), "Adjust the text");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("slider").first()).toBeVisible();
    await reach(id(page, "meme-visibility-public"), "Public or Private, after what is above it");
    await reach(makeMeme(page), "Make my meme, after everything else");
    await still("the meme builder");
    await page.keyboard.press("Enter");
    await expect.poll(() => stubs.memes.length, "Enter makes it").toBe(1);
    await open(page, overhypePage);
    begun = false;
    await moreBelow(makeIt(page));
    await still("the Overhype page, with more below");
    await reach(page.getByRole("radiogroup", { name: "Layout" }), "the layouts");
    await reach(id(page, "meme-visibility-public"), "Public or Private, after the layouts");
    await reach(makeIt(page), "Make it");
    await still("the Overhype page");
    await page.keyboard.press("Enter");
    await expect.poll(() => stubs.commands.length).toBe(1);
  });
});

test("while the site is read-only its notice stays in view on both pages however far they scroll, and the make button is unavailable and says why", async ({ page }) => {
  test.setTimeout(120_000);
  await signIn(page);
  await serveMaking(page, { photos: FIVE_PHOTOS, gags: [gag(1), gag(2)] });
  let on = true;
  await page.route(/\/api\/config(\?.*)?$/, async (r) => {
    const answer = await r.fetch();
    await r.fulfill({ response: answer, json: { ...((await answer.json()) as object), readOnlyMode: on } });
  });
  const notice = id(page, "read-only-notice");
  /** Scrolled as far as it goes, by whatever the form scrolls in. */
  const foot = () => id(page, "aspect-square").evaluate((form) => {
    let n: HTMLElement | null = form.parentElement;
    while (n && n !== document.body && !(/auto|scroll/.test(getComputedStyle(n).overflowY) && n.scrollHeight - n.clientHeight > 1)) n = n.parentElement;
    const area = n && n !== document.body ? n : document.documentElement;
    area.scrollTo({ top: area.scrollHeight, behavior: "instant" as ScrollBehavior });
  });
  await obligation("MNC-11", async () => {
    for (const { name, address, make } of PAGES) {
      on = false;
      await page.goto(address);
      await expect(photo(page)).toBeVisible();
      await expect(make(page)).toBeEnabled();
      await foot();
      // Maintenance starts while they are at the foot of the page: the site reads its switch again as the tab returns.
      const returning = () => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
      await expect(notice).toHaveCount(0);
      on = true;
      await returning();
      await expect(notice).toBeVisible();
      await expect(notice, `${name}: the notice`).toBeInViewport({ ratio: 1 });
      const [n, x] = [await boxOf(notice), await boxOf(page.getByRole("button", { name: /^(close|back)/i }).filter({ visible: true }).first())];
      expect(x.y, `${name}: the top row is under the notice, not behind it`).toBeGreaterThanOrEqual(n.y + n.height - 1);
      const button = make(page).first();
      await button.evaluate((el) => el.scrollIntoView({ block: "center" }));
      await expect(button, `${name}: the make button`).toHaveAttribute("aria-disabled", "true");
      await button.click({ force: true });
      await expect.poll(() => page.getByText(/undergoing maintenance/i).evaluateAll((els) => els.filter((el) => el.getBoundingClientRect().width > 40).length), `${name}: pressing it says why`).toBeGreaterThan(1);
      await expect(page).toHaveURL(new RegExp(`${address}$`));
      // And ends.
      on = false;
      await returning();
      await expect(notice).toHaveCount(0);
      await expect(make(page), `${name}: it can be made again`).toBeEnabled();
      const top = await boxOf(page.getByRole("button", { name: /^(close|back)/i }).filter({ visible: true }).first());
      expect(top.y, `${name}: the top row is back at the top, with no gap`).toBeLessThan(30);
    }
  });
});
