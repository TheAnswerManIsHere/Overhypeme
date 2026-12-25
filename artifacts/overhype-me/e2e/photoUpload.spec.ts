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
 * Overhype builder uses; reads go through the real access layer (`objectAccess.ts`).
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

/** Upload the baseline fixture photo from the page, as the Overhype builder does. */
async function uploadFixturePhoto(page: Page): Promise<{ status: number; body: Record<string, unknown> }> {
  const csrf = await csrfToken(page);
  // The member's photo confirmation, carried as the page's own upload does (launch Phase 14, increment 5).
  const confirmation = await photoConfirmationVersion(page);
  return page.evaluate(
    async ({ csrf, photo, confirmation, header }) => {
      const bytes = Uint8Array.from(atob(photo), (c) => c.charCodeAt(0));
      const response = await fetch("/api/storage/upload-overhype", {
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

// #848, #849 (Q17, Q18) and plan PLAN_PHOTO_IS_YOUR_PICTURE.md: one member's photo from upload to profile picture and
// back. One journey, one sign-in, since each part needs the photo the part before it stored (Issue #1971).
test("a member's photo is readable by nobody else, becomes their picture, and stays theirs to choose again once removed", async ({ page, browser }) => {
  await signInThroughForm(page, FREE_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
  const upload = await uploadFixturePhoto(page);
  expect(upload.status, JSON.stringify(upload.body)).toBe(200);
  const objectPath = upload.body["objectPath"] as string;
  expect(objectPath).toMatch(/^\/objects\/uploads\//);
  const url = `/api/storage${objectPath}`;

  // The owner reads back exactly what was stored; another member and a signed-out visitor are refused.
  const own = await page.request.get(url);
  expect(own.status()).toBe(200);
  expect(own.headers()["content-type"]).toBe("image/jpeg");
  expect((await own.body()).length).toBe(upload.body["fileSizeBytes"]);
  const other = await browser.newContext();
  const otherPage = await other.newPage();
  await signInThroughForm(otherPage, PAID_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
  expect((await otherPage.request.get(url)).status(), "another member").toBe(403);
  await other.close();
  const anonymous = await browser.newContext();
  expect((await anonymous.request.get(new URL(url, page.url()).toString())).status(), "a signed-out visitor").toBe(401);
  await anonymous.close();

  // It is made their only photo: the picker must still offer that one back once removed.
  const uploads = async () => ((await (await page.request.get("/api/users/me/uploads?transform=raw")).json()) as { uploads: Array<{ objectPath: string }> }).uploads.map((u) => u.objectPath);
  const csrf = await csrfToken(page);
  const send = (method: string, address: string, body?: unknown) => page.evaluate(async ({ csrf, method, address, body }) => (await fetch(address, {
    method, credentials: "include", headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf }, ...(body ? { body: JSON.stringify(body) } : {}),
  })).status, { csrf, method, address, body });
  await send("DELETE", "/api/users/me/profile-image");
  for (const p of (await uploads()).filter((p) => p !== objectPath)) expect(await send("DELETE", `/api/users/me/uploads?path=${encodeURIComponent(p)}`)).toBe(200);

  // With no picture, Profile asks for one exactly once: the identity card's "Add Photo", with no second banner above it
  // (David, 2026-11-24: the two asked the same thing twice).
  await page.goto("/profile");
  const add = page.getByRole("button", { name: "Add Photo" });
  await expect(add).toHaveCount(1);
  await expect(page.getByText("Add a real photo of you")).toHaveCount(0);

  // Chosen from the picker, it is their picture in the header and on Profile, and it loads there; nothing asks for one.
  const offered = page.locator(`button[title="Use as profile photo"] img[src^="${url}"]`).first();
  await offered.click();
  const header = page.getByRole("button", { name: "Open your profile" }).filter({ visible: true });
  const onProfile = page.getByTestId("profile-picture").filter({ visible: true }).first();
  for (const [where, img] of [["header", header.locator("img")], ["Profile", onProfile]] as const) {
    await expect(img, `${where} shows the photo`).toHaveAttribute("src", addressOf(objectPath));
    await expect
      .poll(() => img.evaluate((el) => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth > 0), { message: `${where}'s photo loads` })
      .toBe(true);
  }
  await expect(add).toHaveCount(0);
  expect(((await (await page.request.get("/api/users/me")).json()) as Record<string, unknown>)["profileImageUrl"]).toBe(url);

  // Removed, they are back to their initial everywhere, and the photo is still in their library, offered again.
  await page.getByTestId("remove-picture").click();
  await page.getByTestId("remove-picture-yes").click();
  await expect(page.getByTestId("profile-picture-initial").filter({ visible: true }).first(), "Profile shows the initial").toBeVisible();
  await expect(header.locator("img"), "the header shows no photo").toHaveCount(0);
  expect(((await (await page.request.get("/api/users/me")).json()) as Record<string, unknown>)["profileImageUrl"]).toBeNull();
  expect(await uploads(), "the photo stays in the library").toEqual([objectPath]);
  await offered.click();
  await expect(onProfile).toHaveAttribute("src", addressOf(objectPath));
});
