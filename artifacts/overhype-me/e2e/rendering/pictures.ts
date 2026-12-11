/**
 * @purpose Real-shaped pictures for the rendering checks' long state (Issue #1839): PNGs at the proportions the product's pictures come in (portrait 1080×1350, landscape 1920×1080, square 1080×1080), drawn as diagonal stripes so a crop or a squash shows in a screenshot, made in memory with no image library.
 * @subsystem public-site
 */
import zlib from "node:zlib";

export type Shape = "portrait" | "landscape" | "square";
export const SHAPES: Record<Shape, { width: number; height: number }> = {
  portrait: { width: 1080, height: 1350 },
  landscape: { width: 1920, height: 1080 },
  square: { width: 1080, height: 1080 },
};

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

const cache = new Map<Shape, Buffer>();

/** A striped RGB PNG in the given shape, with a border so its edges are visible. */
export function picture(shape: Shape): Buffer {
  const hit = cache.get(shape);
  if (hit) return hit;
  const { width, height } = SHAPES[shape];
  const row = width * 3 + 1;
  const raw = Buffer.alloc(row * height);
  for (let y = 0; y < height; y++) {
    raw[y * row] = 0;
    for (let x = 0; x < width; x++) {
      const edge = x < 24 || y < 24 || x >= width - 24 || y >= height - 24;
      const stripe = Math.floor((x + y) / 60) % 2 === 0;
      const [r, g, b] = edge ? [20, 20, 20] : stripe ? [255, 140, 0] : [40, 90, 200];
      const o = y * row + 1 + x * 3;
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  cache.set(shape, png);
  return png;
}
