/**
 * What the acceptance tests of "One name everywhere" share
 * (docs/plans/PLAN_OVERHYPE_RENAME.md, Issue #2297). LOCKED with them:
 * .agents/acceptance/overhype-rename.json lists it.
 *
 * Two things are renamed, one after the other: the bare AI picture (an AI
 * Image) and the finished, captioned thing (an Overhype). Several of these
 * tests hold a protection that must be true before, between and after the two,
 * so nothing here types an address, a test id or a stored name that one of the
 * renames replaces:
 *   - an item is reached by the link the product itself gives for it;
 *   - a part of a page is found by its own name, whatever word stands before it;
 *   - the database's own tables and columns say what a row is called today.
 * What the new names must BE is asserted only in the tests that own it.
 *
 * The stack and its people are purchaseKit.ts's: the real server, whose AI
 * answers are scripted, so an AI Image is really drawn, charged for and kept.
 */
import { execFileSync } from "node:child_process";
import { createHash, randomInt } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Browser, Locator, Page } from "@playwright/test";
import { expect as baseExpect } from "./fixture";
import { confirmPhoto } from "../helpers/photoConfirmation";
import { FACT, newPhoto, sql, type Person } from "./purchaseKit";

/** Shorter than a test's own limit, so something unbuilt fails inside its obligation step. */
export const SOON = { timeout: 15_000 };
/** A drawing on a loaded machine, its checks included. */
export const DRAWN = { timeout: 90_000 };
export const expect = baseExpect.configure({ timeout: SOON.timeout });

// ── What the database calls the two kinds today ──────────────────────

export type Kind = "finished" | "aiImage";

interface Names { table: string; kind: string; column: string }
let read: Record<Kind, Names> | null = null;
/** The table, stored kind and referring column of each kind, as the schema has them now. */
export function names(): Record<Kind, Names> {
  if (!read) {
    const [finished, ai] = sql(`SELECT (to_regclass('public.overhypes') IS NOT NULL)::text || ' ' ||
      EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'share_intents' AND column_name = 'ai_image_id')::text;`).split(" ");
    read = {
      finished: finished === "true" ? { table: "overhypes", kind: "overhype", column: "overhype_id" } : { table: "memes", kind: "meme", column: "meme_id" },
      aiImage: ai === "true" ? { table: "user_ai_images", kind: "ai_image", column: "ai_image_id" } : { table: "user_ai_images", kind: "overhype", column: "overhype_id" },
    };
  }
  return read;
}

export interface Item { kind: Kind; id: string; slug: string }

/** The member's items of one kind, newest first, deleted ones left out. */
export function itemsOf(email: string, kind: Kind): Item[] {
  const rows = sql(kind === "finished"
    ? `SELECT m.id || ' ' || m.permalink_slug FROM ${names().finished.table} m JOIN users u ON u.id = m.created_by_id WHERE u.email = :'email' AND m.deleted_at IS NULL ORDER BY m.id DESC;`
    : `SELECT i.id || ' ' || i.permalink_slug FROM user_ai_images i JOIN users u ON u.id = i.user_id
        WHERE u.email = :'email' AND i.image_type = 'member_picture' AND i.deleted_at IS NULL ORDER BY i.id DESC;`, { email });
  return rows.split("\n").filter(Boolean).map((r) => { const [id, slug] = r.split(" "); return { kind, id: id!, slug: slug! }; });
}

export const setPublic = (i: Item, to: boolean): string =>
  sql(`UPDATE ${names()[i.kind].table} SET is_public = :'to'::boolean WHERE id = :id;`, { id: i.id, to: String(to) });

/** One value about an item, as its own row holds it. */
export const column = (i: Item, name: string): string => sql(`SELECT ${name} FROM ${names()[i.kind].table} WHERE id = :id;`, { id: i.id });

// ── Pages ────────────────────────────────────────────────────────────

/** A part of an item's page, tile or window, by its own name: its prefix is the kind's word, which changes. */
export const part = (page: Page | Locator, name: string): Locator => page.getByTestId(new RegExp(`^(meme|overhype|ai-image)-${name}$`));
/**
 * The page has what it asked for: nothing on it says it is loading, and its words have stopped changing. Read from the page and not from its
 * network, because a press that changes the screen without a page load starts requests the browser's own "idle" no longer waits for.
 * A page that never rests (a drawing followed) is read as it stands after a while.
 */
export async function settled(page: Page): Promise<void> {
  await page.waitForLoadState("networkidle", { timeout: 4_000 }).catch(() => undefined);
  let last = "", still = 0;
  for (let i = 0; i < 40 && still < 3; i += 1) {
    await page.waitForTimeout(200);
    const now = await page.evaluate(() => {
      const busy = [...document.querySelectorAll('.animate-pulse, .animate-spin, [aria-busy="true"]')].some((el) => el.checkVisibility()) || /\b(Loading|Searching)…/.test(document.body.innerText);
      return busy ? "" : `${location.href}\n${document.body.innerText}\n${document.querySelectorAll("main a[href], main img").length}`;
    });
    still = now && now === last ? still + 1 : 0;
    last = now;
  }
}
export const pathOf = (page: Page): string => new URL(page.url()).pathname;
export const slugAt = (page: Page): string => pathOf(page).split("/").pop()!;
/** The item's picture, large on its own page. */
export const picture = (page: Page): Locator => part(page, "image");
export const dialog = (page: Page): Locator => page.getByRole("dialog").or(page.getByRole("alertdialog"));
export const tabs = (page: Page): Locator => page.locator("main").getByRole("button", { name: /^(my |liked|submissions|search history|recently deleted)/i });

/** The tile of an item in whichever Library collection holds it, and the address its link leads to. */
export async function inLibrary(page: Page, slug: string): Promise<{ tile: Locator; address: string; tab: string }> {
  await page.goto("/library");
  const link = page.locator(`main a[href$="/${slug}"]`).first();
  await expect(tabs(page).first()).toBeVisible();
  for (let i = 0; i < 3; i += 1) {
    const tab = tabs(page).nth(i);
    await tab.click();
    if (await link.waitFor({ state: "visible", timeout: 5_000 }).then(() => true, () => false)) {
      const address = (await link.getAttribute("href"))!;
      return { tile: page.locator('[data-testid^="owner-tile-"]').filter({ has: page.locator(`a[href="${address}"]`) }).first(), address, tab: (await tab.innerText()).trim() };
    }
  }
  throw new Error(`nothing in the Library leads to ${slug}`);
}
/** Where the product says this item is: the link on its owner's own tile. */
export const addressOf = async (owner: Page, i: Item): Promise<string> => (await inLibrary(owner, i.slug)).address;

/** Whether someone opening this address is shown the item's picture. */
export async function opensFor(page: Page, address: string): Promise<boolean> {
  await page.goto(address);
  // The dead ends' own words rotate, so what tells them apart is that no picture is shown and the page has settled on a heading.
  await expect(picture(page).or(page.locator("main").getByRole("heading")).first()).toBeVisible();
  await settled(page);
  return picture(page).isVisible();
}

/** The picture's bytes as this person's browser gets them from the page that is open: a fingerprint, or the refusal's status. */
export async function bytesShown(page: Page): Promise<string> {
  const src = await picture(page).getAttribute("src");
  const res = await page.request.get(src!);
  expect(res.ok(), `the picture at ${src} is served`).toBe(true);
  return createHash("sha256").update(await res.body()).digest("hex");
}

// ── Words ────────────────────────────────────────────────────────────

/** Every word the page shows or tells a screen reader, the header, footer, menus and open windows included; `within` narrows it. */
export async function wordsOf(page: Page, within = "body"): Promise<string> {
  return page.evaluate((selector) => {
    const roots = [...document.querySelectorAll<HTMLElement>(selector)];
    const named = roots.flatMap((r) => [r, ...r.querySelectorAll<HTMLElement>("*")])
      .filter((el) => el.checkVisibility())
      .flatMap((el) => ["aria-label", "title", "placeholder", "alt", "aria-description"].map((a) => el.getAttribute(a) ?? ""));
    return [document.title, ...roots.map((r) => r.innerText), ...named].filter(Boolean).join("\n");
  }, within);
}
const MEME = /memes?(?![a-z])/i;
/** The lines that call something a meme, however it is spelt: plurals, possessives and hyphenated words too. */
export const memeLines = (text: string): string[] => text.split("\n").map((l) => l.trim()).filter((l) => MEME.test(l.replace(/internet[ _]memes?/gi, "")));

/** What people write in these tests that holds the word: theirs, so it stays, on whichever screen another test's reading meets it. */
export const WRITTEN = { fact: "invented the meme before breakfast", tag: "memelord", comment: "This meme writes itself.", name: "Memes McMeme" };
const without = (text: string, words: string): string => text.replace(new RegExp(words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), "");

/**
 * What many screens say, gathered before anything is judged, so a failure names every screen that still
 * uses the old word and not only the first.
 */
export class Said {
  private readonly wrong: string[] = [];
  private heard = 0;
  /** Judged once the words a person wrote are taken out. */
  text(where: string, text: string): void {
    this.heard += 1;
    const ours = Object.values(WRITTEN).reduce(without, text);
    this.wrong.push(...new Set(memeLines(ours).map((l) => `${where}: ${l.slice(0, 160)}`)));
  }
  async page(page: Page, where: string, within?: string): Promise<void> {
    this.text(where, await wordsOf(page, within));
  }
  /** Open an address, wait until it shows what proves it is that screen, and read it. */
  async screen(page: Page, address: string, shows: RegExp | Locator, within?: string): Promise<void> {
    await page.goto(address);
    await expect(shows instanceof RegExp ? page.getByText(shows).filter({ visible: true }).first() : shows.first(), `${address} is the screen meant`).toBeVisible();
    await settled(page);
    await this.page(page, address, within);
  }
  /** Nothing read said "meme", and at least `atLeast` things were read. */
  never(atLeast: number): void {
    expect(this.heard, "every screen meant was read").toBeGreaterThanOrEqual(atLeast);
    expect(this.wrong, "nothing product-written says \"meme\"").toEqual([]);
  }
}

// ── Making ───────────────────────────────────────────────────────────

export const save = (page: Page): Locator => page.getByRole("button", { name: /^make my overhype$/i });
export const draw = (page: Page): Locator => page.getByTestId("ai-picture-confirm");
export const carryOn = (page: Page): Locator => page.getByTestId("ai-picture-continue");
export const progress = (page: Page): Locator => page.getByTestId("ai-picture-drawing-progress");
export const source = (page: Page, which: "ai" | "photo"): Locator =>
  page.getByTestId("picture-source").getByRole("radio", { name: which === "ai" ? /AI Image/ : /own photo/i });

/** Opens the builder as a person does: the fact's one button, then the picture they want. */
export async function build(page: Page, which: "ai" | "photo", fact: number | string = FACT): Promise<void> {
  await page.goto(`/facts/${fact}`);
  await page.locator("main").getByRole("button", { name: /^overhype me$/i }).first().click();
  await source(page, which).click();
  await expect(source(page, which)).toBeChecked();
}
/** Choose a photo nobody has uploaded before. */
export async function upload(page: Page, name = "photo.jpg"): Promise<void> {
  await page.getByRole("button", { name: "Upload new" }).click();
  await page.locator('input[type="file"]').first().setInputFiles(newPhoto(name));
  await confirmPhoto(page);
}
/** Ready to press: the drawing step, filled in with a photo of the member. */
export async function readyToDraw(page: Page, fact?: number | string): Promise<void> {
  await build(page, "ai", fact);
  await page.getByTestId("ai-picture-who-me").click();
  await upload(page);
  await expect(draw(page)).toBeEnabled(DRAWN);
}
/** Draws an AI Image and waits until it is finished and kept. */
export async function drawn({ page, email }: Person, fact?: number | string): Promise<Item> {
  const before = itemsOf(email, "aiImage").length;
  await readyToDraw(page, fact);
  await draw(page).click();
  await expect(carryOn(page)).toBeVisible(DRAWN);
  await expect.poll(() => itemsOf(email, "aiImage").length, DRAWN).toBe(before + 1);
  return itemsOf(email, "aiImage")[0]!;
}
/** An AI Image of a fact of this test's own. Drawn from a fact the scripted AI knows, then moved: a new fact's first drawing waits on work these tests are not about. */
export async function drawnOf(person: Person, fact: string): Promise<Item> {
  const image = await drawn(person);
  sql("UPDATE user_ai_images SET fact_id = :fact WHERE id = :id;", { fact, id: image.id });
  return image;
}
/** Press the save button and be on the finished Overhype's page. */
export async function saveIt({ page, email }: Person): Promise<Item> {
  const before = itemsOf(email, "finished").length;
  await expect(save(page)).toBeEnabled();
  await save(page).click();
  await expect.poll(() => itemsOf(email, "finished").length, SOON).toBe(before + 1);
  const made = itemsOf(email, "finished")[0]!;
  await page.waitForURL((u) => u.pathname.endsWith(`/${made.slug}`));
  return made;
}
/** A finished Overhype on the member's own photo. */
export async function onAPhoto(person: Person, fact?: number | string): Promise<Item> {
  await build(person.page, "photo", fact);
  await upload(person.page);
  return saveIt(person);
}
/** A finished Overhype on this AI Image, by the button on its page. */
export async function onAnAiImage(person: Person, image: Item): Promise<Item> {
  await person.page.goto(await addressOf(person.page, image));
  await person.page.getByRole("button", { name: /^turn this into an overhype$/i }).click();
  return saveIt(person);
}

// ── Two items, one number ────────────────────────────────────────────

/**
 * A finished Overhype and an AI Image of one member that share a numeric id, which two tables allow and a
 * rename must survive. Made as members make them, then given the one number before anything refers to either.
 */
export async function twins(person: Person): Promise<Record<Kind, Item>> {
  const aiImage = await drawn(person);
  const finished = await onAPhoto(person);
  const id = String(randomInt(1_000_000_000, 2_000_000_000));
  sql(`UPDATE user_ai_images SET id = :to WHERE id = :from;`, { from: aiImage.id, to: id });
  sql(`UPDATE ${names().finished.table} SET id = :to WHERE id = :from;`, { from: finished.id, to: id });
  setPublic({ ...aiImage, id }, true);
  return { aiImage: { ...aiImage, id }, finished: { ...finished, id } };
}

// ── News ─────────────────────────────────────────────────────────────

/**
 * Writes the news of this member's finished drawings now. The server does it every five minutes, from its first pass on, by the same function:
 * a test neither waits for that nor depends on having started after it.
 */
export function writeNews(email: string): void {
  const dir = process.env["E2E_PURCHASE_CONTROL_DIR"]!;
  const read = (name: string) => fs.readFileSync(path.join(dir, name), "utf8").trim();
  const id = sql("SELECT id FROM users WHERE email = :'email';", { email });
  execFileSync(process.execPath, ["--import", "tsx/esm", "-e", `(async () => {
    const { recordSpan } = await import("./src/lib/activityPass.ts");
    await recordSpan({ from: new Date(Date.now() - 3600_000), to: new Date(Date.now() + 1_000), users: [process.env.MEMBER] });
  })().then(() => process.exit(0), (err) => { console.error(err); process.exit(1); });`], {
    cwd: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../api-server"), encoding: "utf8",
    env: {
      PATH: process.env["PATH"], HOME: process.env["HOME"], NODE_ENV: "development", DATABASE_URL: read("database-url"), STORAGE_BACKEND: "local-double",
      STORAGE_DOUBLE_DIR: read("storage-dir"), PRIVATE_OBJECT_DIR: "/acceptance-bucket/private", PUBLIC_OBJECT_SEARCH_PATHS: "/acceptance-bucket/public", MEMBER: id,
    },
  });
}

// ── What other people do to an item ──────────────────────────────────

/** React to the item whose page is open. */
export async function react(page: Page, reaction: "like" | "fire" | "laugh"): Promise<void> {
  const answered = page.waitForResponse((r) => r.request().method() === "PUT" && r.url().includes("/api/reactions/"));
  await page.locator("main").getByTestId(`reaction-${reaction}`).click();
  expect((await answered).status(), "the reaction is taken").toBe(200);
}

/** Share the item whose page is open by copying its link, and answer the link. */
export async function shareLink(page: Page): Promise<string> {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  if (!(await dialog(page).isVisible())) await page.locator("main").getByRole("button", { name: "Share", exact: true }).click();
  await page.evaluate(() => navigator.clipboard.writeText(""));
  await dialog(page).getByRole("button", { name: "Copy link", exact: true }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toMatch(/^http/);
  return page.evaluate(() => navigator.clipboard.readText());
}

/** This browser's next report comes from an address of its own: reports are limited by address, and every test here shares one machine. */
export async function fromItsOwnAddress(page: Page): Promise<void> {
  const address = `91.${randomInt(1, 255)}.${randomInt(1, 255)}.${randomInt(1, 255)}`;
  await page.unroute(/\/api\/reports\/legal$/);
  await page.route(/\/api\/reports\/legal$/, (r) => r.continue({ headers: { ...r.request().headers(), "x-forwarded-for": address } }));
}
/** The report this page has just sent, by the reference it shows its sender: other tests report things at the same time. */
export async function reportSent(page: Page): Promise<string> {
  const thanks = page.getByTestId("report-done");
  await expect(thanks, "the report arrived").toBeVisible();
  const reference = (await thanks.innerText()).match(/reference R-([0-9A-Z]+)/)?.[1];
  expect(reference, "the page gives the report's reference").toBeTruthy();
  return String(parseInt(reference!, 36));
}
/** Someone says the item at this address is an intimate picture of them, without their permission: it is hidden at once. Answers the report. */
export async function reportAsMe(page: Page, address: string): Promise<string> {
  await fromItsOwnAddress(page);
  await page.goto(`/report?category=about_me&link=${encodeURIComponent(new URL(address, page.url()).href)}`);
  await page.getByRole("checkbox", { name: /intimate/i }).check();
  await page.getByRole("checkbox", { name: /good faith/i }).check();
  await page.getByLabel(/^signature/i).fill("Casey Tester");
  // The signed-in member's name and email fill in once their account has loaded; sent before that, the form is refused.
  for (const field of [/^your name/i, /^your email/i]) await expect(page.getByLabel(field), "filled in from the account").toHaveValue(/\S/);
  await page.getByTestId("report-submit").click();
  return reportSent(page);
}

/** David, signed in to the admin console. */
export async function admin(browser: Browser): Promise<Page> {
  const context = await browser.newContext({ baseURL: process.env["E2E_BASE_URL"] });
  expect((await context.request.post("/api/auth/dev-admin-login")).ok(), "the admin signs in").toBe(true);
  const page = await context.newPage();
  page.setDefaultTimeout(SOON.timeout);
  return page;
}
/** Decide a report on the Reports screen. */
export async function decide(page: Page, reportId: string, decision: "uphold" | "dismiss"): Promise<void> {
  await page.goto(`/admin/reports?report=${reportId}`);
  const card = page.getByTestId("report-card");
  await expect(card).toHaveCount(1);
  await card.getByTestId(`${decision}-open`).click();
  await card.getByTestId(`${decision}-confirm`).click();
  await expect(card.getByText(/^Closed /)).toBeVisible();
}

// ── A test's own facts and rows ──────────────────────────────────────

/** A word no other test's words hold, so a search or a filter finds this test's items alone. */
export const ownWord = (): string => `zq${randomInt(36 ** 7, 36 ** 8).toString(36)}`;

/** A live fact of this test's own, with a gag to draw. `by`: the member who submitted it. */
export function ownFact(text: string, by?: string): string {
  return sql(`
    BEGIN;
    INSERT INTO facts (text, canonical_text, is_active, approved_at, approval_source, submitted_by_id)
    VALUES (:'text', :'text' || ' ' || gen_random_uuid(), true, now(), 'legacy', (SELECT id FROM users WHERE email = :'by')) RETURNING id \\gset
    INSERT INTO fact_gags (fact_id, slot, approved_content, approved_at, approved_before_example_sets)
    VALUES (:id, 1, '{"coreSceneOverride": "One person guides the moon into a parking space."}', now(), true);
    COMMIT;
    SELECT :id;`, { text, by: by ?? "" });
}

/**
 * Many more of one kind for a member, copied from one of theirs, for what only a full collection shows. Private, so
 * they never crowd another test's items out of a search, a gallery or a public page.
 */
export function copies(i: Item, how: number): void {
  const { table } = names()[i.kind];
  const columns = sql(`SELECT string_agg(quote_ident(column_name), ', ') FROM information_schema.columns
                        WHERE table_schema = 'public' AND table_name = :'t' AND column_name NOT IN ('id', 'permalink_slug', 'attempt_id', 'is_public') AND is_generated = 'NEVER';`, { t: table });
  sql(`INSERT INTO ${table} (permalink_slug, is_public, ${columns}) SELECT substr(md5(gen_random_uuid()::text), 1, 10), false, ${columns} FROM ${table}, generate_series(1, :n) WHERE id = :id;`, { n: String(how), id: i.id });
}

/** Search by one kind shows that kind alone: a kind the page does not know falls back to showing every kind. */
export async function onlyKind(page: Page, heading: RegExp): Promise<void> {
  await expect(page.locator("main").getByRole("heading", { level: 2 })).toHaveCount(1);
  await expect(page.locator("main").getByRole("heading", { level: 2, name: heading })).toBeVisible();
  await expect(page.locator("main").getByRole("link", { name: /^all results for/i })).toBeVisible();
}

/** While this is on, the member's newest drawing reads as still going (or as failed), whatever the scripted AI has done with it. */
export async function drawingReads(page: Page, status: "drawing" | "failed"): Promise<void> {
  const as = (p: Record<string, unknown>) => ({ ...p, status, imageUrl: null, slug: null, aiImageId: null, ...(status === "failed" ? { reason: null, creditReturned: true } : {}) });
  await page.route(/\/api\/member-pictures(\/\d+)?(\?|$)/, async (r) => {
    if (r.request().method() !== "GET") return r.fallback();
    const res = await r.fetch();
    const body = (await res.json()) as { picture?: Record<string, unknown>; pictures?: Array<Record<string, unknown>> };
    if (body.picture) body.picture = as(body.picture);
    if (body.pictures?.length) body.pictures = [as(body.pictures[0]!), ...body.pictures.slice(1)];
    return r.fulfill({ response: res, json: body });
  });
}
