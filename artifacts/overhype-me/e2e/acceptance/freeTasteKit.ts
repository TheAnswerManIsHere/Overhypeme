/**
 * What the tests of a new member's free taste of Legendary share
 * (docs/plans/PLAN_FREE_TASTE.md, Issue #2429). LOCKED with them:
 * .agents/acceptance/free-taste.json lists it.
 *
 * The people, the photos and the scripted drawing are virtualOutfitsKit.ts's.
 * What these need beyond words and roles: the row on a finished Overhype's page
 * is `overhype-free-taste`, and each look or outfit in it is a button with its
 * picture and its name.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Locator, Page } from "@playwright/test";
import { expect } from "./fixture";
import { SOON, carryOn, finishedOf, id, saveIt, shareWindow } from "./oneBuilderKit";
import { FACT, sql } from "./purchaseKit";
import { make } from "./virtualOutfitsKit";

/**
 * Every look has a stored sample, as on the site; a fresh database has none. Stored and recorded by the product's own
 * code, each in a colour of its own, about as tall as the real ones. Only a look without one is given one.
 */
export function everyLookHasASample(): void {
  const dir = process.env["E2E_PURCHASE_CONTROL_DIR"]!;
  const read = (name: string) => fs.readFileSync(path.join(dir, name), "utf8").trim();
  const missing = sql("SELECT coalesce(string_agg(id, ',' ORDER BY sort_order), '') FROM look_styles WHERE is_active AND members_only AND id <> 'none' AND preview_image_path IS NULL;");
  if (!missing) return;
  execFileSync(process.execPath, ["--import", "tsx/esm", "-e", `(async () => {
    const { default: sharp } = await import("sharp");
    const { ObjectStorageService } = await import("./src/lib/objectStorage.ts");
    const { finishAndStore, SYSTEM_ACTOR } = await import("./src/lib/provenance/records.ts");
    const { randomUUID } = await import("node:crypto");
    const { db, lookStylesTable } = await import("@workspace/db");
    const { and, eq, isNull } = await import("drizzle-orm");
    for (const [i, look] of process.env.LOOKS.split(",").entries()) {
      const bytes = await sharp({ create: { width: 768, height: 1376, channels: 3, background: { r: (40 * i + 30) % 256, g: (200 + 226 * i) % 256, b: 90 } } }).png().toBuffer();
      const done = await finishAndStore({
        bytes, kind: "workbench", actor: SYSTEM_ACTOR, stamp: true, store: new ObjectStorageService(),
        subPathFor: (ext) => "look-samples/" + look + "-" + randomUUID() + "." + ext, aclPolicy: { owner: "system", visibility: "public" },
      });
      await db.update(lookStylesTable).set({ previewImagePath: done.objectPath }).where(and(eq(lookStylesTable.id, look), isNull(lookStylesTable.previewImagePath)));
    }
  })().then(() => process.exit(0), (err) => { console.error(err); process.exit(1); });`], {
    cwd: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../api-server"), encoding: "utf8",
    env: {
      PATH: process.env["PATH"], HOME: process.env["HOME"], NODE_ENV: "development", DATABASE_URL: read("database-url"), STORAGE_BACKEND: "local-double",
      STORAGE_DOUBLE_DIR: read("storage-dir"), PRIVATE_OBJECT_DIR: "/acceptance-bucket/private", PUBLIC_OBJECT_SEARCH_PATHS: "/acceptance-bucket/public", LOOKS: missing,
    },
  });
}

/** This picture has loaded and can be seen. */
export async function drawnOn(picture: Locator, what: string): Promise<void> {
  await picture.scrollIntoViewIfNeeded();
  await expect.poll(() => picture.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0), { message: `${what} shows its picture`, ...SOON }).toBe(true);
}

// ── The row on a finished Overhype's page ────────────────────────────

export const taste = (page: Page): Locator => id(page, "overhype-free-taste");
export const goLegendary = (page: Page): Locator => taste(page).getByRole("button", { name: /^go legendary$/i });
/** What the row shows, each a look or an outfit with its picture. */
export const tasted = (page: Page): Locator => taste(page).getByRole("button").filter({ has: page.locator("img") });
/** Which outfits the row shows, each found by its picture among those the server offers, and who they fit. */
export async function outfitsIn(page: Page): Promise<Array<{ label: string; fits: string }>> {
  const shown = await taste(page).locator('img[src*="/outfits/"]').evaluateAll((all) => all.map((i) => new URL((i as HTMLImageElement).src).pathname));
  const res = await page.request.get(`/api/facts/${FACT}/picture-options`);
  const { outfits } = (await res.json()) as { outfits: Array<{ label: string; fits: string; imagePath: string }> };
  return shown.map((s) => {
    const outfit = outfits.find((o) => new URL(o.imagePath, res.url()).pathname === s);
    expect(outfit, `${s} is an outfit on offer`).toBeTruthy();
    return outfit!;
  });
}
/** The page has settled for this viewer, and there is no row. */
export async function noTaste(page: Page, address: string, who: string): Promise<void> {
  await page.goto(address);
  await expect(id(page, "overhype-image")).toBeVisible(SOON);
  await page.waitForLoadState("networkidle");
  await expect(taste(page), `${who} sees no offer`).toHaveCount(0);
}

/** Make the AI Image that is ready to be made, and finish it as an Overhype whose page is open. Answers its address. */
export async function finish(page: Page, email: string): Promise<string> {
  await make(page, email);
  await carryOn(page).click(SOON);
  const address = await saveIt(page);
  expect(finishedOf(email)[0]!.aiImageId, "it is made on the AI Image").not.toBe("");
  return address;
}
/** The share window that opens after a public save, closed again as a person would. */
export async function closeShare(page: Page): Promise<void> {
  await expect(shareWindow(page)).toBeVisible(SOON);
  await page.keyboard.press("Escape");
  await expect(shareWindow(page)).toHaveCount(0);
}
