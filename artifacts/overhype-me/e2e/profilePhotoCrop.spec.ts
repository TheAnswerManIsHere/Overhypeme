/**
 * @purpose Real-browser checks of profile-photo zoom and crop (#1215, PLAN_PHOTO_CROP.md) on Profile's "Change photo" and onboarding's photo step: every way of moving the photo works, and what the round frame shows is exactly what is uploaded (read off the screen and off the outgoing JPEG, independently of the crop code); a transparent photo and a very wide one; a photo too small, a replaced selection and a pause during framing upload nothing; the confirmation's code failing to load; a photo the check refuses sends set-up back to choosing a file (#1836). An iPhone's HEIC, a GIF and Cancel are the locked acceptance/heicFraming.spec.ts's, against the real server; the crop's arithmetic is photo-crop.test.ts's. What each test was seen to catch is in docs/tests/BROWSER_TEST_PROOF.md.
 * @subsystem studio
 */
import { passingTurnstile } from "./helpers/turnstile";
import { confirmPhoto } from "./helpers/photoConfirmation";
import { expect, test, type BrowserContext, type Page, type Request } from "@playwright/test";
import { FREE_ACCOUNT, TEST_ACCOUNT_PASSWORD, signInThroughForm } from "./helpers/testAccounts";
import { boxOf } from "./helpers/box";

type RGB = [number, number, number];

const FIXTURE_W = 800;
const FIXTURE_H = 600;
/** Points inside the round frame (normalised to the square), clear of its border. */
const PROBES: Array<[number, number]> = [
  [0.5, 0.5],
  [0.3, 0.5],
  [0.7, 0.5],
  [0.5, 0.3],
  [0.5, 0.7],
  [0.35, 0.35],
  [0.65, 0.65],
];
/** JPEG compression and screen resampling move a smooth gradient by a few levels. */
const TOLERANCE = 12;

// ---------------------------------------------------------------- fixtures

/**
 * An 800×600 image whose every pixel names where it came from: red is x, green
 * is y, blue is 128 — so a sample anywhere says which source pixel is there.
 * With `transparentLeft`, the left half is fully transparent.
 */
async function gradientFixture(page: Page, type: "image/jpeg" | "image/png", transparentLeft = false, size = { w: FIXTURE_W, h: FIXTURE_H }): Promise<Buffer> {
  const b64 = await page.evaluate(
    async ({ w, h, type, transparentLeft }) => {
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      const ctx = c.getContext("2d")!;
      const img = ctx.createImageData(w, h);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4;
          img.data[i] = Math.round((x / (w - 1)) * 255);
          img.data[i + 1] = Math.round((y / (h - 1)) * 255);
          img.data[i + 2] = 128;
          img.data[i + 3] = transparentLeft && x < w / 2 ? 0 : 255;
        }
      }
      ctx.putImageData(img, 0, 0);
      const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), type, 0.97));
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let s = "";
      for (const byte of bytes) s += String.fromCharCode(byte);
      return btoa(s);
    },
    { w: size.w, h: size.h, type, transparentLeft },
  );
  return Buffer.from(b64, "base64");
}

// ---------------------------------------------------------------- reading pixels

/** Decode an image in the page and read the pixel at each normalised point. */
async function samplesOf(page: Page, image: Buffer, mime: string): Promise<{ width: number; height: number; px: RGB[] }> {
  return page.evaluate(
    async ({ b64, mime, probes }) => {
      const bin = atob(b64);
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      const bmp = await createImageBitmap(new Blob([arr], { type: mime }));
      const c = document.createElement("canvas");
      c.width = bmp.width;
      c.height = bmp.height;
      const ctx = c.getContext("2d")!;
      ctx.drawImage(bmp, 0, 0);
      const px = probes.map(([u, v]) => {
        const d = ctx.getImageData(Math.floor(u * (bmp.width - 1)), Math.floor(v * (bmp.height - 1)), 1, 1).data;
        return [d[0], d[1], d[2]] as [number, number, number];
      });
      return { width: bmp.width, height: bmp.height, px };
    },
    { b64: image.toString("base64"), mime, probes: PROBES },
  );
}

/** What the member sees in the frame: a screenshot of the stage, sampled. */
async function previewSamples(page: Page): Promise<RGB[]> {
  const shot = await page.getByTestId("photo-crop-stage").screenshot({ animations: "disabled" });
  return (await samplesOf(page, shot, "image/png")).px;
}

function expectClose(actual: RGB[], expected: RGB[], what: string): void {
  actual.forEach((a, i) => {
    const e = expected[i];
    const worst = Math.max(...a.map((c, k) => Math.abs(c - e[k])));
    expect(worst, `${what}: probe ${PROBES[i]} saw ${a}, expected ${e}`).toBeLessThanOrEqual(TOLERANCE);
  });
}

// ---------------------------------------------------------------- the surfaces

interface Captured {
  uploads: Buffer[];
  uploadTypes: string[];
  profileSets: number;
}

/** Answer the avatar upload and the profile-image set ourselves, and record what was sent. */
async function stubPhotoSave(page: Page, opts: { uploadStatus?: number; setStatus?: number; setBody?: Record<string, unknown> } = {}): Promise<Captured> {
  const captured: Captured = { uploads: [], uploadTypes: [], profileSets: 0 };
  await page.route("**/api/storage/upload-avatar", async (route) => {
    const req: Request = route.request();
    captured.uploads.push(req.postDataBuffer() ?? Buffer.alloc(0));
    captured.uploadTypes.push(req.headers()["content-type"] ?? "");
    if (opts.uploadStatus && opts.uploadStatus !== 200) {
      await route.fulfill({ status: opts.uploadStatus, json: { error: "The upload broke." } });
      return;
    }
    await route.fulfill({ json: { objectPath: "/objects/uploads/e2e-crop-test", width: 1, height: 1 } });
  });
  await page.route("**/api/users/me/profile-image", async (route) => {
    captured.profileSets += 1;
    if (opts.setStatus && opts.setStatus !== 200) {
      await route.fulfill({ status: opts.setStatus, json: opts.setBody ?? { error: "Could not save your photo." } });
      return;
    }
    await route.fulfill({ json: { ok: true } });
  });
  return captured;
}

/** Onboarding's photo step, reached by finishing set-up with the server's answers stubbed. */
async function openOnboardingPhotoStep(page: Page): Promise<void> {
  await passingTurnstile(page);
  await page.route("**/api/auth/onboarding", (route) =>
    route.fulfill({
      json: {
        completed: false,
        emailVerified: true,
        marketingDefault: false,
        lists: [{ topic: "fact_of_the_day", checked: false }, { topic: "product_news", checked: false }],
        listWordingVersion: "e2e",
        accountPronouns: "he/him",
        displayName: "Crop Tester",
        providerFirstName: null,
        draft: null,
        dateOfBirth: "1990-06-15",
      },
    }),
  );
  await page.route("**/api/users/me/onboarding/draft", (route) => route.fulfill({ json: { ok: true } }));
  await page.route("**/api/users/me/onboarding", (route) =>
    route.request().method() === "POST" ? route.fulfill({ json: { ok: true } }) : route.fallback(),
  );
  await page.goto("/onboard");
  await page.getByTestId("onboard-legal-agree").check();
  const finish = page.getByRole("button", { name: "Finish set-up" });
  await expect(finish).toBeEnabled();
  await finish.click();
  await expect(page.getByRole("heading", { name: /add a real photo of you/i })).toBeVisible();
}

async function pickOnboarding(page: Page, name: string, mimeType: string, buffer: Buffer): Promise<void> {
  await page.locator('input[type="file"]:not([capture])').setInputFiles({ name, mimeType, buffer });
  await expect(page.getByTestId("photo-crop-confirm")).toBeEnabled();
}

async function openProfile(page: Page): Promise<void> {
  await page.goto("/profile");
  await expect(page.getByTestId("profile-photo-input")).toBeAttached();
}

async function pickProfile(page: Page, name: string, mimeType: string, buffer: Buffer): Promise<void> {
  await page
    .getByTestId("profile-photo-input")
    .setInputFiles({ name, mimeType, buffer });
}

async function confirmAndCapture(page: Page, captured: Captured): Promise<Buffer> {
  await page.getByTestId("photo-crop-confirm").click();
  await confirmPhoto(page);
  await expect.poll(() => captured.uploads.length).toBe(1);
  return captured.uploads[0];
}

// ---------------------------------------------------------------- the tests

/**
 * One real sign-in for the whole file, its session cookies reused by every test: the
 * per-account sign-in throttle (30 in 15 minutes) is shared with every other spec that
 * signs in as the free account in the same run.
 */
let session: Awaited<ReturnType<BrowserContext["cookies"]>> = [];

async function useSession(context: BrowserContext): Promise<void> {
  await context.addCookies(session);
}

test.describe("Profile photo zoom and crop (#1215)", () => {
  test.beforeAll(async ({ browser }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await signInThroughForm(page, FREE_ACCOUNT.email, TEST_ACCOUNT_PASSWORD);
    session = await context.cookies();
    await context.close();
  });

  test.beforeEach(async ({ page }) => {
    await useSession(page.context());
    await page.setViewportSize({ width: 1280, height: 900 });
  });

  test("onboarding: a photo under the minimum size opens no editor, and picking a different one, even mid-encode, uploads nothing", async ({ page }) => {
    await openOnboardingPhotoStep(page);
    const captured = await stubPhotoSave(page);
    // Picked straight into the input: no crop editor is expected to open.
    await page.locator('input[type="file"]:not([capture])').setInputFiles({ name: "small.jpg", mimeType: "image/jpeg", buffer: await gradientFixture(page, "image/jpeg", false, { w: 700, h: 511 }) });
    await expect(page.getByText("This photo is too small. Choose one at least 512 pixels on its shorter side.")).toBeVisible();
    await expect(page.getByTestId("photo-crop-editor")).toHaveCount(0);

    await pickOnboarding(page, "photo.jpg", "image/jpeg", await gradientFixture(page, "image/jpeg"));
    // Confirm and cancel in the same task: the encode started by the click must not publish.
    await page.evaluate(() => {
      (document.querySelector('[data-testid="photo-crop-confirm"]') as HTMLButtonElement).click();
      const cancel = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes("Pick a different one"));
      cancel!.click();
    });
    await expect(page.getByTestId("photo-crop-editor")).toHaveCount(0);
    await page.waitForTimeout(1000);
    expect(captured.uploads).toHaveLength(0);
    await expect(page.getByRole("button", { name: /upload/i }).first()).toBeVisible();
  });

  test("Profile: a transparent photo is framed on black, and a very wide one saves no smaller than the minimum", async ({ page }) => {
    await openProfile(page);
    const captured = await stubPhotoSave(page);
    const framed = async (name: string, type: string, photo: Buffer) => {
      await pickProfile(page, name, type, photo);
      await expect(page.getByTestId("photo-crop-confirm")).toBeEnabled();
      return previewSamples(page);
    };
    const dialog = page.getByTestId("profile-photo-crop-dialog");
    // The left probe sits in the transparent half.
    const clear = await framed("clear.png", "image/png", await gradientFixture(page, "image/png", true));
    expectClose([clear[1]], [[0, 0, 0]], "transparent area");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);

    // Its working copy is reduced to what a canvas holds on an iPhone, so the square must come from the
    // photo itself: from the copy, the closest zoom would save under the minimum (PLAN_MIN_PHOTO_SIZE.md, C6).
    await framed("wide.jpg", "image/jpeg", await gradientFixture(page, "image/jpeg", false, { w: 32_000, h: 600 }));
    await page.getByTestId("photo-crop-zoom").getByRole("slider").focus();
    await page.keyboard.press("End");
    const out = await samplesOf(page, await confirmAndCapture(page, captured), "image/jpeg");
    expect(out.width).toBeGreaterThanOrEqual(512);
  });

  test("Profile: pinch, wheel, slider, drag and arrow keys each move the photo, and what the frame shows is exactly what is saved", async ({ browser }) => {
    const context = await browser.newContext({ hasTouch: true, viewport: { width: 1280, height: 900 } });
    await useSession(context);
    const page = await context.newPage();
    await openProfile(page);
    const captured = await stubPhotoSave(page);
    await pickProfile(page, "photo.jpg", "image/jpeg", await gradientFixture(page, "image/jpeg"));
    await expect(page.getByTestId("photo-crop-confirm")).toBeEnabled();
    const thumb = page.getByTestId("photo-crop-zoom").getByRole("slider");
    const zoom = async () => Number(await thumb.getAttribute("aria-valuenow"));
    const box = await boxOf(page.getByTestId("photo-crop-stage"));
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;

    // Two fingers spreading apart on the stage.
    const cdp = await context.newCDPSession(page);
    const touch = (type: string, d: number) =>
      cdp.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: type === "touchEnd" ? [] : [{ x: cx - d, y: cy, id: 1 }, { x: cx + d, y: cy, id: 2 }],
      });
    await touch("touchStart", 20);
    for (let d = 25; d <= 100; d += 5) await touch("touchMove", d);
    await touch("touchEnd", 0);
    await expect.poll(zoom, "the pinch zoomed in").toBeGreaterThan(1.1);

    // The slider's keys, both ways. It stops where the frame holds the minimum photo size of the
    // original (plan PLAN_MIN_PHOTO_SIZE.md): 600 / 512, which its 0.01 step lands on 1.17.
    await thumb.focus();
    await page.keyboard.press("Home");
    await expect.poll(zoom).toBe(1);
    await page.mouse.move(cx, cy);
    await page.mouse.wheel(0, -40);
    await expect.poll(zoom, "the wheel zoomed in").toBeGreaterThan(1);
    await thumb.focus();
    await page.keyboard.press("End");
    await expect(thumb).toHaveAttribute("aria-valuemax", String(600 / 512));
    await expect.poll(zoom).toBe(1.17);

    // From first principles: 256 stage pixels show 600 / 1.17 ≈ 513 of the photo's, so one is 2.
    // Dragged 40 right, the frame's centre goes from the photo's 400 to 320, where red is 102.
    const red = async () => (await previewSamples(page))[0][0];
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + 40, cy + 10, { steps: 6 });
    await page.mouse.up();
    expect(Math.abs((await red()) - 102), "the drag moved the photo").toBeLessThanOrEqual(TOLERANCE);
    // Eight presses of 8 the other way: 320 to 448, where red is 143.
    await page.getByTestId("photo-crop-stage").focus();
    for (let i = 0; i < 8; i++) await page.keyboard.press("ArrowRight");
    expect(Math.abs((await red()) - 143), "the arrow keys moved the photo").toBeLessThanOrEqual(TOLERANCE);

    const preview = await previewSamples(page);
    const out = await samplesOf(page, await confirmAndCapture(page, captured), "image/jpeg");
    expect(captured.uploadTypes[0]).toBe("image/jpeg");
    expectClose(out.px, preview, "the saved photo against the frame on screen");
    // Kept at its own size: never enlarged, never under the minimum.
    expect(out.width).toBe(out.height);
    expect(out.width).toBeGreaterThanOrEqual(512);
    expect(out.width).toBeLessThanOrEqual(514);
    await expect.poll(() => captured.profileSets).toBe(1);
    await expect(page.getByTestId("profile-photo-crop-dialog")).toHaveCount(0);
    await context.close();
  });

  test("Profile: a pause that begins while framing refuses the upload", async ({ page }) => {
    await openProfile(page);
    const captured = await stubPhotoSave(page);
    await pickProfile(page, "photo.jpg", "image/jpeg", await gradientFixture(page, "image/jpeg"));
    await expect(page.getByTestId("photo-crop-confirm")).toBeEnabled();
    // The pause lands after the click, while the JPEG is being encoded.
    await page.evaluate(async () => {
      const mod = (await import(/* @vite-ignore */ "/src/lib/readOnlyNotice.ts")) as { setReadOnlyNow: (on: boolean) => void };
      (document.querySelector('[data-testid="photo-crop-confirm"]') as HTMLButtonElement).click();
      mod.setReadOnlyNow(true);
    });
    await expect(page.getByTestId("profile-photo-crop-dialog")).toHaveCount(0);
    await page.waitForTimeout(1000);
    expect(captured.uploads).toHaveLength(0);
  });

  // The confirmation dialog's code failing to load while the crop dialog is open (PR #1819):
  // the fallback above it answers the pointer and the keyboard, and the framed photo stays.
  test("Profile: the confirmation's code failing to load over the crop dialog — Cancel, Try again and Reload page work by pointer and keyboard", async ({ page }) => {
    await openProfile(page);
    const captured = await stubPhotoSave(page);
    let blocked = true;
    await page.route(/\/src\/components\/PhotoConfirmationDialog\.tsx/, (route) => (blocked ? route.abort() : route.fallback()));
    await pickProfile(page, "photo.jpg", "image/jpeg", await gradientFixture(page, "image/jpeg"));
    const crop = page.getByTestId("profile-photo-crop-dialog");
    await page.getByTestId("photo-crop-confirm").click();

    const fallback = page.getByTestId("photo-confirmation-load-failed");
    await expect(fallback).toBeVisible();
    // Focus is inside it, and Tab and Shift+Tab stay inside it.
    await expect(fallback.locator(":focus")).toHaveCount(1);
    for (const key of ["Tab", "Tab", "Shift+Tab", "Tab", "Tab"]) {
      await page.keyboard.press(key);
      await expect(fallback.locator(":focus")).toHaveCount(1);
    }
    // Escape is Cancel: nothing is sent, and the crop dialog keeps the photo, ready to confirm again.
    await page.keyboard.press("Escape");
    await expect(fallback).toHaveCount(0);
    await expect(crop).toBeVisible();
    await expect(page.getByTestId("photo-crop-confirm")).toBeEnabled();
    expect(captured.uploads).toHaveLength(0);

    // A real pointer press on Cancel.
    await page.getByTestId("photo-crop-confirm").click();
    await expect(fallback).toBeVisible();
    await page.getByTestId("photo-confirmation-load-cancel").click();
    await expect(fallback).toHaveCount(0);
    await expect(crop).toBeVisible();
    expect(captured.uploads).toHaveLength(0);

    // Enter on the focused Try again, while the code still fails, keeps the fallback.
    await page.getByTestId("photo-crop-confirm").click();
    await expect(fallback).toBeVisible();
    await page.getByTestId("photo-confirmation-load-retry").focus();
    await page.keyboard.press("Enter");
    await expect(fallback).toBeVisible();

    // The code loads again. Whether Try again can fetch it on the same page depends on the browser
    // (some keep the failed load: the jsdom test covers Try again succeeding), so the way out every
    // browser has is Reload page: the page reloads, the photo is chosen again, and Confirm sends one upload.
    blocked = false;
    await expect(page.getByTestId("photo-confirmation-load-reload")).toBeVisible();
    await Promise.all([page.waitForEvent("load"), page.getByTestId("photo-confirmation-load-reload").click()]);
    await expect(fallback).toHaveCount(0);
    expect(captured.uploads).toHaveLength(0);
    await expect(page.getByTestId("profile-photo-input")).toBeAttached();
    await pickProfile(page, "photo.jpg", "image/jpeg", await gradientFixture(page, "image/jpeg"));
    await page.getByTestId("photo-crop-confirm").click();
    await confirmPhoto(page);
    await expect.poll(() => captured.uploads.length).toBe(1);
    await expect(crop).toHaveCount(0);
  });

  // #1836: a refused photo is never offered again; the main button goes back to choosing a file.
  // The check's reason is the declared member-facing text, as the server sends it (Phase 17, increment 1).
  const REFUSED = { error: "Sorry, we can't use this as your profile picture: Person's eyes are obscured by sunglasses.", memberMessage: "Sorry, we can't use this as your profile picture: Person's eyes are obscured by sunglasses.", code: "photo_unusable" };

  test("onboarding: a refused photo offers Upload a different photo, which returns to the photo step's choices", async ({ page }) => {
    await stubPhotoSave(page, { setStatus: 422, setBody: REFUSED });
    await openOnboardingPhotoStep(page);
    await pickOnboarding(page, "photo.jpg", "image/jpeg", await gradientFixture(page, "image/jpeg"));
    await page.getByTestId("photo-crop-confirm").click();
    await confirmPhoto(page);
    await expect(page.getByText(REFUSED.error)).toBeVisible();
    await expect(page.getByTestId("photo-crop-confirm")).toHaveCount(0);
    await page.getByTestId("photo-crop-choose-another").click();
    await expect(page.getByTestId("photo-crop-editor")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /upload/i }).first()).toBeVisible();
    await expect(page.getByText(REFUSED.error)).toBeVisible();
  });
});
