/**
 * @purpose One meme as `GET /api/memes/:slug` answers it: the one read its page and its Share window use, so they agree on what may be seen.
 * @subsystem public-site
 */
import type { ReactionCounts, ViewerReactions } from "@workspace/api-client-react";
import type { MemeMaxIt } from "@/components/ai-picture/MemeMaxIt";
import { throwFailure } from "@/lib/failure-copy";

/** The meme's stored recipe: its own photo (`upload`, `identity`) or one of its maker's Overhypes (`ai_picture`). */
interface StoredImageSource {
  type?: "upload" | "identity" | "ai_picture";
}

export interface MemeData {
  /** Embeds a Someone Else Overhype: not for search engines (plan PLAN_FRIEND_PHOTO_PROTECTIONS.md, intent 7). */
  noIndex?: boolean;
  id: number;
  factId: number;
  templateId: string;
  imageUrl: string;
  permalinkSlug: string;
  permalinkUrl: string;
  isPublic: boolean;
  factText: string;
  createdAt: string;
  createdById: string | null;
  createdByName: string | null;
  /** The creator page the name links to (launch Phase 6, increment 5). */
  createdByHandle?: string | null;
  /** The maker carries the Legendary mark beside their name (Phase 17, increment 5). */
  createdByLegendary?: boolean;
  originalWidth: number | null;
  originalHeight: number | null;
  uploadFileSizeBytes: number | null;
  reactionCounts: ReactionCounts;
  reactionTotal: number;
  viewerReactions: ViewerReactions;
  /** The viewer owns it: the reaction row shows counts only (Phase 17, increment 3). */
  viewerOwns: boolean;
  isNsfw: boolean;
  imageTransform: string | null;
  imageSource: StoredImageSource | null;
  /** "Max it" made this meme's larger file (PLAN_PHASE17_MEME_MAXIT.md D5): the "Maxed" label. */
  maxed?: boolean;
  /** What the full-screen view and a download open: the larger file once published, else the meme's own (D9). */
  fullImageUrl?: string;
  /** Max it on this meme, as the server's one rule reads it for this viewer (D8). */
  maxIt?: MemeMaxIt;
}

export type MemeResult =
  | { meme: MemeData; private: false }
  // A live private meme this visitor may not see: the server says only that
  // it is private, so its link reads as real rather than broken (#591).
  | { meme: null; private: true };

/** Throws a FailedRequest for any other refusal: why it cannot be shown is read off the answer by MissingItem (Phase 17, increment 2). */
export async function fetchMeme(slug: string): Promise<MemeResult> {
  const res = await fetch(`/api/memes/${encodeURIComponent(slug)}`, { credentials: "include" });
  if (res.status === 403) return { meme: null, private: true };
  if (!res.ok) await throwFailure(res);
  return { meme: (await res.json()) as MemeData, private: false };
}
