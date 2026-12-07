/**
 * The Facts page on a phone, and the seen list, in a real browser (Issue
 * #1616, increment 3; plan docs/plans/PLAN_FACTS_PAGE_FOUR_TABS.md, Testing
 * Plan):
 *   - First fact visible: at 390×844 a named visitor sees the open tab's first
 *     card whole without scrolling, with and without the returning strip;
 *   - The hero-card prototype (Issue #1673, plan PLAN_FACTS_HERO_CARD.md §3
 *     `scripted` lane): the hero fills about half the screen with a compact
 *     fact visible below it, with and without the strip; version 2 (David,
 *     2026-12-07): the hero stays pinned, the next fact scrolls over it and
 *     blurs it, and replaces it once wholly across; a tap does the same
 *     quickly; the three picture cases, on the right; the hero's text opens
 *     the fact page; desktop keeps its two columns;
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

/** The hero's vertical place on screen, and which fact it is. */
async function heroAt(page: Page) {
  const pin = page.getByTestId("hero-pin");
  const box = (await pin.boundingBox())!;
  return { y: Math.round(box.y), id: await page.getByTestId("hero-fact-card").getAttribute("data-fact-id"), blur: Number(await pin.getAttribute("data-blur") ?? "0") };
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

  test("the hero stays pinned; the next fact scrolls over it, blurs it, and replaces it once wholly across", async ({ page }, info) => {
    await stubPublicFacts(page, { facts: FACTS });
    await stubHeroPictures(page);
    await page.goto("/goat");
    await expect(page.getByTestId("hero-fact-card")).toHaveAttribute("data-fact-id", "9100");
    await page.mouse.move(195, 700);
    await page.mouse.wheel(0, 40);
    await expect.poll(async () => (await heroAt(page)).y).toBeGreaterThan(0);
    const pinned = (await heroAt(page)).y;
    // Step the next fact up across the hero's bottom edge.
    let sawBlur = false;
    for (let i = 0; i < 40; i++) {
      await page.mouse.wheel(0, 12);
      await page.waitForTimeout(40);
      const h = await heroAt(page);
      expect(Math.abs(h.y - pinned)).toBeLessThan(2);
      if (h.id === "9100" && h.blur > 0.3 && !sawBlur) {
        sawBlur = true;
        expect(await page.getByTestId("hero-pin").evaluate((e) => getComputedStyle(e).filter)).toContain("blur");
        await page.screenshot({ path: info.outputPath("hero-crossing.png") });
      }
      if (h.id === "9101") break;
    }
    expect(sawBlur).toBe(true);
    await expect.poll(async () => (await heroAt(page)).id).toBe("9101");
    await expect.poll(async () => (await heroAt(page)).blur).toBe(0);
    await expect(page.locator('[data-crossed="true"]')).toHaveCount(1);
    // Scrolling back brings the first fact back.
    await page.mouse.wheel(0, -600);
    await expect.poll(async () => (await heroAt(page)).id).toBe("9100");
  });

  test("released short of halfway, the fact slides back below the hero; past halfway, it finishes crossing; the hero never rests blurred", async ({ page }) => {
    await stubPublicFacts(page, { facts: FACTS });
    await stubHeroPictures(page);
    await page.goto("/goat");
    await expect(page.getByTestId("hero-fact-card")).toHaveAttribute("data-fact-id", "9100");
    const pin = page.getByTestId("hero-pin");
    const next = page.locator('[data-testid="hero-compact-card"][data-fact-id="9101"]');
    const across = async () => {
      const h = (await pin.boundingBox())!;
      const n = (await next.boundingBox())!;
      return (h.y + h.height - n.y) / n.height;
    };
    await page.mouse.move(195, 700);
    // A small nudge: no blur at all (the dead zone), and on release it slides back below.
    await page.mouse.wheel(0, 30);
    await page.waitForTimeout(30);
    expect((await heroAt(page)).blur).toBe(0);
    await expect.poll(across, { timeout: 3000 }).toBeLessThanOrEqual(0);
    await expect.poll(async () => (await heroAt(page)).blur).toBe(0);
    await expect(page.getByTestId("hero-fact-card")).toHaveAttribute("data-fact-id", "9100");
    // Further, but short of halfway: blurred while it moves, back below on release.
    const cardH = (await next.boundingBox())!.height;
    for (let moved = 0; moved < Math.round(cardH * 0.65) + 10; moved += 5) { await page.mouse.wheel(0, 5); await page.waitForTimeout(15); }
    const short = await across();
    expect(short).toBeGreaterThan(0.6); // past the blur's start (version 6: 60% across)…
    expect(short).toBeLessThan(0.7); // …and short of the swap point
    expect((await heroAt(page)).blur).toBeGreaterThan(0);
    // After release the blur only ever falls: no lag carries it on (version 4: the "flash").
    const blurs = await page.evaluate(() => new Promise<number[]>((done) => {
      const pin = document.querySelector('[data-testid="hero-pin"]') as HTMLElement;
      const out: number[] = []; const t0 = performance.now();
      const tick = () => { const m = /blur\(([\d.]+)px\)/.exec(getComputedStyle(pin).filter); out.push(m ? Number(m[1]) : 0); performance.now() - t0 < 700 ? requestAnimationFrame(tick) : done(out); };
      tick();
    }));
    for (let i = 1; i < blurs.length; i++) expect(blurs[i]!).toBeLessThanOrEqual(blurs[i - 1]! + 0.05);
    await expect.poll(across, { timeout: 3000 }).toBeLessThanOrEqual(0);
    await expect.poll(async () => (await heroAt(page)).blur).toBe(0);
    await expect(page.getByTestId("hero-fact-card")).toHaveAttribute("data-fact-id", "9100");
    // Past halfway: on release it finishes crossing and becomes the hero, in focus.
    const target = Math.round(cardH * 0.85) + 10;
    for (let moved = 0; moved < target; moved += 10) { await page.mouse.wheel(0, 10); await page.waitForTimeout(20); }
    expect(await across()).toBeGreaterThan(0.7);
    await expect.poll(async () => (await heroAt(page)).id, { timeout: 3000 }).toBe("9101");
    await expect.poll(async () => (await heroAt(page)).blur).toBe(0);
  });

  test("a tap scrolls a fact quickly across the hero and makes it the hero; its text then opens the fact page", async ({ page }, info) => {
    await stubPublicFacts(page, { facts: FACTS });
    await stubHeroPictures(page);
    await page.goto("/goat");
    await expect(page.getByTestId("hero-fact-card")).toHaveAttribute("data-fact-id", "9100");
    // The new hero arrives blurred and clears (version 4): watch the frame it changes.
    const arrival = page.evaluate(() => new Promise<number>((done) => {
      const pin = document.querySelector('[data-testid="hero-pin"]') as HTMLElement;
      const card = () => document.querySelector('[data-testid="hero-fact-card"]')!.getAttribute("data-fact-id");
      const t0 = performance.now();
      const tick = () => {
        if (card() === "9103") { const m = /blur\(([\d.]+)px\)/.exec(getComputedStyle(pin).filter); done(m ? Number(m[1]) : 0); return; }
        performance.now() - t0 < 3000 ? requestAnimationFrame(tick) : done(-1);
      };
      tick();
    }));
    await page.getByTestId("hero-compact-card").filter({ hasText: /phone fact 4,/ }).click();
    expect(await arrival).toBeGreaterThan(5);
    await expect.poll(async () => (await heroAt(page)).id).toBe("9103");
    // …and clears completely: what is painted, not only what the scroll works out (version 6, the stuck blur).
    await expect.poll(() => page.getByTestId("hero-pin").evaluate((e) => Number(/blur\(([\d.]+)px\)/.exec(getComputedStyle(e).filter)?.[1] ?? 0)), { timeout: 2000 }).toBeLessThan(0.05);
    await expect.poll(async () => (await heroAt(page)).blur).toBe(0);
    await page.screenshot({ path: info.outputPath("hero-after-tap.png") });
    // The crossed facts sit over the hero, hidden; a tap on the hero's own controls still reaches them (Codex, PR #1685).
    const actions = (await page.getByTestId("hero-fact-card").getByTestId("fact-card-actions").boundingBox())!;
    const hit = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('[data-testid="hero-fact-card"]') != null, [actions.x + actions.width / 2, actions.y + actions.height / 2]);
    expect(hit).toBe(true);
    await page.getByTestId("hero-fact-card").getByRole("link", { name: /Raena phone fact 4,/ }).click();
    await expect(page).toHaveURL(/\/facts\/9103$/);
  });

  test("the picture: the member's own, else the example, else the placeholder, on the right", async ({ page }, info) => {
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
    await page.screenshot({ path: info.outputPath("hero-own.png") });
    await page.getByTestId("hero-compact-card").filter({ hasText: /phone fact 2,/ }).click();
    await expect(hero).toHaveAttribute("data-fact-id", "9101");
    await expect(hero).toHaveAttribute("data-picture-source", "example");
    await page.getByTestId("hero-compact-card").filter({ hasText: /phone fact 3,/ }).click();
    await expect(hero).toHaveAttribute("data-fact-id", "9102");
    await expect(hero).toHaveAttribute("data-picture-source", "placeholder");
    await expect(page.getByTestId("hero-placeholder")).toBeVisible();
  });

  test.describe("a swipe on a touch screen (version 5: little momentum, one or two facts)", () => {
    test.use({ hasTouch: true, isMobile: true });

    /** A real touch swipe on the list from y0 to y1, as fast as the browser takes it, then lifted at once. */
    async function swipe(page: Page, y0: number, y1: number) {
      const cdp = await page.context().newCDPSession(page);
      const point = (y: number) => [{ x: 195, y, id: 1 }];
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: point(y0) });
      for (let i = 1; i <= 6; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: point(y0 + ((y1 - y0) * i) / 6) });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await cdp.detach();
    }

    /** At rest: the hero is in focus and the fact below it is wholly beneath its edge. */
    async function expectAtRest(page: Page) {
      await expect.poll(async () => (await heroAt(page)).blur, { timeout: 3000 }).toBe(0);
      await expect.poll(() => page.getByTestId("hero-pin").evaluate((e) => Number(/blur\(([\d.]+)px\)/.exec(getComputedStyle(e).filter)?.[1] ?? 0)), { timeout: 3000 }).toBeLessThan(0.05);
      await expect.poll(async () => page.evaluate(() => {
        const pin = document.querySelector('[data-testid="hero-pin"]')!.getBoundingClientRect();
        const next = [...document.querySelectorAll('[data-testid="hero-compact-card"]')]
          .map((c) => c.getBoundingClientRect()).find((r) => r.bottom > pin.bottom + 2);
        return next ? next.top >= pin.bottom - 1 : true;
      }), { timeout: 3000 }).toBe(true);
    }

    // The one-or-two-facts rule itself is releaseTarget.test.ts; this proves the swipe drives it, with no native momentum.
    test("a quick swipe up lands one or two facts on, a swipe down comes back, and each ends at rest, in focus", async ({ page }) => {
      await stubPublicFacts(page, { facts: FACTS });
      await stubHeroPictures(page);
      await page.goto("/goat");
      await expect(page.getByTestId("hero-fact-card")).toHaveAttribute("data-fact-id", "9100");
      const id = async () => Number((await heroAt(page)).id) - 9100;
      await swipe(page, 770, 630);
      await expectAtRest(page);
      const up = await id();
      expect(up).toBeGreaterThanOrEqual(1);
      expect(up).toBeLessThanOrEqual(2);
      await expect(page.getByTestId("hero-fact-list")).toHaveAttribute("data-release-from", "0");
      // Nothing keeps moving after the glide: no native momentum.
      const y = await page.evaluate(() => scrollY);
      await page.waitForTimeout(600);
      expect(Math.abs((await page.evaluate(() => scrollY)) - y)).toBeLessThan(4);
      await swipe(page, 600, 740);
      await expectAtRest(page);
      expect(await id()).toBeLessThan(up);
    });

    test("a drag that stops before lifting settles where it is, with no fling", async ({ page }) => {
      await stubPublicFacts(page, { facts: FACTS });
      await stubHeroPictures(page);
      await page.goto("/goat");
      const cdp = await page.context().newCDPSession(page);
      const point = (y: number) => [{ x: 195, y, id: 1 }];
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: point(780) });
      for (let y = 780; y >= 740; y -= 10) { await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: point(y) }); await page.waitForTimeout(16); }
      await page.waitForTimeout(250); // held still
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await cdp.detach();
      await expectAtRest(page);
      await expect(page.getByTestId("hero-fact-card")).toHaveAttribute("data-fact-id", "9100");
    });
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
