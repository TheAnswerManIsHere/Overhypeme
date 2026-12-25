/**
 * @purpose Real-browser check of the Overhype upload's PNG/WebP-to-JPEG re-encode and scaling (#702, #714): loads the app's own lib/image-upload.ts from the dev server and runs preProcessImageFile on images the browser itself draws, because jsdom cannot decode or encode images.
 * @subsystem studio
 */
import { expect, test, type Page } from "@playwright/test";

interface Converted {
  type: string;
  /** The first two bytes, as hex: a JPEG starts ffd8. */
  magic: string;
  /** RGBA of a pixel that was fully transparent in the source. */
  transparentPixel: [number, number, number, number];
  /** RGBA of a pixel that was solid red in the source. */
  opaquePixel: [number, number, number, number];
}

/**
 * Draws a 64×64 image whose left half is solid red and right half fully
 * transparent, encodes it as `sourceType` in the browser, converts it with the
 * app's own helper, and reads back the result.
 */
async function convertInBrowser(page: Page, sourceType: "image/png" | "image/webp"): Promise<Converted> {
  return page.evaluate(async (type) => {
    const mod = (await import(/* @vite-ignore */ "/src/lib/image-upload.ts")) as {
      preProcessImageFile: (file: File) => Promise<{ blob: Blob }>;
    };

    const src = document.createElement("canvas");
    src.width = 64;
    src.height = 64;
    const sctx = src.getContext("2d")!;
    sctx.clearRect(0, 0, 64, 64);
    sctx.fillStyle = "rgb(255,0,0)";
    sctx.fillRect(0, 0, 32, 64);
    const sourceBlob = await new Promise<Blob>((resolve) => src.toBlob((b) => resolve(b!), type, 1));
    const file = new File([sourceBlob], "source", { type });

    const { blob } = await mod.preProcessImageFile(file);
    const bytes = new Uint8Array(await blob.arrayBuffer());

    const bitmap = await createImageBitmap(blob);
    const out = document.createElement("canvas");
    out.width = bitmap.width;
    out.height = bitmap.height;
    const octx = out.getContext("2d")!;
    octx.drawImage(bitmap, 0, 0);
    const px = (x: number, y: number) => Array.from(octx.getImageData(x, y, 1, 1).data) as [number, number, number, number];

    return {
      type: blob.type,
      magic: Array.from(bytes.slice(0, 2), (b) => b.toString(16).padStart(2, "0")).join(""),
      transparentPixel: px(48, 32),
      opaquePixel: px(16, 32),
    };
  }, sourceType);
}

test("a PNG and a WebP become a JPEG with their colours, black where they were transparent, and a photo over 6,000 px is scaled down", async ({ page }) => {
  await page.goto("/");
  for (const sourceType of ["image/png", "image/webp"] as const) {
    const result = await convertInBrowser(page, sourceType);
    expect(result.type, sourceType).toBe("image/jpeg");
    expect(result.magic, `${sourceType}: the bytes are a JPEG's`).toBe("ffd8");
    const [r, g, b, a] = result.transparentPixel;
    expect(a).toBe(255);
    expect(Math.max(r, g, b), `${sourceType}: black where it was transparent`).toBeLessThanOrEqual(16);
    const [or, og, ob] = result.opaquePixel;
    expect(or, `${sourceType}: red stays red`).toBeGreaterThanOrEqual(230);
    expect(Math.max(og, ob)).toBeLessThanOrEqual(30);
  }

  // Over 6,000 px, it is scaled down in proportion before it is sent.
  const scaled = await page.evaluate(async () => {
    const mod = (await import(/* @vite-ignore */ "/src/lib/image-upload.ts" as string)) as { preProcessImageFile: (file: File) => Promise<{ blob: Blob; width: number; height: number }> };
    const src = new OffscreenCanvas(7500, 1500);
    src.getContext("2d")!.fillRect(0, 0, 7500, 1500);
    const { blob, width, height } = await mod.preProcessImageFile(new File([await src.convertToBlob({ type: "image/png" })], "wide", { type: "image/png" }));
    const made = await createImageBitmap(blob);
    return [width, height, made.width, made.height];
  });
  expect(scaled, "what it says it made, and what it made").toEqual([6000, 1200, 6000, 1200]);
});
