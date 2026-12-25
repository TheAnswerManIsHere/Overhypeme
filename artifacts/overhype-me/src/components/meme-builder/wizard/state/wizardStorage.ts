/**
 * The builder's unfinished work, and the AI Image it can be opened on.
 *
 * An unfinished meme is kept for a day on this device, per account and fact,
 * each as its own draft (`lib/makingDrafts.ts`), with every choice on it, the
 * watermark and Someone Else included (docs/plans/PLAN_UPGRADE_RETURN.md). A
 * builder nobody has touched keeps nothing.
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
  /** Which picker was open: the member's photos or their AI Images, and within photos, My photos or Upload new. */
  pickerTab?: "photos" | "ai-images";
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
 * The AI Image a builder is opened on, as the server's owner read of it answered (`/facts/:id/meme?picture=<slug>`):
 * the background, shape and caption a fresh builder starts with.
 */
export interface OpeningPicture {
  aiImageId: number;
  imageUrl: string;
  aspectRatio: AspectRatio;
  /** Null for a picture made before its caption was recorded: the builder's caption stays as it is. */
  caption: { name: string; pronouns: string | null } | null;
}

// Where drafts and the hand-off were kept before 2026-12-24. Only swept away now.
const OLD_PREFIXES = ["pending_meme_wizard_v2::", "pending_meme_wizard_return::", "pending_meme_wizard_handoff::", "pending_meme_wizard_owner"];

/** Clears what older versions kept in this tab, so one viewer's never reaches another's session. */
export function clearOldBuilderStorage(): void {
  try {
    for (const k of Object.keys(window.sessionStorage)) if (OLD_PREFIXES.some((p) => k.startsWith(p))) window.sessionStorage.removeItem(k);
  } catch {
    // Nothing was kept.
  }
}
