/**
 * @purpose The one crop calculation behind the profile-photo zoom-and-crop editor: from an image's size, a zoom and a centre point it gives the square of source pixels that both the on-screen preview and the saved JPEG draw, clamped inside the image; plus pan, zoom-about-a-point, decoding a picked file to a still opaque snapshot, and encoding the chosen square as a JPEG of at most 1024 px.
 * @subsystem studio
 */

import { MIN_PHOTO_SHORT_SIDE_PX } from "@workspace/api-zod";
import { CLIENT_JPEG_QUALITY } from "@/lib/image-upload";

/** Largest zoom: the framed square is a quarter of the image's short side. */
export const MAX_ZOOM = 4;
export const MIN_ZOOM = 1;

/** Where the editor is framed: `zoom` 1 shows the largest square that fits; `cx`/`cy` are the square's centre in source pixels. */
export interface CropView {
  zoom: number;
  cx: number;
  cy: number;
}

export interface SourceSquare {
  sx: number;
  sy: number;
  side: number;
}

export interface ImageSize {
  width: number;
  height: number;
  /** The largest zoom for this photo, from `maxZoomFor` its original size; `MAX_ZOOM` when absent. */
  maxZoom?: number;
}

/**
 * The largest zoom that still frames at least the minimum photo size of the
 * original (plan PLAN_MIN_PHOTO_SIZE.md): `min(MAX_ZOOM, shortSide / 512)`,
 * never under 1, so a photo of exactly 512 frames with no zoom-in at all.
 */
export function maxZoomFor(original: { width: number; height: number }): number {
  return clamp(Math.min(original.width, original.height) / MIN_PHOTO_SHORT_SIDE_PX, MIN_ZOOM, MAX_ZOOM);
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

export function clampZoom(zoom: number, maxZoom: number = MAX_ZOOM): number {
  return clamp(Number.isFinite(zoom) ? zoom : MIN_ZOOM, MIN_ZOOM, clamp(maxZoom, MIN_ZOOM, MAX_ZOOM));
}

/** The side, in source pixels, of the square framed at `zoom`. */
export function squareSide(size: ImageSize, zoom: number): number {
  return Math.min(size.width, size.height) / clampZoom(zoom, size.maxZoom);
}

/** The view brought back inside the image: zoom within range, and the square never leaving the photo. */
export function clampView(size: ImageSize, view: CropView): CropView {
  const zoom = clampZoom(view.zoom, size.maxZoom);
  const half = squareSide(size, zoom) / 2;
  return {
    zoom,
    cx: clamp(view.cx, half, size.width - half),
    cy: clamp(view.cy, half, size.height - half),
  };
}

/** The opening view: today's centre square at minimum zoom. */
export function defaultView(size: ImageSize): CropView {
  return { zoom: MIN_ZOOM, cx: size.width / 2, cy: size.height / 2 };
}

/** The square of source pixels the view frames — what the preview shows and the export saves. */
export function sourceSquare(size: ImageSize, view: CropView): SourceSquare {
  const v = clampView(size, view);
  const side = squareSide(size, v.zoom);
  return { sx: v.cx - side / 2, sy: v.cy - side / 2, side };
}

/** Move the photo by a drag of (dx, dy) screen pixels on a stage `stageSize` pixels across. */
export function panView(size: ImageSize, view: CropView, dx: number, dy: number, stageSize: number): CropView {
  const v = clampView(size, view);
  const perScreenPx = squareSide(size, v.zoom) / stageSize;
  return clampView(size, { zoom: v.zoom, cx: v.cx - dx * perScreenPx, cy: v.cy - dy * perScreenPx });
}

/**
 * Change zoom keeping the source point under stage point (ax, ay) where it is — a pinch
 * zooms about the fingers, the slider about the centre.
 */
export function zoomView(
  size: ImageSize,
  view: CropView,
  nextZoom: number,
  stageSize: number,
  ax = stageSize / 2,
  ay = stageSize / 2,
): CropView {
  const before = sourceSquare(size, view);
  const px = before.sx + (ax / stageSize) * before.side;
  const py = before.sy + (ay / stageSize) * before.side;
  const zoom = clampZoom(nextZoom, size.maxZoom);
  const side = squareSide(size, zoom);
  const sx = px - (ax / stageSize) * side;
  const sy = py - (ay / stageSize) * side;
  return clampView(size, { zoom, cx: sx + side / 2, cy: sy + side / 2 });
}

/** The saved file's width and height: the framed square at its own pixel size, never enlarged, capped at `maxSize`. */
export function outputSize(square: SourceSquare, maxSize = 1024): number {
  return Math.max(1, Math.min(Math.round(square.side), maxSize));
}

/**
 * The largest pixel area a canvas may hold on iOS Safari (4096 × 4096); a bigger
 * snapshot fails to draw there. A photo above it is snapshotted at reduced scale.
 */
export const MAX_SNAPSHOT_PIXELS = 16_777_216;

/**
 * The snapshot's short side never needs to exceed this: at the largest zoom the framed
 * square is a quarter of it, which is still the 1024-px output. More pixels only cost memory
 * and slow every preview redraw.
 */
export const MAX_SNAPSHOT_SHORT_SIDE = 1024 * MAX_ZOOM;

/**
 * Decode a picked file once into a still, opaque canvas — the first frame of an animated
 * image, transparency flattened onto black as JPEG encoding would — so the preview and
 * the export draw from exactly the same pixels. Orientation is applied by the browser's
 * decode, as today's conversion relies on.
 */
export async function decodeToSnapshot(file: Blob): Promise<HTMLCanvasElement> {
  return (await decodeForCrop(file)).snapshot;
}

/** What the crop editor works from: the bounded snapshot it previews, and the decoded original the export draws from. */
export interface CropSource {
  snapshot: HTMLCanvasElement;
  /** The decoded photo at full size: the first frame, upright, as the snapshot was drawn from it. */
  original: HTMLImageElement;
  /** The original's size; `maxZoomFor` it bounds the zoom. */
  originalSize: { width: number; height: number };
}

/**
 * Decode a picked file for the crop editor: its snapshot (as `decodeToSnapshot`)
 * and the decoded original, so the saved square is drawn from the original's
 * pixels — a snapshot limited by area can hold fewer than the minimum photo
 * size for the framed square (plan PLAN_MIN_PHOTO_SIZE.md, C6).
 */
export async function decodeForCrop(file: Blob): Promise<CropSource> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new globalThis.Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("Could not decode image"));
      i.src = url;
    });
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    if (w <= 0 || h <= 0) throw new Error("Image has no pixels");
    const scale = Math.min(1, Math.sqrt(MAX_SNAPSHOT_PIXELS / (w * h)), MAX_SNAPSHOT_SHORT_SIDE / Math.min(w, h));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.floor(w * scale));
    canvas.height = Math.max(1, Math.floor(h * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas not supported");
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return { snapshot: canvas, original: img, originalSize: { width: w, height: h } };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Draw the framed square of `source` to fill `ctx`'s canvas — shared by the preview and the export. */
export function drawSquare(ctx: CanvasRenderingContext2D, source: CanvasImageSource, square: SourceSquare): void {
  const { width, height } = ctx.canvas;
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, square.sx, square.sy, square.side, square.side, 0, 0, width, height);
}

/**
 * The framed square in the original's pixels: the snapshot's square scaled up
 * by how much the snapshot was reduced. What the export draws, and its size.
 */
export function originalSquare(snapshotSize: ImageSize, originalSize: { width: number; height: number }, view: CropView): SourceSquare {
  const square = sourceSquare(snapshotSize, view);
  // The side scales by the short sides, so the zoom limit's guarantee holds
  // exactly (`maxZoomFor`); the corner by each axis, kept inside the original.
  const side = square.side * (Math.min(originalSize.width, originalSize.height) / Math.min(snapshotSize.width, snapshotSize.height));
  const sx = Math.min(Math.max(0, square.sx * (originalSize.width / snapshotSize.width)), originalSize.width - side);
  const sy = Math.min(Math.max(0, square.sy * (originalSize.height / snapshotSize.height)), originalSize.height - side);
  return { sx, sy, side };
}

/**
 * Encode the framed square as the square JPEG the profile photo is stored as.
 * With the original, it is drawn from the original's pixels, the same framing,
 * so the saved square holds what the original holds there (at least the
 * minimum photo size, which the zoom limit keeps); a snapshot is never enlarged.
 */
export async function exportSquareJpeg(
  snapshot: HTMLCanvasElement,
  view: CropView,
  fileName: string,
  maxSize = 1024,
  original?: Pick<CropSource, "original" | "originalSize">,
): Promise<File> {
  const snapshotSize: ImageSize = {
    width: snapshot.width,
    height: snapshot.height,
    ...(original ? { maxZoom: maxZoomFor(original.originalSize) } : {}),
  };
  const square = original ? originalSquare(snapshotSize, original.originalSize, view) : sourceSquare(snapshotSize, view);
  const out = outputSize(square, maxSize);
  const canvas = document.createElement("canvas");
  canvas.width = out;
  canvas.height = out;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas not supported");
  drawSquare(ctx, original ? original.original : snapshot, square);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob((b) => resolve(b), "image/jpeg", CLIENT_JPEG_QUALITY));
  if (!blob) throw new Error("Could not encode image");
  const baseName = fileName.replace(/\.[^.]+$/, "") || "photo";
  return new File([blob], `${baseName}.jpg`, { type: "image/jpeg" });
}
