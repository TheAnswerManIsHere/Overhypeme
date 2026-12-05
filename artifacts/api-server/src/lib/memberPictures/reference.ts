/**
 * @purpose A member's own photo, made fetchable by the photo check and the image engine (launch Phase 7, increment 2): read from object storage, sized to the 1024-pixel edge the engines' edit prices assume, and uploaded to fal with its cleanup record written before the bytes are sent (plan PLAN_FRIEND_PHOTO_PROTECTIONS.md, intent 8; lib/vendorCleanup.ts). Tests replace the upload with `__setReferenceFalUploadForTest`.
 * @subsystem visual-pipeline
 */
import { ObjectStorageService } from "../objectStorage";
import { nonLiveReferenceUpload, resizeReferenceBytes } from "../defaultReferenceResolver";
import { MEMBER_REFERENCE_UPLOAD_LIFECYCLE } from "../falRetention";
import { MEMBER_COPY_HOLD_MS, uploadRecordedCopy } from "../vendorCleanup";
import type { VendorFileKind } from "@workspace/db";

const MEMBER_REFERENCE_MAX_EDGE_PX = 1024;
const storage = new ObjectStorageService();

export interface MemberReferenceOpts {
  /** Whose photo it is. */
  userId: string;
  /** A friend's photo or one of the member's own (Me, a pet, a stored photo drawn as Someone Else). */
  kind: VendorFileKind;
  /** Kept at least this long from now (default: one picture's deadline and a margin). */
  holdMs?: number;
}

/**
 * Every copy of a member's photo given to fal is on the short lifetime and is
 * recorded for deletion (Me and pet copies moved off the one-year default,
 * plan intent 8).
 */
export async function uploadMemberReference(uploadKey: string, opts: MemberReferenceOpts): Promise<string> {
  const file = await storage.getObjectEntityFile(uploadKey);
  const res = await storage.downloadObject(file);
  const bytes = await resizeReferenceBytes(Buffer.from(await res.arrayBuffer()), MEMBER_REFERENCE_MAX_EDGE_PX);
  return uploadRecordedCopy(
    new Uint8Array(bytes),
    "image/jpeg",
    MEMBER_REFERENCE_UPLOAD_LIFECYCLE.expiresIn,
    { kind: opts.kind, userId: opts.userId, uploadObjectPath: uploadKey, holdMs: opts.holdMs ?? MEMBER_COPY_HOLD_MS },
    await nonLiveReferenceUpload(MEMBER_REFERENCE_UPLOAD_LIFECYCLE),
  );
}
