/**
 * Acceptance tests for docs/plans/PLAN_MAKING_PAGES.md (Issue #1566) that need
 * the real server: a purchase and the way back, a request whose answer is
 * lost, and an Overhype really saved. LOCKED once merged: each test maps to one
 * plan item in .agents/acceptance/making-pages.json. The stack and its people
 * are purchaseKit.ts's.
 */
import type { Page } from "@playwright/test";
import { expect, obligation, test } from "./fixture";
import { boxOf } from "../helpers/box";
import {
  FACT, OTHER_FACT, SOON, buy, confirmPhoto, giveHypium, goBack, hypiumOf, member, overhypesOf, newPhoto, offerSomeoneElse, aiImagesOf, pressLocked, secondGag, sql, takeOffer, useUpUploads,
} from "./purchaseKit";
import { PHONE, inTheOpen, preview } from "./makingPagesKit";

test.describe.configure({ mode: "parallel" });
// Each person's browser goes with its test. Left open, its pages keep asking and drawing beside every test after it.
test.afterEach(async ({ browser }) => { await Promise.all(browser.contexts().map((c) => c.close())); });
test.beforeAll(() => {
  offerSomeoneElse();
  secondGag(FACT);
});

const aiImagePage = `/facts/${FACT}/ai-image`;
const overhypePage = `/facts/${FACT}/overhype`;
const id = (page: Page, testId: string) => page.getByTestId(testId);
const makeOverhype = (page: Page) => page.getByRole("button", { name: "Make my Overhype" });
const back = async (page: Page, at: string) => { await expect.poll(() => new URL(page.url()).pathname, SOON).toBe(at); };

/** Runs every part to its end whatever becomes of the others, and fails if any failed, saying which. */
async function eachToItsEnd(parts: Record<string, () => Promise<void>>): Promise<void> {
  const failed: string[] = [];
  for (const [name, part] of Object.entries(parts)) {
    try { await part(); } catch (err) { failed.push(`${name}: ${err instanceof Error ? err.message : String(err)}`); }
  }
  if (failed.length) throw new Error(failed.join("\n\n"));
}

async function choosePhoto(page: Page, file: Parameters<ReturnType<Page["locator"]>["setInputFiles"]>[0]): Promise<void> {
  await page.getByRole("button", { name: "Upload new" }).click();
  await page.locator('input[type="file"]').first().setInputFiles(file);
  await confirmPhoto(page);
}

/** An Overhype of a friend with every choice made, ready to make. */
async function anAiImage(page: Page): Promise<void> {
  await page.goto(aiImagePage);
  await id(page, "ai-picture-who-someone").click();
  await id(page, "ai-picture-someone-name").fill("Sam");
  await choosePhoto(page, newPhoto("friend.jpg"));
  await expect(id(page, "ai-picture-friend-preview")).toBeVisible();
  await id(page, "aspect-square").click();
  await id(page, "ai-picture-consent-box").check(SOON);
}
async function asLeft(page: Page): Promise<void> {
  await expect(id(page, "ai-picture-someone-name")).toHaveValue("Sam", SOON);
  await expect(id(page, "aspect-square")).toHaveAttribute("aria-checked", "true");
  await expect(id(page, "ai-picture-consent-box")).toBeChecked(SOON);
}
/** An Overhype of a friend with every choice made, ready to make. */
async function aOverhype(page: Page): Promise<void> {
  await page.goto(overhypePage);
  await choosePhoto(page, newPhoto("overhype.jpg"));
  await id(page, "aspect-square").click();
  await id(page, "caption-who-someone").click();
  await id(page, "caption-someone-name").fill("Sam");
  // Its photo has arrived: an Overhype left while one is still uploading is another matter.
  await expect(makeOverhype(page)).toBeEnabled(SOON);
}
async function overhypeAsLeft(page: Page): Promise<void> {
  await expect(id(page, "aspect-square")).toHaveAttribute("aria-checked", "true", SOON);
  await expect(id(page, "caption-someone-name")).toHaveValue("Sam");
  await expect(makeOverhype(page)).toBeEnabled(SOON);
}

test("after Pricing, bought or not, both pages are as they were left with the control whose offer was opened in the open, a slow refused photo's included", async ({ browser }) => {
  test.setTimeout(240_000);
  const { page: friend } = await member(browser, "mpfriend", { hypium: 1 });
  const { page: overhype } = await member(browser, "mpoverhype");
  const refused = await member(browser, "mprefused", { hypium: 1 });
  for (const p of [friend, overhype, refused.page]) await p.setViewportSize(PHONE);
  await obligation("MNC-1", () => eachToItsEnd({
    "an Overhype, not bought": async () => {
      await anAiImage(friend);
      await id(friend, "watermark-upgrade").click();
      await takeOffer(friend);
      await goBack(friend);
      await back(friend, aiImagePage);
      await inTheOpen(id(friend, "watermark-checkbox"), "the watermark");
      await asLeft(friend);
    },
    "an Overhype, bought": async () => {
      await id(friend, "watermark-upgrade").click();
      await takeOffer(friend);
      await buy(friend, "monthly");
      await back(friend, aiImagePage);
      // Buying removed the offer; the control it was opened from is still the place.
      await inTheOpen(id(friend, "watermark-checkbox"), "the watermark, once bought");
      await asLeft(friend);
    },
    "an Overhype, not bought and then bought": async () => {
      await aOverhype(overhype);
      await id(overhype, "watermark-upgrade").click();
      await takeOffer(overhype);
      await goBack(overhype);
      await back(overhype, overhypePage);
      await inTheOpen(id(overhype, "watermark-checkbox"), "the Overhype's watermark");
      await overhypeAsLeft(overhype);
      await pressLocked(id(overhype, "overhype-visibility-private"));
      await takeOffer(overhype);
      await buy(overhype, "monthly");
      await back(overhype, overhypePage);
      await inTheOpen(id(overhype, "overhype-visibility-private"), "the Overhype's Private");
      await overhypeAsLeft(overhype);
    },
    "a friend's photo the daily limit refused, slow to come back": async () => {
      const { page } = refused;
      await page.goto(aiImagePage);
      await id(page, "ai-picture-who-someone").click();
      await id(page, "ai-picture-someone-name").fill("Sam");
      useUpUploads(refused.email);
      await choosePhoto(page, newPhoto("refused.jpg"));
      await id(page, "limit-offer-cta").click();
      await takeOffer(page);
      // The photo is read back late, and the rest of the form with it.
      await page.route(/\/picture-options/, async (r) => { await new Promise((ok) => setTimeout(ok, 2_500)); await r.continue(); });
      await buy(page, "monthly");
      await back(page, aiImagePage);
      await expect(id(page, "ai-picture-someone-name")).toHaveValue("Sam", SOON);
      await inTheOpen(page.getByRole("button", { name: /try (it )?again|upload it now/i }), "the refused photo's own button");
    },
  }));
});

test("the Hypium balance on both pages leads to Pricing and back with the work kept", async ({ browser }) => {
  test.setTimeout(150_000);
  const { page: aiImage } = await member(browser, "mpchip", { hypium: 4 });
  const { page: overhype } = await member(browser, "mpchipoverhype", { hypium: 4 });
  for (const p of [aiImage, overhype]) await p.setViewportSize(PHONE);
  await anAiImage(aiImage);
  await aOverhype(overhype);
  await obligation("PI-8", async () => {
    for (const [page, at, left] of [[aiImage, aiImagePage, asLeft], [overhype, overhypePage, overhypeAsLeft]] as const) {
      const chip = id(page, "nav-credits-chip").filter({ visible: true });
      await inTheOpen(chip, "the balance");
      await expect(id(page, "nav-credits-balance").filter({ visible: true })).toHaveText("4");
      await chip.click();
      await expect(id(page, "pricing-page")).toBeVisible();
      await buy(page, "pack");
      await back(page, at);
      await left(page);
      await expect(id(page, "nav-credits-balance").filter({ visible: true })).toHaveText("14", SOON);
    }
  });
});

test("one press makes one thing: a double press, an Overhype followed slowly, an answer that was lost, and the same meme sent twice", async ({ browser }) => {
  test.setTimeout(240_000);
  const twice = await member(browser, "mptwice", { hypium: 3 });
  const lost = await member(browser, "mplost", { hypium: 1 });
  const sender = await member(browser, "mpsender");
  for (const p of [twice.page, lost.page, sender.page]) await p.setViewportSize(PHONE);
  const drawing = (page: Page) => id(page, "ai-picture-drawing-progress");
  await obligation("MNC-3", () => eachToItsEnd({
    "a double press": async () => {
      const { page } = twice;
      await anAiImage(page);
      await id(page, "ai-picture-confirm").dblclick(SOON);
      await expect(drawing(page)).toBeVisible(SOON);
      expect([aiImagesOf(twice.email), hypiumOf(twice.email)]).toEqual([1, 2]);
    },
    "following an Overhype whose first read is slow and fails": async () => {
      const { page } = twice;
      const attempt = sql("SELECT p.id FROM image_prompt_attempts p JOIN users u ON u.id = p.user_id WHERE u.email = :'email' AND member_request_id IS NOT NULL;", { email: twice.email });
      // Its state as it was while drawing: the real one may have finished by now.
      const state = (await (await page.request.get(`/api/member-pictures/${attempt}`)).json()) as { picture: Record<string, unknown> };
      // The page that made it still asks after it every few seconds: gone before the slow read is set, so that it is the opened page's.
      await page.goto("about:blank");
      let reads = 0;
      await page.route(new RegExp(`/api/member-pictures/${attempt}$`), async (r) => {
        reads += 1;
        if (reads === 1) { await new Promise((ok) => setTimeout(ok, 2_500)); return r.fulfill({ status: 500, json: { error: "no" } }); }
        return r.fulfill({ json: { ...state, picture: { ...state.picture, status: "drawing", slug: null, aiImageId: null, imageUrl: null } } });
      });
      await page.goto(`${aiImagePage}?attempt=${attempt}`);
      const make = id(page, "ai-picture-confirm");
      const offered: string[] = [];
      const until = Date.now() + 15_000;
      while (Date.now() < until && !(await drawing(page).isVisible())) {
        if (await make.count() && await make.isVisible()) offered.push(await make.innerText().catch(() => ""));
        await page.waitForTimeout(100);
      }
      expect([...new Set(offered)], "no way to spend while it is being followed").toEqual([]);
      await expect(drawing(page), "it recovers by itself").toBeVisible();
      expect(aiImagesOf(twice.email)).toBe(1);
    },
    "an answer that was lost, tried again with nothing left": async () => {
      const { page } = lost;
      await anAiImage(page);
      const sent: Array<{ requestId?: string }> = [];
      await page.route(/\/member-pictures$/, async (r) => {
        if (r.request().method() !== "POST") return r.continue();
        sent.push(r.request().postDataJSON() as { requestId?: string });
        if (sent.length > 1) return r.continue();
        await r.fetch();
        return r.abort();
      });
      await id(page, "ai-picture-confirm").click(SOON);
      const again = page.getByRole("button", { name: "Try again", exact: true });
      await expect(again).toBeEnabled(SOON);
      expect(hypiumOf(lost.email), "it was taken, and that was the last").toBe(0);
      await page.reload();
      await again.click(SOON);
      await expect.poll(() => sent.length).toBe(2);
      expect(sent[1]).toEqual(sent[0]);
      await expect(again).toHaveCount(0, SOON);
      expect([aiImagesOf(lost.email), hypiumOf(lost.email)]).toEqual([1, 0]);
    },
    "the same Overhype sent twice": async () => {
      const { page } = sender;
      await aOverhype(page);
      let first = true;
      await page.route(/\/api\/overhypes$/, async (r) => {
        if (r.request().method() !== "POST" || !first) return r.continue();
        first = false;
        await r.fetch();
        return r.abort();
      });
      await makeOverhype(page).click();
      await expect(page.getByRole("alert").first()).toBeVisible(SOON);
      await makeOverhype(page).click();
      await page.waitForURL(/\/o\/[^/]+$/);
      expect(overhypesOf(sender.email)).toBe(1);
      giveHypium(sender.email, 1);
    },
  }));
});

// ── MNC-8 · a refused photo is its own tab's, and its own fact's ──────

/** A photo of this size, drawn in the page: its size says which photo it is once the server holds it. */
async function photoOf(page: Page, width: number, height: number): Promise<{ name: string; mimeType: string; buffer: Buffer }> {
  const data = await page.evaluate(([w, h]) => {
    const c = document.createElement("canvas");
    c.width = w; c.height = h;
    const ctx = c.getContext("2d")!;
    for (let k = 0; k < 40; k += 1) { ctx.fillStyle = `hsl(${Math.random() * 360} 80% 50%)`; ctx.fillRect(Math.random() * w, Math.random() * h, w / 4, h / 4); }
    return c.toDataURL("image/jpeg", 0.9).split(",")[1]!;
  }, [width, height] as const);
  return { name: `${width}x${height}.jpg`, mimeType: "image/jpeg", buffer: Buffer.from(data, "base64") };
}

test("two tabs' refused photos each stay their own tab's, and neither goes on to another fact without a reload", async ({ browser }) => {
  test.setTimeout(120_000);
  const person = await member(browser, "mprefusals");
  const one = person.page;
  const two = await person.tab();
  const again = (p: Page) => p.getByRole("button", { name: /try (it )?again|upload it now/i });
  await obligation("MNC-8", async () => {
    useUpUploads(person.email);
    // The first tab has the other fact loaded already, so that nothing is taken down between the two.
    const go = (to: string) => one.evaluate((address) => window.history.pushState({}, "", address), to);
    const uploads = one.getByRole("button", { name: "Upload new" });
    await one.goto(`/facts/${OTHER_FACT}/overhype`);
    await expect(uploads).toBeVisible();
    await one.evaluate(() => { (window as unknown as { same: boolean }).same = true; });
    await go(overhypePage);
    await expect(uploads).toBeVisible();
    await two.goto(overhypePage);
    for (const [p, w, h] of [[one, 700, 900], [two, 1100, 800]] as const) {
      await choosePhoto(p, await photoOf(p, w, h));
      await expect(id(p, "limit-offer-cta")).toBeVisible(SOON);
    }
    // Straight on to the other fact: nothing of this one's is offered there.
    await go(`/facts/${OTHER_FACT}/overhype`);
    await expect(uploads).toBeVisible();
    await uploads.click();
    await expect(one.locator('input[type="file"]').first()).toBeAttached();
    // A kept photo is read from the device once this is open, and would be offered a moment later.
    await one.waitForTimeout(800);
    await expect(again(one)).toHaveCount(0);
    await expect(id(one, "limit-offer-cta")).toHaveCount(0);
    expect(await one.evaluate(() => (window as unknown as { same?: boolean }).same), "it was not a reload").toBe(true);
    await one.goto(overhypePage);
    await two.reload();
    for (const p of [one, two]) { await p.getByRole("button", { name: "Upload new" }).click(); await expect(again(p)).toBeVisible(SOON); }
    // There is room again: each tab sends the photo it was refused.
    sql("DELETE FROM rate_limit_counters WHERE key_raw LIKE 'rl|upload-photo-daily|%uid:' || (SELECT id FROM users WHERE email = :'email') || '|%';", { email: person.email });
    const sizes = () => sql("SELECT string_agg(m.width || 'x' || m.height, ' ' ORDER BY m.created_at) FROM upload_image_metadata m JOIN users u ON u.id = m.user_id WHERE u.email = :'email';", { email: person.email });
    await again(one).click(SOON);
    await confirmPhoto(one);
    await expect.poll(sizes, SOON).toBe("700x900");
    await again(two).click(SOON);
    await confirmPhoto(two);
    await expect.poll(sizes, SOON).toBe("700x900 1100x800");
  });
});

// ── MNC-9 · the saved Overhype is the one in the preview ─────────────────

const GRID = 96;
/** A picture as GRID × GRID average colours. */
const seen = (page: Page, from: { canvas: string } | { url: string }): Promise<number[]> => page.evaluate(async ([f, grid]) => {
  let source: CanvasImageSource;
  if ("canvas" in f) source = document.querySelector<HTMLCanvasElement>(f.canvas)!;
  else { const img = new Image(); img.src = f.url; await img.decode(); source = img; }
  const c = document.createElement("canvas");
  c.width = grid; c.height = grid;
  const ctx = c.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, 0, 0, grid, grid);
  return [...ctx.getImageData(0, 0, grid, grid).data];
}, [from, GRID] as const);
const apart = (a: number[], b: number[]): number => a.reduce((sum, v, i) => sum + Math.abs(v - b[i]!), 0) / a.length;
/** The part of the picture where two differ most, in blocks of 6 by 6: a lost mark or line of the caption is one block's business, whatever the whole averages to. */
function worstPart(a: number[], b: number[]): { by: number; at: string } {
  let worst = { by: 0, at: "" };
  for (let y = 0; y < GRID; y += 6) for (let x = 0; x < GRID; x += 6) {
    let sum = 0;
    for (let j = y; j < y + 6; j += 1) for (let i = x; i < x + 6; i += 1) for (let q = 0; q < 3; q += 1) sum += Math.abs(a[4 * (j * GRID + i) + q]! - b[4 * (j * GRID + i) + q]!);
    const by = sum / 108;
    if (by > worst.by) worst = { by, at: `${x / 6}, ${y / 6} of ${GRID / 6}` };
  }
  return worst;
}

test("the saved meme has the caption, layout, crop and marks the preview showed", async ({ browser }) => {
  test.setTimeout(120_000);
  const { page } = await member(browser, "mpsaved");
  await page.goto(overhypePage);
  // A tall picture of coloured bands, so where it was cropped can be read back.
  const bands = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 900; c.height = 1800;
    const ctx = c.getContext("2d")!;
    ["#d22", "#2a2", "#22d", "#dd2", "#2dd", "#d2d"].forEach((colour, i) => { ctx.fillStyle = colour; ctx.fillRect(0, i * 300, 900, 300); });
    return c.toDataURL("image/jpeg", 0.95).split(",")[1]!;
  });
  await choosePhoto(page, { name: "bands.jpg", mimeType: "image/jpeg", buffer: Buffer.from(bands, "base64") });
  await expect(makeOverhype(page)).toBeEnabled(SOON);
  await id(page, "aspect-square").click();
  const canvas = 'canvas[aria-label="Overhype preview"]';
  const settled = async () => {
    let was = await seen(page, { canvas });
    await expect.poll(async () => { const now = await seen(page, { canvas }); const d = apart(was, now); was = now; return d; }, { intervals: [500], ...SOON }).toBeLessThan(0.01);
    return was;
  };
  const middle = await settled();
  const b = await boxOf(preview(page));
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2 + b.height * 0.3, { steps: 8 });
  await page.mouse.up();
  await obligation("MNC-9", async () => {
    const shown = await settled();
    const moved = apart(shown, middle);
    expect(moved, "the drag moved the picture").toBeGreaterThan(15);
    await makeOverhype(page).click();
    await page.waitForURL(/\/o\/[^/]+$/);
    const slug = new URL(page.url()).pathname.split("/").pop()!;
    const file = await seen(page, { url: `/api/overhypes/${slug}/image` });
    // Measured: the same picture comes back within 6 in its worst part, a lost watermark differs by 24 there, a changed name by 75.
    const worst = worstPart(file, shown);
    expect(worst.by, `no part of the file differs from the preview (its worst is at ${worst.at})`).toBeLessThan(14);
  });
});
