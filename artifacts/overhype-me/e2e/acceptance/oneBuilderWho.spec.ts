/**
 * Acceptance tests for "one builder", increment 6: the form starts with who
 * the Overhype is about, and the member's own photo is offered only at the end
 * (docs/plans/PLAN_ONE_BUILDER.md, Issue #2384). LOCKED once merged:
 * .agents/acceptance/one-builder.json maps each to its plan item. They run on
 * the purchase acceptance server, where every picture is really drawn and kept.
 */
import type { Browser, Locator, Page } from "@playwright/test";
import { expect, obligation, test } from "./fixture";
import { FACT, OTHER_FACT, giveHypium, hypiumOf, member, offerSomeoneElse, secondGag, sql, type Person } from "./purchaseKit";
import { EXAMPLE, PHONE, SOON, draw, drawPage, drawn, finishedOf, id, imagesOf, nothingToDraw, ownFact, photoPage, readyToDraw, save, saveIt, upload, withExamples } from "./oneBuilderKit";

test.describe.configure({ mode: "parallel" });
test.beforeAll(() => {
  offerSomeoneElse();
  secondGag(FACT);
});
test.beforeEach(() => { test.setTimeout(240_000); });

const onAPhone = async (browser: Browser, label: string, opts: Parameters<typeof member>[2] = {}): Promise<Person> => {
  const person = await member(browser, label, opts);
  await person.page.setViewportSize(PHONE);
  return person;
};
const WHO = /who are we overhyping/i;
const headings = (page: Page): Promise<string[]> => page.locator("main h2, main h3").evaluateAll((hs) => hs.filter((h) => h.checkVisibility()).map((h) => h.textContent ?? ""));
const button = (page: Page, name: RegExp): Locator => page.getByRole("button", { name }).or(page.getByRole("link", { name }));
/** The quiet way to a finished Overhype without AI, at the end of the form. */
const freeWay = (page: Page): Locator => button(page, /make an overhype on your own photo, free/i);
const carryOnWithPhoto = (page: Page): Locator => button(page, /continue your unfinished photo overhype/i);
const buyHypium = (page: Page): Locator => id(page, "ai-picture-buy-credits");
/** Asked once the form has its answers, and long enough for an offer to have come. */
async function offersNoPhoto(page: Page, when: string): Promise<void> {
  await expect(page.getByText(/visual (interpretations|visualizations)|fact visualizations/i).first()).toBeVisible(SOON);
  await page.waitForLoadState("networkidle");
  await expect(button(page, /own photo/i), `${when}: no own photo to choose`).toHaveCount(0);
  await expect(page.getByRole("radio", { name: /own photo/i }), `${when}: no source to choose`).toHaveCount(0);
}
const chosenPhotos = (page: Page): Locator => page.locator('main button.border-primary > img[src*="/objects/uploads/"]');
const noExplanation = async (page: Page, where: string) => {
  await expect(page.getByText(/how it works/i), `${where}: no explanation`).toHaveCount(0);
  await expect(page.getByText(/pick your picture/i), `${where}: no choice of source`).toHaveCount(0);
  await expect(page.getByRole("radio", { name: /AI Image|own photo/i }), `${where}: no source to pick`).toHaveCount(0);
};
/** In the photo builder: uploads one and shows it among the member's photos, chosen. */
async function chooseNew(page: Page, name: string): Promise<string> {
  await upload(page, name);
  await expect(save(page)).toBeEnabled(SOON);
  await page.getByRole("button", { name: /^my photos$/i }).click();
  await expect(chosenPhotos(page)).toHaveCount(1, SOON);
  return (await chosenPhotos(page).getAttribute("src"))!;
}
/** The form's photo is checked, and nothing but the balance is in the way. */
/** Words on screen: `toContainText` alone also finds words the page keeps hidden. */
async function reads(where: Locator, words: string | RegExp, timeout = SOON.timeout): Promise<void> {
  await expect(where).toBeVisible({ timeout });
  await expect(where).toContainText(words, { timeout, useInnerText: true });
}
const onlyHyMissing = (page: Page) => reads(id(page, "ai-picture-blocker"), /no Hypium left/i, 60_000);
/** Longer than any choice takes to be kept. */
const aMoment = (page: Page) => page.waitForTimeout(500);

test("the form starts with who the Overhype is about, with no explanation, source or example before it", async ({ browser }) => {
  const { page } = await onAPhone(browser, "who", { hypium: 1 });
  await withExamples(page);
  await page.goto(drawPage());
  await expect(draw(page)).toBeVisible(SOON);
  await obligation("PI-25", async () => {
    await expect(page.getByRole("heading", { name: WHO })).toBeVisible(SOON);
    await expect(page.locator(`img[src*="${EXAMPLE}"]`).first()).toBeAttached(SOON);
    await noExplanation(page, "the form");
    expect((await headings(page))[0]).toMatch(WHO);
    // Nor anything to press or fill in. Rows for drawings under way may stand there; this member has none.
    const before = await page.getByRole("heading", { name: WHO }).evaluate((h) =>
      [...document.querySelectorAll('main [role="radio"], main [role="slider"], main input, main select, main textarea')]
        .filter((x) => x.checkVisibility() && !!(h.compareDocumentPosition(x) & Node.DOCUMENT_POSITION_PRECEDING)).map((x) => x.outerHTML.slice(0, 120)));
    expect(before, "nothing is asked before it").toEqual([]);
    const above = await page.getByRole("heading", { name: WHO }).evaluate((h, example) =>
      [...document.querySelectorAll(`main img[src*="${example}"]`)].filter((i) => !!(h.compareDocumentPosition(i) & Node.DOCUMENT_POSITION_PRECEDING)).length, EXAMPLE);
    expect(above, "no example stands before it").toBe(0);
    await expect(page.getByRole("heading", { name: WHO })).toBeInViewport();
  });
});

test("Fact Visualizations shows every visualization a fact has as a card to pick, its only one too", async ({ browser }) => {
  const { page } = await onAPhone(browser, "visuals", { hypium: 1 });
  await withExamples(page);
  await page.goto(drawPage());
  await expect(id(page, "ai-picture-gag")).toHaveCount(2, SOON);
  await obligation("PI-26", async () => {
    await expect(page.getByRole("heading", { name: /fact visualizations/i })).toBeVisible(SOON);
    const second = page.getByRole("button", { name: "Visualization 2" });
    await second.click();
    await expect(second).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText(/interpretation/i)).toHaveCount(0);
    await page.goto(drawPage(ownFact()));
    await expect(page.getByRole("heading", { name: /fact visualizations/i })).toBeVisible(SOON);
    await expect(id(page, "ai-picture-gag"), "its only one is a card too").toHaveCount(1, SOON);
    await expect(page.getByRole("button", { name: "Visualization 1" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(`main img[src*="${EXAMPLE}"]`)).toHaveCount(1, SOON);
  });
});

test("the own photo is offered only to a member with no Hy, at the end and after the offer to buy", async ({ browser }) => {
  const rich = await onAPhone(browser, "rich", { hypium: 1 });
  const free = await onAPhone(browser, "freefirst");
  await free.page.route(/\/api\/facts\/\d+\/picture-options/, async (r) => {
    const res = await r.fetch();
    await r.fulfill({ response: res, json: { ...((await res.json()) as object), nextIsFree: true, credits: 1 } });
  });
  const broke = await onAPhone(browser, "broke");
  await obligation("PI-27", async () => {
    for (const [person, when] of [[rich, "with 1 Hy"], [free, "with a free one"]] as const) {
      await person.page.goto(drawPage());
      await offersNoPhoto(person.page, when);
    }
    const { page } = broke;
    await page.goto(drawPage());
    await expect(buyHypium(page)).toBeVisible(SOON);
    await expect(freeWay(page)).toHaveCount(1);
    const order = await freeWay(page).evaluate((el) => {
      const after = (sel: string) => !!(document.querySelector(sel)!.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
      return [after('[data-testid="ai-picture-buy-credits"]'), after('[data-testid="ai-picture-cost"]')];
    });
    expect(order, "after the price and the offer to buy").toEqual([true, true]);
    const fill = (l: Locator) => l.evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(await fill(freeWay(page)), "quieter than buying").not.toBe(await fill(buyHypium(page)));
    await noExplanation(page, "with no Hy");
  });
});

test("the last Hy spent elsewhere, or AI drawing refused, brings the own photo when Make it is pressed", async ({ browser }) => {
  const spent = await onAPhone(browser, "spent", { hypium: 1 });
  const stopped = await onAPhone(browser, "stopped", { hypium: 1 });
  for (const { page } of [spent, stopped]) await readyToDraw(page);
  // Their only one, in another tab.
  const other = await spent.page.context().newPage();
  await drawn(other, spent.email);
  await other.close();
  await obligation("PI-27", async () => {
    await expect(freeWay(spent.page)).toHaveCount(0);
    await draw(spent.page).click();
    await expect(buyHypium(spent.page)).toBeVisible(SOON);
    await expect(freeWay(spent.page)).toBeVisible(SOON);
    expect(imagesOf(spent.email)).toHaveLength(1);

    await stopped.page.route(/\/api\/facts\/\d+\/member-pictures$/, (r) => r.fulfill({ status: 503, json: { error: "ai_account_stopped", memberMessage: "Your AI work is stopped for today." } }));
    await draw(stopped.page).click();
    await expect(freeWay(stopped.page)).toBeVisible(SOON);
    await freeWay(stopped.page).click();
    await saveIt(stopped.page);
    expect(finishedOf(stopped.email)).toMatchObject([{ aiImageId: "" }]);
    expect(hypiumOf(stopped.email)).toBe(1);
  });
});

test("a member whom AI drawing refuses, or whose choices do not load, is offered the own photo beside the message", async ({ browser }) => {
  const { page, email } = await onAPhone(browser, "refusedform", { hypium: 1 });
  await page.route(/\/picture-options/, (r) => r.fulfill({ status: 403, json: { error: "AI pictures are not available to this account.", code: "NOT_ELIGIBLE" } }));
  await page.goto(drawPage());
  await expect(id(page, "ai-picture-load-error")).toBeVisible({ timeout: 40_000 });
  await obligation("PI-27", async () => {
    await freeWay(page).click();
    await upload(page);
    await saveIt(page);
    expect(finishedOf(email)).toMatchObject([{ aiImageId: "" }]);
  });
});

test("the free way takes the photo, the friend and the layout with it, and spends nothing", async ({ browser }) => {
  const { page, email } = await onAPhone(browser, "carry");
  await page.goto(photoPage(OTHER_FACT));
  await upload(page, "mine.jpg");
  await expect(save(page)).toBeEnabled(SOON);
  await page.goto(drawPage());
  await id(page, "ai-picture-who-someone").click();
  await id(page, "ai-picture-someone-name").fill("Robin");
  await id(page, "ai-picture-someone-pronouns").selectOption("she/her");
  await page.locator('main button > img[src*="/objects/uploads/"]').first().click();
  await expect(chosenPhotos(page)).toHaveCount(1, SOON);
  const photo = await chosenPhotos(page).getAttribute("src");
  await id(page, "aspect-square").click();
  await obligation("PI-28", async () => {
    await freeWay(page).click();
    await expect(page).toHaveURL(new RegExp(`${photoPage()}$`), SOON);
    await expect(save(page)).toBeEnabled(SOON);
    expect(await chosenPhotos(page).getAttribute("src")).toBe(photo);
    await expect(page.getByRole("textbox", { name: /their name/i })).toHaveValue("Robin");
    await page.goBack();
    await expect(id(page, "ai-picture-someone-name")).toHaveValue("Robin", SOON);
    await expect(id(page, "aspect-square")).toHaveAttribute("aria-checked", "true");
    await button(page, /own photo, free|unfinished photo overhype/i).click();
    await saveIt(page);
    expect(finishedOf(email)).toMatchObject([{ aiImageId: "", shape: "square", text: expect.stringContaining("Robin") as string }]);
    expect(imagesOf(email)).toHaveLength(0);
    expect(hypiumOf(email)).toBe(0);
  });
});

test("the free way takes the choices with it in a browser that keeps nothing", async ({ browser }) => {
  const { page, email } = await onAPhone(browser, "carrynothing");
  await page.addInitScript(() => {
    for (const s of ["localStorage", "sessionStorage"]) Object.defineProperty(window, s, { get() { throw new DOMException("refused", "SecurityError"); } });
  });
  await page.goto(drawPage());
  await upload(page);
  await onlyHyMissing(page);
  await id(page, "aspect-square").click();
  await obligation("PI-28", async () => {
    await freeWay(page).click();
    await saveIt(page);
    expect(finishedOf(email)).toMatchObject([{ aiImageId: "", shape: "square" }]);
  });
});

test("a friend's photo uploaded for an AI Image comes along to the free way, is not asked for again, and is never kept with the member's photos", async ({ browser }) => {
  const { page, email } = await onAPhone(browser, "friendphoto");
  await page.goto(photoPage(OTHER_FACT));
  const mine = await chooseNew(page, "mine.jpg");
  await page.goto(drawPage());
  await id(page, "ai-picture-who-someone").click();
  await id(page, "ai-picture-someone-name").fill("Robin");
  await id(page, "ai-picture-someone-pronouns").selectOption("she/her");
  await upload(page, "robin.jpg");
  await onlyHyMissing(page);
  const robin = sql(`SELECT m.object_path FROM upload_image_metadata m JOIN users u ON u.id = m.user_id WHERE u.email = :'email' AND m.purpose = 'friend';`, { email }).trim();
  await obligation("PI-28", async () => {
    const sentAgain: string[] = [];
    page.on("request", (q) => { if (q.method() === "POST" && /\/storage\/|photo-confirmation/.test(q.url())) sentAgain.push(q.url()); });
    await freeWay(page).click();
    await expect(page.getByRole("textbox", { name: /their name/i })).toHaveValue("Robin", SOON);
    await saveIt(page);
    expect(sentAgain, "nothing is uploaded or confirmed a second time").toEqual([]);
    expect(finishedOf(email)).toMatchObject([{ aiImageId: "", text: expect.stringContaining("Robin") as string }]);
    expect(sql(`SELECT m.image_source->>'uploadKey' FROM overhypes m JOIN users u ON u.id = m.created_by_id WHERE u.email = :'email';`, { email }).trim(), "made on the friend's own photo").toBe(robin);
    await page.goto(photoPage(OTHER_FACT));
    const listed = page.locator('main button > img[src*="/objects/uploads/"]');
    await expect(listed.first()).toBeVisible(SOON);
    expect(await listed.evaluateAll((all) => all.map((i) => i.getAttribute("src"))), "only the member's own photo is listed").toEqual([mine]);
  });
});

test("an unfinished Overhype on the member's own photo is offered to continue, before and after getting Hypium, and is as it was left", async ({ browser }) => {
  const { page, email } = await onAPhone(browser, "resume");
  await page.goto(photoPage());
  const photo = await chooseNew(page, "first.jpg");
  await page.getByRole("radio", { name: /^someone else$/i }).click();
  await page.getByRole("textbox", { name: /their name/i }).fill("Morgan");
  await id(page, "aspect-square").click();
  await expect(save(page)).toBeEnabled(SOON);
  await aMoment(page);
  await obligation("PI-28", async () => {
    const asLeft = async (when: string) => {
      await expect(carryOnWithPhoto(page), when).toBeVisible(SOON);
      await carryOnWithPhoto(page).click();
      await expect(page.getByRole("textbox", { name: /their name/i }), when).toHaveValue("Morgan", SOON);
      expect(await chosenPhotos(page).getAttribute("src"), when).toBe(photo);
      await expect(id(page, "aspect-square"), when).toHaveAttribute("aria-checked", "true");
    };
    await page.goto(drawPage());
    await asLeft("with no Hy");
    // Another person and layout, chosen on the form, start one of their own.
    await page.goto(drawPage());
    await id(page, "ai-picture-who-me").click();
    await id(page, "aspect-portrait").click();
    await freeWay(page).click();
    await expect(save(page)).toBeEnabled(SOON);
    await saveIt(page);
    expect(finishedOf(email)).toMatchObject([{ aiImageId: "", shape: "portrait", text: expect.not.stringContaining("Morgan") as string }]);
    giveHypium(email, 1);
    await page.goto(drawPage());
    await expect(carryOnWithPhoto(page)).toBeVisible(SOON);
    await expect(freeWay(page), "with a Hy, no new free one").toHaveCount(0);
    await asLeft("with 1 Hy");
    await saveIt(page);
    expect(finishedOf(email)[0]).toMatchObject({ aiImageId: "", shape: "square", text: expect.stringContaining("Morgan") as string });
    expect(hypiumOf(email)).toBe(1);
  });
});

test("Make it says what the AI Image costs this member, that it is kept private in the Library, and how long one takes only when measured", async ({ browser }) => {
  const paid = await onAPhone(browser, "price", { hypium: 1 });
  const free = await onAPhone(browser, "pricefree");
  await free.page.route(/\/api\/facts\/\d+\/picture-options/, async (r) => {
    const res = await r.fetch();
    await r.fulfill({ response: res, json: { ...((await res.json()) as object), nextIsFree: true, credits: 1 } });
  });
  const time = (page: Page, medianMs: number | null) => page.route(/typical-time/, (r) => r.fulfill({ json: { pacing: medianMs === null ? null : { medianMs, p90Ms: medianMs * 2 } } }));
  await time(paid.page, 45_000);
  await time(free.page, null);
  const makeIt = (page: Page) => page.locator('main section[data-spot="make"]');
  await obligation("PI-29", async () => {
    await paid.page.goto(drawPage());
    await reads(makeIt(paid.page), "1 Hy");
    await reads(makeIt(paid.page), /usually takes/i);
    await expect(makeIt(paid.page)).not.toContainText(/free/i);
    await free.page.goto(drawPage());
    await reads(makeIt(free.page), /free AI Image/i);
    // One price, wherever it is said: the button's too.
    await expect(makeIt(free.page)).not.toContainText("1 Hy");
    await reads(draw(free.page), /free/i);
    await expect(draw(free.page)).not.toContainText("1 Hy");
    await expect(makeIt(free.page)).not.toContainText(/usually takes/i);
    for (const { page } of [paid, free]) await reads(makeIt(page), /kept in your Library, private to you/i);
  });
});

test("until the price is known, and when it cannot be read, no AI Image is called free", async ({ browser }) => {
  const { page, email } = await onAPhone(browser, "noprice");
  let answer = (): void => {};
  const asked = new Promise<void>((go) => { answer = go; });
  await page.route(/\/picture-options/, async (r) => { await asked; await r.fulfill({ status: 500, json: { error: "no" } }); });
  await page.goto(drawPage());
  const saysNoneFree = async (when: string) => {
    await expect(page.locator("main"), when).not.toContainText(/free AI Image/i);
    for (const b of await draw(page).all()) await expect(b, `${when}: the button`).not.toContainText(/free/i);
  };
  await obligation("PI-29", async () => {
    await expect(page.getByRole("heading", { name: WHO })).toBeVisible(SOON);
    await page.waitForTimeout(1_000);
    await saysNoneFree("while it is read");
    answer();
    await expect(id(page, "ai-picture-load-error")).toBeVisible({ timeout: 40_000 });
    await saysNoneFree("once it could not be");
    await freeWay(page).click();
    await upload(page);
    await saveIt(page);
    expect(finishedOf(email)).toMatchObject([{ aiImageId: "" }]);
  });
});

test("the photo builder starts with the photo, with no explanation or source, and says why where AI has nothing to draw", async ({ browser }) => {
  const { page } = await onAPhone(browser, "photofirst");
  const undrawable = ownFact();
  await nothingToDraw(page, undrawable);
  await obligation("PI-30", async () => {
    for (const fact of [FACT, undrawable]) {
      await page.goto(photoPage(fact));
      await expect(page.getByRole("button", { name: "Upload new" })).toBeVisible(SOON);
      await noExplanation(page, `fact ${fact}`);
      const first = await page.getByRole("button", { name: "Upload new" }).evaluate((el) =>
        [...document.querySelectorAll('main [role="radio"], main [role="slider"]')].every((x) => !!(el.compareDocumentPosition(x) & Node.DOCUMENT_POSITION_FOLLOWING)));
      expect(first, `fact ${fact}: nothing is asked before the photo`).toBe(true);
      const why = page.getByText(/AI can't draw it/i);
      if (fact === undrawable) await expect(why).toBeVisible();
      else await expect(why).toHaveCount(0);
    }
  });
});
