/**
 * Acceptance tests for "one builder", increment 4: after an AI Image, the
 * caption step is only about the words (docs/plans/PLAN_ONE_BUILDER.md, Issue
 * #2353). LOCKED once merged: .agents/acceptance/one-builder.json maps each to
 * its plan item. They run on the purchase acceptance server, where every
 * picture is really drawn and kept.
 */
import type { Browser, Locator, Page } from "@playwright/test";
import { boxOf } from "../helpers/box";
import { expect, obligation, test } from "./fixture";
import { FACT, OTHER_FACT, giveHypium, goBack, member, offerSomeoneElse, secondGag, sql, takeOffer, type Person } from "./purchaseKit";
import { PHONE, SOON, carryOn, draw, drawPage, drawn, finishedOf, id, inLibrary, nothingToDraw, ownFact, photoPage, preview, readyToDraw, save, saveIt, source, turnInto, upload } from "./oneBuilderKit";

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
/** From the Library, the AI Image's own page and its button (PI-24: the builder lists none). */
async function fromTheLibrary(page: Page, slug: string): Promise<void> {
  await (await inLibrary(page, `/i/${slug}`)).locator(`a[href="/i/${slug}"]`).first().click();
  await turnInto(page).click();
}
const SLIDERS = [/split position/i, /font size/i, /top position/i, /bottom position/i];
const slider = (page: Page, name: RegExp): Locator => page.getByRole("slider", { name });
const valueOf = async (s: Locator): Promise<number> => Math.round(Number(await s.getAttribute("aria-valuenow")));
const textSaved = (email: string): { fontSize?: number } =>
  JSON.parse(sql("SELECT coalesce(m.text_options::text, '{}') FROM overhypes m JOIN users u ON u.id = m.created_by_id WHERE u.email = :'email' ORDER BY m.id DESC LIMIT 1;", { email })) as { fontSize?: number };
/** The text controls, opened first where they start closed. */
async function textControls(page: Page): Promise<void> {
  await expect(save(page)).toBeEnabled(SOON);
  if (!(await slider(page, /font size/i).isVisible())) await page.getByRole("button", { name: /adjust the text/i }).click();
  await expect(slider(page, /font size/i)).toBeVisible();
}
/** Makes the caption a few sizes smaller, by the keys. */
async function smaller(page: Page): Promise<number> {
  const size = slider(page, /font size/i);
  const was = await valueOf(size);
  await size.focus();
  for (let i = 0; i < 3; i += 1) await page.keyboard.press("ArrowLeft");
  await expect.poll(() => valueOf(size)).toBeLessThan(was);
  await aMoment(page);
  return valueOf(size);
}
/** Longer than any choice takes to be kept: a reload in the same instant is nobody's. */
const aMoment = (page: Page) => page.waitForTimeout(500);
/** A fact of the test's own whose words change with the pronouns: a fact's wording cannot be changed once it exists. */
const factWithPronouns = (): string => sql(`
  BEGIN;
  INSERT INTO facts (text, canonical_text, is_active, approved_at, approval_source)
  VALUES ('{NAME} parked {POSS} moon.', 'one builder caption ' || gen_random_uuid(), true, now(), 'legacy') RETURNING id \\gset
  INSERT INTO fact_gags (fact_id, slot, approved_content, approved_at, approved_before_example_sets)
  VALUES (:id, 1, '{"coreSceneOverride": "One person guides the moon into a parking space."}', now(), true);
  COMMIT;
  SELECT :id;`);
/** The AI Image is of this fact of the test's own instead: such a fact has too little to it to be drawn here. */
const ofFact = (slug: string, fact: string): void => {
  sql("UPDATE user_ai_images SET fact_id = :fact WHERE permalink_slug = :'slug';", { fact, slug });
};
/** Nothing on the caption step asks which picture, or which shape. */
async function asksNoPictureOrShape(page: Page): Promise<void> {
  await expect(source(page, "ai")).toHaveCount(0);
  await expect(source(page, "photo")).toHaveCount(0);
  await expect(page.getByRole("radio", { name: /horizontal|square|vertical/i })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /upload new|my photos|draw a new one|this ai image|used as your background/i })).toHaveCount(0);
}
const asksWho = (page: Page): Locator => page.getByRole("radio", { name: /^(me|someone else)$/i });

test("after an AI Image the caption step asks for no picture, person or layout, and saves the shape and name it was drawn with", async ({ browser }) => {
  const { page, email } = await onAPhone(browser, "words", { hypium: 1 });
  const image = await drawn(page, email, { friend: "Sam", shape: "square" });
  await obligation("PI-17", async () => {
    await carryOn(page).click();
    const asksOnlyForWords = async () => {
      await expect(save(page)).toBeEnabled(SOON);
      await expect(preview(page)).toBeVisible();
      await asksNoPictureOrShape(page);
      await expect(asksWho(page)).toHaveCount(0);
      // What is asked here and nowhere else stays.
      await expect(id(page, "overhype-visibility-public")).toHaveAttribute("aria-pressed", "true");
      await expect(id(page, "watermark-checkbox-input")).toBeChecked();
    };
    await asksOnlyForWords();
    // The same from the AI Image's own page.
    await page.goto(`/i/${image.slug}`);
    await turnInto(page).click();
    await asksOnlyForWords();
    await saveIt(page);
    expect(finishedOf(email)).toMatchObject([{ aiImageId: image.id, shape: "square", text: "Time waits for no one. Unless that person is Sam." }]);
  });
});

test("an AI Image keeps the name and pronouns it was drawn with when the member's profile changes, after a reload too", async ({ browser }) => {
  const { page, email } = await onAPhone(browser, "profile", { hypium: 1 });
  const fact = factWithPronouns();
  const image = await drawn(page, email);
  ofFact(image.slug, fact);
  sql("UPDATE users SET display_name = 'Renamed Person', pronouns = 'she/her' WHERE email = :'email';", { email });
  await obligation("PI-17", async () => {
    await page.goto(`/i/${image.slug}`);
    await turnInto(page).click();
    await expect(save(page)).toBeEnabled(SOON);
    await expect(asksWho(page)).toHaveCount(0);
    await page.reload();
    await saveIt(page);
    expect(finishedOf(email)).toMatchObject([{ aiImageId: image.id, text: "Casey Tester parked their moon." }]);
  });
});

test("an AI Image that recorded no name becomes an Overhype of the member without asking", async ({ browser }) => {
  const { page, email } = await onAPhone(browser, "unnamed", { hypium: 1 });
  const image = await drawn(page, email);
  sql(`UPDATE image_prompt_attempts SET member_subject = NULL, render_controls = render_controls - 'promptIdentity'
        WHERE user_id = (SELECT id FROM users WHERE email = :'email');`, { email });
  await obligation("PI-17", async () => {
    await page.goto(`/i/${image.slug}`);
    await turnInto(page).click();
    await expect(save(page)).toBeEnabled(SOON);
    await expect(asksWho(page)).toHaveCount(0);
    await saveIt(page);
    expect(finishedOf(email)).toMatchObject([{ aiImageId: image.id, text: "Time waits for no one. Unless that person is Casey Tester." }]);
  });
});

test("the caption step on an AI Image has its text controls open and Advanced options closed", async ({ browser }) => {
  const { page, email } = await onAPhone(browser, "open", { hypium: 1 });
  await drawn(page, email);
  await obligation("PI-18", async () => {
    await carryOn(page).click();
    await expect(save(page)).toBeEnabled(SOON);
    for (const name of SLIDERS) await expect(slider(page, name), `${name.source} is there on arrival`).toBeVisible();
    await expect(page.getByRole("button", { name: /advanced options/i })).toHaveAttribute("aria-expanded", "false");
    const size = await smaller(page);
    await saveIt(page);
    expect(textSaved(email).fontSize).toBe(size);
  });
});

test("on your own photo the picker comes straight after the choice of source, above who it is about and the layout", async ({ browser }) => {
  const { page } = await onAPhone(browser, "order");
  await page.goto(photoPage());
  await expect(source(page, "photo")).toBeChecked(SOON);
  await obligation("PI-15", async () => {
    const top = async (l: Locator) => (await boxOf(l.first())).y;
    const picker = await top(page.getByRole("button", { name: "Upload new" }));
    expect(picker, "below the choice of source").toBeGreaterThan(await top(source(page, "photo")));
    expect(picker, "above who it is about").toBeLessThan(await top(asksWho(page)));
    expect(picker, "above the layout").toBeLessThan(await top(id(page, "aspect-square")));
  });
});

test("pressing an interpretation selects it at once, and that is the one drawn", async ({ browser }) => {
  const { page, email } = await onAPhone(browser, "tap", { hypium: 1 });
  const second = sql("SELECT id FROM fact_gags WHERE fact_id = :fact AND slot = 2 AND removed_at IS NULL;", { fact: String(FACT) });
  await readyToDraw(page);
  await obligation("PI-16", async () => {
    const cards = id(page, "ai-picture-gag");
    await cards.nth(1).click();
    await expect(cards.nth(1)).toHaveAttribute("aria-current", "true", SOON);
    await expect(cards.nth(0)).not.toHaveAttribute("aria-current", "true");
    await page.waitForTimeout(500);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await draw(page).click();
    await expect.poll(() => sql("SELECT p.gag_id FROM image_prompt_attempts p JOIN users u ON u.id = p.user_id WHERE u.email = :'email' ORDER BY p.id DESC LIMIT 1;", { email }), SOON).toBe(second);
  });
});

test("an interpretation with no example picture shows its description on its card", async ({ browser }) => {
  const { page } = await onAPhone(browser, "described");
  await page.route(/\/api\/facts\/\d+\/picture-options/, async (r) => {
    const res = await r.fetch();
    const body = (await res.json()) as { gags: Array<{ examples: Record<string, string | null>; description: string | null }> };
    body.gags.forEach((g, i) => { g.examples = { male: null, female: null, pet: null }; g.description = `{NAME} holds clock number ${i + 1}.`; });
    await r.fulfill({ response: res, json: body });
  });
  await page.goto(drawPage());
  const cards = id(page, "ai-picture-gag");
  await expect(cards).toHaveCount(2, SOON);
  await obligation("PI-16", async () => {
    for (const n of [1, 2]) await expect(cards.nth(n - 1).getByText(new RegExp(`holds clock number ${n}`))).toBeVisible();
  });
});

test("My own photo opens on a photo, and choosing the AI Image again opens its caption as it was left", async ({ browser }) => {
  const { page, email } = await onAPhone(browser, "switch", { hypium: 2 });
  const other = await drawn(page, email);
  const image = await drawn(page, email);
  await obligation("PI-19", async () => {
    await carryOn(page).click();
    await textControls(page);
    const first = await valueOf(slider(page, /font size/i));
    const size = await smaller(page);
    const toMyPhoto = async () => {
      await page.goto(drawPage());
      await source(page, "photo").click();
      await expect(source(page, "photo")).toBeChecked(SOON);
      await expect(page.getByRole("button", { name: "Upload new" })).toBeVisible();
    };
    const opensAt = async (slug: string, sized: number) => {
      await fromTheLibrary(page, slug);
      await textControls(page);
      await expect.poll(() => valueOf(slider(page, /font size/i)), SOON).toBe(sized);
    };
    await toMyPhoto();
    await page.reload();
    await expect(source(page, "photo")).toBeChecked(SOON);
    await opensAt(image.slug, size);
    await opensAt(other.slug, first);
    // One made on a photo in between is made on the photo, and takes nothing of the caption with it.
    await toMyPhoto();
    await upload(page);
    await saveIt(page);
    expect(finishedOf(email)).toMatchObject([{ aiImageId: "" }]);
    await page.goto(`/i/${image.slug}`);
    await turnInto(page).click();
    await textControls(page);
    await expect.poll(() => valueOf(slider(page, /font size/i)), SOON).toBe(size);
    await saveIt(page);
    expect(finishedOf(email)[0]).toMatchObject({ aiImageId: image.id });
    expect(textSaved(email).fontSize).toBe(size);
    expect(other.id).not.toBe(image.id);
  });
});

test("a fact with nothing to draw opens on a photo with an AI Image's caption unfinished, and still offers that image", async ({ browser }) => {
  const { page, email } = await onAPhone(browser, "undrawable", { hypium: 1 });
  const fact = ownFact();
  const image = await drawn(page, email);
  ofFact(image.slug, fact);
  await obligation("PI-19", async () => {
    await page.goto(`/i/${image.slug}`);
    await turnInto(page).click();
    await textControls(page);
    const size = await smaller(page);
    await nothingToDraw(page, fact);
    await page.goto(drawPage(fact));
    await expect(source(page, "photo")).toBeChecked(SOON);
    await expect(page.getByRole("button", { name: "Upload new" })).toBeVisible();
    await fromTheLibrary(page, image.slug);
    await textControls(page);
    await expect.poll(() => valueOf(slider(page, /font size/i)), SOON).toBe(size);
    await saveIt(page);
    expect(finishedOf(email)).toMatchObject([{ aiImageId: image.id }]);
  });
});

test("Make your own on somebody's photo Overhype opens on a photo with an AI Image's caption unfinished", async ({ browser }) => {
  const maker = await onAPhone(browser, "sharer");
  await maker.page.goto(photoPage());
  await upload(maker.page);
  const shared = await saveIt(maker.page);
  const { page, email } = await onAPhone(browser, "inspired", { hypium: 1 });
  await drawn(page, email);
  await obligation("PI-19", async () => {
    await carryOn(page).click();
    await textControls(page);
    await smaller(page);
    await page.goto(shared);
    await page.getByRole("link", { name: /make your own/i }).or(page.getByRole("button", { name: /make your own/i })).first().click();
    await expect(source(page, "photo")).toBeChecked(SOON);
    await expect(page.getByRole("button", { name: "Upload new" })).toBeVisible();
  });
});

test("a pet's or friend's name takes no character a caption cannot carry, and says so", async ({ browser }) => {
  const { page } = await onAPhone(browser, "names", { hypium: 1 });
  await page.route(/\/api\/users\/me\/uploads\/subject-check/, async (route) => {
    const asked = route.request();
    const of = asked.method() === "GET" ? new URL(asked.url()).searchParams.get("path") : (asked.postDataJSON() as { path: string }).path;
    await route.fulfill({ json: { path: of, subjectCheck: { state: "checked", subject: "pet" } } });
  });
  await page.goto(drawPage());
  await upload(page, "pet.jpg");
  const pet = id(page, "ai-picture-pet-name");
  await expect(pet).toBeVisible(SOON);
  const takes = async (name: Locator) => {
    await name.fill("Mango 🐾");
    await expect(name).toHaveValue(/^Mango ?$/);
    await expect(id(page, "name-field-hint")).toBeVisible();
  };
  await obligation("PI-20", async () => {
    await takes(pet);
    await page.getByRole("radio", { name: /^someone else$/i }).or(page.getByRole("button", { name: /^someone else$/i })).first().click();
    await takes(id(page, "ai-picture-someone-name"));
  });
});

test("an AI Image's caption comes back as it was left, after a reload and after Pricing", async ({ browser }) => {
  const { page, email } = await onAPhone(browser, "return", { hypium: 1 });
  const image = await drawn(page, email, { friend: "Sam", shape: "square" });
  await obligation("MNC-13", async () => {
    await carryOn(page).click();
    await textControls(page);
    const size = await smaller(page);
    const asLeft = async (when: string) => {
      await textControls(page);
      await expect.poll(() => valueOf(slider(page, /font size/i)), { message: when, ...SOON }).toBe(size);
    };
    await page.reload();
    await asLeft("after a reload");
    await id(page, "watermark-upgrade").click();
    await takeOffer(page);
    await goBack(page);
    await asLeft("after Pricing");
    await saveIt(page);
    expect(finishedOf(email)).toMatchObject([{ aiImageId: image.id, shape: "square", text: "Time waits for no one. Unless that person is Sam." }]);
    expect(textSaved(email).fontSize).toBe(size);
  });
});

test("an AI Image's audience and watermark come back as a Legendary member left them", async ({ browser }) => {
  const { page, email } = await onAPhone(browser, "audience", { legendary: true });
  giveHypium(email, 1);
  await drawn(page, email);
  await obligation("MNC-13", async () => {
    await carryOn(page).click();
    await expect(save(page)).toBeEnabled(SOON);
    await id(page, "overhype-visibility-private").click();
    await id(page, "watermark-checkbox-input").uncheck();
    await aMoment(page);
    await page.reload();
    await expect(id(page, "overhype-visibility-private")).toHaveAttribute("aria-pressed", "true", SOON);
    await expect(id(page, "watermark-checkbox-input")).not.toBeChecked();
    await saveIt(page);
    expect(finishedOf(email)).toMatchObject([{ isPublic: false, watermark: "false" }]);
  });
});

test("your own photo still asks who it is about and for the layout, and saves both", async ({ browser }) => {
  const { page, email } = await onAPhone(browser, "asks");
  await obligation("MNC-14", async () => {
    await page.goto(photoPage(OTHER_FACT));
    await upload(page);
    await id(page, "aspect-square").click();
    await page.getByRole("radio", { name: /^someone else$/i }).click();
    await expect(save(page)).toBeDisabled();
    await page.getByRole("textbox", { name: /their name/i }).fill("Robin");
    await saveIt(page);
    expect(finishedOf(email)).toMatchObject([{ aiImageId: "", shape: "square", text: expect.stringContaining("Robin") as string }]);
  });
});
