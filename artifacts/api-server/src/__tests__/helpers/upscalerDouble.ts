/**
 * @purpose What fal's two "Max it" upscalers really return, for every test double that stands in for them: SeedVR2 rounds each side to a whole pixel and then up to a multiple of 16, stretching the picture to fill it; Bria returns each side to the nearest pixel. Measured on the live endpoints on 2026-12-21 (Issue #2073) and stated here on its own, never read from the recipe, so a recipe that expects an exact size fails its tests.
 * @subsystem visual-pipeline
 */
import sharp from "sharp";

interface Size { width: number; height: number }

const SEEDVR = "fal-ai/seedvr/upscale/image";
const BRIA = "bria/upscale/image/exact";

/** The live runs (2026-12-21), and the failed run of Issue #2073: endpoint, source, factor sent, size returned. */
export const MEASURED_UPSCALES: readonly { endpoint: typeof SEEDVR | typeof BRIA; source: Size; factor: number; returned: Size }[] = [
  { endpoint: SEEDVR, source: { width: 1000, height: 750 }, factor: 3, returned: { width: 3008, height: 2256 } },
  { endpoint: SEEDVR, source: { width: 1080, height: 1350 }, factor: 3, returned: { width: 3248, height: 4064 } },
  { endpoint: SEEDVR, source: { width: 1920, height: 1080 }, factor: 3, returned: { width: 5760, height: 3248 } },
  { endpoint: SEEDVR, source: { width: 3088, height: 2316 }, factor: 2.24, returned: { width: 6928, height: 5200 } },
  { endpoint: SEEDVR, source: { width: 1001, height: 777 }, factor: 1.37, returned: { width: 1376, height: 1072 } },
  { endpoint: SEEDVR, source: { width: 1024, height: 683 }, factor: 3, returned: { width: 3072, height: 2064 } },
  { endpoint: SEEDVR, source: { width: 1004, height: 1130 }, factor: 1.02, returned: { width: 1024, height: 1168 } },
  { endpoint: SEEDVR, source: { width: 5000, height: 4700 }, factor: 1.23, returned: { width: 6160, height: 5792 } },
  { endpoint: SEEDVR, source: { width: 4032, height: 3024 }, factor: 1.71, returned: { width: 6896, height: 5184 } },
  { endpoint: BRIA, source: { width: 1000, height: 750 }, factor: 3, returned: { width: 3000, height: 2250 } },
  { endpoint: BRIA, source: { width: 1004, height: 1130 }, factor: 1.02, returned: { width: 1024, height: 1153 } },
  { endpoint: BRIA, source: { width: 803, height: 611 }, factor: 2.37, returned: { width: 1903, height: 1448 } },
  { endpoint: BRIA, source: { width: 3088, height: 2316 }, factor: 2.24, returned: { width: 6917, height: 5188 } },
  { endpoint: BRIA, source: { width: 1001, height: 777 }, factor: 1.37, returned: { width: 1371, height: 1064 } },
];

/** The size `endpoint` returns for `source` at `factor`. */
export function upscalerReturns(endpoint: string, source: Size, factor: number): Size {
  const side = (n: number) => {
    const whole = Math.round(n * factor);
    return endpoint === SEEDVR ? Math.ceil(whole / 16) * 16 : whole;
  };
  return { width: side(source.width), height: side(source.height) };
}

/** `bytes` as SeedVR2 returns them at `factor`: the whole picture, stretched to the size it rounds to. */
export async function seedvrUpscale(bytes: Buffer, source: Size, factor: number): Promise<{ bytes: Buffer; size: Size }> {
  const size = upscalerReturns(SEEDVR, source, factor);
  return { bytes: await sharp(bytes).resize(size.width, size.height, { fit: "fill" }).png().toBuffer(), size };
}
