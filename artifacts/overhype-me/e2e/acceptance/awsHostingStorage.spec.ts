/**
 * Acceptance tests for docs/plans/PLAN_AWS_HOSTING.md (Issue #2386): pictures
 * kept through the standard S3 interface, on a server that is not AWS. LOCKED
 * once merged: each test maps to one plan item in
 * .agents/acceptance/aws-hosting.json. What they stand on is awsHostingKit.ts.
 */
import { type Browser, type Page } from "@playwright/test";
import { expect, obligation, test } from "./fixture";
import { BACKUP_BUCKET, JOURNEY_MS, PHOTO, type Prepared, S3, SOON, Site, cleanUp, folderStorage, makeOverhype, mediaBackup, member, moveMedia, prepared, purgeDeleted, visitor } from "./awsHostingKit";
import { confirmPhoto } from "../helpers/photoConfirmation";

test.afterEach(async ({ browser }) => { await Promise.all(browser.contexts().map((c) => c.close())); cleanUp(); });

const LIVE = "hosting-live";
const status = async (page: Page, url: string) => (await page.request.get(url)).status();

const photosOf = async (page: Page) => ((await (await page.request.get("/api/users/me/uploads?transform=raw")).json()) as { uploads: Array<{ objectPath: string }> }).uploads.map((u) => u.objectPath);
/** A member adds a photo in their Library, and it is their only one. Answers with its stored address. */
async function addPhoto(page: Page): Promise<string> {
  await page.goto("/library?tab=photos");
  await page.getByTestId("library-add-photo-input").first().setInputFiles(PHOTO);
  await confirmPhoto(page);
  await expect(page.getByText("Photo added", { exact: true }).first()).toBeVisible({ timeout: 60_000 });
  const photos = await photosOf(page);
  expect(photos, "the photo is in their Library").toHaveLength(1);
  return photos[0]!;
}
/** Made their profile photo, it is anyone's to see. */
async function showToEveryone(page: Page, anyone: Page, stored: string): Promise<void> {
  await page.goto("/profile");
  await page.locator('button[title="Use as profile photo"]').first().click();
  await expect(page.getByTestId("profile-picture").filter({ visible: true }).first()).toHaveAttribute("src", new RegExp(stored.split("/").pop()!), SOON);
  await expect.poll(() => status(anyone, `/api/storage${stored}`), { ...SOON, message: "as a profile photo, anyone sees it" }).toBe(200);
}
/** Everything a member does with a photo, short of deleting it: added for themselves alone, then shown to everyone as their profile photo, then no longer that. */
async function addAndShow(browser: Browser, site: Site, who: Prepared["who"]): Promise<{ page: Page; stored: string; url: string; bytes: Buffer }> {
  const page = await member(browser, site, who);
  const anyone = await visitor(browser, site.base);
  const stored = await addPhoto(page);
  const url = `/api/storage${stored}`;
  const bytes = await (await page.request.get(url)).body();
  expect(bytes.length, "its owner sees it").toBeGreaterThan(1000);
  expect(await status(anyone, url), "nobody else does").toBe(401);
  await showToEveryone(page, anyone, stored);

  await page.getByTestId("remove-picture").click();
  await page.getByTestId("remove-picture-yes").click();
  await expect(page.getByTestId("profile-picture-initial").filter({ visible: true }).first()).toBeVisible(SOON);
  expect(await status(page, url), "their picture no more, it is still theirs").toBe(200);
  return { page, stored, url, bytes };
}
/** Deleted from the Library, and then for good: off the page at once, and its file at the app's next hourly purge. */
async function deleteForGood(site: Site, page: Page, url: string): Promise<void> {
  await page.goto("/library?tab=photos");
  await page.getByTestId("tile-menu").first().click();
  await page.getByRole("menuitem", { name: /delete/i }).or(page.getByRole("button", { name: "Delete", exact: true })).first().click();
  await page.getByTestId("delete-confirm-delete").click();
  await expect(page.getByTestId("delete-confirm")).toHaveCount(0, SOON);
  await page.goto("/library?tab=deleted");
  await page.getByTestId("deleted-item-delete-now").first().click();
  await page.getByTestId("deleted-item-confirm-delete").click();
  await expect(page.getByText("Photo deleted for good").first()).toBeVisible(SOON);
  purgeDeleted(site);
  expect(await status(page, url), "deleted, not even its owner sees it").toBe(404);
}
/** The live bucket's objects whose name holds the photo's own. */
const kept = (s3: S3, bucket: string, stored: string) => s3.keys(bucket).filter((k) => k.includes(stored.split("/").pop()!));

test("a picture keeps its address when the storage behind it changes", async ({ browser }) => {
  test.setTimeout(JOURNEY_MS);
  const { db, fact, who } = prepared();
  const folder = folderStorage();
  await obligation("MNC-2", async () => {
    const before = await Site.open(db, folder);
    const worker = before.startWorker();
    const page = await member(browser, before, who);
    // One photo anyone may see, one only its owner may, and an Overhype.
    const shown = await addPhoto(page);
    await showToEveryone(page, await visitor(browser, before.base), shown);
    const slug = await makeOverhype(page, fact);
    const [hidden, ...others] = (await photosOf(page)).filter((p) => p !== shown);
    expect([hidden === undefined, others], "the Overhype's own photo joins the first").toEqual([false, []]);
    const addresses = [`/api/storage${shown}`, `/api/storage${hidden}`, `/api/overhypes/${slug}/image`];
    const pictures = await Promise.all(addresses.map(async (a) => (await page.request.get(a)).body()));
    worker.stop();

    const s3 = await S3.open();
    moveMedia(db, folder, s3);
    for (const photo of [shown, hidden!]) expect(kept(s3, LIVE, photo), "the photo is on the S3 server").not.toHaveLength(0);
    const after = await Site.open(db, s3);
    // Asked first by someone else: the owner's own visit may repair what a move lost.
    const anyone = await visitor(browser, after.base);
    expect(await status(anyone, addresses[0]!), "the photo shown to everyone still is").toBe(200);
    expect(await status(anyone, addresses[1]!), "and the private one is still private").toBe(401);
    const again = await member(browser, after, who);
    for (const [i, address] of addresses.entries()) {
      const served = await again.request.get(address);
      expect(served.status(), `${address} is served`).toBe(200);
      expect((await served.body()).equals(pictures[i]!), `${address} is the same picture`).toBe(true);
    }
  });
});

test("a member adds a picture, shows it to everyone and deletes it, on an S3 server that is not AWS", async ({ browser }) => {
  test.setTimeout(JOURNEY_MS);
  const { db, who } = prepared("free");
  await obligation("MNC-6", async () => {
    const s3 = await S3.open();
    const site = await Site.open(db, s3);
    site.startWorker(); // a photo is checked by the worker before it becomes anyone's picture
    const { page, stored, url } = await addAndShow(browser, site, who);
    expect(kept(s3, LIVE, stored), "it was kept on that server").not.toHaveLength(0);
    await deleteForGood(site, page, url);
    expect(kept(s3, LIVE, stored), "and is gone from it").toEqual([]);
  });
});

test("a picture deleted for good is still restorable from the backup bucket", async ({ browser }) => {
  test.setTimeout(JOURNEY_MS);
  const { db, who } = prepared("free");
  await obligation("MNC-7", async () => {
    const s3 = await S3.open();
    const site = await Site.open(db, s3);
    site.startWorker(); // a photo is checked by the worker before it becomes anyone's picture
    const { page, stored, url, bytes } = await addAndShow(browser, site, who);
    const pair = mediaBackup(site, "capture", ["--no-dump"]);
    expect(pair["status"], "a recovery point is taken").toBe("completed");
    await deleteForGood(site, page, url);
    expect(kept(s3, LIVE, stored), "it is gone from the live bucket").toEqual([]);

    const restored = mediaBackup(site, "restore", ["--pair", String(pair["pairId"]), "--target-bucket", LIVE, "--target-prefix", "_restores/acceptance"]);
    expect(restored["restored"], "objects come back").toBeGreaterThan(0);
    const back = kept(s3, LIVE, stored);
    expect(back.length, "the deleted picture among them").toBeGreaterThan(0);
    expect(back.every((k) => k.startsWith("_restores/acceptance/")), "beside the live pictures, never over them").toBe(true);
    const same = back.filter((k) => s3.request("GET", `/${LIVE}/${k}`).body.equals(bytes));
    expect(same, "byte for byte, read through S3 itself").toHaveLength(1);
    expect(s3.keys(BACKUP_BUCKET, "states/").some((k) => k.includes(stored.split("/").pop()!)), "from the state kept in the backup bucket").toBe(true);
    expect(await status(page, url), "and the site still does not serve it").toBe(404);
  });
});
