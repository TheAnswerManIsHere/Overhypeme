/**
 * Acceptance tests for increment 2 of "Two removals from David's walk", and for
 * what it must leave alone (docs/plans/PLAN_WALK_REMOVALS.md, W24, Issue #1566):
 * the old AI pictures go for good, except the ones an Overhype needs. LOCKED once
 * merged: each test maps to one plan item in .agents/acceptance/walk-removals.json.
 *
 * They run on the acceptance launcher's serve mode (the `acceptance-spend`
 * job): its own marked database and a storage double, so real files can be
 * written, removed by the product's own clean-up, and looked for. Each test has
 * its own member, fact, pictures and files.
 *
 * The clean-up is the real one: this plan's migration, found by the name it
 * must have (`*_old_ai_pictures.sql`), applied as a deploy applies it, then the
 * product's stored-file sweep. Until that migration exists only the sweep runs,
 * and the pictures are still there: that is what PI-5 fails on.
 */
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { expect as baseExpect, obligation, test } from "./fixture";
import { signInThroughForm, TEST_ACCOUNT_PASSWORD } from "../helpers/testAccounts";
import { makeAccount, makeFact, sqlOn } from "./walkRemovalsKit";

/** Shorter than the test's own limit, so unbuilt behaviour fails inside its obligation step. */
const expect = baseExpect.configure({ timeout: 10_000 });

const HERE = path.dirname(fileURLToPath(import.meta.url));
const API_SERVER = path.resolve(HERE, "../../../api-server");
const MIGRATIONS = path.resolve(HERE, "../../../../lib/db/migrations");

function control(name: "database-url" | "storage-dir"): string {
  const dir = process.env["E2E_SPEND_CONTROL_DIR"];
  if (!dir) throw new Error("E2E_SPEND_CONTROL_DIR is not set: these specs need the acceptance server started with --spend-controls (the acceptance shard in build.yml).");
  return fs.readFileSync(path.join(dir, name), "utf8").trim();
}
const sql = sqlOn(() => control("database-url"));

/** Runs the product's own code against the stack's database and storage double, with nothing else in its environment. */
function product(code: string, input: unknown = {}): void {
  execFileSync(process.execPath, ["--import", "tsx/esm", "-e", `(async () => { const input = JSON.parse(process.env.INPUT);\n${code}\n})().then(() => process.exit(0), (err) => { console.error(err); process.exit(1); });`], {
    cwd: API_SERVER,
    encoding: "utf8",
    env: {
      PATH: process.env["PATH"], HOME: process.env["HOME"], NODE_ENV: "development", INPUT: JSON.stringify(input),
      DATABASE_URL: control("database-url"), STORAGE_BACKEND: "local-double", STORAGE_DOUBLE_DIR: control("storage-dir"),
      PRIVATE_OBJECT_DIR: "/acceptance-bucket/private", PUBLIC_OBJECT_SEARCH_PATHS: "/acceptance-bucket/public",
    },
  });
}

/** Is this picture's file in storage? */
const stored = (objectPath: string): boolean =>
  fs.existsSync(path.join(control("storage-dir"), "data/acceptance-bucket/private", objectPath.replace(/^\/objects\//, "")));

/** The files this test's rows name, written together by `writeFiles`: one start of the product's code, not one a file. */
let waiting: { path: string; owner: string; visibility: "public" | "private" }[] = [];
test.beforeEach(() => { waiting = []; });

/** Stores a plain picture at each address waiting, as the product stores one, readable by anyone or by its owner only. */
function writeFiles(): void {
  const files = waiting;
  product(
    `const { default: sharp } = await import("sharp");
     const { ObjectStorageService } = await import("./src/lib/objectStorage.ts");
     const buffer = await sharp({ create: { width: 1024, height: 1024, channels: 3, background: { r: 0, g: 160, b: 60 } } }).png().toBuffer();
     for (const f of input) await new ObjectStorageService().uploadObjectBuffer({ subPath: f.path.replace(/^\\/objects\\//, ""), buffer, contentType: "image/png", aclPolicy: { owner: f.owner, visibility: f.visibility } });`,
    files,
  );
  for (const f of files) expect(stored(f.path), "the picture's file was stored").toBe(true);
}

/** This plan's migration when there is one, then the product's file sweep. */
function cleanUp(): void {
  for (const file of fs.readdirSync(MIGRATIONS).filter((f) => f.endsWith("_old_ai_pictures.sql"))) {
    // Written before 0254 renamed the table it reads, so it is read in today's names, as the server's own tests read it.
    product(`const { sqlAsOf0254 } = await import("./src/testing/namesAsOf0254.ts");
      const { pool } = await import("@workspace/db");
      const c = await pool.connect();
      try { await c.query("BEGIN"); await c.query(sqlAsOf0254(input)); await c.query("COMMIT"); } finally { c.release(true); }`,
    fs.readFileSync(path.join(MIGRATIONS, file), "utf8"));
  }
  product(`const { runStoredFileCleanup } = await import("./src/lib/storedFileDeletions.ts");
    while ((await runStoredFileCleanup()).deleted > 0) { /* until nothing is waiting */ }`);
}

interface Owner { id: string; factId: string }

/** An old AI picture, as the retired styling left one: its row, its file anyone could open, and for a styled photo its upload record. */
function oldPicture(owner: Owner, type: "reference" | "generic"): string {
  const objectPath = `/objects/ai-backgrounds/ff/${randomUUID()}.png`;
  waiting.push({ path: objectPath, owner: owner.id, visibility: "public" });
  sql(
    `INSERT INTO user_ai_images (user_id, fact_id, gender, storage_path, image_type) VALUES (:'u', :'f'::int, 'neutral', :'p', :'t');
     INSERT INTO upload_image_metadata (object_path, width, height, file_size_bytes, user_id, transform, fact_id)
     SELECT :'p', 1024, 1024, 0, :'u', 'pulid', :'f'::int WHERE :'t' = 'reference';`,
    { u: owner.id, f: owner.factId, p: objectPath, t: type },
  );
  return objectPath;
}

/** An Overhype made from that picture. `finish` draws its file. */
function overhypeOf(owner: Owner, picture: string, state: "live" | "deleted"): string {
  const slug = randomUUID().replace(/-/g, "").slice(0, 10);
  sql(
    `INSERT INTO overhypes (fact_id, template_id, image_url, permalink_slug, text_options, created_by_id, image_source, original_width, original_height, rendered_fact_text, image_transform, deleted_at)
     VALUES (:'f'::int, 'photo_upload', '/api/overhypes/' || :'s' || '/image', :'s', '{}', :'u', jsonb_build_object('type', 'upload', 'uploadKey', :'p'), 1024, 1024,
             'Casey parallel parked the moon.', 'pulid', CASE WHEN :'state' = 'deleted' THEN now() END);`,
    { f: owner.factId, s: slug, u: owner.id, p: picture, state },
  );
  return slug;
}

async function member(page: Page): Promise<Owner> {
  const { id, email } = makeAccount(sql, "free");
  await signInThroughForm(page, email, TEST_ACCOUNT_PASSWORD);
  return { id, factId: makeFact(sql) };
}

/** Whether the owner's own route, or the picture's storage address, still answers with a picture. */
async function opens(page: Page, objectPath: string): Promise<{ asOwner: boolean; atItsAddress: boolean }> {
  const answers = async (url: string) => {
    const r = await page.request.get(url);
    return r.ok() && /^image\//.test(r.headers()["content-type"] ?? "");
  };
  return {
    asOwner: await answers(`/api/overhypes/ai-user/image?storagePath=${encodeURIComponent(objectPath)}`),
    atItsAddress: await answers(`/api/storage${objectPath}`),
  };
}

/** Draws and stores the finished file of each Overhype, as saving one does. */
function finish(slugs: string[]): void {
  const ids = sql(`SELECT id FROM overhypes WHERE permalink_slug = ANY(string_to_array(:'s', ','));`, { s: slugs.join(",") }).split("\n").map(Number);
  product(`const { backfillOverhypeBakes } = await import("./src/lib/overhypeBake.ts");
    const done = await backfillOverhypeBakes({ ids: input });
    if (done.baked !== input.length) throw new Error("not every Overhype was drawn: " + JSON.stringify(done));`, ids);
}

/** Removes an Overhype's finished file, so it can only be drawn again from its picture. */
function loseFinishedFile(slug: string): void {
  const overhypes = path.join(control("storage-dir"), "data/acceptance-bucket/private/overhypes");
  const found = (fs.readdirSync(overhypes, { recursive: true }) as string[]).filter((f) => path.basename(f) === `${slug}.jpg`);
  expect(found, "the finished file was there to lose").toHaveLength(1);
  fs.rmSync(path.join(overhypes, found[0]!));
  fs.rmSync(path.join(control("storage-dir"), "meta/acceptance-bucket/private/overhypes", `${found[0]}.json`));
}

/** The Overhype's own page shows its picture. */
async function expectShown(page: Page, slug: string): Promise<void> {
  await page.goto(`/o/${slug}`);
  const shown = page.locator(`img[src*="/api/overhypes/${slug}/"]`).first();
  await expect(shown).toBeVisible();
  await expect.poll(() => shown.evaluate((el) => (el as HTMLImageElement).naturalWidth), { message: "the Overhype's picture loaded" }).toBeGreaterThan(0);
}

/** An ordinary uploaded photo of the member's own. */
function photoOf(owner: Owner): string {
  const objectPath = `/objects/uploads/ff/${randomUUID()}.png`;
  waiting.push({ path: objectPath, owner: owner.id, visibility: "private" });
  sql(`INSERT INTO upload_image_metadata (object_path, width, height, file_size_bytes, user_id) VALUES (:'p', 1024, 1024, 0, :'u');`, { p: objectPath, u: owner.id });
  return objectPath;
}

/** A finished Overhype of the member's own. Returns its file's address. */
function aiImageOf(owner: Owner): string {
  const objectPath = `/objects/member-pictures/ff/${randomUUID()}.png`;
  waiting.push({ path: objectPath, owner: owner.id, visibility: "private" });
  sql(
    `INSERT INTO user_ai_images (user_id, fact_id, gender, storage_path, marked_path, image_type, permalink_slug) VALUES (:'u', :'f'::int, 'neutral', :'p', :'p', 'member_picture', :'s');`,
    { u: owner.id, f: owner.factId, p: objectPath, s: randomUUID().replace(/-/g, "").slice(0, 10) },
  );
  return objectPath;
}

/** What one member can own at once, so a clean-up that judges by the member and not by the picture is caught. */
interface Collection {
  /** Old pictures no Overhype names. */
  unneeded: { reference: string; generic: string };
  /** Old pictures a live Overhype of theirs, or one they deleted, is made from. */
  needed: { reference: string; generic: string; ofDeletedOverhype: string };
  /** The two live Overhypes, one from each type of old picture. */
  overhypes: string[];
  photo: string;
  aiImage: string;
}

/** Prepares the whole collection for one member, files included. */
function collectionOf(owner: Owner): Collection {
  const unneeded = { reference: oldPicture(owner, "reference"), generic: oldPicture(owner, "generic") };
  const needed = { reference: oldPicture(owner, "reference"), generic: oldPicture(owner, "generic"), ofDeletedOverhype: oldPicture(owner, "reference") };
  const overhypes = [overhypeOf(owner, needed.reference, "live"), overhypeOf(owner, needed.generic, "live")];
  overhypeOf(owner, needed.ofDeletedOverhype, "deleted");
  const photo = photoOf(owner);
  const aiImage = aiImageOf(owner);
  writeFiles();
  return { unneeded, needed, overhypes, photo, aiImage };
}

test("My Photos shows the member's photos and no AI Reference Backgrounds, even for a member with an old picture a meme keeps", async ({ page }) => {
  const owner = await member(page);
  overhypeOf(owner, oldPicture(owner, "reference"), "live");
  photoOf(owner);
  writeFiles();
  await page.goto("/library?tab=photos");
  await expect(page.getByAltText("Your photo"), "their own photo is there").toBeVisible();
  await obligation("PI-4", async () => {
    await expect(page.getByRole("main").getByText(/AI Reference Background/i)).toHaveCount(0);
    await expect(page.getByAltText(/AI reference background/i)).toHaveCount(0);
  });
});

test("an old AI picture no meme names is gone for good: not listed, not opened at any address, and its file is gone", async ({ page }) => {
  const owner = await member(page);
  const { unneeded } = collectionOf(owner);
  const pictures = Object.values(unneeded);
  // Only at its address: the owner's own route stops serving old pictures in the release that removes them.
  for (const picture of pictures) expect((await opens(page, picture)).atItsAddress, "the picture opens before the clean-up").toBe(true);
  cleanUp();
  await obligation("PI-5", async () => {
    for (const picture of pictures) {
      expect(await opens(page, picture), "the picture no longer opens").toEqual({ asOwner: false, atItsAddress: false });
      expect(stored(picture), "its file is gone from storage").toBe(false);
    }
    for (const list of ["/api/users/me/ai-images", "/api/users/me/ai-images?imageType=reference", "/api/users/me/ai-images?imageType=generic", "/api/users/me/uploads?transform=all"]) {
      const listed = await (await page.request.get(list)).text();
      for (const picture of pictures) expect(listed, `${list} no longer lists it`).not.toContain(picture);
    }
    await page.goto("/library?tab=photos");
    await expect(page.getByAltText("Your photo"), "their own photo is still there").toBeVisible();
    await expect(page.getByAltText(/AI reference background/i)).toHaveCount(0);
  });
});

test("an old AI picture a meme names is kept, and the meme still shows and can be drawn from it again", async ({ page }) => {
  const owner = await member(page);
  const { needed, overhypes } = collectionOf(owner);
  finish(overhypes);
  await expectShown(page, overhypes[0]!);
  cleanUp();
  await obligation("PI-6", async () => {
    for (const [which, picture] of Object.entries(needed)) {
      expect(stored(picture), `the needed picture is still stored (${which})`).toBe(true);
      expect(sql(`SELECT count(*) FROM user_ai_images WHERE storage_path = :'p';`, { p: picture }), `and so is its record (${which})`).toBe("1");
    }
    for (const slug of overhypes) {
      await expectShown(page, slug);
      loseFinishedFile(slug);
      const again = await page.request.get(`/api/overhypes/${slug}/image`);
      expect(again.status(), "the Overhype is drawn again from its picture").toBe(200);
      expect(again.headers()["content-type"]).toMatch(/^image\//);
    }
  });
});

test("a member's photos and Overhypes stay listed, open, and can be deleted and restored", async ({ page }) => {
  const owner = await member(page);
  const { photo, aiImage } = collectionOf(owner);
  const items = [
    { tab: "photos", noun: "photo", file: photo, shown: page.getByAltText("Your photo") },
    { tab: "ai-images", noun: "AI Image", file: aiImage, shown: page.getByTestId("tile-picture") },
  ];
  cleanUp();
  await obligation("MNC-4", async () => {
    for (const { tab, noun, file, shown } of items) {
      expect(stored(file), `the ${noun}'s file is untouched`).toBe(true);
      await page.goto(`/library?tab=${tab}`);
      const menu = page.getByRole("button", { name: new RegExp(`^More for this ${noun}$`, "i") });
      await expect(menu).toHaveCount(1);
      await expect(shown.first()).toBeVisible();
      await expect.poll(() => shown.first().evaluate((el) => (el as HTMLImageElement).naturalWidth), { message: `the ${noun} opens` }).toBeGreaterThan(0);

      await menu.click();
      await page.getByRole("menuitem", { name: "Delete" }).click();
      await page.getByRole("dialog").or(page.getByRole("alertdialog")).getByRole("button", { name: "Delete", exact: true }).click();
      await expect(menu).toHaveCount(0);

      await page.goto("/library?tab=deleted");
      await page.getByRole("main").getByRole("button", { name: /^restore$/i }).click();
      await expect(page.getByRole("main").getByRole("button", { name: /^restore$/i })).toHaveCount(0);
      await page.goto(`/library?tab=${tab}`);
      await expect(menu).toHaveCount(1);
    }
  });
});
