/**
 * @purpose Server upload pipeline (processAndStoreUserUpload) for the meme and avatar variants: a meme must decode as a JPEG, while an avatar is accepted on its declared content type without decoding; it then runs the upload moderation checks, stores the bytes (avatar public, meme private) and records upload_image_metadata; on any rejection it has already written the response.
 * @subsystem studio
 */
import { randomUUID } from "crypto";
import { type Request, type Response } from "express";
import sharp from "sharp";
import { sql } from "drizzle-orm";

import { db } from "@workspace/db";

import { uploadKey } from "./storageKeys";
import { ObjectStorageService } from "./objectStorage";
import { isArachnidFailOpen, scanFaceSource } from "./moderation/arachnid";
import { quarantineImage } from "./moderation/quarantine";
import { checkUploadRateLimit } from "./moderation/uploadRateLimit";
import { classifyAndDecide, isNsfwClassifierFailOpen, uploadForClassifier } from "./moderation/nsfwClassifier";
import { GENERIC_REJECT_MESSAGE } from "./moderation/types";
import { finishAndStore, storedObjectPath } from "./provenance/records";
import { checkConfirmationVersion, recordPhotoConfirmation, sendRefusal } from "./photoConfirmation";
import { requestSubjectCheck } from "./photoSubjectCheck";
import { FRIEND_PHOTO_OPEN_FOR } from "./memberPictures/friendPhoto";
import { withCostKind } from "./costLedger/context";

/**
 * Unified user-image upload pipeline.
 *
 * All user image uploads (meme backgrounds, profile photos, AI reference photos,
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

const MEME_ALLOWED_TYPES = ["image/jpeg"] as const;
const AVATAR_ALLOWED_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
] as const;

const EXT_BY_CONTENT_TYPE: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};

export type UploadVariant = "meme" | "avatar";

export interface ProcessAndStoreUploadOptions {
  variant: UploadVariant;
  /**
   * 'friend' for a photo of someone else, uploaded for one Overhype (plan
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

/**
 * Validate the inbound payload's content-type and (for meme uploads) decode
 * the JPEG header to read width/height. Sends the appropriate error response
 * and returns null on rejection.
 */
async function validateAndProbe(
  req: Request,
  res: Response,
  buffer: Buffer,
  contentType: string,
  variant: UploadVariant,
): Promise<UploadImageMetadata | null> {
  if (variant === "meme") {
    if (contentType !== "image/jpeg") {
      res.status(415).json({ error: "Only JPEG uploads are accepted." });
      return null;
    }
    if (buffer.length > MAX_UPLOAD_SIZE_MB * 1024 * 1024) {
      res
        .status(413)
        .json({ error: `File too large. Maximum upload size is ${MAX_UPLOAD_SIZE_MB}MB.` });
      return null;
    }
    try {
      const meta = await sharp(buffer, { failOn: "error" }).metadata();
      if (meta.format !== "jpeg" || !meta.width || !meta.height) {
        res.status(422).json({ error: "The uploaded file is not a valid JPEG image." });
        return null;
      }
      const longestEdge = Math.max(meta.width, meta.height);
      return {
        width: meta.width,
        height: meta.height,
        isLowRes: longestEdge < LOW_RES_THRESHOLD_PX,
        fileSizeBytes: buffer.length,
      };
    } catch (err) {
      req.log.warn({ err }, "[user-upload] image header parse failed — not a valid JPEG");
      res.status(422).json({ error: "The uploaded file is not a valid JPEG image." });
      return null;
    }
  }

  // avatar
  if (!AVATAR_ALLOWED_TYPES.includes(contentType as typeof AVATAR_ALLOWED_TYPES[number])) {
    res.status(400).json({ error: "Only JPEG, PNG, WebP, or GIF images are accepted" });
    return null;
  }
  // Avatars skip dimension decoding (the route never used it); width/height
  // are recorded as 0 in metadata.
  return { width: 0, height: 0, isLowRes: false, fileSizeBytes: buffer.length };
}

/**
 * Layer 1 — daily rate limit + Arachnid Shield CSAM hash scan. On match,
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
  const rl = await checkUploadRateLimit({
    userId: user.id,
    membershipTier: user.membershipTier ?? null,
    isAdmin: !!user.isRealAdmin,
    ip: req.ip ?? null,
  });
  if (!rl.allowed) {
    const retryAfter = Math.max(1, Math.ceil((rl.resetAt - Date.now()) / 1000));
    res.setHeader("Retry-After", String(retryAfter));
    res.status(429).json({
      error: "Daily upload limit reached. Try again later.",
      limit: rl.limit,
      retryAfterSeconds: retryAfter,
    });
    return { state: "rejected" };
  }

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
          ip: req.ip ?? null,
          userAgent: req.headers["user-agent"] ?? null,
          route: req.originalUrl,
        },
      });
    } catch (err) {
      req.log.error({ err }, "[user-upload] quarantine write failed for Arachnid match");
    }
    res.status(422).json({ error: GENERIC_REJECT_MESSAGE });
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
    const decision = await withCostKind("safety_check", () => classifyAndDecide(classifierUrl, { nsfwModeEnabled: false }));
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
      res.status(422).json({ error: GENERIC_REJECT_MESSAGE });
      return { state: "rejected" };
    }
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

async function persistUploadMetadata(
  objectPath: string,
  meta: UploadImageMetadata,
  userId: string,
  arachnid: ArachnidScanColumns | undefined,
  isNsfw: boolean,
  purpose: "friend" | undefined,
): Promise<void> {
  await db.execute(sql`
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
  buffer: Buffer,
  contentType: string,
  options: ProcessAndStoreUploadOptions,
): Promise<ProcessAndStoreUploadResult | null> {
  if (!req.isAuthenticated() || !req.user) {
    res.status(401).json({ error: "Authentication required" });
    return null;
  }
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    res.status(400).json({ error: "No file data received" });
    return null;
  }

  const normalizedContentType = (contentType ?? "").split(";")[0].trim().toLowerCase();

  // Type and size are checked here, on this server; nothing has left it yet.
  const probed = await validateAndProbe(req, res, buffer, normalizedContentType, options.variant);
  if (!probed) return null;

  const refusal = checkConfirmationVersion(options.confirmation);
  if (refusal) {
    sendRefusal(res, refusal);
    return null;
  }

  // The photo's address is chosen now, so its confirmation can be recorded
  // against it before the moderation scans send the bytes anywhere: an upload
  // they then refuse keeps its confirmation and never gets an upload row
  // (plan PLAN_PHASE14_COMPLIANCE.md, Proposed Design 5).
  const ext = EXT_BY_CONTENT_TYPE[normalizedContentType] ?? "jpg";
  const subPath = uploadKey(randomUUID(), ext);
  try {
    await recordPhotoConfirmation(req.user.id, storedObjectPath(subPath), options.purpose === "friend" ? "friend_photo" : "photo");
  } catch (err) {
    req.log.error({ err }, `[user-upload] the photo confirmation could not be recorded (${options.variant})`);
    res.status(500).json({ error: "Upload failed" });
    return null;
  }

  const layer1 = await runLayer1Moderation(req, res, buffer, normalizedContentType);
  if (layer1.state === "rejected") return null;

  const layer2 = await runNsfwClassifier(req, res, buffer, normalizedContentType);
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
    const { objectPath } = await finishAndStore({
      store: objectStorageService,
      subPathFor: () => subPath,
      aclPolicy: { owner: req.user.id, visibility },
      bytes: buffer,
      kind: "upload",
      actor: { kind: "member", userId: req.user.id, email: req.user.email ?? null },
      stamp: false,
      snapshot: { variant: options.variant, declaredContentType: normalizedContentType },
    });

    await persistUploadMetadata(objectPath, probed, req.user.id, layer1.arachnid, layer2.isNsfw, options.purpose);
    // Every photo the picker can offer gets its subject check now, in the
    // background: the upload never waits for it (plan PLAN_PHASE7_OVERHYPES.md §1).
    void requestSubjectCheck(objectPath, req.user.id);

    return { objectPath, ...probed };
  } catch (err) {
    req.log.error({ err }, `[user-upload] storage write failed (${options.variant})`);
    res.status(500).json({ error: "Upload failed" });
    return null;
  }
}
