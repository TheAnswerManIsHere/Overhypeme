/**
 * Default reference-image resolver for moderation i2i test renders.
 *
 * The Step-2 visual-review grid renders i2i scenarios against canonical default
 * reference images (one per identity type). This module owns where those assets
 * live, how they're versioned, and how they become fal-fetchable URLs — reusing
 * the lazy upload-to-fal seam the retired engine workbench used
 * (`getBundledTestFaceUrl`), generalized per asset.
 *
 * MALE is satisfied by the already-bundled `src/assets/test-face.jpg` — a real
 * 3088×2316 photograph (NOT the "1×1 placeholder" an old code comment claimed).
 * FEMALE / NON-HUMAN assets are dropped into `src/assets/render-references/`
 * (see that dir's README). Until an asset is present, its scenario fails
 * honestly with a clear "reference not configured" message — never a silent
 * low-quality render — and `referenceAssetHealth()` reports it missing.
 *
 * Server-side selection ONLY: routes never accept a client-supplied reference
 * URL for a default scenario.
 */

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ReferenceIdentityType } from "@workspace/api-zod";
import { DEFAULT_REFERENCE_ASSET_VERSION } from "./factRenderScenarios";
import { REFERENCE_UPLOAD_LIFECYCLE, REFERENCE_URL_RENEW_AFTER_MS } from "./falRetention";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ASSETS_DIR = path.resolve(__dirname, "../assets");
const REFERENCES_DIR = path.join(ASSETS_DIR, "render-references");

/** Files smaller than this are treated as broken/placeholder, not real references. */
const MIN_REAL_ASSET_BYTES = 4096;

export interface ReferenceAssetMeta {
  identityType: ReferenceIdentityType;
  /** Absolute path to the bundled asset file. */
  filePath: string;
  contentType: string;
  version: string;
  license: string;
  source: string;
}

/**
 * Canonical asset registry, one reference photo per identity type. The example
 * subjects David chose are himself, his wife and his cat (compiler review,
 * Issue #950); swapping a photo bumps its `DEFAULT_REFERENCE_ASSET_VERSION`.
 */
const REFERENCE_ASSETS: Record<ReferenceIdentityType, Omit<ReferenceAssetMeta, "version">> = {
  male: {
    identityType: "male",
    filePath: path.join(REFERENCES_DIR, "male.jpg"),
    contentType: "image/jpeg",
    license: "Project-owned (provided by David). Upright-normalized copy of the bundled Engine-workbench photo.",
    source: "src/assets/render-references/male.jpg",
  },
  female: {
    identityType: "female",
    filePath: path.join(REFERENCES_DIR, "female.jpg"),
    contentType: "image/jpeg",
    license: "Provided; see render-references/README.md.",
    source: "src/assets/render-references/female.jpg",
  },
  nonhuman_animal: {
    identityType: "nonhuman_animal",
    filePath: path.join(REFERENCES_DIR, "nonhuman-animal.jpg"),
    contentType: "image/jpeg",
    license: "Provided; see render-references/README.md.",
    source: "src/assets/render-references/nonhuman-animal.jpg",
  },
};

export function referenceAssetMeta(identityType: ReferenceIdentityType): ReferenceAssetMeta {
  return { ...REFERENCE_ASSETS[identityType], version: DEFAULT_REFERENCE_ASSET_VERSION[identityType] ?? "1" };
}

/** Thrown when a scenario needs a default reference that isn't configured yet. */
export class ReferenceAssetUnavailableError extends Error {
  constructor(public identityType: ReferenceIdentityType, public detail: string) {
    super(`Default ${identityType} reference image not configured: ${detail}`);
    this.name = "ReferenceAssetUnavailableError";
  }
}

// Test seam: replace the fal upload so tests never hit the network.
type FalUpload = (bytes: Uint8Array, contentType: string, opts: { lifecycle: { expiresIn: "1y" | number } }) => Promise<string>;
let falUploadOverride: FalUpload | null = null;
export function __setReferenceFalUploadForTest(fn: FalUpload | null): void {
  falUploadOverride = fn;
  urlCache.clear();
}
/** The current upload seam, so a test can restore what another file set (the suite shares one process). */
export function __getReferenceFalUploadForTest(): FalUpload | null {
  return falUploadOverride;
}

// Test seam: the clock the cache's renewal reads.
let now: () => number = Date.now;
export function __setReferenceClockForTest(fn: (() => number) | null): void {
  now = fn ?? Date.now;
}

// Memoized fal URL per (identityType@version[@maxEdge]) — the asset never
// changes within a version, but fal's copy expires (`REFERENCE_UPLOAD_LIFECYCLE`),
// so an entry is uploaded afresh once it is `REFERENCE_URL_RENEW_AFTER_MS` old.
const urlCache = new Map<string, { url: Promise<string>; uploadedAt: number }>();

async function statRealAsset(meta: ReferenceAssetMeta): Promise<number> {
  let size: number;
  try {
    size = (await fs.stat(meta.filePath)).size;
  } catch {
    throw new ReferenceAssetUnavailableError(meta.identityType, `missing file ${meta.source}`);
  }
  if (size < MIN_REAL_ASSET_BYTES) {
    throw new ReferenceAssetUnavailableError(
      meta.identityType,
      `file ${meta.source} is ${size}B — looks like a placeholder, not a real reference image`,
    );
  }
  return size;
}

/**
 * A reference photo's bytes, scaled so the longer edge is at most `maxEdgePx`
 * (never upscaled, EXIF orientation applied) and uploaded to fal's storage on
 * the reference lifecycle. Shared by the moderation references and a member's
 * own photo (launch Phase 7), so both are priced and retained alike; a friend's
 * photo passes its own, shorter lifecycle (`memberPictures/friendPhoto.ts`).
 */
export async function uploadReferenceBytes(buf: Buffer, maxEdgePx: number, lifecycle: { expiresIn: "1y" | number } = REFERENCE_UPLOAD_LIFECYCLE): Promise<string> {
  return uploadToFal(await resizeReferenceBytes(buf, maxEdgePx), "image/jpeg", lifecycle);
}

/** A reference picture at the size the engines are priced for: upright, at most `maxEdgePx` on its longer edge, as JPEG. */
export async function resizeReferenceBytes(buf: Buffer, maxEdgePx: number): Promise<Buffer> {
  const { default: sharp } = await import("sharp");
  return sharp(buf)
    .rotate()
    .resize(maxEdgePx, maxEdgePx, { fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: 92 })
    .toBuffer();
}

/**
 * The upload a member's photo takes when it does not go straight to fal: a
 * test's stand-in, or the recorded double's client. Null when the live
 * two-step upload applies (lib/vendorCleanup.ts records the copy between its
 * steps).
 */
export async function nonLiveReferenceUpload(lifecycle: { expiresIn: "1y" | number }): Promise<((bytes: Uint8Array, contentType: string) => Promise<string>) | null> {
  const { aiBackend } = await import("./aiClients.js");
  if (!falUploadOverride && aiBackend() === "vendors") return null;
  return (bytes, contentType) => uploadToFal(Buffer.from(bytes), contentType, lifecycle);
}

async function uploadToFal(buf: Buffer, contentType: string, lifecycle: { expiresIn: "1y" | number } = REFERENCE_UPLOAD_LIFECYCLE): Promise<string> {
  const opts = { lifecycle };
  if (falUploadOverride) return falUploadOverride(new Uint8Array(buf), contentType, opts);
  const { fal, ensureFalConfigured } = await import("./falClient.js");
  ensureFalConfigured();
  return fal.storage.upload(new Blob([new Uint8Array(buf)], { type: contentType }), opts);
}

/**
 * Resolve a fal-fetchable URL for a default reference image. Throws
 * `ReferenceAssetUnavailableError` when the asset is missing/placeholder so the
 * caller can record the scenario as failed BEFORE any paid render work.
 */
export async function resolveDefaultReferenceUrl(
  identityType: ReferenceIdentityType,
  opts: {
    /**
     * Downscale so the longer edge is at most this many pixels before upload
     * (never upscaled). The engine comparison sends 1024, the size its edit
     * price bounds assume (launch Phase 8 plan, D2).
     */
    maxEdgePx?: number;
  } = {},
): Promise<{ url: string; version: string }> {
  const meta = referenceAssetMeta(identityType);
  const cacheKey = `${identityType}@${meta.version}${opts.maxEdgePx ? `@${opts.maxEdgePx}` : ""}`;
  const url = await cachedUpload(cacheKey, async () => {
    await statRealAsset(meta);
    const buf = await fs.readFile(meta.filePath);
    if (!opts.maxEdgePx) return uploadToFal(buf, meta.contentType);
    return uploadReferenceBytes(buf, opts.maxEdgePx);
  });
  return { url, version: meta.version };
}

/**
 * A fal-fetchable URL for a picture bundled with the app that is not of anyone (an outfit's design, #2281), cached and
 * renewed like the references. `assetPath` is under `src/assets`, found from here because the built server keeps its
 * assets where this file's own path to them leads (`build.mjs`).
 */
export function resolveBundledPictureUrl(cacheKey: string, assetPath: string, maxEdgePx: number): Promise<string> {
  return cachedUpload(cacheKey, async () => uploadReferenceBytes(await fs.readFile(path.join(ASSETS_DIR, assetPath)), maxEdgePx));
}

/** One upload per key until it is due for renewal; a failed one is forgotten, so a later request tries again. */
async function cachedUpload(cacheKey: string, upload: () => Promise<string>): Promise<string> {
  const cached = urlCache.get(cacheKey);
  let pending = cached && now() - cached.uploadedAt < REFERENCE_URL_RENEW_AFTER_MS ? cached.url : undefined;
  if (!pending) {
    pending = upload().catch((err) => {
      if (urlCache.get(cacheKey)?.url === pending) urlCache.delete(cacheKey); // allow retry on a later request
      throw err;
    });
    urlCache.set(cacheKey, { url: pending, uploadedAt: now() });
  }
  return pending;
}

export interface ReferenceAssetHealth {
  identityType: ReferenceIdentityType;
  present: boolean;
  /** True when the file is missing or too small to be a real reference. */
  isPlaceholderOrMissing: boolean;
  bytes: number | null;
  version: string;
  license: string;
  source: string;
}

/**
 * Report per-identity-type readiness WITHOUT a network call (presence + size).
 * fal-fetchability is verified lazily on first `resolveDefaultReferenceUrl`.
 */
export async function referenceAssetHealth(): Promise<ReferenceAssetHealth[]> {
  const types = Object.keys(REFERENCE_ASSETS) as ReferenceIdentityType[];
  return Promise.all(
    types.map(async (identityType) => {
      const meta = referenceAssetMeta(identityType);
      let bytes: number | null = null;
      try {
        bytes = (await fs.stat(meta.filePath)).size;
      } catch {
        bytes = null;
      }
      const isPlaceholderOrMissing = bytes === null || bytes < MIN_REAL_ASSET_BYTES;
      return {
        identityType,
        present: bytes !== null,
        isPlaceholderOrMissing,
        bytes,
        version: meta.version,
        license: meta.license,
        source: meta.source,
      };
    }),
  );
}
