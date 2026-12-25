/**
 * Acceptance tests for "one builder", increment 5: the builder's first screen
 * explains itself, keeps the fact in view and offers two choices
 * (docs/plans/PLAN_ONE_BUILDER.md, Issue #2376). LOCKED once merged:
 * .agents/acceptance/one-builder.json maps each to its plan item. They run on
 * the purchase acceptance server, where every picture is really drawn and kept.
 */
import type { Browser, Locator, Page } from "@playwright/test";
import { boxOf } from "../helpers/box";
import { expect, obligation, test } from "./fixture";
import { hypiumOf, member, offerSomeoneElse, sql, type Person } from "./purchaseKit";
import { PHONE, SOON, draw, drawPage, drawn, finishedOf, id, inLibrary, nothingToDraw, ownFact, photoPage, save, saveIt, source, turnInto, upload } from "./oneBuilderKit";

test.describe.configure({ mode: "parallel" });
test.beforeAll(() => { offerSomeoneElse(); });
test.beforeEach(() => { test.setTimeout(240_000); });

const SMALL = { width: 320, height: 568 };
const onAPhone = async (browser: Browser, label: string, opts: Parameters<typeof member>[2] = {}): Promise<Person> => {
  const person = await member(browser, label, opts);
  await person.page.setViewportSize(PHONE);
  return person;
};
/** A live fact with these words, drawable. */
function factSaying(text: string): string {
  const fact = ownFact();
  return sql(`
    WITH was AS (SELECT approved_content FROM fact_gags WHERE fact_id = :from AND slot = 1),
    made AS (INSERT INTO facts (text, canonical_text, is_active, approved_at, approval_source)
             VALUES (:'text', 'one builder ' || gen_random_uuid(), true, now(), 'legacy') RETURNING id),
    gag AS (INSERT INTO fact_gags (fact_id, slot, approved_content, approved_at, approved_before_example_sets)
            SELECT made.id, 1, was.approved_content, now(), true FROM made, was RETURNING 1)
    SELECT id FROM made;`, { from: fact, text });
}
/** As long as the longest fact on the site when this was written. */
const LONGEST = "{NAME} does not read books, and never has. One long hard stare is enough to make any book give up all of the information.";
/** Near the 2,000 characters the site accepts. */
const NEAR_LIMIT = `{NAME} counted to infinity.${" Then the second infinity turned out to be larger, and everybody agreed never to mention it.".repeat(20)} The very end.`;

const theFact = (page: Page): Locator => id(page, "ai-picture-fact");
const how = (page: Page): Locator => page.getByRole("region", { name: "How it works" });
const scrolledTo = (page: Page, part: number) =>
  page.evaluate((p) => window.scrollTo(0, (document.documentElement.scrollHeight - innerHeight) * p), part);
/** How the fact's text is drawn: its size, and whether any of it is cut off. */
const drawnAs = (page: Page) => theFact(page).evaluate((el) => {
  const boxes = [el, ...el.querySelectorAll<HTMLElement>("*")] as HTMLElement[];
  return {
    size: Math.min(...boxes.filter((b) => b.textContent?.trim()).map((b) => parseFloat(getComputedStyle(b).fontSize))),
    cut: boxes.some((b) => b.scrollHeight > b.clientHeight + 2 && getComputedStyle(b).overflowY !== "visible"),
    ellipsis: boxes.some((b) => { const s = getComputedStyle(b); return s.webkitLineClamp !== "none" || s.textOverflow === "ellipsis"; }) || /…\s*$/.test(el.innerText),
  };
});
/** Wherever the form is scrolled, the fact is under the top row and at least half the screen is left to the form. */
async function staysPinned(page: Page, what: string): Promise<void> {
  const screen = page.viewportSize()!.height;
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollHeight - innerHeight), { message: `${what} scrolls`, ...SOON }).toBeGreaterThan(300);
  for (const part of [0, 0.5, 1]) {
    await scrolledTo(page, part);
    const when = `${what}, scrolled ${part * 100}%`;
    await expect(theFact(page), when).toBeInViewport({ ratio: 0.99, ...SOON });
    const row = await boxOf(id(page, "making-help"));
    const fact = await boxOf(theFact(page));
    const foot = await boxOf(id(page, "making-foot"));
    expect(fact.y, `${when}: below the top row`).toBeGreaterThanOrEqual(row.y + row.height - 1);
    expect(await theFact(page).evaluate((el) => {
      const b = el.getBoundingClientRect();
      const top = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
      return !!top && (el.contains(top) || top.contains(el));
    }), `${when}: nothing covers it`).toBe(true);
    if (screen === SMALL.height) expect(foot.y - (fact.y + fact.height), `${when}: half the screen is the form's`).toBeGreaterThanOrEqual(screen / 2);
  }
  await scrolledTo(page, 0);
}

test("the fact stays whole and in view at the top of the drawing form as it scrolls", async ({ browser }) => {
  const { page } = await onAPhone(browser, "pinned", { hypium: 1 });
  const fact = factSaying(LONGEST);
  await obligation("PI-21", async () => {
    for (const size of [PHONE, SMALL]) {
      await page.setViewportSize(size);
      await page.goto(drawPage(fact));
      await expect(draw(page)).toBeVisible(SOON);
      await expect(theFact(page)).toHaveText(LONGEST.replace("{NAME}", "Casey Tester"));
      await staysPinned(page, `at ${size.width} wide`);
      const text = await drawnAs(page);
      expect(text.cut, "all of it shows").toBe(false);
      expect(text.size, "at a readable size").toBeGreaterThanOrEqual(14);
    }
  });
});

test("a fact too long to pin whole shows its beginning and an ellipsis, and leaves the form its room", async ({ browser }) => {
  const { page } = await onAPhone(browser, "long", { hypium: 1 });
  const fact = factSaying(NEAR_LIMIT);
  await obligation("PI-21", async () => {
    for (const size of [PHONE, SMALL]) {
      await page.setViewportSize(size);
      await page.goto(drawPage(fact));
      await expect(draw(page)).toBeVisible(SOON);
      await staysPinned(page, `at ${size.width} wide`);
      const text = await drawnAs(page);
      expect(text.cut || (await theFact(page).innerText()).length < NEAR_LIMIT.length / 2, "only its beginning shows").toBe(true);
      expect(text.ellipsis, "ending in an ellipsis").toBe(true);
      expect(text.size, "at a readable size").toBeGreaterThanOrEqual(14);
      expect(await theFact(page).textContent(), "a screen reader gets all of it").toContain("The very end.");
    }
  });
});

test("no control reached by Tab is under the pinned fact, a name made longer on the way included", async ({ browser }) => {
  const { page } = await onAPhone(browser, "tab", { hypium: 1 });
  const fact = factSaying(LONGEST);
  await page.setViewportSize(SMALL);
  await page.goto(drawPage(fact));
  await obligation("PI-21", async () => {
    await id(page, "ai-picture-who-someone").click();
    const name = id(page, "ai-picture-someone-name");
    await name.fill("Al");
    await expect(theFact(page)).toContainText("Al does not read books");
    await name.fill("Bartholomew Featherstonehaugh");
    await expect(theFact(page)).toContainText("Bartholomew Featherstonehaugh does not");
    await staysPinned(page, "with a long name");
    await id(page, "skip-link").focus();
    const hidden: string[] = [];
    const visited: string[] = [];
    for (let i = 0; i < 80; i += 1) {
      await page.keyboard.press("Tab");
      const f = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        if (!el || el === document.body) return null;
        let locked = false;
        for (let n: Element | null = el; n && n !== document.body; n = n.parentElement) if (["fixed", "sticky"].includes(getComputedStyle(n).position)) locked = true;
        const r = el.getBoundingClientRect();
        const roof = document.querySelector('[data-testid="ai-picture-fact"]')!.getBoundingClientRect().bottom;
        return { what: el.dataset["testid"] ?? el.getAttribute("aria-label") ?? el.tagName, top: r.top, roof, inForm: !!el.closest("main") && !locked };
      });
      if (!f) break;
      if (!f.inForm) continue;
      visited.push(f.what);
      if (f.top < f.roof - 1) hidden.push(`${f.what} (top ${Math.round(f.top)}, the fact ends at ${Math.round(f.roof)})`);
    }
    expect(visited, "Tab went down the form").toContain("watermark-checkbox-input");
    expect(hidden).toEqual([]);
  });
});

test("How it works comes first, above the choice of picture, with either choice selected", async ({ browser }) => {
  const { page } = await onAPhone(browser, "first", { hypium: 1 });
  await page.goto(drawPage());
  await expect(source(page, "ai")).toBeChecked(SOON);
  await obligation("PI-22", async () => {
    for (const which of ["ai", "photo"] as const) {
      if (which === "photo") await source(page, "photo").click();
      await expect(source(page, which)).toBeChecked(SOON);
      await expect(how(page)).toBeVisible(SOON);
      const card = await boxOf(how(page));
      expect(card.y + card.height, `${which}: above the choice`).toBeLessThanOrEqual((await boxOf(source(page, "ai"))).y);
      // Nothing to press or read stands between the fact and it.
      const before = await how(page).evaluate((el) => {
        const all = [...document.querySelectorAll('main h2, main h3, main [role="radio"], main input, main [role="slider"]')];
        return all.filter((x) => !el.contains(x) && !!(el.compareDocumentPosition(x) & Node.DOCUMENT_POSITION_PRECEDING)).map((x) => x.textContent);
      });
      expect(before, `${which}: first on the form`).toEqual([]);
    }
  });
});

/** The explanation's words, once they hold still. */
async function explained(page: Page): Promise<string> {
  await expect(how(page)).toBeVisible(SOON);
  await page.waitForTimeout(1_000);
  return (await how(page).innerText()).replace(/\s+/g, " ");
}
const inOrder = (words: string): void => {
  const at = [/pick your picture/i, /add the words/i, /share it/i].map((w) => words.search(w));
  expect(at.every((n) => n >= 0), `all three steps are in: ${words}`).toBe(true);
  expect([...at].sort((a, b) => a - b), "in order").toEqual(at);
};
/** The picture options as the server gives them, changed. */
const optionsSay = (page: Page, change: Record<string, unknown>) => page.route(/\/api\/facts\/\d+\/picture-options/, async (r) => {
  const res = await r.fetch();
  await r.fulfill({ response: res, json: { ...((await res.json()) as object), ...change } });
});

test("How it works gives the steps in order and both prices, and where an AI Image is kept", async ({ browser }) => {
  const { page } = await onAPhone(browser, "words", { hypium: 1 });
  await page.goto(drawPage());
  await obligation("PI-23", async () => {
    await expect(how(page)).toContainText("1 Hy", SOON);
    const ai = await explained(page);
    inOrder(ai);
    expect(ai).toMatch(/your own photo \(free\)/i);
    expect(ai).toMatch(/kept in your Library/i);
    expect(ai).toMatch(/private/i);
    await source(page, "photo").click();
    await expect(source(page, "photo")).toBeChecked(SOON);
    await expect(how(page)).toContainText("1 Hy", SOON);
    const photo = await explained(page);
    inOrder(photo);
    expect(photo).toMatch(/your own photo \(free\)/i);
    expect(photo, "what is kept is said of an AI Image alone").not.toMatch(/Library/i);
  });
});

test("a member whose next AI Image is free is told so on both choices, one opened directly included", async ({ browser }) => {
  const { page } = await onAPhone(browser, "free");
  await optionsSay(page, { nextIsFree: true, credits: 1 });
  await page.goto(photoPage());
  await obligation("PI-23", async () => {
    await expect(source(page, "photo")).toBeChecked(SOON);
    await expect(how(page)).toContainText(/free AI Image/i, SOON);
    await expect(how(page)).not.toContainText("1 Hy");
    await page.goto(drawPage());
    await expect(how(page)).toContainText(/free AI Image/i, SOON);
    await expect(how(page)).not.toContainText("1 Hy");
  });
});

test("without the options the photo choice claims nothing free of AI, and still makes an Overhype", async ({ browser }) => {
  const { page, email } = await onAPhone(browser, "noanswer");
  await page.route(/\/api\/facts\/\d+\/picture-options/, (r) => r.fulfill({ status: 500, json: { error: "no" } }));
  await page.goto(photoPage());
  await obligation("PI-23", async () => {
    const words = await explained(page);
    inOrder(words);
    expect(words).not.toMatch(/free AI Image/i);
    await upload(page);
    await saveIt(page);
    expect(finishedOf(email)).toMatchObject([{ aiImageId: "" }]);
  });
});

test("where AI has nothing to draw, How it works offers the member's own photo alone", async ({ browser }) => {
  const { page } = await onAPhone(browser, "nothing");
  const fact = ownFact();
  await nothingToDraw(page, fact);
  await page.goto(photoPage(fact));
  await obligation("PI-23", async () => {
    await expect(source(page, "ai")).toBeDisabled(SOON);
    const words = await explained(page);
    inOrder(words);
    expect(words).toMatch(/your own photo/i);
    expect(words).not.toMatch(/\bAI\b|\bHy\b/);
  });
});

/** The first screen, given long enough for a list to have come, shows none of the member's AI Images. */
async function listsNone(page: Page, slug: string, where: string): Promise<void> {
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(3_000);
  await expect(page.getByRole("button", { name: /use this ai image/i }), `${where}: none to press`).toHaveCount(0);
  await expect(page.locator(`main a[href*="${slug}"], main img[src*="ai-user"], main img[src*="${slug}"]`), `${where}: none shown`).toHaveCount(0);
  await expect(page.getByText(/already have/i), `${where}: none named`).toHaveCount(0);
}

test("the first screen lists no AI Image the member already has, whichever choice is selected", async ({ browser }) => {
  const { page, email } = await onAPhone(browser, "nolist", { hypium: 1 });
  const image = await drawn(page, email);
  await obligation("PI-24", async () => {
    await page.goto(drawPage());
    await expect(source(page, "ai")).toBeChecked(SOON);
    await listsNone(page, image.slug, "AI Image chosen");
    await source(page, "photo").click();
    await expect(source(page, "photo")).toBeChecked(SOON);
    await listsNone(page, image.slug, "own photo chosen");
  });
});

/** An AI Image of a fact that has since lost everything there was to draw. */
async function ofAFactWithNothingLeft(page: Page, email: string) {
  const fact = ownFact();
  const image = await drawn(page, email);
  sql("UPDATE user_ai_images SET fact_id = :fact WHERE permalink_slug = :'slug';", { fact, slug: image.slug });
  await nothingToDraw(page, fact);
  return { fact, image };
}

test("a fact with nothing to draw lists no AI Image the member already has of it", async ({ browser }) => {
  const { page, email } = await onAPhone(browser, "nolistundrawable", { hypium: 1 });
  const { fact, image } = await ofAFactWithNothingLeft(page, email);
  await obligation("PI-24", async () => {
    await page.goto(photoPage(fact));
    await expect(source(page, "photo")).toBeChecked(SOON);
    await listsNone(page, image.slug, "nothing to draw");
  });
});

test("from the Library an AI Image becomes an Overhype for no Hy, its fact having nothing left to draw", async ({ browser }) => {
  const { page, email } = await onAPhone(browser, "library", { hypium: 2 });
  const { image } = await ofAFactWithNothingLeft(page, email);
  await obligation("MNC-15", async () => {
    expect(hypiumOf(email)).toBe(1);
    await (await inLibrary(page, `/i/${image.slug}`)).locator(`a[href="/i/${image.slug}"]`).first().click();
    await turnInto(page).click();
    await expect(save(page)).toBeEnabled(SOON);
    await saveIt(page);
    expect(finishedOf(email)).toMatchObject([{ aiImageId: image.id }]);
    expect(hypiumOf(email)).toBe(1);
  });
});
