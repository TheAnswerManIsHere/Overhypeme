/**
 * Translates wizard state into the POST /api/overhypes request body.
 *
 * One source maps to the server's discriminated `imageSource`:
 *
 *   Wizard               → Server imageSource
 *   ───────────────────    ─────────────────────
 *   mode="self-upload"   → { type:"upload", … }
 *   an AI picture        → { type:"ai_picture", aiImageId } (launch Phase 7)
 *
 * The stock mode went with Pexels (launch Phase 4, removal 6) and the
 * PuLID-stylised mode with PuLID (removal 3); this never produces a stock
 * `imageSource`.
 */
import { DEFAULT_BOTTOM_Y, DEFAULT_TOP_Y, type AspectRatio, type OverhypeTextOptions } from "../../types";
import type { WizardRuntimeState } from "../state/useWizardState";
import { withCaptionFont } from "../../captionFont";

export interface SaveOverhypePayload {
  factId: number;
  imageSource:
    | { type: "upload"; uploadKey: string }
    | { type: "identity" }
    | { type: "ai_picture"; aiImageId: number };
  name?: string;
  pronouns?: string;
  textOptions?: OverhypeTextOptions;
  framingTransform?: { offsetX: number; offsetY: number } | null;
  aspectRatio?: AspectRatio;
  /**
   * Gallery visibility. Always sent explicitly so the saved row reflects the
   * control the user actually saw, rather than relying on the server default.
   * A non-Legendary-level caller who sends `false` is rejected with a 403 —
   * the server never downgrades an explicit private request to public.
   */
  isPublic: boolean;
  /** "Include Overhype.me watermark" (Q41): false only when unticked by a member allowed to. */
  watermark?: boolean;
}

export interface BuildPayloadArgs {
  state: WizardRuntimeState;
  factId: number;
  /** What is drawn: always marked for an account that may not remove it. */
  watermark?: boolean;
}

/**
 * A split caption is saved with the positions the preview drew it at, the
 * slider defaults when the user never moved them, so the saved Overhype places
 * each half where the preview showed it (#707). A caption that is not split
 * is sent unchanged.
 */
function withCaptionPositions(options: OverhypeTextOptions | undefined): OverhypeTextOptions | undefined {
  if (!options || options.topText === undefined || options.bottomText === undefined) return options;
  return {
    ...options,
    topY: options.topY ?? DEFAULT_TOP_Y,
    bottomY: options.bottomY ?? DEFAULT_BOTTOM_Y,
  };
}

export function buildSaveOverhypePayload(args: BuildPayloadArgs): SaveOverhypePayload | null {
  const { state, factId } = args;
  if (!state.source) return null;

  const base: Pick<
    SaveOverhypePayload,
    "factId" | "name" | "pronouns" | "textOptions" | "framingTransform" | "aspectRatio" | "isPublic" | "watermark"
  > = {
    factId,
    name: state.name,
    pronouns: state.pronouns,
    textOptions: withCaptionFont(withCaptionPositions(state.textOptions)),
    framingTransform: state.framingOffset
      ? { offsetX: state.framingOffset.x, offsetY: state.framingOffset.y }
      : null,
    aspectRatio: state.aspectRatio,
    isPublic: state.isPublic ?? true,
    ...(args.watermark === false ? { watermark: false } : {}),
  };

  if (state.source.kind === "ai-picture") {
    return { ...base, imageSource: { type: "ai_picture", aiImageId: state.source.aiImageId } };
  }

  if (state.source.kind === "self-upload") {
    const image = state.source.image;
    if (image.kind === "library" || image.kind === "fresh") {
      return {
        ...base,
        imageSource: { type: "upload", uploadKey: image.objectPath },
      };
    }
  }

  return null;
}
