/**
 * Acceptance tests for virtual outfits as a Legendary perk
 * (docs/plans/PLAN_VIRTUAL_OUTFITS_LIVE.md, Issue #2281). LOCKED once merged:
 * each test maps to one plan item in .agents/acceptance/virtual-outfits-live.json.
 */
import { type Page } from "@playwright/test";
import { boxOf } from "../helpers/box";
import { expect, obligation, test } from "./fixture";
import { COMPUTER, DRAWN, SOON, draw, drawPage, id, imagesOf, onScreen, upload } from "./oneBuilderKit";
import { backAt, buy, cardForm, choose, hypiumOf, offerSomeoneElse, aiImagesOf, payAtTheBank, returnUrlOf, sql, takeOffer } from "./purchaseKit";
import {
  DEFAULT, ask, choice, comeBack, deliveredOf, dressed, endLegendary, factWithScene, giveFreeHy, giveHypium, make, onAPhone, onThePublishedSite, outfitsShown, plainRequest, row, sentFor, step,
  unfold, wear, withAPetsPhoto, withAPhoto,
} from "./virtualOutfitsKit";

// Every test has members of its own, so they may run side by side.
test.describe.configure({ mode: "parallel" });
// Each person's browser goes with its test. Left open, its pages keep asking and drawing beside every test after it.
test.afterEach(async ({ browser }) => { await Promise.all(browser.contexts().map((c) => c.close())); });

const TACO = "Giant Taco";
/** The last outfit of the last type for a person: far down the page, and off its row's first screen on a phone. */
const LAST = "Balloon Animal";
const offer = (page: Page) => page.getByRole("dialog").filter({ has: id(page, "unified-upgrade-cta") });
/** The offer is open and names the outfit; close it again. */
async function offered(page: Page, label: string): Promise<void> {
  await expect(offer(page)).toContainText(label, { ...SOON, ignoreCase: true });
  await page.keyboard.press("Escape");
  await expect(offer(page)).toHaveCount(0);
}
/** Work a default would never leave: Square, and no look or outfit. */
async function someWork(page: Page): Promise<void> {
  await id(page, "aspect-square").click();
}
async function thatWork(page: Page): Promise<void> {
  await expect(id(page, "aspect-square")).toHaveAttribute("aria-checked", "true", SOON);
  await expect(id(page, "ai-picture-style")).toHaveValue("");
  await expect(draw(page), "the photo came back too").toBeEnabled(SOON);
}

// ── On the published site ────────────────────────────────────────────

test("an eligible member is offered outfits in the builder, on the published site as here", async ({ browser }) => {
  const { page } = await onAPhone(browser, "published", { legendary: true, hypium: 1 });
  await withAPhoto(page);
  await wear(page, TACO);
  await obligation("PI-1", async () => {
    const answer = onThePublishedSite();
    expect(answer.offered).toBeGreaterThanOrEqual(53);
    expect(answer).toMatchObject({ admitted: true, legendary: true, standard: false });
  });
});

// ── Folded, and unfolded ─────────────────────────────────────────────

for (const screen of ["phone", "computer"] as const) {
  test(`the step opens as one short row on a ${screen}, unfolds by type, and folds away on what was picked`, async ({ browser }) => {
    const { page } = await onAPhone(browser, `fold-${screen}`, { legendary: true, hypium: 1 });
    if (screen === "computer") await page.setViewportSize(COMPUTER);
    await withAPhoto(page);
    await expect(step(page)).toBeVisible(SOON);
    await obligation("PI-2", async () => {
      await expect(row(page)).toHaveAttribute("aria-expanded", "false", SOON);
      await expect(row(page)).toContainText(DEFAULT);
      await expect(outfitsShown(page)).toHaveCount(0);
      expect((await boxOf(step(page))).height, "folded, it takes little room").toBeLessThan(200);

      await row(page).click();
      await expect(row(page)).toHaveAttribute("aria-expanded", "true");
      await expect.poll(() => outfitsShown(page).count(), SOON).toBeGreaterThanOrEqual(44);
      for (const type of ["Myth and Legend", "Daredevils", "Champions", "Stage Stars", "Explorers", "Rulers and Rogues", "On the Job", "Gloriously Silly"]) {
        await expect(step(page).getByText(type, { exact: true })).toBeVisible();
      }
      // Picking one folds it away on what was picked, with the row on screen however far down the outfit was.
      for (const [label, picture] of [[LAST, "balloon-animal"], [TACO, "giant-taco"]] as const) {
        await unfold(page);
        await choice(page, label).click();
        await expect(row(page)).toHaveAttribute("aria-expanded", "false");
        await expect(outfitsShown(page)).toHaveCount(0);
        await expect(row(page)).toContainText(label);
        await expect(row(page).locator(`img[src*="${picture}"]`)).toBeVisible();
        await onScreen(row(page), "the row, after a pick");
      }
      // The row folds it too, and changes nothing.
      await row(page).click();
      await expect(choice(page, TACO)).toBeChecked();
      await row(page).click();
      await expect(outfitsShown(page)).toHaveCount(0);
      await expect(row(page)).toContainText(TACO);

      // By keyboard: the arrows only look, and pressing one picks it and comes back to the row.
      await row(page).focus();
      await page.keyboard.press("Enter");
      await choice(page, TACO).focus();
      await page.keyboard.press("Home");
      await expect(choice(page, DEFAULT)).toBeFocused();
      await expect(row(page)).toHaveAttribute("aria-expanded", "true");
      await expect(choice(page, TACO)).toBeChecked();
      await page.keyboard.press("Enter");
      await expect(outfitsShown(page)).toHaveCount(0);
      await expect(row(page)).toContainText(DEFAULT);
      await expect(row(page)).toBeFocused();

      // Every ordinary visit starts folded, however it was left.
      await row(page).click();
      await page.reload();
      await expect(row(page)).toHaveAttribute("aria-expanded", "false", SOON);
    });
  });
}

// ── Legendary ────────────────────────────────────────────────────────

test("a Legendary member makes a picture in an outfit, of themselves and of a friend, for the ordinary 1 Hy", async ({ browser }) => {
  test.setTimeout(240_000);
  offerSomeoneElse();
  const { page, email } = await onAPhone(browser, "wears", { legendary: true, hypium: 3 });
  await obligation("PI-3", async () => {
    await withAPhoto(page);
    await wear(page, TACO);
    await expect(id(page, "ai-picture-cost")).toContainText("1 Hy");
    dressed(await make(page, email), TACO, "of themselves");
    expect(hypiumOf(email)).toBe(2);
    await page.goto(drawPage());
    await id(page, "ai-picture-who-someone").click();
    await id(page, "ai-picture-someone-name").fill("Sam");
    await id(page, "ai-picture-someone-pronouns").selectOption("she/her");
    await upload(page, "friend.jpg");
    await expect(id(page, "ai-picture-friend-preview")).toBeVisible(SOON);
    await wear(page, LAST);
    await id(page, "ai-picture-consent-box").check(SOON);
    dressed(await make(page, email), LAST, "of a friend");
    expect(hypiumOf(email)).toBe(1);
  });
});

test("a pet is offered the pet outfits and wears one, and all fifty-three designs are there with their pictures", async ({ browser }) => {
  test.setTimeout(180_000);
  const { page, email } = await onAPhone(browser, "pet", { legendary: true, hypium: 1 });
  await obligation("PI-3", async () => {
    await withAPetsPhoto(page, email);
    await unfold(page);
    await expect.poll(() => outfitsShown(page).count(), SOON).toBeGreaterThanOrEqual(9);
    await expect(choice(page, TACO)).toHaveCount(0);
    await wear(page, "Hot Dog");
    const sent = await make(page, email);
    dressed(sent, "Hot Dog", "of a pet");
    expect(sent.prompt).toMatch(/fit the animal's own body/);

    const { outfits } = (await (await page.request.get(`/api${drawPage().replace("/ai-image", "/picture-options")}`)).json()) as { outfits: Array<{ fits: string; group: string; imagePath: string }> };
    expect(outfits.filter((o) => o.fits === "person").length).toBeGreaterThanOrEqual(44);
    expect(outfits.filter((o) => o.fits === "pet").length).toBeGreaterThanOrEqual(9);
    expect(new Set(outfits.map((o) => o.group)).size).toBeGreaterThanOrEqual(10);
    for (const o of outfits) expect((await page.request.get(o.imagePath)).headers()["content-type"], o.imagePath).toMatch(/^image\//);
  });
});

// ── A standard member ────────────────────────────────────────────────

test("a standard member can look at every outfit, and pressing one opens the offer that names it and changes nothing", async ({ browser }) => {
  const { page, email } = await onAPhone(browser, "standard", { hypium: 1 });
  await withAPhoto(page);
  await obligation("PI-4", async () => {
    // Not Legendary (David, 2026-12-25): the default is a choice of its own, and a separate button opens the outfits.
    await expect(row(page)).toContainText(/legendary outfits/i, SOON);
    await expect(row(page)).not.toContainText(DEFAULT);
    await expect(row(page)).toHaveAttribute("aria-expanded", "false");
    await expect(choice(page, DEFAULT)).toBeVisible();
    await expect(choice(page, DEFAULT)).toBeChecked();
    await row(page).click();
    await expect(step(page)).toContainText(/outfits come with legendary/i);
    await expect.poll(() => outfitsShown(page).count(), SOON).toBeGreaterThanOrEqual(44);

    // Moving through them by keyboard is looking; pressing is choosing.
    await outfitsShown(page).first().focus();
    for (const key of ["ArrowRight", "ArrowDown", "Tab", "ArrowRight", "ArrowLeft", "Tab"]) await page.keyboard.press(key);
    await page.waitForTimeout(500);
    await expect(offer(page)).toHaveCount(0);
    await choice(page, "Ringmaster").focus();
    await page.keyboard.press("Enter");
    await offered(page, "Ringmaster");
    await choice(page, TACO).click();
    await offered(page, TACO);

    await expect(choice(page, DEFAULT)).toBeChecked();
    await row(page).click();
    await expect(outfitsShown(page)).toHaveCount(0);
    await expect(choice(page, DEFAULT)).toBeChecked();
    await expect(draw(page), "a picture without one can still be made").toBeEnabled();
    expect(hypiumOf(email)).toBe(1);
    expect(aiImagesOf(email)).toBe(0);
  });
});

test("going Legendary from an outfit comes back to that outfit, open to them, with the work as it was", async ({ browser }) => {
  const { page, email } = await onAPhone(browser, "upgrade", { hypium: 1 });
  await withAPhoto(page);
  await someWork(page);
  await obligation("PI-5", async () => {
    await unfold(page);
    await choice(page, LAST).click();
    await expect(offer(page)).toContainText(LAST, { ...SOON, ignoreCase: true });
    // On a small phone every part of the offer can be reached.
    await page.setViewportSize({ width: 360, height: 560 });
    await onScreenAfterScrolling(page);
    await takeOffer(page);
    await buy(page, "monthly");
    await backAt(page, drawPage(), "monthly");
    await expect(row(page)).toHaveAttribute("aria-expanded", "true", SOON);
    await expect(choice(page, LAST)).toBeInViewport({ ratio: 0.9, ...SOON });
    await expect(choice(page, LAST)).not.toBeChecked();
    await expect(choice(page, DEFAULT)).toBeChecked();
    await thatWork(page);
    expect(aiImagesOf(email), "nothing was made for them").toBe(0);
    await choice(page, LAST).click();
    await unfold(page);
    await expect(choice(page, LAST)).toBeChecked();
    // That was one return: the next visit starts folded.
    await page.reload();
    await expect(row(page)).toHaveAttribute("aria-expanded", "false", SOON);
  });
});
async function onScreenAfterScrolling(page: Page): Promise<void> {
  const go = id(page, "unified-upgrade-cta");
  await go.scrollIntoViewIfNeeded();
  await onScreen(go, "Go Legendary, on a small phone");
}

test("a bank that finishes the payment in another tab leads back to the same outfit there", async ({ browser }) => {
  const person = await onAPhone(browser, "bank", { hypium: 1 });
  const { page } = person;
  await withAPhoto(page);
  await someWork(page);
  await obligation("PI-5", async () => {
    await unfold(page);
    await choice(page, LAST).click();
    await takeOffer(page);
    await choose(page, "monthly");
    await cardForm(page);
    await payAtTheBank(person.session);
    const url = await returnUrlOf(person.session);
    const other = await person.tab();
    await other.goto(url.pathname + url.search);
    await backAt(other, drawPage(), "monthly");
    await expect(row(other)).toHaveAttribute("aria-expanded", "true", SOON);
    await expect(choice(other, LAST)).toBeInViewport({ ratio: 0.9, ...SOON });
    await expect(choice(other, DEFAULT)).toBeChecked();
    await thatWork(other);
  });
});

test("the step's own Go Legendary comes back to the unfolded step", async ({ browser }) => {
  const { page } = await onAPhone(browser, "own-button", { hypium: 1 });
  await withAPhoto(page);
  await obligation("PI-5", async () => {
    await unfold(page);
    await step(page).getByRole("button", { name: /go legendary/i }).click();
    await takeOffer(page);
    await buy(page, "monthly");
    await backAt(page, drawPage(), "monthly");
    await expect(row(page)).toHaveAttribute("aria-expanded", "true", SOON);
    await expect(step(page)).toBeInViewport(SOON);
    await expect(choice(page, DEFAULT)).toBeChecked();
  });
});

// ── The free picture ─────────────────────────────────────────────────

test("a member's one free picture may wear any outfit, the step says so, and the next one may not", async ({ browser }) => {
  test.setTimeout(180_000);
  const { page, email } = await onAPhone(browser, "free");
  giveFreeHy(email);
  giveHypium(email, 1);
  await withAPhoto(page);
  await obligation("PI-6", async () => {
    // Not Legendary either, so the outfits have their own button here too, and what is worn shows on it.
    await expect(row(page)).toContainText(/legendary outfits/i, SOON);
    await expect(row(page)).not.toContainText(DEFAULT);
    await unfold(page);
    await expect(step(page)).toContainText(/your free ai image can wear any outfit/i);
    await wear(page, TACO);
    await expect(choice(page, DEFAULT)).not.toBeChecked();
    await choice(page, DEFAULT).click();
    await expect(choice(page, DEFAULT)).toBeChecked();
    await expect(row(page)).not.toContainText(TACO);
    await unfold(page);
    await choice(page, TACO).click();
    await unfold(page);
    await expect(choice(page, TACO)).toBeChecked();
    await expect(offer(page)).toHaveCount(0);
    await expect(id(page, "ai-picture-cost")).toContainText(/free/i);
    dressed(await make(page, email), TACO, "the free picture");
    expect(hypiumOf(email)).toBe(1);

    await withAPhoto(page);
    await unfold(page);
    await expect(step(page)).not.toContainText(/your free ai image can wear any outfit/i);
    await choice(page, TACO).click();
    await offered(page, TACO);
    await expect(choice(page, DEFAULT)).toBeChecked();
  });
});

// ── Locked since it was chosen ───────────────────────────────────────

test("an outfit locked since it was chosen stays shown as Legendary's, and nothing is made until they choose", async ({ browser }) => {
  test.setTimeout(180_000);
  const { page, email } = await onAPhone(browser, "lapsed", { legendary: true, hypium: 2 });
  await withAPhoto(page);
  await wear(page, TACO);
  await expect(draw(page)).toBeEnabled(SOON);
  endLegendary(email);
  await comeBack(page);
  await obligation("PI-7", async () => {
    await expect(row(page)).toContainText(TACO, SOON);
    await expect(row(page)).toContainText(/legendary/i);
    await expect(draw(page)).toBeDisabled();
    await expect(id(page, "ai-picture-blocker")).toContainText(/legendary/i);
    await row(page).click();
    await expect(step(page)).toContainText(TACO);
    // The way out that costs nothing.
    await choice(page, DEFAULT).click();
    await expect(draw(page)).toBeEnabled();
    const sent = await make(page, email);
    expect(sent.pictures, "drawn as they chose, without it").toHaveLength(1);
  });
});

test("an outfit locked since it was chosen is open again, and still chosen, once they are Legendary", async ({ browser }) => {
  const { page, email } = await onAPhone(browser, "again", { legendary: true, hypium: 1 });
  await withAPhoto(page);
  await wear(page, TACO);
  await expect(draw(page)).toBeEnabled(SOON);
  endLegendary(email);
  await comeBack(page);
  await obligation("PI-7", async () => {
    await expect(draw(page)).toBeDisabled(SOON);
    await expect(id(page, "ai-picture-blocker")).toContainText(/legendary/i, SOON);
    await unfold(page);
    await step(page).getByRole("button", { name: /go legendary/i }).click();
    await takeOffer(page);
    await buy(page, "monthly");
    await backAt(page, drawPage(), "monthly");
    await expect(row(page)).toContainText(TACO, SOON);
    await expect(draw(page)).toBeEnabled(SOON);
  });
});

// ── The server decides ───────────────────────────────────────────────

test("the server refuses an outfit the member may not wear, with nothing spent and nothing started", async ({ browser }) => {
  const { page, email } = await onAPhone(browser, "refused", { legendary: true, hypium: 1 });
  await withAPhoto(page);
  await wear(page, TACO);
  // The page still shows what was true when it loaded.
  endLegendary(email);
  await obligation("PI-8", async () => {
    await draw(page).click();
    await offered(page, TACO);
    const sent = await ask(page, { ...plainRequest(email), outfitId: "giant-taco" });
    expect(sent.status()).toBe(403);
    expect(hypiumOf(email)).toBe(1);
    expect(aiImagesOf(email)).toBe(0);
    expect(sentFor(email)).toEqual([]);
  });
});

test("two requests at once cannot both ride one free Hy", async ({ browser }) => {
  const { page, email } = await onAPhone(browser, "race");
  // One free Hy and one ordinary one, so running out of Hy is not what refuses the second.
  giveFreeHy(email);
  giveHypium(email, 1);
  await withAPhoto(page);
  const body = { ...plainRequest(email), outfitId: "giant-taco" };
  await obligation("PI-8", async () => {
    const answers = await Promise.all([ask(page, body), ask(page, { ...body, outfitId: "ringmaster" })]);
    expect(answers.map((a) => a.ok()).sort(), "one is made").toEqual([false, true]);
    expect(answers.find((a) => !a.ok())!.status(), "the other needs Legendary").toBe(403);
    expect(aiImagesOf(email)).toBe(1);
    expect(hypiumOf(email), "the ordinary Hy is still theirs").toBe(1);
  });
});

// ── Said wherever Legendary is described ─────────────────────────────

test("outfits are named wherever the site lists what Legendary includes, and Help says how to use them", async ({ browser }) => {
  const { page } = await onAPhone(browser, "said", { hypium: 1 });
  const visitor = await browser.newContext();
  await obligation("PI-9", async () => {
    await page.goto("/pricing");
    await expect(id(page, "pricing-page").getByRole("listitem").filter({ hasText: /outfits/i }).first()).toBeVisible(SOON);
    await page.goto(drawPage());
    await id(page, "watermark-upgrade").click();
    await expect(offer(page)).toContainText(/outfits/i, SOON);
    await page.goto("/profile#membership");
    await expect(page.locator("#membership")).toContainText(/outfit/i, SOON);
    const reader = await visitor.newPage();
    await reader.goto("/help/hypium-and-membership");
    await expect(reader.locator("main").getByRole("listitem").filter({ hasText: /outfits/i }).first()).toBeVisible(SOON);
    await reader.goto("/help/ai-images");
    await expect(reader.locator("main")).toContainText(/pick an outfit/i, SOON);
    await expect(reader.locator("main")).toContainText(DEFAULT);
  });
});

// ── The longest scenes ───────────────────────────────────────────────

/** Each part of a prompt, by its heading. */
const parts = (prompt: string) => new Map(prompt.split(/\n\n(?=[A-Z &]+: )/).map((p) => [p.slice(0, p.indexOf(":")), p] as const));
/** A first name as long as a prompt takes one. */
const LONG_NAME = "Bartholomewmaximilia";
/** As a fact stores it: within the longest a scene may be written, and near the ceiling once every {NAME} is the star's. */
const LONG_SCENE = `One person guides the moon into a parking space while a crowd chants ${"{NAME} ".repeat(408)}and the last lamp in the street goes out.`;

test("a scene near the longest there is can wear an outfit, with the whole scene and every rule still in its picture", async ({ browser }) => {
  test.setTimeout(240_000);
  const scene = LONG_SCENE.replaceAll("{NAME}", LONG_NAME);
  const fact = factWithScene(LONG_SCENE);
  const { page, email } = await onAPhone(browser, "long", { legendary: true, hypium: 2, name: `${LONG_NAME} Tester` });
  await withAPhoto(page, fact);
  const plain = await make(page, email);
  expect(plain.prompt).toContain(scene);
  expect(plain.prompt.length, "near the ceiling, or this would prove nothing").toBeGreaterThan(9_700);
  await withAPhoto(page, fact);
  await wear(page, TACO);
  await expect(draw(page)).toBeEnabled(DRAWN);
  await obligation("PI-10", async () => {
    const worn = await make(page, email);
    dressed(worn, TACO, "the long scene");
    const now = parts(worn.prompt);
    expect([...now.keys()], "every part is there, in order").toEqual([...parts(plain.prompt).keys()]);
    for (const [name, text] of parts(plain.prompt)) expect(now.get(name)!.startsWith(text), `${name} is whole`).toBe(true);
  });
});

// ── What does not change ─────────────────────────────────────────────

test("a picture with no outfit is asked for exactly as before, and an outfit adds only itself", async ({ browser }) => {
  test.setTimeout(180_000);
  const { page, email } = await onAPhone(browser, "none", { legendary: true, hypium: 2 });
  await obligation("MNC-1", async () => {
    await withAPhoto(page);
    await unfold(page);
    await expect(choice(page, DEFAULT)).toBeChecked();
    const asked = page.waitForRequest((r) => r.method() === "POST" && /\/member-pictures$/.test(r.url()));
    const plain = await make(page, email);
    expect((await asked).postDataJSON(), "the page names no outfit").not.toHaveProperty("outfitId");
    expect(plain.pictures).toHaveLength(1);
    expect(plain.prompt).not.toMatch(/image 2|costume|outfit|mannequin/i);
    await page.goto(drawPage());
    await id(page, "ai-picture-who-me").click();
    await wear(page, TACO);
    const worn = await make(page, email);
    dressed(worn, TACO, "the outfit");
    expect(worn.other, "the same settings").toEqual(plain.other);
    const now = parts(worn.prompt);
    for (const [name, text] of parts(plain.prompt)) {
      if (name === "IDENTITY & REFERENCE") expect(now.get(name)!.startsWith(text)).toBe(true);
      else expect(now.get(name), name).toBe(text);
    }
  });
});

test("an outfit changes no price, no look's lock and no redo", async ({ browser }) => {
  test.setTimeout(180_000);
  const { page, email } = await onAPhone(browser, "prices", { legendary: true, hypium: 2 });
  const { page: standard } = await onAPhone(browser, "looks", { hypium: 1 });
  await obligation("MNC-2", async () => {
    await withAPhoto(page);
    await expect(id(page, "ai-picture-cost")).toContainText("1 Hy");
    await wear(page, TACO);
    await expect(id(page, "ai-picture-cost")).toContainText("1 Hy");
    await make(page, email);
    expect(hypiumOf(email)).toBe(1);
    const [image] = imagesOf(email);
    await page.goto(`/i/${image!.slug}`);
    await id(page, "ai-image-redo-open").click();
    await id(page, "ai-image-redo-confirm-button").click();
    await expect.poll(() => hypiumOf(email), SOON).toBe(2);
    await opened(page, image!.slug);

    await standard.goto(drawPage());
    const looks = id(standard, "ai-picture-style").locator("option");
    await expect(looks.filter({ hasText: "(Legendary)" }).first()).toBeAttached(SOON);
    await expect(looks.filter({ hasNotText: "(Legendary)" }), "only the photo look is open").toHaveCount(1);
    await expect(id(standard, "watermark-upgrade")).toBeVisible();
    await standard.goto("/pricing");
    for (const perk of [/every look/i, /no overhype\.me watermark/i, /private overhypes/i, /one redo/i, /max it/i, /no ads/i]) {
      await expect(id(standard, "pricing-page").getByRole("listitem").filter({ hasText: perk }).first()).toBeVisible(SOON);
    }
  });
});
/** The finished picture is there to see. */
async function opened(page: Page, slug: string): Promise<void> {
  await page.goto(`/i/${slug}`);
  await expect(id(page, "ai-image-image")).toBeVisible(SOON);
}

test("when membership ends a picture being drawn finishes, a finished one stays, and a request sent again is that picture", async ({ browser }) => {
  test.setTimeout(180_000);
  const { page, email } = await onAPhone(browser, "ended", { legendary: true, hypium: 2 });
  await withAPhoto(page);
  await wear(page, TACO);
  await obligation("MNC-3", async () => {
    // The server takes the request; its answer never reaches the page.
    let lose = true;
    await page.route(/\/member-pictures$/, async (r) => {
      if (r.request().method() !== "POST" || !lose) return r.continue();
      lose = false;
      await r.fetch();
      endLegendary(email);
      return r.abort();
    });
    await expect(draw(page)).toBeEnabled(DRAWN);
    await draw(page).click();
    await expect(page.getByText(/you won't be charged twice/i)).toBeVisible(SOON);
    await expect.poll(() => deliveredOf(email), { message: "it finishes", ...DRAWN }).toBe(1);
    dressed(sentFor(email)[0]!, TACO, "drawn after the membership ended");
    // Back on the page later, with the locks read again, the same request can still be sent.
    await page.reload();
    const answered = page.waitForResponse((r) => /\/member-pictures$/.test(r.url()) && r.request().method() === "POST", SOON);
    await page.getByRole("button", { name: "Try again", exact: true }).click(SOON);
    expect((await answered).ok()).toBe(true);
    expect(aiImagesOf(email), "one picture").toBe(1);
    expect(hypiumOf(email), "one Hy").toBe(1);
    await opened(page, imagesOf(email)[0]!.slug);
  });
});

test("the step sits between the look and the layout, and an unfinished picture keeps its outfit", async ({ browser }) => {
  const { page, email } = await onAPhone(browser, "keeps", { legendary: true, hypium: 1 });
  await obligation("MNC-4", async () => {
    await withAPhoto(page);
    await wear(page, TACO);
    const tops = await Promise.all([id(page, "ai-picture-style"), step(page), id(page, "aspect-square")].map(async (l) => (await boxOf(l)).y));
    expect(tops, "look, outfit, layout").toEqual([...tops].sort((a, b) => a - b));
    await comeBack(page);
    await expect(draw(page)).toBeEnabled(SOON);
    await unfold(page);
    await expect(choice(page, TACO)).toBeChecked(SOON);
    dressed(await make(page, email), TACO, "after coming back");
  });
});

test("permission and photo confirmation come before an outfit, and the photo is the engine's first picture with the face kept", async ({ browser }) => {
  test.setTimeout(180_000);
  offerSomeoneElse();
  const { page, email } = await onAPhone(browser, "safe", { legendary: true, hypium: 3 });
  await obligation("MNC-5", async () => {
    await withAPhoto(page);
    const request = plainRequest(email);
    const plain = await make(page, email);
    await page.goto(drawPage());
    await id(page, "ai-picture-who-me").click();
    await wear(page, TACO);
    const worn = await make(page, email);
    expect(worn.pictures[0], "the same photo, first").toBe(plain.pictures[0]);
    dressed(worn, TACO, "the outfit second");
    expect(worn.prompt).toMatch(/keep their identity and likeness exactly/i);

    // A friend, without the tick: not on the page, and not by going round it.
    await page.goto(drawPage());
    await id(page, "ai-picture-who-someone").click();
    await id(page, "ai-picture-someone-name").fill("Sam");
    await id(page, "ai-picture-someone-pronouns").selectOption("she/her");
    await upload(page, "friend.jpg");
    await wear(page, TACO);
    await expect(id(page, "ai-picture-blocker")).toContainText(/permission/i, SOON);
    await expect(draw(page)).toBeDisabled();
    const friend = { ...plainRequest(email), outfitId: "giant-taco", subject: { kind: "someone", name: "Sam", pronouns: "she/her", consent: null } };
    expect((await ask(page, friend)).status(), "no permission").toBe(422);

    // A photo nobody confirmed.
    sql("DELETE FROM legal_acceptances WHERE upload_object_path = :'path';", { path: String(request["uploadKey"]) });
    const unconfirmed = await ask(page, { ...request, outfitId: "giant-taco" });
    expect(await unconfirmed.json()).toMatchObject({ error: "photo_confirmation_required" });
    expect(hypiumOf(email), "neither cost anything").toBe(1);
  });
});
