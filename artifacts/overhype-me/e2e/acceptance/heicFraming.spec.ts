/**
 * Acceptance tests for "A HEIC photo picked on a PC gets the framing window
 * too" (docs/plans/PLAN_HEIC_FRAMING.md, Issue #2189). LOCKED once merged: each
 * test maps to one plan item in .agents/acceptance/heic-framing.json.
 *
 * They run on the purchase stack (the `acceptance-purchase` job): the real
 * server with a storage double, so a test sees what was really kept and
 * counted, and every test has a member of its own. The test browser, like
 * Chrome on a PC, cannot open a HEIC. A request is recognised by the photo it
 * carries, never by the name of a route the plan leaves to the build.
 */
import fs from "node:fs";
import type { Browser, Page, Route } from "@playwright/test";
import { expect, obligation, test } from "./fixture";
import {
  FACT, SOON, account, buy, confirmPhoto, member, newBrowser, newPhoto, offerSomeoneElse, setUp, signInHere, sql, takeOffer, useUpUploads,
} from "./purchaseKit";

// In order, on one worker: the server makes two HEICs ready at a time and tells a third to try again, as it should.

/** A real iPhone-style HEIC, 600 by 800 once upright. */
const HEIC = fs.readFileSync(new URL("../../../api-server/src/__tests__/fixtures/phone-photo.heic", import.meta.url));
const PROFILE_INPUT = '[data-testid="profile-photo-input"]';
const SETUP_INPUT = 'input[type="file"]:not([capture])';

const editor = (page: Page) => page.getByTestId("photo-crop-editor");
const save = (page: Page) => page.getByTestId("photo-crop-confirm").click();
const ready = (page: Page) => page.getByText(/getting your photo ready/i);
const question = (page: Page) => page.getByTestId("photo-confirmation");
const picture = (page: Page) => page.getByTestId("profile-picture").first();

/** Picks a file from the page itself, so one with no type keeps none (Windows, for a HEIC). */
const pick = (page: Page, input: string, file: { name: string; type: string; bytes: Buffer }) =>
  page.evaluate(({ input, name, type, b64 }) => {
    const files = new DataTransfer();
    files.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], name, { type }));
    const el = document.querySelector<HTMLInputElement>(input)!;
    el.files = files.files;
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }, { input, name: file.name, type: file.type, b64: file.bytes.toString("base64") });
const heic = (type = "image/heic") => ({ name: "IMG_0001.HEIC", type, bytes: HEIC });

/** The type of every photo this page sends anywhere, in order. */
function photosSent(page: Page): string[] {
  const sent: string[] = [];
  page.on("request", (r) => {
    const type = r.headers()["content-type"] ?? "";
    if (r.method() === "POST" && type.startsWith("image/")) sent.push(type);
  });
  return sent;
}
/** Answers each request that carries a HEIC with `how`. */
const onHeic = (page: Page, how: (route: Route) => Promise<void>) =>
  page.route("**/api/**", (route) => (/^image\/hei[cf]/.test(route.request().headers()["content-type"] ?? "") ? how(route) : route.fallback()));

/** How many of today's uploads the server has counted. */
const uploadsCounted = (email: string): number =>
  Number(sql("SELECT coalesce(sum(count), 0) FROM rate_limit_counters WHERE key_raw IN (SELECT 'rl|upload-photo-daily|ip:unknown|uid:' || id || '|to:none' FROM users WHERE email = :'email');", { email }));
/** The member has one of today's uploads left. */
function leaveOneUpload(email: string): void {
  useUpUploads(email);
  sql("UPDATE rate_limit_counters SET count = 19 WHERE key_raw IN (SELECT 'rl|upload-photo-daily|ip:unknown|uid:' || id || '|to:none' FROM users WHERE email = :'email');", { email });
}
/** How many photos My Photos lists. */
async function myPhotos(page: Page): Promise<number> {
  const res = await page.request.get("/api/users/me/uploads?transform=raw");
  expect(res.ok()).toBe(true);
  return ((await res.json()) as { uploads: unknown[] }).uploads.length;
}

/**
 * A picture as a 24 by 24 grid of brightness, each cell the average of every
 * pixel in it, so two sizes of one picture compare alike: the framing canvas,
 * or an image once it has loaded. Empty until there is something.
 */
const drawn = (page: Page, testId: "photo-crop-preview" | "profile-picture"): Promise<number[]> => page.getByTestId(testId).first().evaluate((el) => {
  if (el instanceof HTMLImageElement && !(el.complete && el.naturalWidth)) return [];
  const source = el as HTMLCanvasElement | HTMLImageElement;
  const side = source instanceof HTMLImageElement ? source.naturalWidth : source.width;
  const copy = document.createElement("canvas");
  copy.width = copy.height = side;
  const ctx = copy.getContext("2d")!;
  ctx.drawImage(source, 0, 0, side, side);
  const px = ctx.getImageData(0, 0, side, side).data;
  const sum = new Array<number>(576).fill(0);
  const count = new Array<number>(576).fill(0);
  let seen = false;
  for (let y = 0; y < side; y += 1) for (let x = 0; x < side; x += 1) {
    const i = 4 * (y * side + x);
    const cell = Math.floor((y * 24) / side) * 24 + Math.floor((x * 24) / side);
    sum[cell]! += (px[i]! + px[i + 1]! + px[i + 2]!) / 3;
    count[cell]! += 1;
    seen ||= px[i + 3]! > 0;
  }
  return seen ? sum.map((v, i) => v / Math.max(1, count[i]!)) : [];
});
/** How far apart two drawings are, per cell, on a scale of 255. */
const apart = (a: number[], b: number[]): number => (a.length && a.length === b.length ? a.reduce((s, v, i) => s + Math.abs(v - b[i]!), 0) / a.length : 255);

/** Moves and zooms the photo in the framing window, and returns the framing as drawn. */
async function frame(page: Page): Promise<number[]> {
  await expect(editor(page)).toBeVisible(SOON);
  await expect.poll(async () => (await drawn(page, "photo-crop-preview")).length, SOON).toBeGreaterThan(0);
  const untouched = await drawn(page, "photo-crop-preview");
  await page.getByTestId("photo-crop-stage").focus();
  for (let i = 0; i < 12; i += 1) await page.keyboard.press("ArrowUp");
  await page.getByRole("button", { name: "Zoom in" }).click();
  await page.waitForTimeout(300);
  const framed = await drawn(page, "photo-crop-preview");
  expect(apart(framed, untouched), "the framing was changed").toBeGreaterThan(6);
  return framed;
}

/** Safari's own path: the browser opens the file. This browser opens no real HEIC, so one it can open is passed off as decoded. */
const openHeicsLikeSafari = (page: Page) => page.evaluate(() => {
  const canvas = document.createElement("canvas");
  canvas.width = 900; canvas.height = 1200;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#c63"; ctx.fillRect(0, 0, 900, 1200); ctx.fillStyle = "#fff"; ctx.fillRect(200, 100, 300, 300);
  const real = window.createImageBitmap.bind(window);
  const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src")!;
  const url = canvas.toDataURL("image/jpeg");
  const blobs = new Set<string>();
  const make = URL.createObjectURL.bind(URL);
  URL.createObjectURL = (b: Blob | MediaSource) => { const u = make(b); if (b instanceof File && /\.heic$/i.test(b.name)) blobs.add(u); return u; };
  Object.defineProperty(HTMLImageElement.prototype, "src", { ...src, set(v: string) { src.set!.call(this, blobs.has(v) ? url : v); } });
  window.createImageBitmap = ((b: ImageBitmapSource, ...rest: unknown[]) =>
    (real as (...a: unknown[]) => Promise<ImageBitmap>)(b instanceof File && /\.heic$/i.test(b.name) ? canvas : b, ...rest)) as typeof window.createImageBitmap;
});

/** A member on Profile. */
async function onProfile(browser: Browser, label: string) {
  const person = await member(browser, label);
  await person.page.goto("/profile");
  await expect(person.page.locator(PROFILE_INPUT)).toBeAttached(SOON);
  return person;
}
/** Gives a member on Profile a picture, as they would, and returns its address, which names the photo. */
async function savedPicture(page: Page): Promise<string> {
  await page.locator(PROFILE_INPUT).setInputFiles(newPhoto());
  await save(page);
  await confirmPhoto(page);
  await expect(picture(page)).toBeVisible(SOON);
  await expect(editor(page)).toHaveCount(0);
  return (await picture(page).getAttribute("src"))!;
}
/** Someone who has just finished set-up, on its photo step, on their way to a search. */
async function onPhotoStep(browser: Browser, label: string) {
  const person = await newBrowser(browser, account(label));
  sql("UPDATE users SET onboarding_completed_at = NULL, date_of_birth = NULL, registered_under_onboarding = true WHERE email = :'email';", { email: person.email });
  await person.page.goto("/login?from=%2Fsearch%3Fq%3Dforklift");
  await signInHere(person.page, person.email);
  await setUp(person.page);
  return person;
}
const atSearch = (page: Page) => expect.poll(() => new URL(page.url()).pathname, SOON).toBe("/search");

// ── The framing window ───────────────────────────────────────────────

for (const [kind, type] of [["an iPhone's HEIC", "image/heic"], ["a HEIC Windows gives no type", ""]] as const) {
  test(`Profile: ${kind} is framed, and what was framed is the picture`, async ({ browser }) => {
    const { page } = await onProfile(browser, "heic-profile");
    await pick(page, PROFILE_INPUT, heic(type));
    await confirmPhoto(page);
    await obligation("PI-1", async () => {
      const framed = await frame(page);
      await save(page);
      await expect(editor(page)).toHaveCount(0, SOON);
      await expect.poll(async () => apart(await drawn(page, "profile-picture"), framed), { message: "the picture is the framing", ...SOON }).toBeLessThan(3);
    });
  });
}

test("Profile: a framed HEIC today's upload limit refused comes back as it was framed, without being made ready again", async ({ browser }) => {
  const { page, email } = await onProfile(browser, "heic-held");
  useUpUploads(email);
  const sent = photosSent(page);
  await pick(page, PROFILE_INPUT, heic());
  await confirmPhoto(page);
  await obligation("PI-1", async () => {
    const framed = await frame(page);
    await save(page);
    await page.getByTestId("limit-offer-cta").click();
    await takeOffer(page);
    await buy(page, "monthly");
    await expect(editor(page)).toBeVisible(SOON);
    await expect.poll(async () => apart(await drawn(page, "photo-crop-preview"), framed), { message: "framed as they left it", ...SOON }).toBeLessThan(1);
    expect(sent.filter((t) => /hei[cf]/.test(t)), "the HEIC went once").toHaveLength(1);
    await save(page);
    await confirmPhoto(page);
    await expect(picture(page)).toBeVisible(SOON);
  });
});

test("sign-up: an iPhone's HEIC is framed, saved, and set-up goes on", async ({ browser }) => {
  const { page } = await onPhotoStep(browser, "heic-setup");
  await pick(page, SETUP_INPUT, heic());
  await confirmPhoto(page);
  await obligation("PI-2", async () => {
    const framed = await frame(page);
    await save(page);
    await atSearch(page);
    await page.goto("/profile");
    await expect.poll(async () => apart(await drawn(page, "profile-picture"), framed), { message: "the picture is the framing", ...SOON }).toBeLessThan(3);
  });
});

// ── The wait ─────────────────────────────────────────────────────────

test("Profile: the wait says what it is doing, and cancelling it leaves everything as it was", async ({ browser }) => {
  const { page } = await onProfile(browser, "heic-wait");
  let answer!: () => void;
  const held = new Promise<void>((r) => { answer = r; });
  await onHeic(page, async (route) => { await held; await route.continue().catch(() => undefined); });
  await pick(page, PROFILE_INPUT, heic());
  await confirmPhoto(page);
  await obligation("PI-3", async () => {
    await expect(ready(page)).toBeVisible(SOON);
    await page.getByRole("dialog").getByRole("button", { name: /cancel/i }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    answer();
    await page.waitForTimeout(6_000);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(picture(page)).toHaveCount(0);
    expect(await myPhotos(page)).toBe(0);
  });
});

test("sign-up: skipping during the wait moves on, and nothing follows", async ({ browser }) => {
  const { page } = await onPhotoStep(browser, "heic-skip");
  let answer!: () => void;
  const held = new Promise<void>((r) => { answer = r; });
  await onHeic(page, async (route) => { await held; await route.continue().catch(() => undefined); });
  await pick(page, SETUP_INPUT, heic());
  await confirmPhoto(page);
  await obligation("PI-3", async () => {
    await expect(ready(page)).toBeVisible(SOON);
    await page.getByRole("button", { name: "Skip for now" }).click({ timeout: 5_000 });
    await atSearch(page);
    answer();
    await page.waitForTimeout(6_000);
    await atSearch(page);
    expect(await myPhotos(page)).toBe(0);
  });
});

// ── What it costs ────────────────────────────────────────────────────

test("one HEIC is one photo, one of today's uploads and one question, and nothing before it is saved", async ({ browser }) => {
  const { page, email } = await onProfile(browser, "heic-count");
  leaveOneUpload(email);
  const sent = photosSent(page);
  let answer!: () => void;
  const held = new Promise<void>((r) => { answer = r; });
  let reached = 0;
  await onHeic(page, async (route) => { reached += 1; await held; await route.continue().catch(() => undefined); });
  await pick(page, PROFILE_INPUT, heic());
  await confirmPhoto(page);
  await obligation("PI-4", async () => {
    // Cancelled while it is being made ready.
    await expect(ready(page)).toBeVisible(SOON);
    await expect.poll(() => reached, SOON).toBe(1);
    await page.getByRole("dialog").getByRole("button", { name: /cancel/i }).click();
    answer();
    await page.waitForTimeout(6_000);
    expect(await myPhotos(page)).toBe(0);
    expect(uploadsCounted(email)).toBe(19);
    await pick(page, PROFILE_INPUT, heic());
    await confirmPhoto(page);
    // Framed, then closed without saving.
    await frame(page);
    await page.getByRole("dialog").getByRole("button", { name: /cancel/i }).click();
    await expect(editor(page)).toHaveCount(0);
    expect(await myPhotos(page)).toBe(0);
    expect(uploadsCounted(email)).toBe(19);
    // Declined: nothing of the photo is sent.
    const before = sent.length;
    await pick(page, PROFILE_INPUT, heic());
    await question(page).getByRole("button", { name: /cancel/i }).click();
    await expect(question(page)).toHaveCount(0);
    await page.waitForTimeout(1_000);
    expect(sent).toHaveLength(before);
    // Saved, with the last upload of the day and no second question.
    await pick(page, PROFILE_INPUT, heic());
    await confirmPhoto(page);
    await frame(page);
    await save(page);
    await expect(picture(page)).toBeVisible(SOON);
    await expect(question(page)).toHaveCount(0);
    expect(await myPhotos(page)).toBe(1);
    expect(uploadsCounted(email)).toBe(20);
  });
});

test("a framing that fails to save is kept, and the photo is not sent instead", async ({ browser }) => {
  const { page } = await onProfile(browser, "heic-export");
  await openHeicsLikeSafari(page);
  await page.evaluate(() => {
    const real = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (done, ...rest) {
      if ((window as { failSaving?: boolean }).failSaving) done(null); else real.call(this, done, ...rest);
    };
  });
  const failSaving = (on: boolean) => page.evaluate((on) => { (window as { failSaving?: boolean }).failSaving = on; }, on);
  const sent = photosSent(page);
  await pick(page, PROFILE_INPUT, heic());
  const framed = await frame(page);
  await failSaving(true);
  await save(page);
  await obligation("PI-4", async () => {
    await expect(page.getByRole("dialog").getByText(/try again/i)).toBeVisible(SOON);
    expect(apart(await drawn(page, "photo-crop-preview"), framed), "the framing is still there").toBeLessThan(1);
    await expect(question(page)).toHaveCount(0);
    expect(sent).toEqual([]);
    // Trying again saves what they framed.
    await failSaving(false);
    await save(page);
    await confirmPhoto(page);
    await expect(picture(page)).toBeVisible(SOON);
    await expect.poll(async () => apart(await drawn(page, "profile-picture"), framed), SOON).toBeLessThan(3);
    expect(sent.filter((t) => /hei[cf]/.test(t))).toEqual([]);
    expect(await myPhotos(page)).toBe(1);
  });
});

// ── When it fails ────────────────────────────────────────────────────

test("a photo that can't be made ready says so, keeps the current picture, and can be tried again", async ({ browser }) => {
  const { page } = await onProfile(browser, "heic-fail");
  const current = await savedPicture(page);
  let fail = true;
  await onHeic(page, (route) => (fail ? route.fulfill({ status: 500, json: { error: "stubbed" } }) : route.fallback()));
  await pick(page, PROFILE_INPUT, heic());
  await confirmPhoto(page);
  await obligation("PI-5", async () => {
    await expect(page.getByText(/couldn['’]t get that photo ready/i)).toBeVisible(SOON);
    expect(await picture(page).getAttribute("src")).toBe(current);
    fail = false;
    await page.getByRole("button", { name: "Try again" }).click();
    await frame(page);
  });
});

test("a free member's sixth HEIC of the day is told to come back tomorrow, and an ordinary photo still works", async ({ browser }) => {
  test.slow();
  const { page } = await onProfile(browser, "heic-limit");
  await pick(page, PROFILE_INPUT, heic());
  await confirmPhoto(page);
  await obligation("PI-5", async () => {
    for (let i = 1; i <= 5; i += 1) {
      if (i > 1) { await pick(page, PROFILE_INPUT, heic()); await confirmPhoto(page); }
      await expect(editor(page), `HEIC ${i}`).toBeVisible(SOON);
      await page.getByRole("dialog").getByRole("button", { name: /cancel/i }).click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
    }
    await pick(page, PROFILE_INPUT, heic());
    await confirmPhoto(page);
    await expect(page.getByText(/tomorrow/i)).toBeVisible(SOON);
    await expect(page.getByTestId("limit-offer-cta"), "not the upload limit's offer").toHaveCount(0);
    await page.getByRole("dialog").getByRole("button", { name: /cancel/i }).click();
    await page.locator(PROFILE_INPUT).setInputFiles(newPhoto());
    await expect(editor(page)).toBeVisible(SOON);
  });
});

// ── What must not change ─────────────────────────────────────────────

test("a photo the browser can open is framed at once, whatever it is called, with nothing sent first", async ({ browser }) => {
  const { page } = await onProfile(browser, "heic-safari");
  await openHeicsLikeSafari(page);
  const sent = photosSent(page);
  await pick(page, PROFILE_INPUT, heic());
  await obligation("MNC-1", async () => {
    await frame(page);
    await expect(question(page)).toHaveCount(0);
    expect(sent).toEqual([]);
  });
});

test("a framed photo the check refuses says why, stays in My Photos, and leaves the current picture", async ({ browser }) => {
  const { page } = await onProfile(browser, "heic-refused");
  const current = await savedPicture(page);
  await page.route("**/api/users/me/profile-image", (route) => (route.request().method() === "POST"
    ? route.fulfill({ status: 422, json: { error: "refused", code: "photo_unusable", memberMessage: "We can't see your eyes in this one." } }) : route.fallback()));
  await page.locator(PROFILE_INPUT).setInputFiles(newPhoto());
  await save(page);
  await confirmPhoto(page);
  await obligation("MNC-2", async () => {
    await expect(page.getByText("We can't see your eyes in this one.")).toBeVisible(SOON);
    await expect(page.getByRole("button", { name: "Upload a different photo" })).toBeVisible();
    expect(await picture(page).getAttribute("src")).toBe(current);
    expect(await myPhotos(page), "the one they had, and the refused one").toBe(2);
    // What the account holds, not only what the screen still shows.
    await page.reload();
    await expect(picture(page)).toHaveAttribute("src", current, SOON);
  });
});

/** A photo of one type, made by the browser. */
const madeAs = async (page: Page, type: "image/png" | "image/webp") => ({
  name: `photo.${type.slice(6)}`, type, bytes: Buffer.from(await page.evaluate((type) => {
    const c = document.createElement("canvas");
    c.width = 900; c.height = 1200;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#36c"; ctx.fillRect(0, 0, 900, 1200); ctx.fillStyle = "#fc3"; ctx.fillRect(100, 300, 400, 200);
    return c.toDataURL(type).split(",")[1]!;
  }, type), "base64"),
});
/** A plain 600 by 600 GIF: a header, two colours, and one row of codes after another. */
function gif(): Buffer {
  const side = 600;
  const codes: number[] = [];
  for (let i = 0; i < side * side; i += 1) { if (i % 2 === 0) codes.push(4); codes.push(i % 7 === 0 ? 1 : 0); }
  codes.push(5);
  const bytes: number[] = [];
  let acc = 0; let bits = 0;
  for (const code of codes) { acc |= code << bits; bits += 3; while (bits >= 8) { bytes.push(acc & 255); acc >>= 8; bits -= 8; } }
  if (bits) bytes.push(acc & 255);
  const blocks: number[] = [];
  for (let i = 0; i < bytes.length; i += 255) { const part = bytes.slice(i, i + 255); blocks.push(part.length, ...part); }
  const size = [side & 255, side >> 8];
  return Buffer.from([...Buffer.from("GIF89a"), ...size, ...size, 0x80, 0, 0, 200, 90, 30, 255, 255, 255, 0x2c, 0, 0, 0, 0, ...size, 0, 2, ...blocks, 0, 0x3b]);
}

test("a JPEG, a PNG and a WebP are framed at once; a GIF is sent as it is on Profile and framed in sign-up", async ({ browser }) => {
  const { page } = await onProfile(browser, "heic-others");
  const sent = photosSent(page);
  const files = [{ name: "photo.jpg", type: "image/jpeg", bytes: newPhoto().buffer }, await madeAs(page, "image/png"), await madeAs(page, "image/webp")];
  const setup = await onPhotoStep(browser, "heic-gif");
  await obligation("MNC-3", async () => {
    for (const file of files) {
      await pick(page, PROFILE_INPUT, file);
      await frame(page);
      expect(sent, `${file.type}: nothing is sent before it is framed`).toEqual([]);
      await page.getByRole("dialog").getByRole("button", { name: /cancel/i }).click();
      await expect(editor(page)).toHaveCount(0);
    }
    await pick(page, PROFILE_INPUT, { name: "me.gif", type: "image/gif", bytes: gif() });
    await confirmPhoto(page);
    await expect.poll(() => sent, SOON).toEqual(["image/gif"]);
    await expect(editor(page)).toHaveCount(0);
    await pick(setup.page, SETUP_INPUT, { name: "me.gif", type: "image/gif", bytes: gif() });
    await expect(editor(setup.page)).toBeVisible(SOON);
  });
});

test("sign-up's photo step can be skipped", async ({ browser }) => {
  const { page } = await onPhotoStep(browser, "heic-noskip");
  await obligation("MNC-4", async () => {
    await page.getByRole("button", { name: "Skip for now" }).click();
    await atSearch(page);
  });
});

test("the meme builder and the Overhype page take a HEIC as before: your own is kept in My Photos, a friend's is not", async ({ browser }) => {
  offerSomeoneElse();
  const { page } = await member(browser, "heic-elsewhere", { hypium: 1 });
  await obligation("MNC-5", async () => {
    await page.goto(`/facts/${FACT}/overhype`);
    await page.getByTestId("ai-picture-who-someone").click();
    await page.getByTestId("ai-picture-someone-name").fill("Sam");
    await page.getByRole("button", { name: "Upload new" }).click();
    await page.locator('input[type="file"]').first().setInputFiles({ name: "IMG_0002.HEIC", mimeType: "image/heic", buffer: HEIC });
    await confirmPhoto(page);
    await expect(page.getByTestId("ai-picture-friend-preview")).toBeVisible(SOON);
    expect(await myPhotos(page), "a friend's photo is not listed").toBe(0);

    await page.getByTestId("ai-picture-who-me").click();
    await page.getByRole("button", { name: "Upload new" }).click();
    await page.locator('input[type="file"]').first().setInputFiles({ name: "IMG_0004.HEIC", mimeType: "image/heic", buffer: HEIC });
    await confirmPhoto(page);
    await expect.poll(() => myPhotos(page), SOON).toBe(1);
    await expect(editor(page)).toHaveCount(0);

    await page.goto(`/facts/${FACT}/meme`);
    await page.getByRole("button", { name: "Upload new" }).click();
    await page.locator('input[type="file"]').first().setInputFiles({ name: "IMG_0003.HEIC", mimeType: "image/heic", buffer: HEIC });
    await confirmPhoto(page);
    await expect.poll(() => myPhotos(page), SOON).toBe(2);
    await expect(editor(page)).toHaveCount(0);
  });
});
