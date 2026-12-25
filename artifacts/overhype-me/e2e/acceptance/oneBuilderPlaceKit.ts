/**
 * What the tests of where a caption opens share (docs/plans/PLAN_ONE_BUILDER.md,
 * increment 7, Issue #2377). LOCKED with them: .agents/acceptance/one-builder.json
 * lists it.
 *
 * Each test has a fact of its own whose scene carries a mark, and the scripted
 * look at its finished AI Image answers by that mark, so no test plants a
 * position in a table and none sees another's. The engine draws one flat
 * colour, so whatever is bright on the preview or in the saved file is the
 * caption, and "covered" is counted from the picture itself.
 */
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Browser, Locator, Page } from "@playwright/test";
import { expect } from "./fixture";
import { FACT, member, sql, type Person } from "./purchaseKit";
import { PHONE, SOON, carryOn, drawn, preview, save, type AiImage, type Drawing } from "./oneBuilderKit";

/** A head or bubble, as fractions of the picture from its top left corner. */
export interface Box { kind: "star" | "head" | "bubble"; x: number; y: number; w: number; h: number }
/** What the look at this fact's finished pictures answers, and the size they are drawn. */
export interface Look { boxes?: Box[]; raw?: string; afterMs?: number; drawn?: { width: number; height: number } }

const dir = (): string => process.env["E2E_PURCHASE_CONTROL_DIR"] ?? process.env["E2E_SPEND_CONTROL_DIR"]!;

/** What a gag's cast is known to have been read from (`castSourceKey`): one with no bubble. */
function castKey(scene: string): string {
  const source = `${scene}\u0000`;
  let h = 0x811c9dc5;
  for (let i = 0; i < source.length; i += 1) h = Math.imul(h ^ source.charCodeAt(i), 0x01000193) >>> 0;
  return `v1:${source.length}:${h.toString(16).padStart(8, "0")}`;
}

/** A live fact of this test's own that can be drawn, whose finished pictures hold what `look` says. */
export function factWith(text: string, look: Look): { fact: string; mark: string } {
  const mark = `look-${randomBytes(6).toString("hex")}`;
  fs.mkdirSync(path.join(dir(), "looks"), { recursive: true });
  fs.writeFileSync(path.join(dir(), "looks", `${mark}.json`), JSON.stringify(look));
  const scene = `{NAME} guides the moon into a parking space marked ${mark}.`;
  const content = JSON.stringify({ version: 1, coreSceneOverride: scene, cast: [], castExtraction: { sourceKey: castKey(scene), promptVersion: "acceptance", extractedAt: new Date().toISOString() } });
  const fact = sql(`
    BEGIN;
    INSERT INTO facts (text, canonical_text, is_active, approved_at, approval_source, enrichment, enrichment_status)
    SELECT :'text', 'one builder place ' || gen_random_uuid(), true, now(), 'legacy', enrichment, enrichment_status FROM facts WHERE id = :from RETURNING id \\gset
    INSERT INTO fact_gags (fact_id, slot, approved_content, approved_at, approved_before_example_sets) VALUES (:id, 1, :'content'::jsonb, now(), true);
    COMMIT;
    SELECT :id;`, { text, content, from: String(FACT) });
  return { fact, mark };
}
/** How many looks were sent for this fact's pictures. */
export const looksAt = (mark: string): number => fs.readFileSync(path.join(dir(), "looks.jsonl"), "utf8").split("\n").filter((l) => l.includes(mark)).length;

export interface Opened extends Person { image: AiImage; fact: string; mark: string }
/** A member with an AI Image just drawn on such a fact, its Continue showing. */
export async function pictured(browser: Browser, label: string, text: string, look: Look, shape: Drawing["shape"] = "portrait"): Promise<Opened> {
  const person = await member(browser, label, { hypium: 1 });
  await person.page.setViewportSize(PHONE);
  const { fact, mark } = factWith(text, look);
  return { ...person, fact, mark, image: await drawn(person.page, person.email, { fact, shape }) };
}
/** On to its caption, ready to save. */
export async function toCaption(page: Page): Promise<void> {
  await carryOn(page).click();
  await ready(page);
}
/** The caption step has drawn its caption. */
export async function ready(page: Page): Promise<void> {
  await expect(save(page)).toBeEnabled(SOON);
  await expect.poll(async () => (await inkOn(page)).rows.length, { message: "the caption is drawn", ...SOON }).toBeGreaterThan(0);
}

// ── What is drawn ────────────────────────────────────────────────────

export interface Ink {
  /** For each box asked about, the share of it with caption on it. */
  on: number[];
  /** The rows with any caption on them, as fractions of the height, "Made with AI" and the watermark left out. */
  rows: number[];
}
/** The bottom strip that holds "Made with AI" and the watermark: no test puts a box there. */
const MARKS_FROM = 0.945;

/** Counts the caption's bright pixels on the preview, or in the picture at `src`. */
export async function inkOn(page: Page, boxes: Omit<Box, "kind">[] = [], src?: string): Promise<Ink> {
  const canvas = src ? null : await preview(page).elementHandle(SOON);
  return page.evaluate(async ([el, url, asked, marksFrom]) => {
    let from: CanvasImageSource & { width: number; height: number };
    if (url) from = await createImageBitmap(await (await fetch(url as string)).blob());
    else from = el as HTMLCanvasElement;
    const { width, height } = from;
    const copy = new OffscreenCanvas(width, height).getContext("2d")!;
    copy.drawImage(from, 0, 0);
    const { data } = copy.getImageData(0, 0, width, height);
    // The engine's flat colour is rgb(200, 90, 20); the words are white, the name orange, both at full red.
    const bright = (x: number, y: number) => data[(y * width + x) * 4]! > 235;
    const rows: number[] = [];
    for (let y = 0; y < height * (marksFrom as number); y += 1) {
      for (let x = 0; x < width; x += 1) if (bright(x, y)) { rows.push(y / height); break; }
    }
    const on = (asked as { x: number; y: number; w: number; h: number }[]).map((b) => {
      let n = 0, all = 0;
      const [x0, x1, y0, y1] = [Math.max(0, b.x), Math.min(1, b.x + b.w), Math.max(0, b.y), Math.min(1, b.y + b.h)];
      for (let y = Math.ceil(y0 * height); y < y1 * height; y += 1) for (let x = Math.ceil(x0 * width); x < x1 * width; x += 1) { all += 1; if (bright(x, y)) n += 1; }
      return all ? n / all : 0;
    });
    return { on, rows };
  }, [canvas, src ?? null, boxes, MARKS_FROM] as const);
}
/** The finished Overhype's own file, on its page. */
export async function savedInk(page: Page, boxes: Omit<Box, "kind">[] = []): Promise<Ink> {
  const shown = page.getByTestId("overhype-image");
  await expect(shown).toBeVisible(SOON);
  return inkOn(page, boxes, (await shown.evaluate((el) => (el instanceof HTMLImageElement ? el : el.querySelector("img")!).src)));
}
/** No caption on any of these: a stray pixel of a saved file's compression aside. */
export function expectClear(ink: Ink, what: string): void {
  expect(ink.rows.length, `${what}: there is a caption`).toBeGreaterThan(0);
  for (const [i, share] of ink.on.entries()) expect(share, `${what}: box ${i + 1} is clear`).toBeLessThan(0.0005);
}

// ── The controls ─────────────────────────────────────────────────────

export const CONTROLS = { size: /font size/i, top: /top position/i, bottom: /bottom position/i } as const;
export type Control = keyof typeof CONTROLS;
export const slider = (page: Page, name: RegExp): Locator => page.getByRole("slider", { name });
export const valueOf = async (page: Page, name: RegExp): Promise<number> => Number(await slider(page, name).getAttribute("aria-valuenow"));
export async function settings(page: Page): Promise<Record<Control, number>> {
  return { size: await valueOf(page, CONTROLS.size), top: await valueOf(page, CONTROLS.top), bottom: await valueOf(page, CONTROLS.bottom) };
}
/** Moves a control by the keys, a step a press. */
export async function press(page: Page, name: RegExp, key: "ArrowLeft" | "ArrowRight" | "Home" | "End", times = 1): Promise<void> {
  await slider(page, name).focus();
  for (let i = 0; i < times; i += 1) await page.keyboard.press(key);
  await page.waitForTimeout(500); // longer than a choice takes to be drawn and kept
}

/** The usual size of a caption on each shape: 7% of its height. */
export const USUAL = { landscape: 50, square: 75, portrait: 89 } as const;
/** The caption settings the newest finished Overhype was saved with. */
export const savedSettings = (email: string): { fontSize?: number; topY?: number; bottomY?: number } =>
  JSON.parse(sql("SELECT coalesce(m.text_options::text, '{}') FROM overhypes m JOIN users u ON u.id = m.created_by_id WHERE u.email = :'email' ORDER BY m.id DESC LIMIT 1;", { email })) as { fontSize?: number; topY?: number; bottomY?: number };
