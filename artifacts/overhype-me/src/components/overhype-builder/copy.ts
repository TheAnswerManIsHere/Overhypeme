/**
 * Copy strings used by the Overhype builder. Centralized so the visual redesign
 * (planned post-Phase-3) can swap voice/tone without hunting through components.
 */

import { AI_ACCOUNT_REFUSALS, PHOTO_SIZE_UNREADABLE_MESSAGE, PHOTO_TOO_SMALL_MESSAGE } from "@workspace/api-zod";
import type { HeaderCopyKey } from "./types";
import { READ_ONLY_REFUSED_FULL } from "@/lib/readOnlyNotice";
import { AI_PAUSED_LINE, PHOTO_UPLOAD_FAILED, UPLOAD_LIMIT_REACHED, failureCopy, type Failure } from "@/lib/failure-copy";

export const HEADER_COPY: Record<HeaderCopyKey, { eyebrow: string; title: string; subtitle: string }> = {
  "make-this-your-own": {
    eyebrow: "Remix",
    title: "Make this Overhype your own",
    subtitle: "Same fact, your name, your photo. Customize and share.",
  },
  "build-your-overhype": {
    eyebrow: "Build",
    title: "Build your Overhype",
    subtitle: "Where legends are made up.",
  },
};

export const ACTION_COPY = {
  download: "Download",
  save: "Save Overhype",
  share: "Share",
} as const;

/**
 * Public/Private visibility control. `private` is Legendary-level by
 * default — `createOverhypeRecord` rejects an explicit `isPublic: false` with a
 * 403 unless the caller is legendary/admin *or* an operator has separately
 * granted their tier the `overhype_private_visibility` flag (Admin → Features).
 * This component never consults that flag: the lock is tier-only
 * (`tier !== "legendary"`), so a lower tier the flag was granted to still
 * sees Private locked here — the control must never let an *unentitled by
 * default* tier select it (it upsells instead), because the save would
 * refuse it, not silently publish it.
 */
export const VISIBILITY_COPY = {
  groupLabel: "Who can see this Overhype",
  public: "Public",
  private: "Private",
  privateHelper: "Only you. It stays out of the gallery and the link won't open for anyone else.",
  lockBadge: "LEGENDARY",
  subject: "overhype",
} as const;

/**
 * What a visibility switch says about the thing it governs: its group label,
 * its private line, and which help answer its "?" opens (`subject`).
 */
export type VisibilityCopy = {
  groupLabel: string;
  privateHelper: string;
  subject: "overhype" | "ai-image";
};

export const UPLOAD_ERROR_COPY = {
  unconfirmed: "Confirm the photo to upload it.",
  "too-large": "That file is too big. Try one under 15 MB.",
  "invalid-format": "Use a JPEG, PNG, WebP, or HEIC image.",
  rejected: "This image cannot be used. Please try a different one.",
  // Under the minimum photo size, or a size that cannot be read (plan PLAN_MIN_PHOTO_SIZE.md).
  "too-small": PHOTO_TOO_SMALL_MESSAGE,
  "size-unreadable": PHOTO_SIZE_UNREADABLE_MESSAGE,
  paused: READ_ONLY_REFUSED_FULL,
  // Paid AI work is paused, so the photo's safety check cannot run (#1888): the shared paused line.
  "ai-paused": AI_PAUSED_LINE,
  // This account's own daily stop, or its AI work turned off (Issue #2071).
  ...AI_ACCOUNT_REFUSALS,
  busy: "We're converting a lot of photos right now. Try again in a moment.",
  limit: UPLOAD_LIMIT_REACHED,
  // Refused for a reason the refusal names: `uploadErrorCopy` says which.
  refused: PHOTO_UPLOAD_FAILED,
  network: "Something went wrong. Check your connection and try again.",
} as const;

/** What a photo box says about an upload that failed: a refusal's own words where it has them. */
export function uploadErrorCopy(error: keyof typeof UPLOAD_ERROR_COPY, failure: Failure | null): string {
  return error === "refused" && failure ? failureCopy(failure, { fallback: PHOTO_UPLOAD_FAILED }) : UPLOAD_ERROR_COPY[error];
}

export const TIER_LOCK_COPY = {
  registered: {
    title: "Sign up free to keep building",
    actionLabel: "Sign up",
  },
  legendary: {
    title: "Go Legendary to unlock this",
    actionLabel: "Upgrade",
  },
} as const;
