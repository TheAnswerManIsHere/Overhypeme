/**
 * @purpose A "Max it" source as the Overhype renderer draws it (PLAN_PHASE17_MEME_MAXIT.md D3, D4): its size with the orientation applied and, for an animated picture, its first frame, which is what eligibility, the planned output and the result check read; and the bytes the upscaler is sent, which are the stored file itself when it already decodes that way, else the renderer's own decode re-encoded losslessly, so an upscaler that ignores the orientation tag or animates nothing still enlarges the picture an Overhype shows.
 * @subsystem visual-pipeline
 */
import sharp from "sharp";
import { createCanvas } from "@napi-rs/canvas";
import { loadBackgroundImage } from "../overhypeGenerator";
import { sniffImage } from "../provenance/imageFile";
import type { Size } from "./recipe";

export interface DrawnSource {
  /** The picture's size as the Overhype renderer draws it. */
  size: Size;
  /** What the upscaler is sent: the stored bytes, or the renderer's decode as a PNG. */
  bytes: Buffer;
  mime: string;
}

/** The size the Overhype renderer draws `bytes` at (see `drawnSource`), or null when it cannot decode them. */
export async function drawnSize(bytes: Buffer): Promise<Size | null> {
  try {
    const img = await loadBackgroundImage(bytes);
    return img.width && img.height ? { width: img.width, height: img.height } : null;
  } catch {
    return null;
  }
}

/**
 * The stored file `bytes` as the Overhype renderer draws it, or null when the renderer cannot decode it.
 * The canvas decoder applies a JPEG's orientation tag and draws an animated picture's first frame;
 * sharp's metadata does neither (measured 2026-12-18: a 300 × 100 JPEG tagged orientation 6 reads
 * 300 × 100 to sharp and 100 × 300 to the canvas), so the canvas answers.
 */
export async function drawnSource(bytes: Buffer): Promise<DrawnSource | null> {
  let img;
  try {
    img = await loadBackgroundImage(bytes);
  } catch {
    return null;
  }
  const size = { width: img.width, height: img.height };
  if (!size.width || !size.height) return null;
  const meta = await sharp(bytes).metadata().catch(() => null);
  const sameAsStored = meta != null
    && (meta.orientation ?? 1) === 1
    && (meta.pages ?? 1) === 1
    && meta.width === size.width
    && meta.height === size.height;
  if (sameAsStored) return { size, bytes, mime: sniffImage(bytes).mime };
  const canvas = createCanvas(size.width, size.height);
  canvas.getContext("2d").drawImage(img, 0, 0, size.width, size.height);
  return { size, bytes: canvas.toBuffer("image/png"), mime: "image/png" };
}
