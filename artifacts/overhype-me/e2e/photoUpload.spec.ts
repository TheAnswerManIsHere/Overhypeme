/**
 * Baseline journey 7 (Launch Phase 2, increment 3; #631): an ordinary user
 * uploads a photo; it is stored, readable by its owner, and not readable by
 * another user or by a signed-out visitor.
 *
 * Runs against a dev stack whose API was started with the local storage double
 * (`STORAGE_BACKEND=local-double`, `STORAGE_DOUBLE_DIR=<dir>`), so nothing
 * reaches the real bucket, and the recorded AI double (`AI_BACKEND=recorded-double`),
 * so the upload's NSFW classification is answered from a recording instead
 * of being skipped or reaching fal. The image is the committed baseline
 * fixture (`artifacts/api-server/scripts/fixtures/ai-baseline/photo.jpg`): the
 * recording was made from those exact bytes, so the replayed request matches.
 * Upload goes through the same endpoint and the same browser credentials the
 * meme builder uses; reads go through the real access layer (`objectAccess.ts`).
 *
 * It runs on every pull request, in the `screens-pages` shard, on the
 * acceptance launcher's server (Issue #1971).
 */
import { PHOTO_CONFIRMATION_HEADER, photoConfirmationVersion } from "./helpers/photoConfirmation";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";

import { FREE_ACCOUNT, PAID_ACCOUNT, TEST_ACCOUNT_PASSWORD, csrfToken, signInThroughForm } from "./helpers/testAccounts";

const FIXTURE_PHOTO = fs
  .readFileSync(
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../api-server/scripts/fixtures/ai-baseline/photo.jpg"),
  )
  .toString("base64");

/** This photo's address in the page, whole or as one of its screen-size copies (`?size=thumb`). */
const addressOf = (objectPath: string) => new RegExp(`^/api/storage${objectPath.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\?size=[a-z]+)?$`);

/** Upload the baseline fixture photo from the page, as the meme builder does. */
async function uploadFixturePhoto(page: Page): Promise<{ status: number; body: Record<string, unknown> }> {
  const csrf = await csrfToken(page);
  // The member's photo confirmation, carried as the page's own upload does (launch Phase 14, increment 5).
  const confirmation = await photoConfirmationVersion(page);
  return page.evaluate(
    async ({ csrf, photo, confirmation, header }) => {
      const bytes = Uint8Array.from(atob(photo), (c) => c.charCodeAt(0));
      const response = await fetch("/api/storage/upload-meme", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "image/jpeg", "X-CSRF-Token": csrf, [header]: confirmation },
        body: new Blob([bytes], { type: "image/jpeg" }),
      });
      return { status: response.status, body: (await response.json()) as Record<string, unknown> };
    },
    { csrf, photo: FIXTURE_PHOTO, confirmation, header: PHOTO_CONFIRMATION_HEADER },
  );
}

test("a user's uploaded photo is stored, readable by its owner, and by nobody else", async ({ page, browser }) => {
  await signInThroughForm(page, FREE_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);

  const upload = await uploadFixturePhoto(page);
  expect(upload.status, JSON.stringify(upload.body)).toBe(200);
  const objectPath = upload.body["objectPath"] as string;
  expect(objectPath).toMatch(/^\/objects\/uploads\//);
  const url = `/api/storage${objectPath}`;

  // The owner reads back exactly what was stored.
  const own = await page.request.get(url);
  expect(own.status()).toBe(200);
  expect(own.headers()["content-type"]).toBe("image/jpeg");
  expect((await own.body()).length).toBe(upload.body["fileSizeBytes"]);

  // Another ordinary user is refused.
  const other = await browser.newContext();
  const otherPage = await other.newPage();
  await signInThroughForm(otherPage, PAID_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
  expect((await otherPage.request.get(url)).status()).toBe(403);
  await other.close();

  // A signed-out visitor is refused.
  const anonymous = await browser.newContext();
  expect((await anonymous.request.get(new URL(url, page.url()).toString())).status()).toBe(401);
  await anonymous.close();
});

// #848 and plan PLAN_PHOTO_IS_YOUR_PICTURE.md: a free account that sets an
// uploaded photo as its profile photo (the onboarding photo step's call) is
// not asked for one again on Profile, and that photo is its picture: shown,
// and loading, in the header and on Profile.
test("a free account's profile photo stops Profile asking for one and is shown as its picture", async ({ page }) => {
  await signInThroughForm(page, FREE_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);

  // Before the photo, Profile asks for one exactly once: the identity card's
  // "Add Photo", with no second "Add a real photo of you" banner above it
  // (David, 2026-11-24: the two asked the same thing twice).
  await page.goto("/profile");
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("button", { name: "Add Photo" })).toHaveCount(1);
  await expect(page.getByText("Add a real photo of you")).toHaveCount(0);

  const upload = await uploadFixturePhoto(page);
  expect(upload.status, JSON.stringify(upload.body)).toBe(200);
  const objectPath = upload.body["objectPath"] as string;

  const csrf = await csrfToken(page);
  const set = await page.evaluate(
    async ({ csrf, objectPath }) => {
      const response = await fetch("/api/users/me/profile-image", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
        body: JSON.stringify({ objectPath }),
      });
      return response.status;
    },
    { csrf, objectPath },
  );
  expect(set).toBe(200);

  const me = (await (await page.request.get("/api/users/me")).json()) as Record<string, unknown>;
  expect(me["profileImageUrl"]).toBe(`/api/storage${objectPath}`);
  expect("avatarSource" in me).toBe(false);

  await page.goto("/profile");
  // The banner renders in the same pass as the loaded profile's heading.
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("button", { name: "Add Photo" })).toHaveCount(0);

  // The photo is displayed and actually loads, not only named in the JSON.
  const header = page.getByRole("button", { name: "Open your profile" }).filter({ visible: true }).locator("img");
  const onProfile = page.getByTestId("profile-picture").filter({ visible: true }).first();
  for (const [where, img] of [["header", header], ["Profile", onProfile]] as const) {
    await expect(img, `${where} shows the photo`).toHaveAttribute("src", addressOf(objectPath));
    await expect
      .poll(() => img.evaluate((el) => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth > 0), { message: `${where}'s photo loads` })
      .toBe(true);
  }
});

test("Remove my picture returns the member to their initial, keeps the photo, and the photo can be chosen again", async ({ page }) => {
  // Plan PLAN_AVATAR_TAKEDOWN_AND_REMOVE.md (Issue #849, Q17 and Q18).
  await signInThroughForm(page, FREE_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
  const upload = await uploadFixturePhoto(page);
  expect(upload.status, JSON.stringify(upload.body)).toBe(200);
  const objectPath = upload.body["objectPath"] as string;
  const csrf = await csrfToken(page);
  const set = await page.evaluate(async ({ csrf, objectPath }) => (await fetch("/api/users/me/profile-image", {
    method: "POST", credentials: "include",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
    body: JSON.stringify({ objectPath }),
  })).status, { csrf, objectPath });
  expect(set).toBe(200);

  // The member's only photo: the picker must still offer it back once removed.
  const before = (await (await page.request.get("/api/users/me/uploads?transform=raw")).json()) as { uploads: Array<{ objectPath: string }> };
  for (const u of before.uploads.filter((u) => u.objectPath !== objectPath)) {
    const status = await page.evaluate(async ({ csrf, p }) => (await fetch(`/api/users/me/uploads?path=${encodeURIComponent(p)}`, {
      method: "DELETE", credentials: "include", headers: { "X-CSRF-Token": csrf },
    })).status, { csrf, p: u.objectPath });
    expect(status).toBe(200);
  }

  await page.goto("/profile");
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible({ timeout: 15_000 });
  await page.getByTestId("remove-picture").click();
  const confirm = page.getByTestId("remove-picture-confirm");
  await expect(confirm).toContainText("Your picture becomes your initial. Your photos stay in your library.");
  await expect(confirm).toContainText("Overhypes and memes still need a photo — pick a saved one or upload one when you make one.");
  await page.getByTestId("remove-picture-yes").click();

  await expect(page.getByTestId("profile-picture-initial").filter({ visible: true }).first(), "Profile shows the initial").toBeVisible();
  await expect(page.getByRole("button", { name: "Open your profile" }).filter({ visible: true }).locator("img"), "the header shows no photo").toHaveCount(0);
  const me = (await (await page.request.get("/api/users/me")).json()) as Record<string, unknown>;
  expect(me["profileImageUrl"]).toBeNull();
  const uploads = (await (await page.request.get("/api/users/me/uploads?transform=raw")).json()) as { uploads: Array<{ objectPath: string }> };
  expect(uploads.uploads.map((u) => u.objectPath), "the photo stays in the library, and is their only one").toEqual([objectPath]);

  // The picker offers the photo back, even when it is the member's only one.
  await page.locator(`button[title="Use as profile photo"] img[src^="/api/storage${objectPath}"]`).first().click();
  await expect(page.getByTestId("profile-picture").filter({ visible: true }).first()).toHaveAttribute("src", addressOf(objectPath));
});
