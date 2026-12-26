/**
 * Where the builder's caption is drawn, for the controls that have to agree
 * with the preview (#1260): the position sliders take their limits and their
 * percentages from this, which is `captionLayout` — the same function
 * `drawOverhype` draws the preview and the saved Overhype with — measured in the same
 * face. Until then the sliders worked their limits out from a guess (a line
 * count of split/8, a 64 px font, a 720 px canvas), so they stopped where the
 * text was not.
 *
 * @purpose Computes the caption layout the builder's preview is drawing (font size as drawn, each block's position and the range it can move in), measured on an offscreen canvas in the loaded caption face, for the position sliders.
 * @subsystem overhype-studio
 */
import { useDeferredValue, useMemo } from "react";
import {
  CAPTION_FONT_SIZE_SLIDER_MIN,
  captionFontById,
  captionFontStack,
  captionFontSize,
  captionLayout,
  clearCaptionPlacement,
  madeWithAiGeometry,
  overhypeCaption,
  OVERHYPE_CANVAS_DIMS,
  smallestAutomaticSize,
  type CaptionBlockLayout,
  type CaptionLayout,
  type PictureBox,
} from "@workspace/api-zod";
import { useCaptionFont } from "@/lib/captionFontLoader";
import { captionFontOf } from "./captionFont";
import type { AspectRatio, OverhypeTextOptions } from "./types";

/** The canvas `font` the builder draws its caption in, at a size: one spelling for the preview and for measuring. */
export function builderCaptionFont(textOptions: OverhypeTextOptions): (size: number) => string {
  const font = captionFontById(captionFontOf(textOptions));
  const fontStyle = textOptions.italic ? "italic" : "normal";
  return (size) => `${fontStyle} ${font.weight} ${size}px ${captionFontStack(font)}`;
}

let measuringContext: CanvasRenderingContext2D | null | undefined;
function measuring(): CanvasRenderingContext2D | null {
  if (measuringContext === undefined) {
    measuringContext = typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");
  }
  return measuringContext;
}

interface Args {
  factText: string;
  name: string;
  pronouns: string;
  /** The options the preview draws with: the split halves included. */
  textOptions: OverhypeTextOptions;
  aspectRatio: AspectRatio;
  /** An AI Image background: the caption keeps clear of "Made with AI", as the preview and the save draw it (Issue #1399). */
  madeWithAi?: boolean;
}

/** What both hooks below measure and lay out: the same caption the preview draws (LivePreview). */
function captionInput(ctx: CanvasRenderingContext2D, { factText, name, pronouns, textOptions, aspectRatio, madeWithAi }: Args) {
  const font = builderCaptionFont(textOptions);
  return {
    measure: (text: string, size: number) => { ctx.font = font(size); return ctx.measureText(text).width; },
    input: {
      aspectRatio,
      caption: overhypeCaption(factText, textOptions, name || "___", pronouns || "they/them"),
      style: textOptions,
      ...(madeWithAi ? { reserveBottom: madeWithAiReserve(aspectRatio) } : {}),
    },
  };
}

/** The three settings automatic placement chooses; any one of them set makes the caption the member's own. */
type Placement = Required<Pick<OverhypeTextOptions, "fontSize" | "topY" | "bottomY">>;
const isOwn = (o: OverhypeTextOptions): boolean => o.fontSize !== undefined || o.topY !== undefined || o.bottomY !== undefined;

/** The canvas height kept clear at the bottom for "Made with AI" (its footprint depends on the canvas, not on any text width). */
export function madeWithAiReserve(aspectRatio: AspectRatio): number {
  const dims = OVERHYPE_CANVAS_DIMS[aspectRatio];
  return dims.h - madeWithAiGeometry(dims, () => 0).box.y0;
}

/**
 * Where a caption nobody has placed yet opens on an AI Image whose heads and
 * bubbles are known (docs/plans/PLAN_ONE_BUILDER.md, increment 7): clear of
 * them, worked out again whenever the words, their style or the framing change.
 * `waiting` while it cannot be known, because the caption face or the picture's
 * own size is still to come: nothing is drawn, changed or saved until it is.
 */
export function useClearPlacement({ boxes, picture, framingOffset, ...args }: Args & {
  boxes: PictureBox[] | null;
  /** The loaded picture's own size; null until it has. */
  picture: { w: number; h: number } | null;
  framingOffset: { x: number; y: number };
}): { placement: Placement | null; waiting: boolean } {
  const { factText, name, pronouns, textOptions, aspectRatio, madeWithAi = false } = args;
  const { status } = useCaptionFont(captionFontOf(textOptions));
  const wanted = !!boxes?.length && !isOwn(textOptions);
  // Settled a moment after a drag, not at every step of it.
  const framing = useDeferredValue(framingOffset);
  const [w, h] = [picture?.w, picture?.h];
  return useMemo(() => {
    if (!wanted) return { placement: null, waiting: false };
    const ctx = measuring();
    if (status !== "ready" || !w || !h || !ctx) return { placement: null, waiting: true };
    const { measure, input } = captionInput(ctx, { factText, name, pronouns, textOptions, aspectRatio, madeWithAi });
    return { waiting: false, placement: clearCaptionPlacement(measure, { ...input, boxes: boxes!, picture: { width: w, height: h }, framingOffset: framing }) };
  }, [wanted, boxes, status, w, h, framing, factText, name, pronouns, textOptions, aspectRatio, madeWithAi]);
}

/**
 * The lowest size the control offers on an AI Image: as far down as automatic
 * placement may go for these words, so the size a caption opened at can always
 * be come back to. Worked out from the usual size, never from the one in use.
 */
export function smallestOnPicture(layout: CaptionLayout | null, aspectRatio: AspectRatio): number {
  const usual = captionFontSize({}, aspectRatio);
  return Math.min(CAPTION_FONT_SIZE_SLIDER_MIN, smallestAutomaticSize(Math.min(usual, layout?.largestFit ?? usual)));
}

/**
 * The layout the preview is drawing, or null until the caption face has
 * loaded (the preview draws no caption until then either) or where there is
 * no canvas to measure with.
 */
export function useCaptionLayout({ factText, name, pronouns, textOptions, aspectRatio, madeWithAi = false }: Args): CaptionLayout | null {
  const { status } = useCaptionFont(captionFontOf(textOptions));
  return useMemo(() => {
    if (status !== "ready") return null;
    const ctx = measuring();
    if (!ctx) return null;
    const { measure, input } = captionInput(ctx, { factText, name, pronouns, textOptions, aspectRatio, madeWithAi });
    return captionLayout(measure, input);
  }, [status, factText, name, pronouns, textOptions, aspectRatio, madeWithAi]);
}

/**
 * A position slider's whole-number range and value for a block: every
 * position in the range is drawn exactly there, the ends are where the block
 * meets the picture's edge or the other block, and the value is where the
 * block is drawn now. Null when the block is not drawn.
 */
export function sliderRange(block: CaptionBlockLayout | undefined): { min: number; max: number; value: number } | null {
  if (!block) return null;
  const min = Math.ceil(block.minPct - 1e-9);
  const max = Math.floor(block.maxPct + 1e-9);
  // No whole-number position fits: the block has nowhere to move, and the slider shows where it is.
  if (min > max) {
    const at = Math.round(block.yPct);
    return { min: at, max: at, value: at };
  }
  return { min, max, value: Math.min(max, Math.max(min, Math.round(block.yPct))) };
}
