/**
 * @purpose The browser's check of the minimum photo size (plan docs/plans/PLAN_MIN_PHOTO_SIZE.md, workstream #2018): a picked file's shorter side is read before any conversion, crop editor or request — decoded where the browser can, from a HEIC's own size record where it cannot — and a photo under 512 px, or one whose size cannot be read, is refused here with the server's own code and words, so nothing is sent. The server decides again; this only refuses earlier.
 * @subsystem studio
 */
import {
  MIN_PHOTO_SHORT_SIDE_PX,
  PHOTO_SIZE_UNREADABLE_CODE,
  PHOTO_SIZE_UNREADABLE_MESSAGE,
  PHOTO_TOO_SMALL_CODE,
  PHOTO_TOO_SMALL_MESSAGE,
} from "@workspace/api-zod";
import { FailedRequest, failureOf } from "@/lib/failure-copy";
import { imageTypeOf } from "./image-types";

export interface PhotoSize { width: number; height: number }

/** Decode the file in an <img> and read its size (an animation's canvas); null when the browser cannot read it. */
function decodedSize(file: Blob): Promise<PhotoSize | null> {
  return new Promise((resolve) => {
    if (typeof Image === "undefined" || typeof URL === "undefined" || !URL.createObjectURL) { resolve(null); return; }
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img.naturalWidth > 0 && img.naturalHeight > 0 ? { width: img.naturalWidth, height: img.naturalHeight } : null);
    };
    img.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
    img.src = url;
  });
}

/**
 * A HEIC's size from its own record, without decoding it: the image spatial
 * extent (`ispe`) properties, the largest of which is the primary image (the
 * others are thumbnails or grid tiles). Null when none is found.
 */
export function heicSizeFromBytes(bytes: Uint8Array): PhotoSize | null {
  let best: PhotoSize | null = null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 4; i + 16 <= bytes.length; i++) {
    // 'i' 's' 'p' 'e', then version and flags (4 bytes), width (4), height (4).
    if (bytes[i] === 0x69 && bytes[i + 1] === 0x73 && bytes[i + 2] === 0x70 && bytes[i + 3] === 0x65) {
      const width = view.getUint32(i + 8);
      const height = view.getUint32(i + 12);
      if (width > 0 && height > 0 && width < 100_000 && height < 100_000 && (!best || width * height > best.width * best.height)) {
        best = { width, height };
      }
    }
  }
  return best;
}

/** How much of a HEIC is read for its size record: the metadata sits at the front of the file. */
const HEIC_HEAD_BYTES = 512 * 1024;

/** A picked file's size: decoded, else (a HEIC the browser cannot read) from its size record; null when neither works. */
export async function readPhotoSize(file: File): Promise<PhotoSize | null> {
  const decoded = await decodedSize(file);
  if (decoded) return decoded;
  const type = imageTypeOf(file);
  if (type === "image/heic" || type === "image/heif") {
    try {
      return heicSizeFromBytes(new Uint8Array(await file.slice(0, HEIC_HEAD_BYTES).arrayBuffer()));
    } catch {
      return null;
    }
  }
  return null;
}

/** Whether a size is under the minimum on its shorter side. Exactly the minimum passes. */
export function isUnderMinimum(size: PhotoSize): boolean {
  return Math.min(size.width, size.height) < MIN_PHOTO_SHORT_SIDE_PX;
}

/** The refusal a too-small photo meets in the browser, in the server's own shape, so every surface words it the same. */
export function photoTooSmallFailure(): FailedRequest {
  return new FailedRequest(failureOf(422, { code: PHOTO_TOO_SMALL_CODE, memberMessage: PHOTO_TOO_SMALL_MESSAGE }));
}

/** The refusal for a photo whose size cannot be read: retryable, never worded as too small. */
export function photoSizeUnreadableFailure(): FailedRequest {
  return new FailedRequest(failureOf(422, { code: PHOTO_SIZE_UNREADABLE_CODE, memberMessage: PHOTO_SIZE_UNREADABLE_MESSAGE }));
}

/**
 * Refuse a picked file under the minimum, or one whose size cannot be read,
 * before anything is converted, framed or sent. Throws a FailedRequest whose
 * `memberMessage` is the agreed line; returns the size otherwise.
 */
export async function assertPhotoMeetsMinimum(file: File): Promise<PhotoSize> {
  const size = await readPhotoSize(file);
  if (!size) throw photoSizeUnreadableFailure();
  if (isUnderMinimum(size)) throw photoTooSmallFailure();
  return size;
}

/** Whether a failure is the minimum-size refusal (from the browser or the server). */
export function isPhotoSizeRefusal(code: string | null | undefined): boolean {
  return code === PHOTO_TOO_SMALL_CODE || code === PHOTO_SIZE_UNREADABLE_CODE;
}
