/**
 * Acceptance tests for a new member's free taste of Legendary
 * (docs/plans/PLAN_FREE_TASTE.md, Issue #2429). LOCKED once merged: each test
 * maps to one plan item in .agents/acceptance/free-taste.json. Both the looks
 * and the outfits a member may use are the server's answer throughout.
 */
import type { Browser, Page } from "@playwright/test";
import { boxOf } from "../helpers/box";
import { footOf, hiddenBy, inViewOnOpening, scrollTo } from "./buttonsInViewKit";
import { expect, obligation, test } from "./fixture";
import { closeShare, drawnOn, everyLookHasASample, finish, goLegendary, noTaste, outfitsIn, taste, tasted } from "./freeTasteKit";
import { NO_STYLE, look, lookIs, lookStep, looksLocked, looksOn, pickLook } from "./looksKit";
import { COMPUTER, DRAWN, PHONE, SOON, draw, id, imagesOf, inLibrary, onThePhotoBuilder, photoPage, saveIt, shareWindow, upload } from "./oneBuilderKit";
import { backAt, buy, goBack, hypiumOf, newBrowser, sql, takeOffer } from "./purchaseKit";
import {
  ask, choice, comeBack, DEFAULT, endLegendary, giveFreeHy, giveHypium, make, onAPhone, outfitsShown, plainRequest, row, step, unfold, wear, withAPetsPhoto, withAPhoto,
} from "./virtualOutfitsKit";

test.describe.configure({ mode: "parallel" });
test.beforeAll(() => { everyLookHasASample(); });
test.afterEach(async ({ browser }) => { await Promise.all(browser.contexts().map((c) => c.close())); });

const FREE = /free this time/i;
const TACO = "Giant Taco";
const offer = (page: Page) => page.getByRole("dialog").filter({ has: id(page, "unified-upgrade-cta") });
/** The offer is open and names what was pressed; close it again. */
async function offered(page: Page, label: string): Promise<void> {
  await expect(offer(page)).toContainText(label, { ...SOON, ignoreCase: true });
  await page.keyboard.press("Escape");
  await expect(offer(page)).toHaveCount(0);
}
const lookOfNewest = (email: string): string =>
  sql("SELECT coalesce(look_style_id, 'none') FROM user_ai_images i JOIN users u ON u.id = i.user_id WHERE u.email = :'email' ORDER BY i.id DESC LIMIT 1;", { email });
/** A new member on a phone, whose one Hy is the free one, with a photo ready. */
async function newMember(browser: Browser, label: string, hypium = 0) {
  const person = await onAPhone(browser, `taste-${label}`);
  giveFreeHy(person.email);
  if (hypium) giveHypium(person.email, hypium);
  await withAPhoto(person.page);
  return person;
}

// ── The form ─────────────────────────────────────────────────────────

test("while the free Hy is unspent every Legendary look and the outfits button say Free this time, and not once it is spent", async ({ browser }) => {
  test.setTimeout(180_000);
  const { page, email } = await newMember(browser, "badges", 1);
  const { page: legend, email: legendEmail } = await onAPhone(browser, "taste-legend", { legendary: true });
  giveFreeHy(legendEmail);
  await withAPhoto(legend);
  await obligation("PI-1", async () => {
    const looks = lookStep(page).getByRole("radio");
    await expect(looks.first()).toBeVisible(SOON);
    const all = await looks.all();
    expect(all.length, "looks to choose from").toBeGreaterThan(5);
    for (const l of all.slice(1)) {
      await l.scrollIntoViewIfNeeded();
      await expect(l.getByText(FREE), `the badge on ${await l.textContent()}`).toBeVisible();
    }
    await expect(all[0]!, "the photo look is always free of it").not.toContainText(FREE);
    await expect(row(page).getByText(FREE)).toBeVisible();
    // Nothing there reads as locked.
    await looksLocked(page, 0);
    await expect(row(page)).not.toContainText(/legendary/i);
    for (const s of [lookStep(legend), step(legend)]) { await expect(s).toBeVisible(); await expect(s).not.toContainText(FREE); }

    await make(page, email);
    expect(hypiumOf(email), "the free one is spent, the other is left").toBe(1);
    await withAPhoto(page);
    await looksLocked(page, all.length - 1);
    await expect(row(page)).toContainText(/legendary outfits/i);
    for (const s of [lookStep(page), step(page)]) await expect(s).not.toContainText(FREE);
  });
});

for (const screen of ["phone", "computer"] as const) {
  test(`the looks are pictures to choose from on a ${screen}, by touch and by keyboard, and the one chosen is what is drawn`, async ({ browser }) => {
    test.setTimeout(180_000);
    const { page, email } = await onAPhone(browser, `taste-looks-${screen}`, { legendary: true, hypium: 1 });
    if (screen === "computer") await page.setViewportSize(COMPUTER);
    // One look has no sample yet.
    await page.route(/\/api\/look-styles$/, async (r) => {
      const all = (await (await r.fetch()).json()) as Array<{ id: string; previewImagePath: string | null }>;
      await r.fulfill({ json: all.map((l) => (l.id === "caricature" ? { ...l, previewImagePath: null } : l)) });
    });
    await withAPhoto(page);
    await obligation("PI-2", async () => {
      const looks = lookStep(page).getByRole("radio");
      await expect(looks.first()).toContainText(NO_STYLE, SOON);
      await expect(looks.first()).toBeChecked();
      for (const label of [NO_STYLE, "Anime", "3D Cartoon", "Retro Photo"]) await drawnOn(look(page, label).locator("img"), label);
      await expect(look(page, "Caricature"), "offered by name").toBeVisible();
      const { width } = page.viewportSize()!;
      expect((await boxOf(look(page, "Anime"))).width, "small pictures, several in view").toBeLessThan(width / 2);

      await look(page, "Anime").click();
      await lookIs(page, "Anime");
      await look(page, "Caricature").click();
      await lookIs(page, "Caricature");
      // By keyboard: to the start of the row, one along, and pressed.
      await look(page, "Caricature").focus();
      await page.keyboard.press("Home");
      await expect(looks.first()).toBeFocused();
      await page.keyboard.press("ArrowRight");
      await expect(looks.nth(1)).toBeFocused();
      const name = (await looksOn(page))[1]!.words;
      await page.keyboard.press("Enter");
      await lookIs(page, name);

      await pickLook(page, "Anime");
      await make(page, email);
      expect(lookOfNewest(email), "drawn in the look chosen").toBe("anime");
    });
  });
}

test("a locked look is marked, and pressing it opens the offer naming it and changes nothing", async ({ browser }) => {
  const { page, email } = await onAPhone(browser, "taste-locked", { hypium: 1 });
  await withAPhoto(page);
  await obligation("PI-3", async () => {
    const looks = lookStep(page).getByRole("radio");
    await expect(looks.first()).toBeVisible(SOON);
    await looksLocked(page, (await looks.count()) - 1);
    // Moving through them by keyboard opens nothing.
    await looks.first().focus();
    for (let i = 0; i < 4; i += 1) await page.keyboard.press("ArrowRight");
    await expect(looks.nth(4)).toBeFocused();
    await expect(offer(page)).toHaveCount(0);
    await lookIs(page, NO_STYLE);
    await look(page, "Anime").click();
    await offered(page, "Anime");
    await lookIs(page, NO_STYLE);
    expect(hypiumOf(email), "no Hy is spent").toBe(1);
  });
});

// ── The finished Overhype ────────────────────────────────────────────

test("an Overhype made with the free Hy shows its maker the looks and outfits they have not used, whenever they open it", async ({ browser }) => {
  test.setTimeout(240_000);
  const { page, email } = await newMember(browser, "row");
  await pickLook(page, "Anime");
  await wear(page, TACO);
  const address = await finish(page, email);
  await closeShare(page);
  await obligation("PI-4", async () => {
    await expect(taste(page)).toBeVisible(SOON);
    await expect(goLegendary(page)).toBeVisible();
    await expect(taste(page).getByRole("button", { name: "Caricature" })).toBeAttached();
    await expect(taste(page).getByRole("button", { name: "Anime" }), "the look they used").toHaveCount(0);
    await expect(taste(page).getByRole("button", { name: TACO }), "the outfit they wore").toHaveCount(0);
    const outfits = await outfitsIn(page);
    expect(outfits.length, "outfits too").toBeGreaterThan(2);
    expect(outfits.filter((o) => o.fits !== "person" || o.label === TACO), "each one a person's, and not the one worn").toEqual([]);
    await drawnOn(tasted(page).first().locator("img"), "the first in the row");
    // Under Share, and still there after a look round the page.
    const share = await boxOf(id(page, "overhype-share")), it = await boxOf(taste(page));
    expect(it.y, "under Share").toBeGreaterThanOrEqual(share.y + share.height - 1);
    await scrollTo(page, 1);
    await expect.poll(() => hiddenBy(page, goLegendary(page)), "on screen however far the page is scrolled").toBe("");

    // Later, from the Library.
    await (await inLibrary(page, address)).locator(`a[href="${address}"]`).first().click();
    await expect(taste(page)).toBeVisible(SOON);
    await expect(goLegendary(page)).toBeVisible();
  });
});

test("the row for a pet's Overhype shows pets' outfits", async ({ browser }) => {
  test.setTimeout(240_000);
  const { page, email } = await onAPhone(browser, "taste-pet");
  giveFreeHy(email);
  await withAPetsPhoto(page, email);
  await finish(page, email);
  await closeShare(page);
  await obligation("PI-4", async () => {
    await expect(taste(page)).toBeVisible(SOON);
    const outfits = await outfitsIn(page);
    expect(outfits.length).toBeGreaterThan(0);
    expect(outfits.filter((o) => o.fits !== "pet"), "every one is a pet's").toEqual([]);
  });
});

test("pressing one opens the offer naming it, and going Legendary leads back to that Overhype without the row", async ({ browser }) => {
  test.setTimeout(240_000);
  const { page, email } = await newMember(browser, "goes");
  const address = await finish(page, email);
  await closeShare(page);
  await obligation("PI-5", async () => {
    await taste(page).getByRole("button", { name: "Anime" }).click(SOON);
    await offered(page, "Anime");
    await goLegendary(page).click();
    await takeOffer(page);
    await goBack(page);
    await expect(taste(page), "having bought nothing").toBeVisible(SOON);
    const outfit = taste(page).getByRole("button").filter({ has: page.locator('img[src*="/outfits/"]') }).first();
    const name = (await outfit.innerText()).trim();
    await outfit.click();
    await expect(offer(page)).toContainText(name, { ...SOON, ignoreCase: true });
    await takeOffer(page);
    await buy(page, "monthly");
    await backAt(page, address, "monthly");
    await expect(id(page, "overhype-image")).toBeVisible(SOON);
    await expect(taste(page)).toHaveCount(0, SOON);
    await expect(id(page, "overhype-share")).toBeVisible();
  });
});

test("nobody else sees the row, nor the maker of an Overhype made with other Hy or on their own photo", async ({ browser }) => {
  test.setTimeout(300_000);
  const maker = await newMember(browser, "own");
  const address = await finish(maker.page, maker.email);
  await closeShare(maker.page);
  const other = await onAPhone(browser, "taste-other", { hypium: 1 });
  const visitor = (await newBrowser(browser)).page;
  await visitor.setViewportSize(PHONE);
  await obligation("PI-6", async () => {
    // Its maker sees it, so the rest is about who is looking and what paid.
    await expect(taste(maker.page)).toBeVisible(SOON);
    await noTaste(visitor, address, "a visitor");
    await noTaste(other.page, address, "another member");

    // Hy they bought, then Hy they were given, then none at all.
    await withAPhoto(other.page);
    await finish(other.page, other.email);
    await noTaste(other.page, new URL(other.page.url()).pathname, "who paid with a bought Hy");
    sql("INSERT INTO credit_ledger (user_id, kind, credits, ref, note, actor_label) SELECT id, 'admin_grant', 1, 'acceptance:' || gen_random_uuid(), 'acceptance', 'acceptance' FROM users WHERE email = :'email';", { email: other.email });
    await withAPhoto(other.page);
    await finish(other.page, other.email);
    await noTaste(other.page, new URL(other.page.url()).pathname, "who paid with a given Hy");
    await maker.page.goto(photoPage());
    await onThePhotoBuilder(maker.page);
    await upload(maker.page);
    await noTaste(maker.page, await saveIt(maker.page), "the maker of an Overhype on their own photo");

    // Its maker, once Legendary.
    sql("UPDATE users SET membership_tier = 'legendary', legendary_since = now() WHERE email = :'email';", { email: maker.email });
    await noTaste(maker.page, address, "a Legendary maker");
  });
});

// ── Unchanged ────────────────────────────────────────────────────────

test("two styled pictures asked for at once cannot both ride one free Hy", async ({ browser }) => {
  const { page, email } = await newMember(browser, "race", 1);
  const body = { ...plainRequest(email), lookStyleId: "anime" };
  await obligation("MNC-1", async () => {
    await expect(id(page, "ai-picture-cost")).toContainText(/free/i);
    const answers = await Promise.all([ask(page, body), ask(page, { ...body, lookStyleId: "caricature" })]);
    expect(answers.map((a) => a.ok()).sort(), "one is made").toEqual([false, true]);
    expect(answers.find((a) => !a.ok())!.status(), "the other needs Legendary").toBe(403);
    expect(hypiumOf(email), "the bought Hy is still theirs").toBe(1);
    await comeBack(page);
    await expect(id(page, "ai-picture-cost")).toContainText("1 Hy", SOON);
  });
});

test("with the row there Share is still the one orange button, whole and on screen, over a whole picture", async ({ browser }) => {
  test.setTimeout(240_000);
  const { page, email } = await newMember(browser, "share");
  const address = await finish(page, email);
  await expect(shareWindow(page), "the share window opens after the save").toBeVisible(SOON);
  await expect(offer(page), "and it alone").toHaveCount(0);
  await closeShare(page);
  await obligation("MNC-2", async () => {
    const share = id(page, "overhype-share");
    for (const [name, size] of Object.entries({ phone: { width: 390, height: 664 }, "small phone": { width: 320, height: 568 }, "phone held sideways": { width: 844, height: 390 }, computer: COMPUTER })) {
      await page.setViewportSize(size);
      await page.goto(address);
      await expect(taste(page), `the row on a ${name}`).toBeVisible(SOON);
      await inViewOnOpening(page, share, `Share on a ${name}`);
      await expect.poll(() => hiddenBy(page, goLegendary(page)), { message: `Go Legendary on a ${name} is on screen` }).toBe("");
      // Measured once it has loaded: until then it has no height, and nothing under it is in its place.
      if (name !== "computer") await expect.poll(async () => (await boxOf(id(page, "overhype-image"))).height, { message: `and still a picture on a ${name}`, ...SOON }).toBeGreaterThan(size.height * 0.15);
      const [s, t, p] = await Promise.all([boxOf(share), boxOf(taste(page)), boxOf(id(page, "overhype-image"))]);
      expect(t.y, `the row is under Share on a ${name}`).toBeGreaterThanOrEqual(s.y + s.height - 1);
      // No other button is painted orange, a switch showing its setting apart: the page has one thing to press first.
      const paint = await share.evaluate((e) => getComputedStyle(e).backgroundColor);
      expect(await page.locator("main button:not([aria-pressed])").evaluateAll((all, c) => all.filter((e) => e.checkVisibility() && getComputedStyle(e).backgroundColor === c).length, paint), `one orange button on a ${name}`).toBe(1);
      if (name !== "computer") {
        expect(await footOf(page) - (t.y + t.height), `the row sits on the tab bar on a ${name}`).toBeLessThan(28);
        expect(p.y + p.height, `the whole picture is above Share on a ${name}`).toBeLessThanOrEqual(s.y + 1);
      }
      await expect(offer(page)).toHaveCount(0);
      await expect(shareWindow(page), "it opened once").toHaveCount(0);
      await scrollTo(page, 1);
      if (name !== "computer") await expect.poll(() => hiddenBy(page, share), { message: `Share on a scrolled ${name}` }).toBe("");
    }
    await page.setViewportSize(PHONE);
    await page.goto(address);
    await share.click();
    await expect(shareWindow(page)).toBeVisible(SOON);
  });
});

test("outfits open folded behind a button of their own for a member without Legendary, the free Hy unspent or not", async ({ browser }) => {
  const { page } = await newMember(browser, "folded");
  const { page: after } = await onAPhone(browser, "taste-folded-after", { hypium: 1 });
  await withAPhoto(after);
  await obligation("MNC-3", async () => {
    for (const p of [page, after]) {
      await expect(row(p)).toHaveAttribute("aria-expanded", "false", SOON);
      await expect(row(p)).toContainText(/outfits/i);
      await expect(choice(p, DEFAULT), "the default is a choice of its own").toBeChecked();
      await expect(outfitsShown(p)).toHaveCount(0);
      await unfold(p);
      await expect.poll(() => outfitsShown(p).count(), SOON).toBeGreaterThanOrEqual(44);
    }
  });
});

test("a chosen look survives leaving, one locked since stays shown and holds Make it, and its example still opens", async ({ browser }) => {
  test.setTimeout(120_000);
  const { page, email } = await onAPhone(browser, "taste-kept", { legendary: true, hypium: 1 });
  await withAPhoto(page);
  await obligation("MNC-4", async () => {
    await pickLook(page, "Anime");
    await comeBack(page);
    await lookIs(page, "Anime");
    const sample = id(page, "ai-picture-style-sample");
    await drawnOn(sample.locator("img"), "the example");
    await expect(sample.getByTestId("ai-picture-example-mark")).toBeVisible();
    await sample.click();
    const bigger = page.getByRole("dialog");
    await expect(bigger.getByTestId("ai-picture-example-mark")).toBeVisible();
    expect(await bigger.locator("img").evaluate((i: HTMLImageElement) => i.naturalHeight), "enlarged, it is the full sample").toBe(1376);
    await page.keyboard.press("Escape");

    endLegendary(email);
    await comeBack(page);
    await lookIs(page, "Anime");
    await expect(id(page, "ai-picture-style-locked")).toContainText(/anime comes with legendary/i, SOON);
    await expect(draw(page)).toBeDisabled();
    await pickLook(page, NO_STYLE);
    await expect(draw(page)).toBeEnabled(DRAWN);
    expect(imagesOf(email), "nothing was made").toHaveLength(0);
  });
});
