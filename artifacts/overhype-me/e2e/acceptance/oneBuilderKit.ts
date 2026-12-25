/**
 * What the one-builder acceptance tests share (docs/plans/PLAN_ONE_BUILDER.md,
 * Issue #2295). LOCKED with them: .agents/acceptance/one-builder.json lists it.
 *
 * The stack and its people are purchaseKit.ts's: the real server, whose AI
 * answers are scripted, so an AI Image is really drawn, charged for and kept.
 *
 * Several of these tests hold a protection that must be true before the build
 * and after it, so the steps they share accept either journey: the old
 * button's words or the new, a finished drawing that opens its own page or the
 * caption step. What the new journey must be is asserted only in the tests
 * that own it. What those need beyond words and roles is one thing: the first
 * step's two sources are radios inside `picture-source`.
 */
import type { Browser, Locator, Page } from "@playwright/test";
import { brandOrangeRgb } from "../helpers/brandTokens";
import { confirmPhoto } from "../helpers/photoConfirmation";
import { expect } from "./fixture";
import { FACT, PHOTO, account, newBrowser, newPhoto, signInHere, sql, type MemberOptions, type Person } from "./purchaseKit";

/** Shorter than a test's own limit, so something unbuilt fails inside its obligation step. */
export const SOON = { timeout: 15_000 };
/** A drawing on a loaded machine, its checks included. */
export const DRAWN = { timeout: 90_000 };
export const PHONE = { width: 390, height: 844 };
export const COMPUTER = { width: 1440, height: 900 };

export const id = (page: Page, testId: string): Locator => page.getByTestId(testId);
export const drawPage = (fact: number | string = FACT): string => `/facts/${fact}/ai-image`;
export const photoPage = (fact: number | string = FACT): string => `/facts/${fact}/overhype`;
export const pathOf = (page: Page): string => new URL(page.url()).pathname;

// ── The builder ──────────────────────────────────────────────────────

/** The caption step's save button, by the old words or the new. */
export const save = (page: Page): Locator => page.getByRole("button", { name: /^make my (meme|overhype)$/i });
/** The caption step's preview: the one canvas labelled as a preview. */
export const preview = (page: Page): Locator => page.locator('canvas[aria-label$="preview" i]');
export const draw = (page: Page): Locator => id(page, "ai-picture-confirm");
export const carryOn = (page: Page): Locator => id(page, "ai-picture-continue");
/** The drawing form, by its first question. */
export const onTheForm = (page: Page): Promise<void> => expect(id(page, "ai-picture-who")).toBeVisible(SOON);
/** The photo builder: a photo to choose, and an Overhype to make of it. */
export async function onThePhotoBuilder(page: Page): Promise<void> {
  await expect(save(page)).toBeVisible(SOON);
  await expect(page.getByRole("button", { name: "Upload new" })).toBeVisible(SOON);
}
/** A choice between an AI Image and the member's own photo, which no screen asks for. */
export const source = (page: Page): Locator => page.getByRole("radio", { name: /AI Image|own photo/i });

/** Choose a photo nobody has uploaded before. */
export async function upload(page: Page, name = "photo.jpg"): Promise<void> {
  await page.getByRole("button", { name: "Upload new" }).click();
  await page.locator('input[type="file"]').first().setInputFiles(newPhoto(name));
  await confirmPhoto(page);
}

export interface Drawing { fact?: number | string; shape?: "landscape" | "square" | "portrait"; friend?: string }
/** The drawing step filled in, ready to press: of the member, or of a friend. */
export async function readyToDraw(page: Page, o: Drawing = {}): Promise<void> {
  await page.goto(drawPage(o.fact));
  if (o.friend) {
    await id(page, "ai-picture-who-someone").click();
    await id(page, "ai-picture-someone-name").fill(o.friend);
    await id(page, "ai-picture-someone-pronouns").selectOption("she/her");
  } else {
    await id(page, "ai-picture-who-me").click();
  }
  await upload(page);
  if (o.shape) await id(page, `aspect-${o.shape}`).click();
  if (o.friend) await id(page, "ai-picture-consent-box").check(SOON);
  await expect(draw(page)).toBeEnabled(DRAWN);
}

export interface AiImage { id: string; slug: string; isPublic: boolean }
/** The member's AI Images, newest first, as the server holds them. */
export function imagesOf(email: string): AiImage[] {
  const rows = sql(
    `SELECT i.id || ' ' || i.permalink_slug || ' ' || i.is_public FROM user_ai_images i JOIN users u ON u.id = i.user_id
      WHERE u.email = :'email' AND i.image_type = 'member_picture' AND i.deleted_at IS NULL ORDER BY i.id DESC;`, { email });
  return rows.split("\n").filter(Boolean).map((r) => { const [i, s, p] = r.split(" "); return { id: i!, slug: s!, isPublic: p === "true" }; });
}

/** Draws one and waits until its reveal has ended and Continue is offered; the server then holds it. */
export async function drawn(page: Page, email: string, o: Drawing = {}): Promise<AiImage> {
  const before = imagesOf(email).length;
  await readyToDraw(page, o);
  await draw(page).click();
  await expect(carryOn(page)).toBeVisible(DRAWN);
  await expect.poll(() => imagesOf(email).length, DRAWN).toBe(before + 1);
  return imagesOf(email)[0]!;
}

export interface Finished { id: string; slug: string; isPublic: boolean; aiImageId: string; shape: string; text: string; watermark: string }
/** The member's finished Overhypes, newest first, deleted ones left out. */
export function finishedOf(email: string): Finished[] {
  return JSON.parse(sql(
    `SELECT coalesce(json_agg(json_build_object('id', m.id::text, 'slug', m.permalink_slug, 'isPublic', m.is_public, 'aiImageId', coalesce(m.image_source->>'aiImageId', ''),
        'shape', m.aspect_ratio, 'text', m.rendered_fact_text, 'watermark', coalesce(m.watermark::text, '')) ORDER BY m.id DESC), '[]')
       FROM overhypes m JOIN users u ON u.id = m.created_by_id WHERE u.email = :'email' AND m.deleted_at IS NULL;`, { email })) as Finished[];
}

/** Press the save button and be on the finished item's page. */
export async function saveIt(page: Page): Promise<string> {
  await expect(save(page)).toBeEnabled(SOON);
  await save(page).click();
  await page.waitForURL(/\/o\/[^/?#]+/);
  return pathOf(page);
}

// ── The finished pages ───────────────────────────────────────────────

export const shareWindow = (page: Page): Locator => id(page, "overhype-share-modal");
export const madePublic = (page: Page, kind: "overhype" | "ai-image"): Locator => id(page, `${kind}-make-public`);
/** An AI Image's step into the caption, by the old words or the new. */
export const turnInto = (page: Page): Locator => page.getByRole("button", { name: /^turn this into (a meme|an overhype)$/i });

/** Opens the Library on whichever of its tabs holds this item, and answers its tile. */
export async function inLibrary(page: Page, address: string): Promise<Locator> {
  await page.goto("/library");
  const link = page.locator(`main a[href="${address}"]`).first();
  const tabs = page.locator("main").getByRole("button", { name: /^(my |ai images|overhypes)/i });
  await expect(tabs.first()).toBeVisible();
  for (let i = 0; i < await tabs.count(); i += 1) {
    await tabs.nth(i).click();
    if (await link.waitFor({ state: "visible", timeout: 4_000 }).then(() => true, () => false)) {
      return page.locator('[data-testid^="owner-tile-"]').filter({ has: page.locator(`a[href="${address}"]`) }).first();
    }
  }
  throw new Error(`${address} is on no tab of the Library`);
}

/** What someone opening this address is given: the item, or a refusal. */
export async function opensFor(page: Page, address: string): Promise<boolean> {
  const [, kind, slug] = address.split("/");
  const res = await page.request.get(`/api/${kind === "i" ? "ai-images" : "overhypes"}/${slug}`);
  await page.goto(address);
  const shown = id(page, kind === "i" ? "ai-image-image" : "overhype-image");
  if (res.ok()) await expect(shown).toBeVisible(SOON);
  else { await expect(page.locator("main")).not.toBeEmpty(); await expect(shown).toHaveCount(0); }
  return res.ok();
}

// ── What a screen says ───────────────────────────────────────────────

/** Every word the page and its open dialogs show or tell a screen reader. */
export async function wordsOf(page: Page): Promise<string> {
  return page.evaluate(() => {
    const roots = [...document.querySelectorAll<HTMLElement>('main, [role="dialog"], [role="alertdialog"], [role="menu"], [data-testid="help-tip-content"]')];
    const named = roots.flatMap((r) => [r, ...r.querySelectorAll<HTMLElement>("*")])
      .filter((el) => el.checkVisibility())
      .flatMap((el) => ["aria-label", "title", "placeholder", "alt", "aria-description"].map((a) => el.getAttribute(a) ?? ""));
    return [document.title, ...roots.map((r) => r.innerText), ...named].filter(Boolean).join("\n");
  });
}
/** The screen never calls anything a meme. */
export async function saysNoOldWord(page: Page, where: string): Promise<void> {
  const lines = (await wordsOf(page)).split("\n").filter((l) => /\bmemes?\b/i.test(l));
  expect(lines, `${where} never says "meme"`).toEqual([]);
}

/** This is the page's one orange button, and the other is not. */
export async function leads(primary: Locator, quiet: Locator): Promise<void> {
  const fill = (l: Locator) => l.evaluate((el) => getComputedStyle(el).backgroundColor);
  await expect.poll(() => fill(primary), { message: "the primary button is orange", ...SOON }).toBe(brandOrangeRgb());
  await expect(quiet).toBeVisible();
  expect(await fill(quiet), "the quiet step is not").not.toBe(brandOrangeRgb());
}

/** The button is wholly on screen and nothing covers it. */
export async function onScreen(button: Locator, when: string): Promise<void> {
  await expect(button, when).toBeInViewport({ ratio: 0.99, ...SOON });
  await expect.poll(() => button.evaluate((el) => {
    const b = el.getBoundingClientRect();
    const top = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
    return !!top && (el === top || el.contains(top));
  }), { message: `${when}: nothing covers it`, ...SOON }).toBe(true);
}
/** At the top, half way and the end of the page, the button stays on screen; the page is longer than the screen, or it would prove nothing. */
export async function staysOnScreen(page: Page, button: Locator, what: string): Promise<void> {
  const far = () => page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
  await expect.poll(far, { message: `${what} scrolls`, ...SOON }).toBeGreaterThan(100);
  for (const part of [0, 0.5, 1]) {
    await page.evaluate((p) => window.scrollTo(0, (document.documentElement.scrollHeight - innerHeight) * p), part);
    await onScreen(button, `${what}, scrolled ${part * 100}%`);
  }
  await page.evaluate(() => window.scrollTo(0, 0));
}

// ── Facts and people of a test's own ─────────────────────────────────

/** A live fact of this test's own, with the approved gag every live fact has. */
export function ownFact(): string {
  return sql(`
    BEGIN;
    INSERT INTO facts (text, canonical_text, is_active, approved_at, approval_source)
    VALUES ('{NAME} parallel parked the moon.', 'one builder ' || gen_random_uuid(), true, now(), 'legacy') RETURNING id \\gset
    INSERT INTO fact_gags (fact_id, slot, approved_content, approved_at, approved_before_example_sets)
    VALUES (:id, 1, '{"coreSceneOverride": "One person guides the moon into a parking space."}', now(), true);
    COMMIT;
    SELECT :id;`);
}

/** The server says this fact has nothing to draw: the database keeps no live fact without a gag, but one can be waiting for its description. */
export async function nothingToDraw(page: Page, fact: string): Promise<void> {
  await page.route(new RegExp(`/api/facts/${fact}(/picture-options)?(\\?|$)`), async (r) => {
    const res = await r.fetch();
    const body = (await res.json()) as Record<string, unknown>;
    await r.fulfill({ response: res, json: "gags" in body ? { ...body, gags: [], choice: false } : { ...body, canDrawAiImage: false } });
  });
}

/** A member who arrives at `address` signed out and signs in from there. */
export async function arrivesSignedOut(browser: Browser, label: string, address: string, opts: MemberOptions = {}): Promise<Person> {
  const person = await newBrowser(browser, account(label, opts));
  await person.page.goto(address);
  await person.page.waitForURL(/\/(signup|login)/);
  await signInHere(person.page, person.email);
  return person;
}

export const EXAMPLE = "/api/member-pictures/examples/999999/image";
/** Gives every gag an example picture, as an approved one has. */
export async function withExamples(page: Page): Promise<void> {
  await page.route((u) => u.pathname === EXAMPLE, (r) => r.fulfill({ path: PHOTO, contentType: "image/jpeg" }));
  await page.route(/\/api\/facts\/\d+\/picture-options/, async (r) => {
    const res = await r.fetch();
    const body = (await res.json()) as { gags: Array<{ examples: Record<string, string | null> }> };
    for (const g of body.gags) g.examples = { male: EXAMPLE, female: EXAMPLE, pet: EXAMPLE };
    await r.fulfill({ response: res, json: body });
  });
}
