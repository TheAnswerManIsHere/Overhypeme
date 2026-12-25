/**
 * @purpose Server upload pipeline (processAndStoreUserUpload) for the Overhype and avatar variants. In order: the body must be the photo's bytes; the type, size, header and photo-confirmation checks cost nothing to fail; a HEIC then takes one of the converter's two slots or is refused at once as busy; the daily allowance is counted once; an Overhype's PNG or HEIC is converted to JPEG (a PNG turned upright, a HEIC in a worker thread) and every Overhype is stored as JPEG with its embedded data cut out and its picture data kept as sent, while an avatar, opened at the type check like an Overhype, is re-encoded in its own format so nothing embedded in it is kept; then the moderation scans run on the stored bytes (an avatar's on the bytes as sent), and the stored bytes are stored (avatar public, Overhype private) and recorded in upload_image_metadata. On any refusal it has already written the response.
 * @subsystem studio
 */
import { ipFromRequest } from "./transientRenderLog";
import { randomUUID } from "crypto";
import { type Request, type Response } from "express";
import sharp, { type Metadata } from "sharp";
import { sql } from "drizzle-orm";

import { db } from "@workspace/db";

import { uploadKey } from "./storageKeys";
import { ObjectStorageService } from "./objectStorage";
import { isArachnidFailOpen, scanFaceSource } from "./moderation/arachnid";
import { quarantineImage } from "./moderation/quarantine";
import { checkHeicPrepareLimit, checkUploadRateLimit, type UploadRateLimitResult } from "./moderation/uploadRateLimit";
import { classifyAndDecide, isNsfwClassifierFailOpen, uploadForClassifier } from "./moderation/nsfwClassifier";
import { aiPauseReasonOf, memberRefusalFor, type AiRefusalReason } from "./costLedger/pause";
import { aiRefusal } from "./costLedger/accountStop";
import { GENERIC_REJECT_MESSAGE } from "./moderation/types";
import { finishAndStore, storedObjectPath } from "./provenance/records";
import { requestCopies } from "./pictureCopies/work";
import { checkConfirmationVersion, recordPhotoConfirmation, sendRefusal } from "./photoConfirmation";
import { requestSubjectCheck } from "./photoSubjectCheck";
import { FRIEND_PHOTO_OPEN_FOR } from "./memberPictures/friendPhoto";
import { withCostContext } from "./costLedger/context";
import { reserveHeicSlot, type HeicSlot } from "./heicToJpeg";
import { admitUpload, alertAdmitted, enterCopyBoundary } from "./reports/copyMatching";
import { stripJpegEmbeddedData } from "./jpegEmbeddedData";
import { memberRefusal } from "./memberRefusal";
import { displayedSize, isUnderMinimum, measureImageBytes, photoTooSmallBody } from "./photoSize";

/**
 * Unified user-image upload pipeline.
 *
 * All user image uploads (Overhype backgrounds, profile photos, AI reference photos,
 * video frames, …) flow through `processAndStoreUserUpload` so CSAM/NSFW
 * scanning, rate limiting, GCS storage, ACL, and metadata persistence are
 * applied identically every time. Future upload surfaces should call this
 * helper instead of re-implementing the moderation pipeline.
 */

function parseEnvInt(name: string, defaultValue: number, min?: number, max?: number): number {
  const raw = process.env[name];
  if (!raw) return defaultValue;
  const parsed = parseInt(raw, 10);
  if (isNaN(parsed)) return defaultValue;
  if (min !== undefined && parsed < min) return defaultValue;
  if (max !== undefined && parsed > max) return defaultValue;
  return parsed;
}

export const MAX_UPLOAD_SIZE_MB = parseEnvInt("MAX_UPLOAD_SIZE_MB", 15, 1);
export const LOW_RES_THRESHOLD_PX = parseEnvInt("LOW_RES_THRESHOLD_PX", 1500, 1);
const MAX_UPLOAD_BYTES = MAX_UPLOAD_SIZE_MB * 1024 * 1024;

/**
 * What an Overhype upload may claim to be, and the format `sharp` must read in its
 * bytes for that claim to hold. Whatever arrives is stored as JPEG: a PNG or a
 * HEIC is converted on this server, so the browser's own conversion is an
 * optimisation, not a requirement (plan PLAN_PHASE7_IMAGE_OFFERING.md §7).
 */
type ConvertedFormat = { format: "png" | "heif"; label: string };
const OVERHYPE_ACCEPTED_TYPES = new Map<string, { format: "jpeg"; label: string } | ConvertedFormat>([
  ["image/jpeg", { format: "jpeg", label: "JPEG" }],
  ["image/png", { format: "png", label: "PNG" }],
  ["image/heic", { format: "heif", label: "HEIC" }],
  ["image/heif", { format: "heif", label: "HEIC" }],
]);
/**
 * The largest photo converted, in pixels. A 48-megapixel phone photo
 * (8064 × 6048) is about 49 million; the cap keeps a crafted file from asking
 * the decoder for gigabytes before anything else has looked at it.
 */
const MAX_CONVERT_PIXELS = 100_000_000;
/** JPEG quality for a PNG converted by `sharp`. */
const CONVERTED_JPEG_QUALITY = 92;
/**
 * What a profile photo may claim to be, and the format `sharp` must read in its
 * bytes for that claim to hold (#1716). The photo is public, so whatever is
 * kept is re-encoded in its own format: what is stored is pixels the server
 * decoded, never the bytes as sent, and carries none of the file's embedded
 * data (location, camera, comments).
 */
type AvatarFormat = "jpeg" | "png" | "webp" | "gif";
const AVATAR_ACCEPTED_TYPES = new Map<string, AvatarFormat>([
  ["image/jpeg", "jpeg"],
  ["image/png", "png"],
  ["image/webp", "webp"],
  ["image/gif", "gif"],
]);
/** Quality for a re-encoded lossy profile photo (JPEG or WebP). */
const AVATAR_QUALITY = 92;

const EXT_BY_CONTENT_TYPE: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};

export type UploadVariant = "overhype" | "avatar";

export interface ProcessAndStoreUploadOptions {
  variant: UploadVariant;
  /**
   * 'friend' for a photo of someone else, uploaded for one AI Image (plan
   * PLAN_OVERHYPE_WHO.md): recorded with its 24-hour deadline, never listed,
   * and cleaned up once it closes.
   */
  purpose?: "friend";
  /**
   * The photo-confirmation wording version the member confirmed for this
   * photo (launch Phase 14, increment 5), as the request carried it. Checked
   * against the current version and recorded against the upload before the
   * bytes reach any outside service; an upload without the current one is
   * refused with 409 and nothing is sent.
   */
  confirmation: string | undefined;
}

export interface UploadImageMetadata {
  width: number;
  height: number;
  isLowRes: boolean;
  fileSizeBytes: number;
}

export interface ProcessAndStoreUploadResult extends UploadImageMetadata {
  objectPath: string;
}

interface ArachnidScanColumns {
  arachnidClassification?: string | null;
  arachnidMatchType?: string | null;
  arachnidSha1Base32?: string | null;
  arachnidSha256Hex?: string | null;
}

const objectStorageService = new ObjectStorageService();

function tooLarge(res: Response): null {
  res.status(413).json(memberRefusal(`File too large. Maximum upload size is ${MAX_UPLOAD_SIZE_MB}MB.`));
  return null;
}

/**
 * What the cheap checks decided about an upload, before anything is counted
 * or converted: an Overhype's claimed type (and, for a PNG or HEIC, that its header
 * reads as that type within the pixel cap), or an avatar's declared type.
 */
type ScreenedUpload =
  | { variant: "overhype"; claimed: { format: "jpeg"; label: string } | ConvertedFormat }
  | { variant: "avatar"; format: AvatarFormat; animated: boolean };

/**
 * The checks that cost nothing to fail: the type, the size, and for an Overhype
 * that its header reads as the type it claims. They run before the daily
 * allowance is counted, so a file refused here does not use one up. Sends the
 * response and returns null on refusal.
 */
async function screenUpload(
  req: Request,
  res: Response,
  buffer: Buffer,
  contentType: string,
  variant: UploadVariant,
): Promise<ScreenedUpload | null> {
  if (variant === "avatar") {
    const format = AVATAR_ACCEPTED_TYPES.get(contentType);
    if (!format) {
      res.status(400).json(memberRefusal("Only JPEG, PNG, WebP, or GIF images are accepted"));
      return null;
    }
    // The bytes are opened, as an Overhype photo's are: a file that is not the
    // image its type claims is refused here, before anything is counted.
    const label = format === "jpeg" ? "JPEG" : format === "webp" ? "WebP" : format.toUpperCase();
    let meta: Awaited<ReturnType<ReturnType<typeof sharp>["metadata"]>>;
    try {
      meta = await sharp(buffer, { failOn: "error", animated: true }).metadata();
    } catch (err) {
      req.log.warn({ err }, `[user-upload] avatar header parse failed — not a valid ${label}`);
      return notValid(res, label);
    }
    if (meta.format !== format || !meta.width || !meta.height) return notValid(res, label);
    // With every frame loaded, sharp's height is all the frames stacked, so
    // width × height is already the whole animation's pixels: the count
    // limitInputPixels applies to the re-encode below.
    const pages = meta.pages ?? 1;
    if (meta.width * meta.height > MAX_CONVERT_PIXELS) {
      res.status(422).json(memberRefusal("The uploaded image is too large to use. Try a smaller photo."));
      return null;
    }
    // Under the minimum the AI can work with: refused before anything is
    // counted, converted or scanned (plan PLAN_MIN_PHOTO_SIZE.md). An
    // animation is measured by its canvas, not its stacked frames.
    if (tooSmall(res, meta)) return null;
    return { variant: "avatar", format, animated: pages > 1 };
  }
  const claimed = OVERHYPE_ACCEPTED_TYPES.get(contentType);
  if (!claimed) {
    res.status(415).json(memberRefusal("Only JPEG, PNG or HEIC uploads are accepted."));
    return null;
  }
  if (buffer.length > MAX_UPLOAD_BYTES) return tooLarge(res);
  let meta: Awaited<ReturnType<ReturnType<typeof sharp>["metadata"]>>;
  try {
    meta = await sharp(buffer, { failOn: "error" }).metadata();
  } catch (err) {
    req.log.warn({ err }, `[user-upload] image header parse failed — not a valid ${claimed.label}`);
    return notValid(res, claimed.label);
  }
  if (meta.format !== claimed.format || !meta.width || !meta.height) return notValid(res, claimed.label);
  if (claimed.format !== "jpeg" && meta.width * meta.height > MAX_CONVERT_PIXELS) {
    res.status(422).json(memberRefusal("The uploaded image is too large to use. Try a smaller photo."));
    return null;
  }
  if (tooSmall(res, meta)) return null;
  return { variant: "overhype", claimed };
}

/** Refuse a photo under the minimum, from the header already read; true when refused. */
function tooSmall(res: Response, meta: Metadata): boolean {
  const size = displayedSize(meta);
  if (!size || !isUnderMinimum(size)) return false;
  res.status(422).json(photoTooSmallBody());
  return true;
}

function notValid(res: Response, label: string): null {
  res.status(422).json(memberRefusal(`The uploaded file is not a valid ${label} image.`));
  return null;
}

/**
 * Convert a screened PNG or HEIC to JPEG bytes, a HEIC in the slot reserved
 * for it. Returns null, with the response written, when the conversion fails.
 */
async function convertToJpeg(
  req: Request,
  res: Response,
  buffer: Buffer,
  claimed: ConvertedFormat,
  heicSlot: HeicSlot | null,
): Promise<Buffer | null> {
  try {
    if (claimed.format === "heif") return await heicSlot!.convert(buffer);
    // The photo is turned upright first, as the browser's conversion draws it,
    // since the JPEG keeps no orientation tag. A transparent area comes out
    // black, as it does from the browser's conversion, so the same PNG is
    // stored the same way on either path.
    return await sharp(buffer, { failOn: "error" })
      .autoOrient()
      .flatten({ background: "#000000" })
      .jpeg({ quality: CONVERTED_JPEG_QUALITY })
      .toBuffer();
  } catch (err) {
    req.log.warn({ err }, `[user-upload] ${claimed.label} to JPEG conversion failed`);
    return notValid(res, claimed.label);
  }
}

/** A daily count is used up: say when it starts again, and which one it was. */
function refuseOverLimit(res: Response, rl: UploadRateLimitResult, error: string, code: string): void {
  const retryAfterSeconds = Math.max(1, Math.ceil((rl.resetAt - Date.now()) / 1000));
  res.setHeader("Retry-After", String(retryAfterSeconds));
  res.status(429).json({ error, code, limit: rl.limit, retryAfterSeconds });
}

/** One of the converter's slots, or null with the busy answer written. */
function reserveOrRefuse(res: Response): HeicSlot | null {
  const slot = reserveHeicSlot();
  if (slot) return slot;
  res.setHeader("Retry-After", "5");
  res.status(503).json({ error: "Photo conversion is busy. Try again in a moment.", code: "conversion_busy" });
  return null;
}

/**
 * Re-encode a screened profile photo in its own format (#1716). `sharp` keeps
 * no metadata unless asked, so the stored file carries none of the upload's
 * embedded data; a still photo is turned upright first, since its orientation
 * tag goes with the rest, and an animated GIF or WebP keeps its frames.
 * Returns null, with the response written, when the bytes do not decode.
 */
async function reencodeAvatar(
  req: Request,
  res: Response,
  buffer: Buffer,
  screened: { format: AvatarFormat; animated: boolean },
): Promise<Buffer | null> {
  try {
    let image = sharp(buffer, { failOn: "error", animated: screened.animated, limitInputPixels: MAX_CONVERT_PIXELS });
    if (!screened.animated) image = image.autoOrient();
    switch (screened.format) {
      case "jpeg": return await image.jpeg({ quality: AVATAR_QUALITY }).toBuffer();
      case "png": return await image.png().toBuffer();
      case "webp": return await image.webp({ quality: AVATAR_QUALITY }).toBuffer();
      case "gif": return await image.gif().toBuffer();
    }
  } catch (err) {
    req.log.warn({ err }, `[user-upload] avatar re-encode failed (${screened.format})`);
    return notValid(res, screened.format.toUpperCase());
  }
}

/**
 * Cut an Overhype JPEG's embedded data out, keeping its picture data as sent
 * (#1744). Returns null, with the response written, when its segments
 * cannot be walked.
 */
function stripEmbeddedData(req: Request, res: Response, jpeg: Buffer): Buffer | null {
  try {
    return stripJpegEmbeddedData(jpeg);
  } catch (err) {
    req.log.warn({ err }, "[user-upload] JPEG segments could not be read — not a valid JPEG");
    return notValid(res, "JPEG");
  }
}

/**
 * Read the width and height of the JPEG every Overhype upload is stored as,
 * converted or not. Sends the response and returns null on refusal.
 */
async function probeStoredJpeg(
  req: Request,
  res: Response,
  jpeg: Buffer,
): Promise<UploadImageMetadata | null> {
  try {
    const meta = await sharp(jpeg, { failOn: "error" }).metadata();
    if (meta.format !== "jpeg" || !meta.width || !meta.height) return notValid(res, "JPEG");
    // The JPEG that is stored is held to the minimum again (plan PLAN_MIN_PHOTO_SIZE.md).
    if (tooSmall(res, meta)) return null;
    const longestEdge = Math.max(meta.width, meta.height);
    return {
      width: meta.width,
      height: meta.height,
      isLowRes: longestEdge < LOW_RES_THRESHOLD_PX,
      fileSizeBytes: jpeg.length,
    };
  } catch (err) {
    req.log.warn({ err }, "[user-upload] image header parse failed — not a valid JPEG");
    return notValid(res, "JPEG");
  }
}

/**
 * The daily upload allowance: counted once per upload, after the free checks
 * and before any conversion, so an account over its allowance never starts
 * one. Sends 429 and returns false when the allowance is used up.
 */
async function admitByDailyAllowance(req: Request, res: Response): Promise<boolean> {
  const user = req.user!;
  const rl = await checkUploadRateLimit({
    userId: user.id,
    membershipTier: user.membershipTier ?? null,
    isAdmin: !!user.isRealAdmin,
  });
  if (rl.allowed) return true;
  // The limit as a code and data; the client words it (Phase 17, increment 1; its offer is increment 5).
  refuseOverLimit(res, rl, "Daily upload limit reached. Try again later.", "upload_limit_reached");
  return false;
}

/**
 * Layer 1 — Arachnid Shield CSAM hash scan (the daily allowance is counted
 * earlier, by admitByDailyAllowance). On match,
 * quarantines the bytes, reports to NCMEC, and sends a 422. On error, fails
 * open or closed per `isArachnidFailOpen()`.
 */
async function runLayer1Moderation(
  req: Request,
  res: Response,
  buffer: Buffer,
  contentType: string,
): Promise<{ state: "proceed"; arachnid?: ArachnidScanColumns } | { state: "rejected" }> {
  const user = req.user!;
  const scan = await scanFaceSource({ bytes: buffer, mimeType: contentType });
  if (scan.outcome === "match") {
    try {
      await quarantineImage({
        source: "arachnid",
        bytes: buffer,
        mimeType: contentType,
        userId: user.id,
        evidence: {
          source: "arachnid",
          classification: scan.evidence.classification,
          matchType: scan.evidence.match_type,
          raw: scan.evidence,
        },
        reportToNcmec: true,
        contentOrigin: "user_upload",
        ncmecMetadata: {
          ip: ipFromRequest(req),
          userAgent: req.headers["user-agent"] ?? null,
          route: req.originalUrl,
        },
      });
    } catch (err) {
      req.log.error({ err }, "[user-upload] quarantine write failed for Arachnid match");
    }
    res.status(422).json(memberRefusal(GENERIC_REJECT_MESSAGE));
    return { state: "rejected" };
  }
  if (scan.outcome === "error") {
    const failOpen = await isArachnidFailOpen();
    if (!failOpen) {
      req.log.warn({ message: scan.message }, "[user-upload] Arachnid error — failing closed");
      res.status(503).json({ error: "Moderation service unavailable. Please try again." });
      return { state: "rejected" };
    }
    req.log.warn({ message: scan.message }, "[user-upload] Arachnid error — failing open by config");
    return { state: "proceed" };
  }
  if (scan.outcome === "disabled") {
    return { state: "proceed" };
  }
  return {
    state: "proceed",
    arachnid: {
      arachnidClassification: scan.evidence.classification,
      arachnidMatchType: scan.evidence.match_type,
      arachnidSha1Base32: scan.evidence.sha1_base32,
      arachnidSha256Hex: scan.evidence.sha256_hex,
    },
  };
}

/**
 * Layer 2 — fal.ai NSFW classifier. Quarantines + 422 on reject; 503 on
 * classifier error (fail-closed). Returns the NSFW tag flag for metadata
 * persistence.
 */
async function runNsfwClassifier(
  req: Request,
  res: Response,
  buffer: Buffer,
  contentType: string,
): Promise<{ state: "proceed"; isNsfw: boolean } | { state: "rejected" }> {
  const { getFalApiKey, ensureFalConfigured } = await import("./falClient");
  if (!getFalApiKey()) {
    req.log.warn("[user-upload] fal.ai key not configured — skipping NSFW classifier");
    return { state: "proceed", isNsfw: false };
  }
  try {
    ensureFalConfigured();
    const blob = new Blob([new Uint8Array(buffer)], { type: contentType });
    // Set to expire an hour after upload (vendor expiry, launch Phase 14).
    const classifierUrl = await uploadForClassifier(blob);
    // The NSFW opt-in is withdrawn until adult content ships (launch Phase 5,
    // S13): a flagged upload is rejected whatever the account's old column says.
    const decision = await withCostContext({ kind: "safety_check", accountId: req.user!.id }, () => classifyAndDecide(classifierUrl, { nsfwModeEnabled: false }));
    if (decision.outcome === "reject") {
      try {
        await quarantineImage({
          source: "classifier",
          bytes: buffer,
          mimeType: contentType,
          userId: req.user!.id,
          evidence: {
            source: "classifier",
            classifierScore: decision.score,
            classifierModel: decision.model,
            raw: decision.raw,
          },
          reportToNcmec: false,
          contentOrigin: "user_upload",
        });
      } catch (qErr) {
        req.log.error({ err: qErr }, "[user-upload] quarantine failed for NSFW classifier reject");
      }
      res.status(422).json(memberRefusal(GENERIC_REJECT_MESSAGE));
      return { state: "rejected" };
    }
    if (decision.outcome === "paused") return refuseWhilePaused(req, res, decision.reason);
    if (decision.outcome === "error") {
      const failOpen = await isNsfwClassifierFailOpen();
      if (failOpen) {
        req.log.warn(
          { message: decision.message },
          "[user-upload] NSFW classifier error — failing open by config",
        );
        return { state: "proceed", isNsfw: false };
      }
      req.log.warn(
        { message: decision.message },
        "[user-upload] NSFW classifier error — failing closed",
      );
      res.status(503).json({ error: "Moderation service unavailable. Please try again." });
      return { state: "rejected" };
    }
    return { state: "proceed", isNsfw: decision.isNsfwTag };
  } catch (err) {
    // The pause is never "could not classify, fail open" (launch Phase 11, increment 4):
    // a step the pause does not itself refuse (the copy to the classifier's
    // storage) can fail while paused, so the pause is asked before failing open.
    const reason = aiPauseReasonOf(err) ?? (await aiRefusal(req.user!.id));
    if (reason) return refuseWhilePaused(req, res, reason);
    const failOpen = await isNsfwClassifierFailOpen();
    if (failOpen) {
      req.log.warn({ err }, "[user-upload] NSFW classifier step failed — failing open by config");
      return { state: "proceed", isNsfw: false };
    }
    req.log.warn({ err }, "[user-upload] NSFW classifier step failed — failing closed");
    res.status(503).json({ error: "Moderation service unavailable. Please try again." });
    return { state: "rejected" };
  }
}

/**
 * Paid AI work is paused, or this account's is stopped: the upload's safety check
 * cannot run, so the upload is refused, never let through unchecked,
 * whatever `nsfw_classifier_fail_open` says.
 */
function refuseWhilePaused(req: Request, res: Response, reason: AiRefusalReason): { state: "rejected" } {
  req.log.warn({ reason }, "[user-upload] paid AI work is paused — the upload's safety check cannot run, so the upload is refused");
  const { code, message } = memberRefusalFor(reason);
  res.status(503).json({ error: message, code });
  return { state: "rejected" };
}

/**
 * Write the upload's row and admit it, in one transaction inside the
 * copy-matching boundary (#1635; plan PLAN_PHASE9_COPY_ON_ARRIVAL.md): an
 * upload identical to the picture of an open intimate-image report joins its
 * copies, and one identical to an upheld report's is restricted at once
 * (Q21: 1). If this fails, no upload row exists, so the stored object is
 * unusable as a photo and no unchecked copy is admitted.
 */
async function persistUploadMetadata(
  sha256: string,
  objectPath: string,
  meta: UploadImageMetadata,
  userId: string,
  arachnid: ArachnidScanColumns | undefined,
  isNsfw: boolean,
  purpose: "friend" | undefined,
): Promise<void> {
  const admitted = await db.transaction(async (tx) => {
    await enterCopyBoundary(tx, "admission");
    await tx.execute(sql`
      INSERT INTO upload_image_metadata (
        object_path, width, height, is_low_res, file_size_bytes, user_id,
        arachnid_classification, arachnid_match_type, arachnid_sha1_base32,
        arachnid_sha256_hex, arachnid_scanned_at, is_nsfw, purpose, friend_deadline
      )
      VALUES (
        ${objectPath}, ${meta.width}, ${meta.height}, ${meta.isLowRes}, ${meta.fileSizeBytes}, ${userId},
        ${arachnid?.arachnidClassification ?? null}, ${arachnid?.arachnidMatchType ?? null},
        ${arachnid?.arachnidSha1Base32 ?? null}, ${arachnid?.arachnidSha256Hex ?? null},
        ${arachnid ? sql`now()` : sql`NULL`},
        ${isNsfw},
        ${purpose ?? null},
        ${purpose === "friend" ? sql`now() + ${FRIEND_PHOTO_OPEN_FOR}::interval` : sql`NULL`}
      )
      ON CONFLICT (object_path) DO NOTHING
    `);
    return admitUpload(tx, objectPath, [sha256, arachnid?.arachnidSha256Hex ?? ""]);
  });
  alertAdmitted(admitted, "photo");
}

export async function getUploadImageMetadata(
  objectPath: string,
): Promise<UploadImageMetadata | null> {
  const rows = await db.execute(sql`
    SELECT width, height, is_low_res, file_size_bytes
    FROM upload_image_metadata
    WHERE object_path = ${objectPath}
    LIMIT 1
  `);
  const row = rows.rows[0] as
    | { width: number; height: number; is_low_res: boolean; file_size_bytes: number }
    | undefined;
  if (!row) return null;
  return {
    width: row.width,
    height: row.height,
    isLowRes: row.is_low_res,
    fileSizeBytes: row.file_size_bytes,
  };
}

/**
 * Single entry point for every user image upload. Validates the payload, runs
 * the full moderation pipeline (Arachnid + NSFW classifier + quarantine),
 * writes the bytes to GCS, sets the appropriate ACL, and records metadata.
 *
 * On rejection the response has already been written; the caller MUST return
 * without writing further. On success the caller can either let the helper
 * write the response (`writeResponse: true`, the default) or take the result
 * and respond itself.
 */
export async function processAndStoreUserUpload(
  req: Request,
  res: Response,
  /**
   * The request body as the route received it. Its type is checked here: a
   * global JSON or form parser that ran first leaves an object, an array or a
   * string, never a Buffer, and that is refused.
   */
  body: unknown,
  contentType: unknown,
  options: ProcessAndStoreUploadOptions,
): Promise<ProcessAndStoreUploadResult | null> {
  if (!req.isAuthenticated() || !req.user) {
    res.status(401).json({ error: "Authentication required" });
    return null;
  }
  // A JSON or form parser that ran first leaves a string, an array or an
  // object, none of which is a photo; each is refused by name.
  if (typeof body === "string" || Array.isArray(body) || !(body instanceof Buffer) || body.length === 0) {
    res.status(400).json({ error: "No file data received" });
    return null;
  }
  const buffer: Buffer = body;

  const normalizedContentType = (typeof contentType === "string" ? contentType : "").split(";")[0].trim().toLowerCase();

  // The checks that cost nothing come first: the type, size and header, then
  // the photo confirmation. A request refused by any of them uses none of the
  // daily allowance and starts no conversion (Codex review rounds 1 and 2 on
  // PR #1452).
  const screened = await screenUpload(req, res, buffer, normalizedContentType, options.variant);
  if (!screened) return null;
  const refusal = checkConfirmationVersion(options.confirmation);
  if (refusal) {
    sendRefusal(res, refusal);
    return null;
  }
  const claimed = screened.variant === "overhype" ? screened.claimed : null;

  // Every upload needs a safety check. One that cannot run is refused here,
  // before the photo uses a place in the daily allowance (Issue #2071).
  const { getFalApiKey } = await import("./falClient");
  const refused = getFalApiKey() ? await aiRefusal(req.user.id) : null;
  if (refused) {
    refuseWhilePaused(req, res, refused);
    return null;
  }

  // A HEIC needs one of the converter's two slots. It is taken before the
  // allowance is counted, so a member told "busy, try again" keeps that upload;
  // nothing waits for a slot, so no upload sits in memory queueing for one.
  let heicSlot: HeicSlot | null = null;
  if (claimed?.format === "heif") {
    heicSlot = reserveOrRefuse(res);
    if (!heicSlot) return null;
  }

  let storedBytes: Buffer;
  let storedContentType: string;
  let convertedOverhype = false;
  // An Overhype is scanned as the JPEG it arrived as, or was converted to, before
  // its embedded data is cut out (#1744), as before that change.
  let overhypeScanBytes: Buffer | null = null;
  let probed: UploadImageMetadata;
  try {
    // Counted once, here, for every upload that reaches it.
    if (!(await admitByDailyAllowance(req, res))) return null;

    if (screened.variant === "avatar") {
      // A profile photo is public, so what is stored is the re-encoded image,
      // never the bytes as sent (#1716). Its real size is recorded, so the
      // minimum can be read back when it is chosen for an AI Image (plan
      // PLAN_MIN_PHOTO_SIZE.md); its low-resolution flag stays false, as before.
      const reencoded = await reencodeAvatar(req, res, buffer, screened);
      if (!reencoded) return null;
      if (reencoded.length > MAX_UPLOAD_BYTES) return tooLarge(res);
      storedBytes = reencoded;
      storedContentType = normalizedContentType;
      // Measured only to record it: screenUpload already held the photo to the minimum.
      const size = await measureImageBytes(reencoded);
      probed = { width: size?.width ?? 0, height: size?.height ?? 0, isLowRes: false, fileSizeBytes: reencoded.length };
    } else {
      let jpeg = buffer;
      if (claimed && claimed.format !== "jpeg") {
        const converted = await convertToJpeg(req, res, buffer, claimed, heicSlot);
        if (!converted) return null;
        // The stored JPEG is held to the same limit as an uploaded one.
        if (converted.length > MAX_UPLOAD_BYTES) return tooLarge(res);
        jpeg = converted;
      }
      // Nothing embedded in an Overhype photo is kept (#1744): its location, camera
      // data and the rest are cut out, while the picture data is copied as
      // sent, so every pixel survives; only the orientation tag stays.
      const stripped = stripEmbeddedData(req, res, jpeg);
      if (!stripped) return null;
      // Every Overhype upload, converted or not, passes the same JPEG check.
      const meta = await probeStoredJpeg(req, res, stripped);
      if (!meta) return null;
      convertedOverhype = jpeg !== buffer;
      overhypeScanBytes = jpeg;
      storedBytes = stripped;
      storedContentType = "image/jpeg";
      probed = meta;
    }
  } finally {
    heicSlot?.release();
  }
  const converted = screened.variant === "avatar" ? storedBytes !== buffer : convertedOverhype;

  // The photo's address is chosen now, so its confirmation can be recorded
  // against it before the moderation scans send the bytes anywhere: an upload
  // they then refuse keeps its confirmation and never gets an upload row
  // (plan PLAN_PHASE14_COMPLIANCE.md, Proposed Design 5).
  const ext = EXT_BY_CONTENT_TYPE[storedContentType] ?? "jpg";
  const subPath = uploadKey(randomUUID(), ext);
  try {
    await recordPhotoConfirmation(req.user.id, storedObjectPath(subPath), options.purpose === "friend" ? "friend_photo" : "photo");
  } catch (err) {
    req.log.error({ err }, `[user-upload] the photo confirmation could not be recorded (${options.variant})`);
    res.status(500).json({ error: "Upload failed" });
    return null;
  }

  // A profile photo is scanned as the member sent it, as it always was: the
  // known-file match, the scan hash that intimate-image copy matching and the
  // refused-photo identity read, and the classifier all see the original,
  // while only its re-encoding is stored (#1716). An Overhype is scanned as the
  // JPEG it arrived as or was converted to, while only that JPEG with its
  // embedded data cut out is stored (#1744).
  const scannedBytes = screened.variant === "avatar" ? buffer : overhypeScanBytes ?? storedBytes;
  const layer1 = await runLayer1Moderation(req, res, scannedBytes, storedContentType);
  if (layer1.state === "rejected") return null;

  const layer2 = await runNsfwClassifier(req, res, scannedBytes, storedContentType);
  if (layer2.state === "rejected") return null;

  try {
    const visibility: "public" | "private" =
      options.variant === "avatar" ? "public" : "private";
    // Image tracing: the import is recorded with its exact hash, then those
    // bytes are stored. A member's photo is theirs, so it is not stamped; the
    // record says who uploaded it, never who authored it (plan
    // PLAN_IMAGE_TRACING.md, Settled Decision 4). The ACL is part of the
    // first write, so the new object never has a state without it
    // (write-once; lib/mediaBackup/preserve.ts).
    const { objectPath, sha256 } = await finishAndStore({
      store: objectStorageService,
      subPathFor: () => subPath,
      aclPolicy: { owner: req.user.id, visibility },
      bytes: storedBytes,
      kind: "upload",
      actor: { kind: "member", userId: req.user.id, email: req.user.email ?? null },
      stamp: false,
      snapshot: {
        variant: options.variant,
        declaredContentType: normalizedContentType,
        ...(converted ? (options.variant === "avatar" ? { reencoded: true } : { convertedToJpeg: true }) : {}),
      },
    });

    await persistUploadMetadata(sha256, objectPath, probed, req.user.id, layer1.arachnid, layer2.isNsfw, options.purpose);
    // Every photo the picker can offer gets its subject check now, in the
    // background: the upload never waits for the check (plan PLAN_PHASE7_OVERHYPES.md §1).
    // It waits only for the check's admission and queueing (database writes,
    // never the paid call), so choosing the photo as the profile photo at once
    // finds the check pending, not yet unasked (plan PLAN_PROFILE_PHOTO_CHECK.md).
    // requestSubjectCheck never throws.
    await requestSubjectCheck(objectPath, req.user.id);
    // Screen-size copies (Issue #2017): after the upload row committed, outside its transaction, so a resize
    // failure never fails the upload. A friend's photo is never copied. Never throws.
    if (options.purpose !== "friend") await requestCopies(objectPath);

    return { objectPath, ...probed };
  } catch (err) {
    req.log.error({ err }, `[user-upload] storage write failed (${options.variant})`);
    res.status(500).json({ error: "Upload failed" });
    return null;
  }
}

/**
 * A HEIC as a JPEG, handed straight back to the member who sent it, so a
 * browser that cannot open one can show it in the framing window (plan
 * PLAN_HEIC_FRAMING.md, Issue #2189). It is not an upload: nothing of the
 * photo is stored, logged or sent to any outside service, no upload is
 * counted, and the framed picture still goes through
 * `processAndStoreUserUpload` with every check it makes. The member's photo
 * confirmation is required first, since the whole photo is sent. Returns null
 * with the refusal written.
 */
export async function heicForFraming(
  req: Request,
  res: Response,
  body: unknown,
  contentType: unknown,
  confirmation: string | undefined,
): Promise<Buffer | null> {
  if (!req.isAuthenticated() || !req.user) {
    res.status(401).json({ error: "Authentication required" });
    return null;
  }
  const refusal = checkConfirmationVersion(confirmation);
  if (refusal) {
    sendRefusal(res, refusal);
    return null;
  }
  if (typeof body === "string" || Array.isArray(body) || !(body instanceof Buffer) || body.length === 0) {
    res.status(400).json({ error: "No file data received" });
    return null;
  }
  const claimedType = (typeof contentType === "string" ? contentType : "").split(";")[0]!.trim().toLowerCase();
  if (OVERHYPE_ACCEPTED_TYPES.get(claimedType)?.format !== "heif") {
    res.status(415).json(memberRefusal("Only HEIC photos are accepted."));
    return null;
  }
  // The same type, size, pixel and minimum-size checks as an upload.
  const screened = await screenUpload(req, res, body, claimedType, "overhype");
  if (!screened || screened.variant !== "overhype" || screened.claimed.format === "jpeg") return null;

  // The slot before the count, so a member told "busy" loses nothing.
  const slot = reserveOrRefuse(res);
  if (!slot) return null;
  try {
    const rl = await checkHeicPrepareLimit({ userId: req.user.id, membershipTier: req.user.membershipTier ?? null, isAdmin: !!req.user.isRealAdmin });
    if (!rl.allowed) {
      // Its own code: the upload limit's brings an upgrade offer and keeps the photo waiting.
      refuseOverLimit(res, rl, "Daily HEIC limit reached. Try again later.", "heic_prepare_limit_reached");
      return null;
    }
    const converted = await convertToJpeg(req, res, body, screened.claimed, slot);
    if (!converted) return null;
    const jpeg = stripEmbeddedData(req, res, converted);
    return jpeg && (await probeStoredJpeg(req, res, jpeg)) ? jpeg : null;
  } finally {
    slot.release();
  }
}
