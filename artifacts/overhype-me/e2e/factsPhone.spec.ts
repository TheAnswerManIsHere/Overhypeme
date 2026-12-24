/**
 * The Facts page's list of hero cards in a real browser (Issues #1616, #1673,
 * #1738): the browser's own scrolling, real touches, pinch-zoom, focus and the
 * laid-out page. Every test here was seen to notice a break nothing cheaper
 * notices (Issue #1971; docs/tests/proof/b5.md). The wheel, the touchpad, the
 * keys, a dragged scroll bar and comments arriving are
 * src/components/facts/hero/cardGestures.test.tsx; where a gesture goes is
 * swipeTarget.test.ts and pageTarget.test.ts; which device is a phone held
 * sideways is use-sideways-phone.test.ts; the slim row's buttons are
 * FactsSlimRow.test.tsx. The same movement on other pages' lists is
 * acceptance/factListOneAtATime.spec.ts.
 */
import { expect, test, type Page } from "@playwright/test";
import { factDetail, json, stubPublicFacts } from "./helpers/apiStubs";
import { boxOf } from "./helpers/box";
import { seedIdentity } from "./helpers/identity";
import { FREE_ACCOUNT, TEST_ACCOUNT_PASSWORD, signInThroughForm } from "./helpers/testAccounts";

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 900 };
const TABLET = { width: 1180, height: 820 };
const SIDEWAYS = { width: 844, height: 390 };
const DAY = 86_400_000;

const FACTS = Array.from({ length: 12 }, (_, i) =>
  factDetail({ id: 9100 + i, text: `{NAME} phone fact ${i + 1}, which runs on for a line or two so the card has a real height.` }));

type Shape = "portrait" | "square" | "landscape";
/**
 * The picture each fact gets: the first the member's own, the second (and any
 * other `shapes` names) an example, the rest none; each in the shape `shapes`
 * names (portrait otherwise), answered once `gate` opens.
 */
async function stubHeroPictures(page: Page, opts: { shapes?: Record<number, Shape>; gate?: Promise<void> } = {}) {
  await page.route(/\/api\/facts\/hero-pictures\?/, async (route) => {
    const ids = (new URL(route.request().url()).searchParams.get("ids") ?? "").split(",").map(Number);
    await opts.gate;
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

/** Back after a week: the strip above the list. Before the page opens. */
async function returning(page: Page) {
  await page.addInitScript((at) => localStorage.setItem("overhype_last_display_at", String(at)), Date.now() - 8 * DAY);
  await page.route(/\/api\/fact-views\/returning-pick$/, (route) => json(route, { fact: factDetail({ id: 9200, text: "{NAME} is the fact you missed while away." }) }));
}

/** The Facts page for a named visitor, its first card drawn. */
async function open(page: Page, size: { width: number; height: number }, opts: Parameters<typeof stubHeroPictures>[1] & { facts?: typeof FACTS } = {}) {
  await page.setViewportSize(size);
  await seedIdentity(page, "Raena", "she/her");
  await stubPublicFacts(page, { facts: opts.facts ?? FACTS });
  await stubHeroPictures(page, opts);
  await page.goto("/goat");
  await expect(page.getByTestId("hero-fact-card").first()).toBeVisible();
}

const cardOf = (page: Page, id: number) => page.locator(`[data-testid="hero-fact-card"][data-fact-id="${id}"]`);
const scrollY = (page: Page) => page.evaluate(() => window.scrollY);

/** The card resting just below the sticky bar (within a few pixels), or null while none is. */
async function restingCard(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const bar = document.querySelector('[data-testid="fact-tabs"]')!.closest(".sticky")!.getBoundingClientRect();
    const c = [...document.querySelectorAll('[data-testid="hero-fact-card"]')].find((e) => Math.abs(e.getBoundingClientRect().top - (bar.bottom + 12)) < 3);
    return c?.getAttribute("data-fact-id") ?? null;
  });
}
const rests = (page: Page, id: number) => expect.poll(() => restingCard(page), { timeout: 3000 }).toBe(String(id));

/**
 * A real touch swipe from y0 to y1, a move every `pace` ms (`hold` ms still
 * before lifting), then lifted. Each event carries its own timestamp, as a finger's
 * events do: the list reads a swipe's speed from them, and on a loaded machine
 * the protocol delivers the events spread out (Issue #1971).
 */
async function swipe(page: Page, y0: number, y1: number, { hold = 0, x = 195, pace = 16 } = {}) {
  const cdp = await page.context().newCDPSession(page);
  const point = (y: number) => [{ x, y, id: 1 }];
  const t0 = Date.now() / 1000;
  const at = (ms: number) => t0 + ms / 1000;
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: point(y0), timestamp: at(0) });
  for (let i = 1; i <= 6; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: point(y0 + ((y1 - y0) * i) / 6), timestamp: at(pace * i) });
  if (hold) await page.waitForTimeout(hold);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [], timestamp: at(pace * 6 + hold) });
  await cdp.detach();
}

/** Every place the page is, frame by frame, for `ms` (from the finger lifting, with `lifted`). */
function track(page: Page, ms: number, lifted = false): Promise<number[]> {
  return page.evaluate(([ms, lifted]) => new Promise<number[]>((done) => {
    const ys: number[] = [];
    const begin = () => {
      const t0 = performance.now();
      const tick = () => { ys.push(window.scrollY); if (performance.now() - t0 < ms) requestAnimationFrame(tick); else done(ys); };
      requestAnimationFrame(tick);
    };
    if (lifted) window.addEventListener("touchend", begin, { once: true }); else begin();
  }), [ms, lifted] as const);
}

test.describe("on a phone, by touch", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: PHONE });

  test("the first fact is whole with the next in sight; each swipe moves one card and stays; the fact's words open its page", async ({ page }) => {
    await open(page, PHONE);
    const first = await boxOf(cardOf(page, 9100)), tabs = await boxOf(page.getByTestId("fact-tabs"));
    expect(first.y).toBeGreaterThanOrEqual(tabs.y + tabs.height);
    expect(first.y + first.height).toBeLessThanOrEqual(PHONE.height);
    expect(first.height).toBeGreaterThan(PHONE.height * 0.4);
    expect((await boxOf(cardOf(page, 9101))).y).toBeLessThan(PHONE.height - 24);
    // The member's own portrait picture runs down the right side.
    const pic = await boxOf(cardOf(page, 9100).getByTestId("hero-picture"));
    expect(pic.x).toBeGreaterThan(first.x + first.width / 2 - 1);
    expect(pic.height).toBeGreaterThan(first.height * 0.6);

    await swipe(page, 700, 560); // a modest swipe
    await rests(page, 9101);
    await swipe(page, 760, 260); // a hard flick that native momentum would carry many cards
    await rests(page, 9102);
    const y = await scrollY(page);
    await page.waitForTimeout(600);
    expect(Math.abs((await scrollY(page)) - y)).toBeLessThan(2);
    await swipe(page, 500, 640);
    await rests(page, 9101);
    await swipe(page, 600, 580, { hold: 250 }); // too short, and held still: back where it was
    await rests(page, 9101);
    await cardOf(page, 9101).getByRole("link", { name: /Raena phone fact 2,/ }).click();
    await expect(page).toHaveURL(/\/facts\/9101$/);
  });

  // Issue #1728: on an iPhone the glide bounced 7 or 8 times before settling.
  // Safari positions sticky and fixed elements against a layout viewport the
  // browser updates after a scrollTo, not with it, so for a while after the
  // page is moved the sticky bar still reports where it sat before. Desktop
  // Chromium has no such lag, so this models it: a sticky or fixed element's
  // box is reported as of the scroll position `LAG_MS` ago.
  test("the glide goes one way and rests, where the sticky bar's reported place lags the scroll as on iOS Safari (Issue #1728)", async ({ page }) => {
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
    await open(page, PHONE);
    for (const [y0, y1, rest] of [[700, 560, "9101"], [560, 680, "9100"]] as const) {
      await page.waitForTimeout(400); // past the lag, so each swipe starts from a settled page
      const glide = track(page, 1500, true);
      await swipe(page, y0, y1);
      const ys = (await glide).filter((y, i, a) => i === 0 || y !== a[i - 1]);
      expect(ys.length, "it glides").toBeGreaterThan(5);
      const dir = Math.sign(ys.at(-1)! - ys[0]!);
      expect(dir).not.toBe(0);
      for (let i = 1; i < ys.length; i++) expect(dir * (ys[i]! - ys[i - 1]!)).toBeGreaterThanOrEqual(-0.5);
      const steps = ys.slice(1).map((y, i) => Math.abs(y - ys[i]!));
      expect(steps.at(-1)!, "it slows into place").toBeLessThan(Math.max(...steps));
      await page.waitForTimeout(400);
      expect(await restingCard(page)).toBe(rest);
    }
  });

  test("with the returning strip the first fact is still whole, and a pull down from it is the browser's: nothing takes it or snaps it back", async ({ page }) => {
    await returning(page);
    await open(page, PHONE);
    await expect(page.getByTestId("returning-strip")).toContainText("Raena is the fact you missed");
    const first = await boxOf(cardOf(page, 9100));
    expect(first.y + first.height).toBeLessThanOrEqual(PHONE.height);
    expect((await boxOf(cardOf(page, 9101))).y).toBeLessThan(PHONE.height - 24);
    // The first card at rest, the strip scrolled away above it.
    await swipe(page, 700, 560);
    await rests(page, 9100);
    const atRest = await scrollY(page);
    expect(atRest).toBeGreaterThan(20);
    await page.evaluate(() => {
      (window as unknown as { taken: number }).taken = 0;
      window.addEventListener("touchmove", (e) => { if (e.defaultPrevented) (window as unknown as { taken: number }).taken++; });
    });
    await swipe(page, 400, 700);
    expect(await page.evaluate(() => (window as unknown as { taken: number }).taken)).toBe(0);
    await page.waitForTimeout(600);
    const after = await scrollY(page);
    expect(after).toBeLessThan(atRest - 20);
    await page.waitForTimeout(400);
    expect(Math.abs((await scrollY(page)) - after)).toBeLessThan(2);
  });

  // Issue #1730: without the strip the first card rests a few pixels below the
  // top of the page, where the browser's pull-to-refresh lives. A real finger
  // is slow and rests on the glass mid-pull.
  test("a slow pull down from the first fact, the finger resting on the glass, reaches the top of the page and is never pulled back (Issue #1730)", async ({ page }) => {
    await open(page, PHONE);
    await swipe(page, 700, 560);
    await rests(page, 9101);
    await swipe(page, 500, 640);
    await rests(page, 9100);
    await page.waitForTimeout(300);
    const pull = track(page, 2200);
    const cdp = await page.context().newCDPSession(page);
    const at = (y: number) => [{ x: 195, y, id: 1 }];
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(400) });
    for (let y = 403; y <= 412; y += 3) { await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(y) }); await page.waitForTimeout(16); }
    await page.waitForTimeout(400);
    for (let y = 420; y <= 520; y += 10) { await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(y) }); await page.waitForTimeout(16); }
    await page.waitForTimeout(400);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await cdp.detach();
    const ys = await pull;
    for (let i = 1; i < ys.length; i++) expect(ys[i]!).toBeLessThanOrEqual(ys[i - 1]! + 0.5);
    expect(ys.at(-1)!).toBe(0);
    await page.waitForTimeout(500);
    expect(await scrollY(page), "and nothing snaps it back").toBe(0);
  });

  // The shortest phone, the strip taking room too: where the picture has to give way.
  test("a landscape or square picture is whole under the fact, and the card rests whole with the next in sight, on a short phone with the strip", async ({ page }) => {
    const size = { width: 375, height: 667 };
    await returning(page);
    await open(page, size, { shapes: { 9100: "square", 9101: "landscape" } });
    await expect(page.getByTestId("returning-strip")).toBeVisible();
    /** Whole, across the card, between the fact and the actions, and no taller than its shape. */
    const under = async (id: number, shape: number) => {
      const card = cardOf(page, id);
      await expect(card).toHaveAttribute("data-picture-side", "bottom");
      const pic = await boxOf(card.getByTestId("hero-picture")), box = await boxOf(card);
      const text = await boxOf(card.getByRole("heading")), actions = await boxOf(card.getByTitle("Share"));
      expect(pic.width).toBeGreaterThan(box.width - 4);
      expect(pic.height).toBeLessThanOrEqual(pic.width / shape + 1);
      expect(pic.y).toBeGreaterThanOrEqual(text.y + text.height - 1);
      expect(actions.y).toBeGreaterThanOrEqual(pic.y + pic.height - 1);
      expect(await card.getByTestId("hero-picture").locator("img").evaluate((e) => getComputedStyle(e).objectFit)).toBe("contain");
      return box;
    };
    await under(9100, 1);
    for (const id of [9100, 9101]) { await swipe(page, size.height - 120, size.height - 260); await rests(page, id); }
    const box = await under(9101, 16 / 9);
    const nav = (await boxOf(page.locator("[data-bottom-nav]"))).y;
    expect(box.y + box.height).toBeLessThanOrEqual(nav);
    expect(box.height).toBeLessThan(size.height * 0.75);
    expect((await boxOf(cardOf(page, 9102))).y).toBeLessThan(nav - 8);
  });

  for (const when of ["mid-glide", "at rest"] as const) {
    test(`pictures arriving ${when}, a card above growing, never move the swipe's landing`, async ({ page }) => {
      let arrive!: () => void;
      await open(page, PHONE, { shapes: { 9100: "landscape", 9101: "landscape" }, gate: new Promise<void>((r) => { arrive = r; }) });
      await swipe(page, 700, 560);
      await rests(page, 9101);
      await swipe(page, 700, 560);
      if (when === "at rest") await rests(page, 9102);
      else expect(await restingCard(page)).not.toBe("9102"); // still gliding
      arrive();
      await expect(cardOf(page, 9100)).toHaveAttribute("data-picture-side", "bottom");
      await rests(page, 9102);
      await page.waitForTimeout(600); // the spring's tail is under a pixel by now
      const y = await scrollY(page);
      await page.waitForTimeout(500);
      expect(Math.abs((await scrollY(page)) - y)).toBeLessThan(2);
    });
  }

  test("a fact counts as seen once its words are on screen, not when its card is only mounted, even after a late picture changes the card's layout", async ({ page }) => {
    const seen = () => page.evaluate(() => JSON.parse(localStorage.getItem("overhype_seen_facts") ?? "[]") as number[]);
    let arrive!: () => void;
    await open(page, PHONE, { shapes: { 9104: "landscape" }, gate: new Promise<void>((r) => { arrive = r; }) });
    await expect.poll(seen).toContain(9100);
    await expect(cardOf(page, 9104)).toHaveAttribute("data-picture-side", "right"); // below the fold, before its picture
    arrive();
    await expect(cardOf(page, 9104)).toHaveAttribute("data-picture-side", "bottom"); // the layout replaced its words
    expect(await seen()).not.toContain(9104);
    for (let i = 1; i <= 4; i++) { await swipe(page, 700, 560); await rests(page, 9100 + i); }
    await expect.poll(seen).toContain(9104);
  });

  // PR #1652, round 3: the compact editor is a signed-out phone visitor's only
  // way to change the name, so it opens wholly on screen on the narrowest phone.
  test("signed out at 320px wide, the name changes from the one-row top bar, its editor wholly on screen", async ({ page }) => {
    await open(page, { width: 320, height: 740 });
    const header = page.locator("[data-phone-header]");
    expect((await boxOf(header)).height).toBeLessThanOrEqual(60);
    await header.locator('[data-action="edit-name"]').click();
    const field = page.getByPlaceholder("Your name");
    const panel = await boxOf(field.locator("xpath=ancestor::div[contains(@class,'shadow-lg')][1]"));
    expect(panel.x).toBeGreaterThanOrEqual(0);
    expect(panel.x + panel.width).toBeLessThanOrEqual(320);
    await field.fill("Marisol");
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page.getByText(/Marisol phone fact 1,/).first()).toBeVisible();
  });
});

test.describe("on a desktop", () => {
  test("one centred column; a wheel click and an arrow each move one card; Space and the Share window keep their own", async ({ page }) => {
    await open(page, DESKTOP);
    const a = await boxOf(page.getByTestId("hero-fact-card").nth(0)), b = await boxOf(page.getByTestId("hero-fact-card").nth(1));
    expect(b.y).toBeGreaterThan(a.y + a.height - 1);
    expect(Math.abs(a.x + a.width / 2 - DESKTOP.width / 2)).toBeLessThan(4);
    expect(a.width).toBeLessThanOrEqual(680);
    await page.mouse.move(640, 600);
    await page.mouse.wheel(0, 100);
    await rests(page, 9101);
    await page.keyboard.press("ArrowDown");
    await rests(page, 9102);
    await page.waitForTimeout(300);

    const y = await scrollY(page);
    await cardOf(page, 9102).getByTitle("Share").focus();
    await page.keyboard.press("Space");
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    expect(await scrollY(page)).toBe(y);
    const box = await boxOf(dialog);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    for (let i = 0; i < 6; i++) await page.mouse.wheel(0, 200);
    await page.waitForTimeout(500);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await page.waitForTimeout(400);
    expect(Math.abs((await scrollY(page)) - y)).toBeLessThan(2);
  });

  // The list settles 140 ms after a scroll, so a reader who pauses longer than that between two Tabs
  // meets it on every one that scrolled the page.
  for (const { what, height, facts, until } of [
    { what: "a low laptop screen", height: 620, facts: FACTS, until: "9102" },
    { what: "a list of two short facts", height: 900, facts: [factDetail({ id: 501, text: "{NAME} counted to infinity.", hashtags: ["math"] }), factDetail({ id: 502, text: "{NAME} can slam a revolving door.", hashtags: ["doors"] })], until: "none" },
  ]) test(`a control that Tab or Shift+Tab reaches stays on screen after a pause, on ${what} (Issue #2216)`, async ({ page }) => {
    await open(page, { width: DESKTOP.width, height }, { facts });
    await page.getByTestId("hero-fact-card").first().locator("a, button").first().focus();
    /** Presses a key, waits until the page has been still for longer than the list's own wait, and says how the focused control stands. */
    const after = async (key: string) => {
      const from = await scrollY(page);
      await page.keyboard.press(key);
      return page.evaluate(async (was) => {
        await new Promise<void>((done) => {
          let y = window.scrollY, since = performance.now();
          const tick = (now: number) => {
            if (window.scrollY !== y) { y = window.scrollY; since = now; }
            if (now - since > 250) done(); else requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        });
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
    await walk("Tab", until);
    await walk("Shift+Tab", String(facts[0]!.id));
    expect(lost).toEqual([]);
  });

  // The second part is a scroll with no press, wheel or key: how Firefox and Safari report a drag of the scroll bar.
  test("after Tab, the wheel moves the list on and a far scroll stays put: neither is pulled back to the focused control (Issue #2216)", async ({ page }) => {
    await open(page, DESKTOP);
    await page.mouse.move(640, 600);
    const tabInto = async () => { await page.getByTestId("hero-fact-card").first().locator("a, button").first().focus(); await page.keyboard.press("Tab"); };
    await tabInto();
    for (const next of [9101, 9102]) {
      await page.mouse.wheel(0, 100);
      await rests(page, next);
      await page.waitForTimeout(600);
      expect(await restingCard(page)).toBe(String(next));
    }
    await tabInto();
    await page.waitForTimeout(600);
    await page.evaluate(() => window.scrollTo(0, document.querySelectorAll('[data-testid="hero-fact-card"]')[4]!.getBoundingClientRect().top + window.scrollY - 150));
    await rests(page, 9104);
    await page.waitForTimeout(600);
    expect(await restingCard(page)).toBe("9104");
  });
});

// On a tablet the list is a centred column with margins beside it, under two
// rows of navigation: a finger there swipes the list too (Issues #1751, #1771).
test.describe("on a tablet, by touch", () => {
  test.use({ hasTouch: true, viewport: TABLET });

  test("a swipe on the list, beside it or on the top navigation moves one card with no coast past it, the first after loading included; a tap on a tab opens it", async ({ page }) => {
    await open(page, TABLET);
    const col = await boxOf(page.getByTestId("hero-fact-list"));
    const mid = col.x + col.width / 2, bar = await boxOf(page.locator("[data-facts-bar]"));
    expect(col.x).toBeGreaterThan(100); // a margin wide enough to swipe in
    // [x, y0, y1, the card it rests on]
    const swipes: [number, number, number, number][] = [
      [mid, 650, 400, 9101], // the first card is whole on screen at load, so the first swipe leaves it (Issue #1778)
      [col.x / 2, 650, 400, 9102], // beside the list
      [mid, 86, 386, 9101], // the Facts/Library/Activity row
      [col.x + col.width + 40, bar.y + bar.height - 4, 4, 9102], // the Facts bar's foot, beside the list
    ];
    for (const [x, y0, y1, next] of swipes) {
      const moved = track(page, 1200);
      await swipe(page, y0, y1, { x, pace: 40 }); // unhurried: a hard flick's spring runs a few pixels past its card by itself
      const ys = await moved;
      await rests(page, next);
      const rest = await scrollY(page);
      if (y1 > y0) expect(Math.min(...ys)).toBeGreaterThanOrEqual(rest - 1);
      else expect(Math.max(...ys)).toBeLessThanOrEqual(rest + 1);
    }
    await page.getByTestId("fact-tabs").getByRole("link", { name: "Freshly Minted" }).tap();
    await expect(page).toHaveURL(/\/fresh/);
  });

  test("a swipe beside an open dialog moves nothing, and one below the last fact is the browser's (PR #1757, round 1)", async ({ page }) => {
    await open(page, TABLET, { facts: FACTS.slice(0, 3) });
    const x = (await boxOf(page.getByTestId("hero-fact-list"))).x / 2;
    await swipe(page, 650, 400, { x: 590 });
    await rests(page, 9101);
    await page.waitForTimeout(300);
    const y0 = await scrollY(page);
    await cardOf(page, 9101).getByTitle("Share").click();
    await expect(page.getByRole("dialog")).toBeVisible();
    for (const [a, b] of [[650, 350], [350, 650]] as const) {
      await swipe(page, a, b, { x });
      await page.waitForTimeout(600);
      expect(await scrollY(page)).toBe(y0);
    }
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();

    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForTimeout(400);
    const foot = await scrollY(page), list = await boxOf(page.getByTestId("hero-fact-list"));
    const y = Math.max(list.y + list.height + 20, 500); // below the list's box
    expect(y).toBeLessThan(800);
    await swipe(page, y - 200, y, { x });
    await page.waitForTimeout(800);
    const up = await scrollY(page);
    expect(up).toBeLessThan(foot - 50);
    expect(await restingCard(page)).toBeNull();
    await swipe(page, y, y - 200, { x });
    await page.waitForTimeout(800);
    expect(await scrollY(page)).toBeGreaterThan(up + 50);
    expect(await restingCard(page)).toBeNull();
  });
});

// Issue #2079: on an iPad, a pinch-zoomed page was thrown off the picture as
// soon as a drag stopped. The list's own scrolling names the page's left edge,
// and in Safari window.scrollX/Y are the zoomed view's position (WebKit bug
// 170981), so each call sent the view there. Chromium keeps the two apart, so
// the sideways throw itself cannot show here: what is held is the cause, that
// the list makes no scroll of its own and takes no finger while zoomed.
test.describe("pinch-zoomed on a tablet (Issue #2079)", () => {
  test.use({ hasTouch: true, viewport: TABLET });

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
    await open(page, TABLET, { shapes: { 9100: "landscape" }, gate: pictures });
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

/** A large screen: a tablet's or a touch laptop's. (Playwright's own screen option is replaced by the viewport's size once the page navigates.) */
const onLargeScreen = (page: Page) => page.addInitScript(() => {
  Object.defineProperty(Screen.prototype, "width", { get: () => 1280 });
  Object.defineProperty(Screen.prototype, "height", { get: () => 800 });
});

// A short window that is not a phone held sideways keeps PR #1750's short
// layout, with no message to turn the phone (PLAN_FACTS_ROTATE_MESSAGE.md).
test.describe("in a short window that is not a phone's (Issue #1738)", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: SIDEWAYS });

  test("one slim row stands in for the header; it and the tab bar slide away moving down and return moving up, each card's actions on screen", async ({ page }) => {
    await onLargeScreen(page);
    await open(page, SIDEWAYS, { shapes: { 9100: "portrait", 9101: "landscape" } });
    await expect(page.getByTestId("rotate-message")).toHaveCount(0);
    await expect(page.getByTestId("facts-slim-row")).toBeVisible();
    await expect(page.locator("[data-phone-header]")).toBeHidden();
    await expect(page.getByTestId("member-help-control")).toBeHidden();
    const bar = page.locator("[data-facts-bar]"), nav = page.locator("[data-bottom-nav]");
    const height = (await boxOf(bar)).height;
    expect(height).toBeLessThan(80);
    /** The card is about 12px under the row, or under the top of the screen once the row has gone; its actions show. */
    const at = async (id: number, hidden: boolean) => {
      await expect.poll(async () => Math.abs((await boxOf(cardOf(page, id))).y - (hidden ? 0 : height) - 12), { timeout: 3000 }).toBeLessThan(5);
      if (hidden) {
        await expect(bar).not.toBeInViewport();
        await expect(nav).not.toBeInViewport();
      } else {
        await expect(bar).toBeInViewport({ ratio: 0.99 });
        await expect(nav).toBeInViewport({ ratio: 0.99 });
      }
      const share = await boxOf(cardOf(page, id).getByTitle("Share"));
      expect(share.y).toBeGreaterThanOrEqual(0);
      expect(share.y + share.height).toBeLessThanOrEqual(hidden ? SIDEWAYS.height : (await boxOf(nav)).y);
    };
    await at(9100, false);
    await swipe(page, 300, 180);
    await at(9101, true);
    await swipe(page, 150, 270);
    await at(9100, false);
  });

  test("Report a Bug moves into the slim row on the Facts page, opens its form there, and is back in its corner elsewhere", async ({ page }) => {
    await onLargeScreen(page);
    await page.setViewportSize(SIDEWAYS);
    await seedIdentity(page, "Raena", "she/her");
    await stubPublicFacts(page, { facts: FACTS });
    await stubHeroPictures(page);
    await page.goto("/pricing");
    // CI runs without a DSN: start the app's own Sentry with its feedback
    // integration and a placeholder DSN that never receives anything here.
    await page.evaluate(async () => {
      const { Sentry } = await import(/* @vite-ignore */ "/src/lib/sentry.ts");
      Sentry.init({ dsn: "https://public@example.invalid/1", integrations: [Sentry.feedbackIntegration({ colorScheme: "system" })], sendDefaultPii: false, beforeSend: () => null });
    });
    const corner = page.locator("#sentry-feedback .widget__actor");
    const go = (to: string) => page.evaluate((to) => { history.pushState({}, "", to); dispatchEvent(new PopStateEvent("popstate")); }, to);
    await expect(corner).toBeVisible();
    await go("/goat");
    await expect(page.getByTestId("slim-report-bug")).toBeVisible();
    await expect(corner).toBeHidden();
    await page.getByTestId("slim-report-bug").click();
    await expect(page.locator("#sentry-feedback form")).toBeVisible();
    await page.keyboard.press("Escape");
    await go("/pricing");
    await expect(corner).toBeVisible();
  });

  test("turning the screen keeps a comment draft and the fact in view", async ({ page }) => {
    await onLargeScreen(page);
    await page.setViewportSize(PHONE);
    await signInThroughForm(page, FREE_ACCOUNT.email, TEST_ACCOUNT_PASSWORD); // a member, so the comment box is there
    await open(page, PHONE);
    await swipe(page, 700, 560);
    await rests(page, 9101);
    const card = cardOf(page, 9101), draft = card.getByRole("textbox").first();
    await card.getByTitle("Comments").click();
    await draft.fill("still here after the turn");
    for (const size of [SIDEWAYS, PHONE]) {
      await page.setViewportSize(size);
      await expect(page.getByTestId("facts-slim-row")).toHaveCount(size === SIDEWAYS ? 1 : 0);
      await expect(draft).toHaveValue("still here after the turn");
      await page.waitForTimeout(500);
      const top = (await boxOf(card)).y;
      expect(top).toBeGreaterThanOrEqual(0);
      expect(top).toBeLessThan(size.height / 2);
    }
  });
});

test("a screen 450px tall is a phone on every page, however wide: the tab bar, the phone's header, and a dialog in its phone place", async ({ page }) => {
  await open(page, { width: 1100, height: 450 });
  await page.getByTestId("hero-fact-card").first().getByTitle("Share").click();
  expect(Math.round((await boxOf(page.getByRole("dialog"))).y)).toBe(16);
  await page.goto("/pricing");
  await expect(page.locator("[data-bottom-nav]")).toBeVisible();
  await expect(page.locator("[data-phone-header]")).toBeVisible();
});

// Issue #1738, plan docs/plans/PLAN_FACTS_ROTATE_MESSAGE.md: Playwright's
// screen follows the viewport here, so 844×390 with touch is a phone's screen
// turned landscape.
test.describe("on a phone held sideways: turn your phone upright (Issue #1738)", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: SIDEWAYS });
  const message = (page: Page) => page.getByTestId("rotate-message");

  test.beforeEach(async ({ page }) => {
    await seedIdentity(page, "Raena", "she/her");
    await stubPublicFacts(page, { facts: FACTS });
    await stubHeroPictures(page, { shapes: { 9100: "portrait", 9101: "landscape" } });
  });

  test("\"I'm stubborn\" gives upright-size cards that scroll freely; the choice lasts through a turn and a reload, and upright the list still snaps", async ({ page }) => {
    await page.goto("/goat");
    await expect(message(page)).toBeVisible();
    await expect(page.getByTestId("facts-slim-row")).toBeVisible();
    await expect(page.getByTestId("hero-fact-card")).toHaveCount(0);
    await page.getByRole("button", { name: "I'm stubborn. I want to view it horizontally!" }).click();
    // A phone-width column, its cards sized from the phone's upright height (844), not this screen's.
    expect((await boxOf(cardOf(page, 9100))).width).toBeLessThanOrEqual(390);
    expect((await boxOf(cardOf(page, 9100).getByTestId("hero-body"))).height).toBeGreaterThan(360);
    expect((await boxOf(cardOf(page, 9101).getByTestId("hero-text"))).height).toBeGreaterThan(190);
    // The page follows the finger and stays where it is put, its bar in place.
    await swipe(page, 300, 180, { hold: 200 });
    await page.waitForTimeout(600);
    const y = await scrollY(page);
    expect(y).toBeGreaterThan(60);
    await page.waitForTimeout(600);
    expect(await scrollY(page)).toBe(y);
    await expect(page.locator("[data-facts-bar]")).toBeInViewport({ ratio: 0.99 });

    await page.setViewportSize(PHONE);
    await expect(page.getByTestId("fact-list")).not.toHaveAttribute("data-free", "");
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(300);
    await swipe(page, 700, 560);
    await rests(page, 9101);
    await page.setViewportSize(SIDEWAYS);
    await page.reload();
    await expect(cardOf(page, 9100)).toBeVisible();
    await expect(message(page)).toHaveCount(0);
  });

  test("turning sideways part-way down the list brings the message into view, even where iPhone Safari moves the page after the turn (Issue #1777)", async ({ page }) => {
    await page.setViewportSize(PHONE);
    await page.goto("/goat");
    await expect(cardOf(page, 9100)).toBeVisible();
    for (const id of [9101, 9102, 9103]) { await swipe(page, 700, 560); await rests(page, id); }
    await page.setViewportSize(SIDEWAYS);
    await expect(message(page)).toBeVisible();
    const inView = async () => {
      await expect(message(page)).toBeInViewport({ ratio: 0.99 });
      await expect(page.getByTestId("rotate-show-anyway")).toBeInViewport({ ratio: 0.99 });
    };
    await inView();
    // Safari keeps the old scroll position after the turn, clamped to the now-short page.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect.poll(() => scrollY(page)).toBe(0);
    await inView();
  });
});
