/**
 * @purpose Client image prep and upload: downscales to JPEG, or sends the file unchanged with preprocess none (the profile-photo crop editor's square JPEG, a GIF avatar) or when the browser cannot read an Overhype photo the server converts itself (a PNG or HEIC), then POSTs to /api/storage/upload-overhype or upload-avatar and throws on a non-OK response.
 * @subsystem studio
 */
import { convertOrSendAsIs } from "./image-types";
import { throwFailure } from "@/lib/failure-copy";
import { confirmationHeaders } from "@/lib/prepareHeic";
import { MIN_PHOTO_SHORT_SIDE_PX } from "@workspace/api-zod";
import { assertPhotoMeetsMinimum } from "./photo-size";

export const CLIENT_MAX_DIMENSION = 6000;
export const CLIENT_JPEG_QUALITY = 0.9;
export const CLIENT_MAX_UPLOAD_MB = 15;
export const CLIENT_MAX_UPLOAD_BYTES = CLIENT_MAX_UPLOAD_MB * 1024 * 1024;

export interface PreProcessImageOptions {
  maxDimension?: number;
  jpegQuality?: number;
  maxUploadBytes?: number;
}

export interface PreProcessImageResult {
  blob: Blob;
  width: number;
  height: number;
}

export async function preProcessImageFile(
  file: File,
  options: PreProcessImageOptions = {},
): Promise<PreProcessImageResult> {
  const maxDimension = options.maxDimension ?? CLIENT_MAX_DIMENSION;
  const jpegQuality = options.jpegQuality ?? CLIENT_JPEG_QUALITY;
  const maxUploadBytes = options.maxUploadBytes ?? CLIENT_MAX_UPLOAD_BYTES;

  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      let { naturalWidth: w, naturalHeight: h } = img;
      // Never below the minimum photo size on the shorter side (plan
      // PLAN_MIN_PHOTO_SIZE.md): a scale that would take an eligible photo
      // under it stops at it, and the server's own limits still apply.
      const floorScale = Math.min(1, MIN_PHOTO_SHORT_SIDE_PX / Math.min(w, h));
      const longestEdge = Math.max(w, h);
      if (longestEdge > maxDimension) {
        const scale = Math.max(maxDimension / longestEdge, floorScale);
        w = Math.round(w * scale);
        h = Math.round(h * scale);
      }
      const attempt = (curW: number, curH: number, quality: number, attemptsLeft: number) => {
        const c = document.createElement("canvas");
        c.width = curW;
        c.height = curH;
        const cx = c.getContext("2d");
        if (!cx) { reject(new Error("Canvas unavailable")); return; }
        cx.drawImage(img, 0, 0, curW, curH);
        c.toBlob(
          (blob) => {
            if (!blob) { reject(new Error("Image encoding failed")); return; }
            if (blob.size <= maxUploadBytes || attemptsLeft <= 0) {
              resolve({ blob, width: curW, height: curH });
              return;
            }
            if (quality > 0.6) {
              attempt(curW, curH, Math.max(0.6, quality - 0.1), attemptsLeft - 1);
            } else {
              // A further shrink stops at the minimum on the shorter side; at
              // the minimum already, the last encoding goes as it is.
              const shrink = Math.max(0.85, Math.min(1, MIN_PHOTO_SHORT_SIDE_PX / Math.min(curW, curH)));
              if (shrink >= 1) { resolve({ blob, width: curW, height: curH }); return; }
              const nextW = Math.round(curW * shrink);
              const nextH = Math.round(curH * shrink);
              attempt(nextW, nextH, 0.85, attemptsLeft - 1);
            }
          },
          "image/jpeg",
          quality,
        );
      };
      attempt(w, h, jpegQuality, 8);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Failed to load image")); };
    img.src = url;
  });
}

// ─── Unified upload helper ───────────────────────────────────────────────────
//
// `uploadUserImage` is the single entry point for every user image upload in
// the app. Use it for Overhype backgrounds, profile photos, AI reference photos,
// and any future surface that takes an image from the user. It picks the
// correct server endpoint, preprocesses the file (fit / none),
// transmits the bytes, and surfaces the server response in a single shape —
// keeping the CSAM/NSFW pipeline, rate limiting, ACLs, and metadata logging
// behind one consistent client call.

/**
 * - "Overhype": private uploads scoped to the overhype/AI flows, stored as JPEG.
 *   Endpoint: POST /api/storage/upload-overhype, which takes JPEG, PNG and HEIC.
 * - "avatar": public profile photo asset (also reused as identity reference).
 *   Endpoint: POST /api/storage/upload-avatar. Accepts JPEG, PNG, WebP, GIF.
 */
export type UploadUserImageKind = "overhype" | "avatar";

/**
 * - "fit"    — `preProcessImageFile` (downscale to maxDimension, encode JPEG,
 *              iteratively recompress to fit maxUploadBytes). Default.
 * - "none"   — send the bytes verbatim (caller already preprocessed — the
 *              profile-photo crop editor's square JPEG — or wants to preserve
 *              animation, e.g. a GIF avatar).
 */
export type UploadUserImagePreprocess = "fit" | "none";

export interface UploadUserImageOptions {
  kind: UploadUserImageKind;
  preprocess?: UploadUserImagePreprocess;
  /** Override for `fit` preprocessing. */
  maxDimension?: number;
  jpegQuality?: number;
  maxUploadBytes?: number;
  /** A photo of someone else for one AI Image (plan PLAN_OVERHYPE_WHO.md): never kept in the member's photos. Overhype uploads only. */
  purpose?: "friend";
}

export interface UploadUserImageResult {
  objectPath: string;
  width: number | null;
  height: number | null;
  isLowRes: boolean;
  fileSizeBytes: number | null;
}

const ENDPOINTS: Record<UploadUserImageKind, string> = {
  overhype: "/api/storage/upload-overhype",
  avatar: "/api/storage/upload-avatar",
};

export async function uploadUserImage(
  file: File,
  options: UploadUserImageOptions,
): Promise<UploadUserImageResult> {
  const preprocess: UploadUserImagePreprocess = options.preprocess ?? "fit";
  // Under the minimum photo size, or a size that cannot be read: refused here,
  // before any conversion or request (plan PLAN_MIN_PHOTO_SIZE.md).
  await assertPhotoMeetsMinimum(file);

  let body: Blob;
  let contentType: string;
  let preWidth: number | null = null;
  let preHeight: number | null = null;

  if (preprocess === "fit") {
    // The browser's conversion is an optimisation: an Overhype photo it cannot read
    // (Chrome cannot read a HEIC) goes up as it is if the server converts that
    // type itself (plan PLAN_PHASE7_IMAGE_OFFERING.md §7). An avatar has no such fallback.
    const prepared = await convertOrSendAsIs(
      file,
      (f) => preProcessImageFile(f, {
        maxDimension: options.maxDimension,
        jpegQuality: options.jpegQuality,
        maxUploadBytes: options.maxUploadBytes,
      }),
      options.kind === "overhype" ? undefined : new Set(),
    );
    body = prepared.body;
    contentType = prepared.contentType;
    preWidth = prepared.converted?.width ?? null;
    preHeight = prepared.converted?.height ?? null;
  } else {
    body = file;
    contentType = file.type || "application/octet-stream";
  }

  const url = options.purpose === "friend" && options.kind === "overhype" ? `${ENDPOINTS.overhype}?purpose=friend` : ENDPOINTS[options.kind];
  const res = await fetch(url, {
    method: "POST",
    credentials: "include",
    // A photo confirmed when it was made ready to frame carries that answer; any other is asked about on the way out.
    headers: { "Content-Type": contentType, ...confirmationHeaders(file) },
    body,
  });
  // A refusal is recognised by its code and status and worded by the caller through
  // failureCopy (PHOTO_UPLOAD_FAILED), never by the server's text (Phase 17, increment 1).
  if (!res.ok) await throwFailure(res);
  const data = (await res.json()) as {
    objectPath: string;
    width?: number;
    height?: number;
    isLowRes?: boolean;
    fileSizeBytes?: number;
  };
  return {
    objectPath: data.objectPath,
    width: data.width ?? preWidth,
    height: data.height ?? preHeight,
    isLowRes: data.isLowRes ?? false,
    fileSizeBytes: data.fileSizeBytes ?? null,
  };
}
