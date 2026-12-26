/**
 * The one drawing of an Overhype (#870). The builder's preview and the server's
 * save both call `drawOverhype` with the same recipe, in the same logical canvas,
 * so the saved file is the preview: same crop, same caption lines, same
 * colours, same watermark. Until 2026-11-04 the server had its own renderer,
 * written separately, and every place the two disagreed reached the saved
 * file (a different canvas size, so a different crop; a different font size,
 * line height and wrap width; a white name; an orange bar, a darkening wash
 * and ghost "OM" letters the preview never drew).
 *
 * The canvas is typed structurally (`OverhypeCanvasContext`) so the same code runs
 * on a browser `CanvasRenderingContext2D` and on `@napi-rs/canvas`. Each side
 * supplies only what genuinely differs: the photo object and how a caption
 * font string is spelled for it.
 *
 * @purpose The shared Overhype drawing routine and its caption segmentation, called by the builder's live preview and the server's Overhype renderer so a saved Overhype is drawn exactly as its preview was.
 * @subsystem overhype-studio
 */
import { BRAND_ORANGE } from "./brandTokens";
import { DEFAULT_CAPTION_FONT_ID } from "./captionFonts";
import { renderTemplateSegments, resolveIdentityForms } from "./resolvedIdentityForms";

export type OverhypeCanvasAspectRatio = "landscape" | "square" | "portrait";

/**
 * The logical canvas each aspect ratio is laid out in. These are the
 * preview's dimensions, and the units a stored recipe's `framingTransform`
 * and `fontSize` were chosen in, so they cannot change without migrating
 * stored recipes.
 */
export const OVERHYPE_CANVAS_DIMS: Record<OverhypeCanvasAspectRatio, { w: number; h: number }> = {
  landscape: { w: 1280, h: 720 },
  square: { w: 1080, h: 1080 },
  portrait: { w: 720, h: 1280 },
};

/** The colour the person's name is drawn in, everywhere a caption names them. */
export const OVERHYPE_NAME_COLOR = BRAND_ORANGE;

/**
 * The face the watermark is drawn in: the default caption face (David,
 * 2026-11-06), a catalogue face, so the browser and the server draw the same
 * glyphs (a bare `sans-serif` resolves differently in each).
 */
export const WATERMARK_FONT_ID = DEFAULT_CAPTION_FONT_ID;

/** The text of the watermark every Overhype carries. */
export const OVERHYPE_WATERMARK_TEXT = "overhype.me";

/**
 * The disclosure every AI-drawn picture carries (plan PLAN_OVERHYPE_WHO_2.md,
 * Q39, Q40): a sparkle and these words, lower left, never removable.
 */
export const MADE_WITH_AI_TEXT = "Made with AI";

/** One run of caption text; `isName` runs are drawn in `OVERHYPE_NAME_COLOR`. */
export interface CaptionSegment {
  text: string;
  isName: boolean;
}

export type OverhypeCaption =
  | { mode: "split"; top: CaptionSegment[]; bottom: CaptionSegment[] }
  | { mode: "single"; text: CaptionSegment[] };

/** The caption styling a recipe carries (the builder's `OverhypeTextOptions`). */
export interface OverhypeCaptionStyle {
  fontSize?: number;
  textColor?: string;
  /** Older server-side spelling of `textColor`; read only when `textColor` is absent. */
  color?: string;
  outlineColor?: string;
  textEffect?: "shadow" | "outline" | "none";
  allCaps?: boolean;
  topY?: number;
  bottomY?: number;
}

export const DEFAULT_CAPTION_TOP_Y = 17;
export const DEFAULT_CAPTION_BOTTOM_Y = 88;

/** The subset of the 2D canvas API the drawing uses: both browser and `@napi-rs/canvas` satisfy it. */
export interface OverhypeCanvasContext {
  beginPath(): void;
  moveTo(x: number, y: number): void;
  quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void;
  closePath(): void;
  fill(): void;
  stroke(): void;
  fillStyle: unknown;
  strokeStyle: unknown;
  lineWidth: number;
  lineJoin: string;
  font: string;
  textAlign: string;
  textBaseline: string;
  shadowColor: string;
  shadowBlur: number;
  shadowOffsetX: number;
  shadowOffsetY: number;
  fillRect(x: number, y: number, w: number, h: number): void;
  fillText(text: string, x: number, y: number): void;
  strokeText(text: string, x: number, y: number): void;
  measureText(text: string): { width: number };
  save(): void;
  restore(): void;
}

export interface DrawOverhypeInput<Img extends { width: number; height: number }> {
  /** The photo, or null to draw the dark backdrop alone. */
  image: Img | null;
  /** Draws `image` at (x, y) scaled to w×h, in logical units. */
  drawImage: (image: Img, x: number, y: number, w: number, h: number) => void;
  aspectRatio: OverhypeCanvasAspectRatio;
  /** Pan offset in logical canvas units; positive x shifts the photo right, positive y down. */
  framingOffset?: { x: number; y: number } | null;
  caption: OverhypeCaption;
  style: OverhypeCaptionStyle;
  /** The canvas `font` for the caption face at a size. */
  captionFont: (fontSize: number) => string;
  /** The caption face's `unitsPerEm`. Left out only for a stored recipe whose font is not in the catalogue. */
  captionUnitsPerEm?: number;
  /** The canvas `font` for the watermark at a size. */
  watermarkFont: (fontSize: number) => string;
  /**
   * Device pixels per logical unit. Canvas shadows are not transformed by
   * `scale()`, so a renderer drawing at a larger size passes its scale and the
   * shadow grows with everything else.
   */
  deviceScale?: number;
  /**
   * Draw the "overhype.me" watermark (default true). The preview holds it back
   * until its face has loaded; the server leaves it off only for a member with
   * `remove_watermark` who unticked it (Q41).
   */
  watermark?: boolean;
  /**
   * The picture was drawn by AI (an AI Image): draw "Made with AI" lower left,
   * whatever `watermark` says, and keep the caption and the watermark clear of
   * it. Decided by the server from the picture's source, never by a request.
   */
  madeWithAi?: boolean;
}

/** Where a photo of `imageW×imageH` is drawn to cover the canvas, with the pan clamped to the photo's edges. */
export function coverPlacement(
  imageW: number,
  imageH: number,
  canvasW: number,
  canvasH: number,
  framingOffset?: { x: number; y: number } | null,
): { x: number; y: number; w: number; h: number; ratio: number } {
  const ratio = Math.max(canvasW / imageW, canvasH / imageH);
  const w = imageW * ratio;
  const h = imageH * ratio;
  const maxOffsetX = Math.max(0, (w - canvasW) / 2);
  const maxOffsetY = Math.max(0, (h - canvasH) / 2);
  const ox = framingOffset && Number.isFinite(framingOffset.x)
    ? Math.min(maxOffsetX, Math.max(-maxOffsetX, framingOffset.x))
    : 0;
  const oy = framingOffset && Number.isFinite(framingOffset.y)
    ? Math.min(maxOffsetY, Math.max(-maxOffsetY, framingOffset.y))
    : 0;
  return { x: (canvasW - w) / 2 + ox, y: (canvasH - h) / 2 + oy, w, h, ratio };
}

/**
 * The caption font sizes a member can choose, in logical units: the builder's
 * Font size slider runs from the min to the max (David, 2026-11-25), and the
 * save and render endpoints accept every size up to the max (Issue #1387: the
 * slider offered up to 120 while the save refused anything over 100).
 */
export const CAPTION_FONT_SIZE_SLIDER_MIN = 32;
export const CAPTION_FONT_SIZE_MAX = 120;

/** The caption's font size in logical units: the recipe's, or 7% of the canvas height. */
export function captionFontSize(style: OverhypeCaptionStyle, aspectRatio: OverhypeCanvasAspectRatio): number {
  return style.fontSize ?? Math.floor(OVERHYPE_CANVAS_DIMS[aspectRatio].h * 0.07);
}

/**
 * A fact template personalised into caption runs, the name (and its
 * possessive) marked so it can be drawn in its own colour. The words are
 * exactly what `renderTemplateWithIdentityForms` produces for the same
 * identity: the same token resolution, run by run.
 */
export function captionSegments(template: string, name: string, pronouns: string | null | undefined): CaptionSegment[] {
  return renderTemplateSegments(template, resolveIdentityForms(name, pronouns));
}

/**
 * The caption a recipe draws: its split halves when it has both, otherwise
 * the whole fact as one block. `fact` and the halves are templates.
 */
export function overhypeCaption(
  fact: string,
  halves: { topText?: string; bottomText?: string } | null | undefined,
  name: string,
  pronouns: string | null | undefined,
): OverhypeCaption {
  const forms = resolveIdentityForms(name, pronouns);
  if (halves && halves.topText !== undefined && halves.bottomText !== undefined) {
    return { mode: "split", top: renderTemplateSegments(halves.topText, forms), bottom: renderTemplateSegments(halves.bottomText, forms) };
  }
  return { mode: "single", text: renderTemplateSegments(fact, forms) };
}

/** The caption's plain text, for logs and tests. */
export function captionText(segments: CaptionSegment[]): string {
  return segments.map((s) => s.text).join("");
}

/**
 * Where a caption line's alphabetic baseline sits below the line's vertical
 * centre, as a fraction of the font size. Text is placed on the alphabetic
 * baseline because browsers and the server's canvas disagree about where
 * `textBaseline = "middle"` is (measured 2026-11-04: Chromium drew it 7–8 px
 * higher at 50 px than @napi-rs/canvas, while alphabetic text agreed), and font
 * metrics are no help: Chromium rounds them to whole pixels. A fixed fraction
 * is the same arithmetic on both. 0.42 centres Anton's capitals on the line.
 */
export const CAPTION_BASELINE_EM = 0.42;

/** One piece of a word, in one colour. */
export type CaptionPiece = { text: string; isName: boolean };
/** A word: what wrapping and spacing work on. Its pieces join with no space between them. */
export type CaptionWord = { text: string; pieces: CaptionPiece[] };

/**
 * The caption's words, split at whitespace only. A run boundary inside a word
 * (the name followed by a full stop, a comma, a possessive) keeps the pieces
 * together, so "David." is one word with the name piece coloured (#872).
 */
export function captionWords(segments: CaptionSegment[], allCaps: boolean): CaptionWord[] {
  const words: CaptionWord[] = [];
  let current: CaptionWord | null = null;
  for (const seg of segments) {
    const text = allCaps ? seg.text.toUpperCase() : seg.text;
    for (const part of text.split(/(\s+)/)) {
      if (!part) continue;
      if (/^\s+$/.test(part)) {
        current = null;
        continue;
      }
      if (!current) {
        current = { text: "", pieces: [] };
        words.push(current);
      }
      current.text += part;
      const last = current.pieces[current.pieces.length - 1];
      if (last && last.isName === seg.isName) last.text += part;
      else current.pieces.push({ text: part, isName: seg.isName });
    }
  }
  return words;
}

/** One caption block as it is drawn: its lines and where they sit, in logical canvas units. */
export interface CaptionBlockLayout {
  role: "top" | "bottom" | "single";
  lines: CaptionWord[][];
  /** The alphabetic baseline of the first line; each later line is one `lineHeight` lower. */
  firstBaseline: number;
  /** The top and bottom of the block's ink, outline included. */
  inkTop: number;
  inkBottom: number;
  /** The block's vertical midpoint as drawn, as a percentage of the height: what a position slider shows. */
  yPct: number;
  /**
   * The positions (same unit as `yPct`) the block can take with the other
   * block where it is: from touching the top margin, or the block above, to
   * touching the bottom margin, or the block below. A position inside the
   * range is drawn exactly there.
   */
  minPct: number;
  maxPct: number;
  /** The same, were the block alone in the picture: from the top margin to the bottom one. */
  edgeMinPct: number;
  edgeMaxPct: number;
}

/** Where an Overhype's caption is drawn (`captionLayout`). */
export interface CaptionLayout {
  /** The size the caption is drawn at: the recipe's, or `largestFit` when the caption would not fit the picture at it. */
  fontSize: number;
  /**
   * The largest whole size, up to the builder slider's top (or the recipe's
   * size, if larger), at which this caption fits the picture: where the Font
   * size slider ends (#1380). It does not depend on the size asked for.
   */
  largestFit: number;
  lineHeight: number;
  blocks: CaptionBlockLayout[];
}

/**
 * How wide a caption's words are at any size, the same on every machine.
 *
 * Some browsers round each letter's width to whole pixels at the size drawn,
 * so words a fraction of a pixel too wide for a line fitted on it in one
 * place and not in another, and an Overhype could be saved with different
 * line breaks from its preview. At the size a face's letters are drawn on,
 * every width already is a whole number, so words are measured there and
 * scaled. A face that is not in the catalogue is measured at the size drawn.
 */
export function captionWidths(
  ctx: Pick<OverhypeCanvasContext, "font" | "measureText">,
  fontAt: (fontSize: number) => string,
  unitsPerEm: number | undefined,
): (text: string, fontSize: number) => number {
  if (!unitsPerEm) return (text, size) => { ctx.font = fontAt(size); return ctx.measureText(text).width; };
  const units = new Map<string, number>();
  return (text, size) => {
    let wide = units.get(text);
    if (wide === undefined) {
      ctx.font = fontAt(unitsPerEm);
      units.set(text, (wide = Math.round(ctx.measureText(text).width)));
    }
    return (wide * size) / unitsPerEm;
  };
}

/**
 * Where a caption is drawn: the one place its geometry is decided, used by
 * `drawOverhype` (so by the preview and the saved file) and by the builder's
 * position sliders, which take their limits from it. Three rules always hold
 * (#1254, #1260): no line crosses the top edge, none crosses the bottom edge,
 * and the top and bottom blocks never overlap.
 *
 * Each block's midpoint sits at its position (`topY` / `bottomY`, 50% for a
 * single block) whenever the rules allow, exactly as before they existed.
 * Otherwise: a block that would cross an edge slides in to the margin; two
 * blocks that would overlap move apart equally, as far as the edges allow;
 * and a caption too tall for the picture at its font size (both blocks and
 * the gap between them) is drawn at the largest size that fits, both blocks
 * alike (#1380; until then it stepped down 5% at a time, landing up to a step
 * short of it).
 *
 * `measure` gives the width of a string at a font size, in the caption's face.
 */
export function captionLayout(
  measure: (text: string, fontSize: number) => number,
  input: {
    aspectRatio: OverhypeCanvasAspectRatio; caption: OverhypeCaption; style: OverhypeCaptionStyle;
    /** Logical units at the bottom no caption may enter: "Made with AI"'s band on an AI-drawn picture. */
    reserveBottom?: number;
  },
): CaptionLayout {
  const dims = OVERHYPE_CANVAS_DIMS[input.aspectRatio];
  const { caption, style } = input;
  const allCaps = style.allCaps !== false;
  const wanted: { role: CaptionBlockLayout["role"]; words: CaptionWord[]; yPct: number }[] = (
    caption.mode === "split"
      ? [
          { role: "top" as const, words: captionWords(caption.top, allCaps), yPct: style.topY ?? DEFAULT_CAPTION_TOP_Y },
          { role: "bottom" as const, words: captionWords(caption.bottom, allCaps), yPct: style.bottomY ?? DEFAULT_CAPTION_BOTTOM_Y },
        ]
      : [{ role: "single" as const, words: captionWords(caption.text, allCaps), yPct: 50 }]
  ).filter((b) => b.words.length > 0);

  const wrap = (words: CaptionWord[], size: number): CaptionWord[][] => {
    const maxWidth = dims.w * 0.92;
    const lines: CaptionWord[][] = [];
    let current: CaptionWord[] = [];
    for (const word of words) {
      const candidate = [...current, word];
      if (measure(candidate.map((w) => w.text).join(" "), size) > maxWidth && current.length > 0) {
        lines.push(current);
        current = [word];
      } else {
        current = candidate;
      }
    }
    if (current.length > 0) lines.push(current);
    return lines;
  };

  const margin = Math.round(Math.min(dims.w, dims.h) * CAPTION_EDGE_MARGIN);
  const bottomMargin = Math.max(margin, Math.ceil(input.reserveBottom ?? 0));
  const room = dims.h - margin - bottomMargin;
  // The ink a block of n lines spans, top of the first line's capitals to the foot of the last line's descenders.
  const inkHeight = (n: number, s: number) => (n - 1) * s * CAPTION_LINE_EM + s * (GLYPH_ASCENT_EM + GLYPH_DESCENT_EM) + 2 * CAPTION_INK_PAD;
  const gapAt = (s: number) => Math.round(s * CAPTION_BLOCK_GAP_EM);

  const asked = captionFontSize(style, input.aspectRatio);
  const fits = (s: number) => {
    const lines = wanted.map((b) => wrap(b.words, s));
    return lines.reduce((sum, l) => sum + inkHeight(l.length, s), 0) + gapAt(s) * (lines.length - 1) <= room;
  };
  // A smaller size never wraps to more lines, so fitting is monotone in the size: search for the largest that fits.
  let largestFit = Math.max(asked, CAPTION_FONT_SIZE_MAX);
  if (wanted.length > 0 && !fits(largestFit)) {
    let lo = MIN_CAPTION_FONT_SIZE; // the floor, drawn even when it does not fit (unreachable for a caption the save validator accepts)
    let hi = largestFit - 1;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (fits(mid)) lo = mid; else hi = mid - 1;
    }
    largestFit = lo;
  }
  const size = Math.min(asked, largestFit);
  const wrapped = wanted.map((b) => wrap(b.words, size));
  const lineHeight = size * CAPTION_LINE_EM;
  const gap = gapAt(size);

  // Everything below works on block midpoints (y), so a block nothing moves keeps its position exactly.
  const h = wrapped.map((lines) => inkHeight(lines.length, size));
  // From a block's midpoint to the top of its ink: the first line's centre is half a block up and half a
  // font size down, its baseline CAPTION_BASELINE_EM below that, the ink GLYPH_ASCENT_EM above the baseline.
  const k = wrapped.map((lines) => -(lines.length * lineHeight) / 2 + size / 2 + size * (CAPTION_BASELINE_EM - GLYPH_ASCENT_EM) - CAPTION_INK_PAD);
  const y = wanted.map((b) => (b.yPct / 100) * dims.h);
  const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
  const top = margin;
  const bottom = dims.h - bottomMargin;

  if (wanted.length === 1) {
    // Centred when even the smallest size is too tall (unreachable for a caption the save validator accepts).
    if (h[0]! > room) y[0] = (dims.h - h[0]!) / 2 - k[0]!;
    else y[0] = clamp(y[0]!, top - k[0]!, bottom - h[0]! - k[0]!);
  } else if (wanted.length === 2) {
    if (h[0]! + gap + h[1]! > room) {
      // Stacked and centred when even the smallest size is too tall (unreachable, as above).
      const start = (dims.h - (h[0]! + gap + h[1]!)) / 2;
      y[0] = start - k[0]!;
      y[1] = start + h[0]! + gap - k[1]!;
    } else {
      // Each block inside the picture, leaving room for the other...
      y[0] = clamp(y[0]!, top - k[0]!, bottom - h[1]! - gap - h[0]! - k[0]!);
      y[1] = clamp(y[1]!, top + h[0]! + gap - k[1]!, bottom - h[1]! - k[1]!);
      // ...then apart, equally, when they would overlap, and back inside if that pushed one out.
      const overlap = y[0]! + k[0]! + h[0]! + gap - (y[1]! + k[1]!);
      if (overlap > 0) {
        y[0] = y[0]! - overlap / 2;
        y[1] = y[1]! + overlap / 2;
        const over = Math.max(0, top - (y[0]! + k[0]!)) - Math.max(0, y[1]! + k[1]! + h[1]! - bottom);
        y[0] = y[0]! + over;
        y[1] = y[1]! + over;
      }
    }
  }

  const pct = (ink: number, i: number) => ((ink - k[i]!) / dims.h) * 100;
  const blocks = wanted.map((b, i): CaptionBlockLayout => {
    const inkTop = y[i]! + k[i]!;
    const above = i === 1 ? y[0]! + k[0]! + h[0]! + gap : top;
    const below = i === 0 && wanted.length === 2 ? y[1]! + k[1]! - gap : bottom;
    return {
      role: b.role,
      lines: wrapped[i]!,
      firstBaseline: y[i]! - (wrapped[i]!.length * lineHeight) / 2 + size / 2 + size * CAPTION_BASELINE_EM,
      inkTop,
      inkBottom: inkTop + h[i]!,
      yPct: (y[i]! / dims.h) * 100,
      minPct: pct(above, i),
      maxPct: pct(below - h[i]!, i),
      edgeMinPct: pct(top, i),
      edgeMaxPct: pct(bottom - h[i]!, i),
    };
  });
  return { fontSize: size, largestFit, lineHeight, blocks };
}

/** Where a caption line's ink is, outline included, centred on `cx`. */
const lineInk = (cx: number, baseline: number, lineWidth: number, fontSize: number): Box => ({
  x0: cx - lineWidth / 2 - CAPTION_INK_PAD, x1: cx + lineWidth / 2 + CAPTION_INK_PAD,
  y0: baseline - fontSize * GLYPH_ASCENT_EM - CAPTION_INK_PAD, y1: baseline + fontSize * GLYPH_DESCENT_EM + CAPTION_INK_PAD,
});

/** A head or a speech or thought bubble in a finished AI Image, as fractions of the picture from its top left corner. */
export interface PictureBox { kind: "star" | "head" | "bubble"; x: number; y: number; w: number; h: number }

/** The smallest an automatic placement draws a caption, as a share of its usual size (David, 2026-12-25). */
const AUTO_CAPTION_MIN_SHARE = 0.6;
/** Kept clear round each box, as a share of the picture: how far out the look's own boxes were found to be. */
const AUTO_CAPTION_BOX_MARGIN = 0.02;
/** A head smaller than this share of the picture, as in a distant crowd, is no reason to move a caption. */
const AUTO_CAPTION_SMALL_HEAD = 0.006;

/** The smallest size automatic placement may draw a caption whose usual size is this. */
export const smallestAutomaticSize = (usual: number): number => Math.max(MIN_CAPTION_FONT_SIZE, Math.ceil(usual * AUTO_CAPTION_MIN_SHARE));

/** What a placement covers: the shares of the star's head, of the bubbles and of the other heads under the ink, worst first. */
type Covered = readonly [star: number, bubbles: number, heads: number];
/** Below zero when `a` covers less than `b`, the star's head counting before a bubble and a bubble before another head. */
const coversLess = (a: Covered, b: Covered): number => {
  for (let i = 0; i < 3; i += 1) if (Math.abs(a[i]! - b[i]!) > 1e-6) return a[i]! - b[i]!;
  return 0;
};

/**
 * Where a caption opens on an AI Image whose heads and bubbles are known: the
 * settings that cover least of them, at the largest size that manages it,
 * nearest today's places (docs/plans/PLAN_ONE_BUILDER.md, increment 7). It
 * tries whole-number positions at each size from the usual one down to
 * `smallestAutomaticSize`, beside today's own placement, all under
 * `captionLayout`'s rules. What it answers are ordinary caption settings, so
 * the preview, the controls and the saved file draw it as any other choice.
 *
 * Null leaves the caption where it is drawn today: nothing to avoid, or
 * nothing to place.
 */
export function clearCaptionPlacement(
  measure: (text: string, fontSize: number) => number,
  input: Parameters<typeof captionLayout>[1] & {
    boxes: PictureBox[];
    /** The picture's own size, whatever its scale. */
    picture: { width: number; height: number };
    framingOffset?: { x: number; y: number } | null;
  },
): { fontSize: number; topY: number; bottomY: number } | null {
  const dims = OVERHYPE_CANVAS_DIMS[input.aspectRatio];
  const at = coverPlacement(input.picture.width, input.picture.height, dims.w, dims.h, input.framingOffset);
  const m = AUTO_CAPTION_BOX_MARGIN;
  const star = input.boxes.find((b) => b.kind === "star")
    // With no star marked, the largest head is taken as the star's.
    ?? input.boxes.filter((b) => b.kind === "head").sort((a, b) => b.w * b.h - a.w * a.h)[0];
  const avoid = input.boxes
    .filter((b) => b === star || b.kind === "bubble" || b.w * b.h >= AUTO_CAPTION_SMALL_HEAD)
    .map((b) => {
      const box: Box = {
        x0: Math.max(0, at.x + (b.x - m) * at.w), x1: Math.min(dims.w, at.x + (b.x + b.w + m) * at.w),
        y0: Math.max(0, at.y + (b.y - m) * at.h), y1: Math.min(dims.h, at.y + (b.y + b.h + m) * at.h),
      };
      return { ...box, rank: b === star ? 0 : b.kind === "bubble" ? 1 : 2, area: (box.x1 - box.x0) * (box.y1 - box.y0) };
    })
    .filter((b) => b.x1 > b.x0 && b.y1 > b.y0);
  if (avoid.length === 0) return null;

  const widths = new Map<string, number>();
  const width = (text: string, size: number) => {
    const key = `${size} ${text}`;
    let w = widths.get(key);
    if (w === undefined) widths.set(key, (w = measure(text, size)));
    return w;
  };
  const layoutAt = (style: OverhypeCaptionStyle) => captionLayout(width, { ...input, style });
  const { fontSize: _size, topY: _top, bottomY: _bottom, ...style } = input.style;
  const today = layoutAt(style);
  if (today.blocks.length === 0 || input.caption.mode === "single") return null;

  /** A block at one height: what it covers there, and how far that is from today's place. */
  type Spot = { y: number; inkTop: number; inkBottom: number; covered: Covered; away: number };
  type Placed = { ys: number[]; covered: Covered; away: number };
  const spotsOf = (block: CaptionBlockLayout, layout: CaptionLayout, ys: number[], home: number): Spot[] => {
    const lines = block.lines.map((line, i) =>
      lineInk(dims.w / 2, block.firstBaseline + i * layout.lineHeight, width(line.map((w) => w.text).join(" "), layout.fontSize), layout.fontSize));
    return ys.map((y) => {
      const by = ((y - block.yPct) / 100) * dims.h;
      // Lines never overlap, so the shares simply add.
      const covered: [number, number, number] = [0, 0, 0];
      for (const line of lines) for (const b of avoid) {
        const across = Math.min(b.x1, line.x1) - Math.max(b.x0, line.x0);
        const down = Math.min(b.y1, line.y1 + by) - Math.max(b.y0, line.y0 + by);
        if (across > 0 && down > 0) covered[b.rank]! += (across * down) / b.area;
      }
      return { y, inkTop: block.inkTop + by, inkBottom: block.inkBottom + by, covered, away: Math.abs(y - home) };
    });
  };
  const pair = (a: Spot, b: Spot): Placed => ({
    ys: [a.y, b.y], covered: [a.covered[0] + b.covered[0], a.covered[1] + b.covered[1], a.covered[2] + b.covered[2]], away: a.away + b.away,
  });
  const alone = (s: Spot): Placed => ({ ys: [s.y], covered: s.covered, away: s.away });
  const better = (a: Pick<Placed, "covered" | "away">, b: Pick<Placed, "covered" | "away">): boolean => {
    const less = coversLess(a.covered, b.covered);
    return less !== 0 ? less < 0 : a.away < b.away - 1e-6;
  };

  const now = today.blocks.map((b) => spotsOf(b, today, [b.yPct], b.yPct)[0]!);
  let best = now.length === 2 ? pair(now[0]!, now[1]!) : alone(now[0]!);
  let bestSize = today.fontSize;
  const clear = (p: Placed) => p.covered.every((c) => c <= 1e-6);
  for (let size = today.fontSize; size >= smallestAutomaticSize(today.fontSize) && !clear(best); size -= 1) {
    const layout = layoutAt({ ...style, fontSize: size });
    if (layout.fontSize !== size) continue;
    const gap = Math.round(size * CAPTION_BLOCK_GAP_EM);
    const [first, second] = layout.blocks.map((block, i) => {
      const ys: number[] = [];
      for (let y = Math.ceil(block.edgeMinPct - 1e-9); y <= Math.floor(block.edgeMaxPct + 1e-9); y += 1) ys.push(y);
      return spotsOf(block, layout, ys, today.blocks[i]!.yPct);
    });
    // A larger size wins a tie, so a smaller one has to cover less.
    const consider = (p: Placed) => {
      if (bestSize === size ? better(p, best) : coversLess(p.covered, best.covered) < 0) { best = p; bestSize = size; }
    };
    if (!second) { first!.forEach((s) => consider(alone(s))); continue; }
    // Going down the picture, the best place above for the first block only improves.
    let above: Spot | null = null;
    let next = 0;
    for (const b of second) {
      for (; next < first!.length && first![next]!.inkBottom + gap <= b.inkTop + 1e-6; next += 1) if (!above || better(first![next]!, above)) above = first![next]!;
      if (above) consider(pair(above, b));
    }
  }
  const [first, last] = [best.ys[0]!, best.ys.at(-1)!];
  const onlyBottom = today.blocks.length === 1 && today.blocks[0]!.role === "bottom";
  return { fontSize: bestSize, topY: onlyBottom ? DEFAULT_CAPTION_TOP_Y : first, bottomY: today.blocks.length === 1 && !onlyBottom ? DEFAULT_CAPTION_BOTTOM_Y : last };
}

/** Draws an Overhype into `ctx`, in the logical canvas of `input.aspectRatio`. */
export function drawOverhype<Img extends { width: number; height: number }>(
  ctx: OverhypeCanvasContext,
  input: DrawOverhypeInput<Img>,
): void {
  const dims = OVERHYPE_CANVAS_DIMS[input.aspectRatio];
  const deviceScale = input.deviceScale ?? 1;

  ctx.fillStyle = "#111";
  ctx.fillRect(0, 0, dims.w, dims.h);

  if (input.image) {
    const p = coverPlacement(input.image.width, input.image.height, dims.w, dims.h, input.framingOffset);
    input.drawImage(input.image, p.x, p.y, p.w, p.h);
  }

  const style = input.style;
  const textColor = style.textColor ?? style.color ?? "#ffffff";
  const effect = style.textEffect ?? "outline";

  ctx.save();
  const measure = captionWidths(ctx, input.captionFont, input.captionUnitsPerEm);
  const aiMark = input.madeWithAi ? madeWithAiGeometry(dims, (size) => {
    ctx.font = input.watermarkFont(size);
    return ctx.measureText(MADE_WITH_AI_TEXT).width;
  }) : null;
  const layout = captionLayout(measure, {
    aspectRatio: input.aspectRatio, caption: input.caption, style,
    ...(aiMark ? { reserveBottom: dims.h - aiMark.box.y0 } : {}),
  });
  const fontSize = layout.fontSize;
  ctx.font = input.captionFont(fontSize);
  ctx.strokeStyle = style.outlineColor ?? "#000000";
  ctx.lineWidth = 2 * CAPTION_INK_PAD;
  // Round joins: the default mitre join shoots spikes past the outline at the
  // sharp corners of condensed faces (seen under Anton's V, 2026-11-06).
  ctx.lineJoin = "round";

  if (effect === "shadow") {
    ctx.shadowColor = "rgba(0,0,0,0.85)";
    ctx.shadowBlur = Math.max(8, Math.round(fontSize * 0.18)) * deviceScale;
    ctx.shadowOffsetX = Math.max(3, Math.round(fontSize * 0.06)) * deviceScale;
    ctx.shadowOffsetY = Math.max(3, Math.round(fontSize * 0.06)) * deviceScale;
  } else {
    ctx.shadowColor = "transparent";
    ctx.shadowBlur = 0;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
  }

  // Where the caption's ink sits, line by line, so the watermark can keep clear of it.
  const captionBoxes: Box[] = [];
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  // Each block is centred horizontally; `captionLayout` decides where it sits vertically.
  for (const block of layout.blocks) {
    block.lines.forEach((line, li) => {
      const y = block.firstBaseline + li * layout.lineHeight;
      const lineWidth = ctx.measureText(line.map((w) => w.text).join(" ")).width;
      let x = (dims.w - lineWidth) / 2;
      captionBoxes.push(lineInk(dims.w / 2, y, lineWidth, fontSize));
      line.forEach((word, wi) => {
        word.pieces.forEach((piece, pi) => {
          const lastOfWord = pi === word.pieces.length - 1;
          const text = lastOfWord && wi < line.length - 1 ? piece.text + " " : piece.text;
          ctx.fillStyle = piece.isName ? OVERHYPE_NAME_COLOR : textColor;
          if (effect === "outline") ctx.strokeText(text, x, y);
          ctx.fillText(text, x, y);
          x += ctx.measureText(text).width;
        });
      });
    });
  }
  ctx.restore();

  if (aiMark) {
    drawMadeWithAi(ctx, aiMark, input.watermarkFont);
    captionBoxes.push(aiMark.box);
  }
  if (input.watermark === false) return;
  drawBrandWatermark(ctx, dims, input.watermarkFont, captionBoxes);
}

/**
 * The watermark: small, in the default caption face, bottom right unless
 * something it must avoid covers that spot, in which case it moves to the
 * nearest clear one (watermarkPlacement). Its job is to tell anyone who sees
 * the picture posted elsewhere where it came from, so it is drawn to be read:
 * light fill, a thin dark outline.
 */
export function drawBrandWatermark(
  ctx: OverhypeCanvasContext,
  dims: { w: number; h: number },
  watermarkFont: (fontSize: number) => string,
  avoid: Box[],
): void {
  const unit = Math.min(dims.w, dims.h) / 450;
  const size = Math.round(13 * unit);
  ctx.save();
  ctx.shadowColor = "transparent";
  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
  ctx.font = watermarkFont(size);
  const spot = watermarkPlacement({
    canvas: dims,
    textWidth: ctx.measureText(OVERHYPE_WATERMARK_TEXT).width,
    fontSize: size,
    margin: Math.round(14 * unit),
    avoid,
  });
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.lineJoin = "round";
  ctx.lineWidth = Math.max(2, Math.round(size / 8));
  ctx.strokeStyle = "rgba(0,0,0,0.55)";
  ctx.fillStyle = "rgba(255,255,255,0.85)";
  ctx.strokeText(OVERHYPE_WATERMARK_TEXT, spot.x, spot.baseline);
  ctx.fillText(OVERHYPE_WATERMARK_TEXT, spot.x, spot.baseline);
  ctx.restore();
}

/**
 * An AI picture's own marks, drawn over it at its own size with no caption
 * (plan PLAN_OVERHYPE_WHO_2.md): "Made with AI" lower left, always, and
 * "overhype.me" unless `watermark` is false. The AI Image's marked copy is
 * this over the untouched engine picture.
 */
export function drawPictureMarks(
  ctx: OverhypeCanvasContext,
  dims: { w: number; h: number },
  opts: { watermark: boolean; watermarkFont: (fontSize: number) => string },
): void {
  const g = madeWithAiGeometry(dims, (size) => {
    ctx.font = opts.watermarkFont(size);
    return ctx.measureText(MADE_WITH_AI_TEXT).width;
  });
  drawMadeWithAi(ctx, g, opts.watermarkFont);
  if (opts.watermark) drawBrandWatermark(ctx, dims, opts.watermarkFont, [g.box]);
}

/** A rectangle in logical canvas units. */
export type Box = { x0: number; y0: number; x1: number; y1: number };

/** The clear band a caption keeps from the top and bottom edges, as a fraction of the canvas's shorter side. */
const CAPTION_EDGE_MARGIN = 0.03;
/** The clear band between the top and bottom blocks, as a fraction of the font size. */
const CAPTION_BLOCK_GAP_EM = 0.25;
/** From one line's baseline to the next, as a fraction of the font size. */
const CAPTION_LINE_EM = 1.1;
/** How far the outline reaches past a glyph: half the outline's width. */
const CAPTION_INK_PAD = 3;
/**
 * The smallest a caption is drawn when shrinking it to fit the picture: the
 * save validator's own font-size minimum. Two 500-character halves, the
 * longest the validator accepts, fit every ratio well above it.
 */
const MIN_CAPTION_FONT_SIZE = 14;

/** How far a line of text reaches above and below its alphabetic baseline, as fractions of the font size (fixed, so both canvases agree). */
const GLYPH_ASCENT_EM = 0.85;
const GLYPH_DESCENT_EM = 0.25;

const overlaps = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

/**
 * Where the watermark goes: the bottom-right corner when the caption leaves it
 * clear, otherwise the clear spot nearest it — up the right edge and the left
 * edge, one watermark height at a time, right before left at each height.
 * When nothing on either edge is clear, the bottom-right corner.
 */
export function watermarkPlacement(args: {
  canvas: { w: number; h: number };
  textWidth: number;
  fontSize: number;
  margin: number;
  avoid: Box[];
}): { x: number; baseline: number; box: Box } {
  const { canvas, textWidth, fontSize, margin, avoid } = args;
  const gap = Math.round(fontSize / 3);
  const boxAt = (x: number, baseline: number): Box => ({
    x0: x - gap, x1: x + textWidth + gap,
    y0: baseline - fontSize * GLYPH_ASCENT_EM - gap, y1: baseline + fontSize * GLYPH_DESCENT_EM + gap,
  });
  const rightX = canvas.w - margin - textWidth;
  const leftX = margin;
  const bottom = canvas.h - margin;
  const step = Math.ceil(fontSize * (GLYPH_ASCENT_EM + GLYPH_DESCENT_EM)) + gap;
  const top = margin + fontSize * GLYPH_ASCENT_EM;
  for (let baseline = bottom; baseline >= top; baseline -= step) {
    for (const x of [rightX, leftX]) {
      const box = boxAt(x, baseline);
      if (!avoid.some((b) => overlaps(b, box))) return { x, baseline, box };
    }
  }
  return { x: rightX, baseline: bottom, box: boxAt(rightX, bottom) };
}

/** Where "Made with AI" sits on a canvas: lower left, at about three quarters of the watermark's size. */
export interface MadeWithAiGeometry {
  fontSize: number;
  /** The sparkle's centre and radius. */
  sparkle: { cx: number; cy: number; r: number };
  textX: number;
  baseline: number;
  /** Its footprint, with a gap all round: nothing else is drawn inside it. */
  box: Box;
}

export function madeWithAiGeometry(
  canvas: { w: number; h: number },
  measureAt: (fontSize: number) => number,
): MadeWithAiGeometry {
  const unit = Math.min(canvas.w, canvas.h) / 450;
  const fontSize = Math.max(10, Math.round(10 * unit));
  const margin = Math.round(14 * unit);
  const r = fontSize * 0.42;
  const baseline = canvas.h - margin;
  const cy = baseline - fontSize * 0.33;
  const cx = margin + r;
  const textX = margin + 2 * r + Math.round(fontSize * 0.3);
  const textWidth = measureAt(fontSize);
  const gap = Math.round(fontSize / 3);
  return {
    fontSize, sparkle: { cx, cy, r }, textX, baseline,
    box: {
      x0: margin - gap, x1: textX + textWidth + gap,
      y0: Math.min(cy - r, baseline - fontSize * GLYPH_ASCENT_EM) - gap, y1: baseline + fontSize * GLYPH_DESCENT_EM + gap,
    },
  };
}

/** Draws "Made with AI" where `madeWithAiGeometry` put it: the watermark's light fill and thin dark outline. */
export function drawMadeWithAi(
  ctx: OverhypeCanvasContext,
  g: MadeWithAiGeometry,
  font: (fontSize: number) => string,
): void {
  ctx.save();
  ctx.shadowColor = "transparent";
  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;
  ctx.lineJoin = "round";
  ctx.lineWidth = Math.max(2, Math.round(g.fontSize / 8));
  ctx.strokeStyle = "rgba(0,0,0,0.55)";
  ctx.fillStyle = "rgba(255,255,255,0.85)";
  const { cx, cy, r } = g.sparkle;
  ctx.beginPath();
  ctx.moveTo(cx, cy - r);
  ctx.quadraticCurveTo(cx, cy, cx + r, cy);
  ctx.quadraticCurveTo(cx, cy, cx, cy + r);
  ctx.quadraticCurveTo(cx, cy, cx - r, cy);
  ctx.quadraticCurveTo(cx, cy, cx, cy - r);
  ctx.closePath();
  ctx.stroke();
  ctx.fill();
  ctx.font = font(g.fontSize);
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.strokeText(MADE_WITH_AI_TEXT, g.textX, g.baseline);
  ctx.fillText(MADE_WITH_AI_TEXT, g.textX, g.baseline);
  ctx.restore();
}
