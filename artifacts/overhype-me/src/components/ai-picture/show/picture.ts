/**
 * @purpose Reads the member's finished picture for the show's reveal: its size and its five dominant colours, from a small copy drawn on the device (plan docs/plans/PLAN_DRAWING_SHOW_LIVE.md).
 * @subsystem visual-pipeline
 */
import type { Rgb, ShowPicture } from "./types";

export function readPicture(image: HTMLImageElement): ShowPicture {
  return { image, width: image.naturalWidth, height: image.naturalHeight, palette: dominant(image) };
}

/** Five dominant colours by coarse binning, most frequent first; warm orange where they cannot be read. */
function dominant(image: HTMLImageElement): Rgb[] {
  const s = document.createElement("canvas");
  s.width = s.height = 64;
  const g = s.getContext("2d", { willReadFrequently: true });
  if (!g) return [[1, 0.6, 0.2]];
  g.drawImage(image, 0, 0, 64, 64);
  return paletteOf(g.getImageData(0, 0, 64, 64).data);
}

export function paletteOf(d: Uint8ClampedArray): Rgb[] {
  const bins = new Map<number, { n: number; r: number; g: number; b: number }>();
  for (let i = 0; i < d.length; i += 4) {
    const key = ((d[i]! >> 5) << 6) | ((d[i + 1]! >> 5) << 3) | (d[i + 2]! >> 5);
    const b = bins.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    b.n++; b.r += d[i]!; b.g += d[i + 1]!; b.b += d[i + 2]!;
    bins.set(key, b);
  }
  return [...bins.values()].sort((a, b) => b.n - a.n).slice(0, 5).map((b): Rgb => [b.r / b.n / 255, b.g / b.n / 255, b.b / b.n / 255]);
}
