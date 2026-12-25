/**
 * Public types for the Phase-3 universal Overhype builder.
 *
 * These names align with the existing app: `tier` uses the same vocabulary as
 * `useAuth().role` ("unregistered" | "registered" | "legendary"), not the
 * "anonymous" / "free" alias from the original brief.
 */

/**
 * The builder's image-source mode. "self-upload" is the only one: stock photos
 * went with Pexels (launch Phase 4, removal 6; `docs/retired/README.md`). A
 * saved draft that still says "stock" is normalised on restore.
 */
import { DEFAULT_CAPTION_BOTTOM_Y, DEFAULT_CAPTION_TOP_Y } from "@workspace/api-zod";

export type Mode = "self-upload";

export type Tier = "unregistered" | "registered" | "legendary";

export type AspectRatio = "landscape" | "square" | "portrait";

/**
 * Self-upload sources. The user's profile photo is now just a library entry
 * tagged `is_profile=true` — no separate `primary` discriminant.
 */
export type MyImageSource =
  | { kind: "library"; objectPath: string }
  | { kind: "fresh";   objectPath: string };

/**
 * Text styling options. The token-substituted fact text comes from
 * `lib/render-fact.ts` — the user does NOT edit the text directly, only the
 * styling and pronouns/name.
 */
/**
 * Where the position sliders start: each caption half's vertical midpoint as a
 * percentage of the image height. The preview draws untouched halves here, and
 * the save sends these so the saved Overhype matches the preview (#707).
 */
export const DEFAULT_TOP_Y = DEFAULT_CAPTION_TOP_Y;
export const DEFAULT_BOTTOM_Y = DEFAULT_CAPTION_BOTTOM_Y;

export interface OverhypeTextOptions {
  topText?: string;
  bottomText?: string;
  fontFamily?: string;
  fontSize?: number;
  textColor?: string;
  outlineColor?: string;
  textEffect?: "shadow" | "outline" | "none";
  allCaps?: boolean;
  bold?: boolean;
  italic?: boolean;
  topY?: number;
  bottomY?: number;
}

export interface ViewerContext {
  /**
   * Identity-prerequisite questions only ("is this viewer signed in at all?").
   * NOT a permission: entitlements are resolved by the server and arrive as
   * `entitlements` below, so no surface re-derives them from this.
   */
  tier: Tier;
  /**
   * The server's resolved entitlements for this viewer, passed through
   * verbatim. Read gate and write gate are one expression evaluated once.
   */
  entitlements?: Readonly<Record<string, { allowed: boolean; limit: number | null }>>;
  userId?: string;
  name?: string;
  pronouns?: string;
}

export type BuilderResult =
  | { kind: "saved";             overhypeId: string; permalinkUrl: string }
  | { kind: "downloaded" }
  | { kind: "upgrade-required";  targetTier: Tier; reason: string }
  | { kind: "cancelled" };

/* ─── Header copy ─────────────────────────────────────────────────────────── */

/** Header copy key — copy.ts owns the strings. */
export type HeaderCopyKey =
  | "make-this-your-own"
  | "build-your-overhype";
