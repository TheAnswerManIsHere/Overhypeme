/**
 * The meme builder's unfinished work, and the one-time hand-off that opens it
 * on an Overhype.
 *
 * An unfinished meme is kept for a day on this device, per account and fact,
 * each as its own draft (`lib/makingDrafts.ts`), with every choice on it, the
 * watermark and Someone Else included (docs/plans/PLAN_UPGRADE_RETURN.md). A
 * builder nobody has touched keeps nothing. The hand-off stays in this tab, for
 * the account that wrote it.
 */

import type { AspectRatio, MemeTextOptions, MyImageSource } from "../../types";
import type { CaptionWho } from "../step2-image/CaptionWhoControl";

export interface FramingOffset {
  x: number;
  y: number;
}

export type MemeSource =
  | { kind: "self-upload"; image: MyImageSource }
  /** One of the member's own AI pictures of this fact (launch Phase 7, increment 2). */
  | { kind: "ai-picture"; aiImageId: number; imageUrl: string };

/** An unfinished meme. A field left out has not been chosen, and reads as the builder's default. */
export interface MemeDraft {
  source?: MemeSource;
  /** The background was the picker's own first pick, not a choice. */
  sourceIsDefault?: boolean;
  /** The background they chose has gone: only they may choose another. */
  sourceGone?: boolean;
  aspectRatio?: AspectRatio;
  framingOffset?: FramingOffset;
  /** Whose name the caption carries, as chosen: a friend not yet named is still Someone Else. */
  captionWho?: CaptionWho;
  /** As typed so far. */
  friendName?: string;
  friendPronouns?: string;
  textOptions?: MemeTextOptions;
  /**
   * Gallery visibility for the meme this draft will save. A member without the
   * entitlement saves public whatever is kept here, as the control shows.
   */
  isPublic?: boolean;
  includeWatermark?: boolean;
  /** Where the caption splits into top and bottom text (word index). Absent means the fact's default. */
  splitIndex?: number;
  /** Which picker was open: the member's photos or their Overhypes, and within photos, My photos or Upload new. */
  pickerTab?: "photos" | "overhypes";
  photoTab?: "library" | "upload";
}

/** Whether a member has made any choice on it. */
export function isMemeWork(d: MemeDraft): boolean {
  return (!!d.source && !d.sourceIsDefault) || !!d.sourceGone
    || (d.aspectRatio ?? "landscape") !== "landscape"
    || !!d.framingOffset && (d.framingOffset.x !== 0 || d.framingOffset.y !== 0)
    || d.captionWho === "someone" || !!d.friendName
    || JSON.stringify(d.textOptions ?? {}) !== "{}"
    || d.isPublic === false || d.includeWatermark === false || d.splitIndex !== undefined
    || (d.pickerTab ?? "photos") !== "photos" || (d.photoTab ?? "library") !== "library";
}

/**
 * An Overhype handed to the builder by "Turn this into a meme": the background,
 * shape and caption a fresh builder opens on, once.
 */
export interface PictureHandoff {
  factId: string;
  writtenAt: number;
  aiImageId: number;
  imageUrl: string;
  aspectRatio: AspectRatio;
  /** Null for a picture made before its caption was recorded: the builder's caption stays as it is. */
  caption: { name: string; pronouns: string | null } | null;
}

// Where drafts were kept before they moved to `lib/makingDrafts.ts`, and the
// one left for PR #1340's picture flow. Only swept away now.
const KEY_PREFIX = "pending_meme_wizard_v2::";
const RETURN_PREFIX = "pending_meme_wizard_return::";
const HANDOFF_PREFIX = "pending_meme_wizard_handoff::";
const HANDOFF_TTL_MS = 60 * 60 * 1000;

function isStorageAvailable(): boolean {
  try {
    return typeof window !== "undefined" && "sessionStorage" in window;
  } catch {
    return false;
  }
}

function readItem(storageKey: string): unknown {
  if (!isStorageAvailable()) return null;
  try {
    const raw = window.sessionStorage.getItem(storageKey);
    return raw ? JSON.parse(raw) : null;
  } catch {
    removeItem(storageKey);
    return null;
  }
}

function removeItem(storageKey: string): void {
  if (!isStorageAvailable()) return;
  try {
    window.sessionStorage.removeItem(storageKey);
  } catch {
    // Ignore.
  }
}

function writeItem(storageKey: string, value: unknown): void {
  if (!isStorageAvailable()) return;
  try {
    window.sessionStorage.setItem(storageKey, JSON.stringify(value));
  } catch {
    // Quota / private mode — silently skip.
  }
}

export function writePictureHandoff(handoff: Omit<PictureHandoff, "writtenAt">): void {
  writeItem(`${HANDOFF_PREFIX}${handoff.factId}`, { ...handoff, writtenAt: Date.now() });
}

/** The Overhype handed to this fact's builder by "Turn this into a meme", if one is waiting. Read-only. */
export function readPictureHandoff(factId: string): PictureHandoff | null {
  const storageKey = `${HANDOFF_PREFIX}${factId}`;
  const h = readItem(storageKey) as Partial<PictureHandoff> | null;
  if (h == null) return null;
  const valid = h.factId === factId && typeof h.writtenAt === "number" && Date.now() - h.writtenAt <= HANDOFF_TTL_MS
    && typeof h.aiImageId === "number" && typeof h.imageUrl === "string"
    && (h.aspectRatio === "landscape" || h.aspectRatio === "square" || h.aspectRatio === "portrait");
  if (!valid) {
    removeItem(storageKey);
    return null;
  }
  return h as PictureHandoff;
}

export function clearPictureHandoff(factId: string): void {
  removeItem(`${HANDOFF_PREFIX}${factId}`);
}

// The account the stored hand-off belongs to, kept beside it in the same
// tab storage so the two cannot outlive each other.
const OWNER_KEY = "pending_meme_wizard_owner";

/**
 * On a page load that finds a member signed in, keep the hand-off waiting in
 * this tab when it is theirs and clear it otherwise: a guest's, another
 * member's, or one whose owner is unknown (Codex, PR #1340). Drafts need no
 * such claim: each is kept under its account.
 */
export function claimPictureHandoffs(userId: string | null | undefined): void {
  if (!isStorageAvailable()) return;
  let owner: string | null = null;
  try {
    owner = window.sessionStorage.getItem(OWNER_KEY);
  } catch {
    owner = null;
  }
  if (!userId || owner !== userId) clearPictureHandoffs();
  if (userId) {
    try {
      window.sessionStorage.setItem(OWNER_KEY, userId);
    } catch {
      // Quota / private mode: the next load clears, as before.
    }
  }
}

/**
 * Clear every picture hand-off in this tab, and what older versions kept
 * there, on auth transitions, so one viewer's never reaches another's session.
 * Drafts are cleared by signing out (`clearMakingDrafts`), not by a session
 * that merely lapsed: they wait for their own account.
 */
export function clearPictureHandoffs(): void {
  if (!isStorageAvailable()) return;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.sessionStorage.length; i += 1) {
      const k = window.sessionStorage.key(i);
      if (k && (k === OWNER_KEY || k.startsWith(KEY_PREFIX) || k.startsWith(RETURN_PREFIX) || k.startsWith(HANDOFF_PREFIX))) keysToRemove.push(k);
    }
    for (const k of keysToRemove) {
      window.sessionStorage.removeItem(k);
    }
  } catch {
    // Ignore.
  }
}
