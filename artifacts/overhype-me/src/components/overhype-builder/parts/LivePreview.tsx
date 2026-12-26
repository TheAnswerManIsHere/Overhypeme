import { useEffect, useRef, useState } from "react";
import {
  OVERHYPE_CANVAS_DIMS,
  WATERMARK_FONT_ID,
  captionFontById,
  captionFontStack,
  drawOverhype,
  overhypeCaption,
} from "@workspace/api-zod";
import { useCaptionFont } from "@/lib/captionFontLoader";
import { captionFontOf } from "../captionFont";
import { builderCaptionFont } from "../captionLayout";
import type { AspectRatio, OverhypeTextOptions } from "../types";

const watermarkFont = captionFontById(WATERMARK_FONT_ID);

interface Props {
  factText: string;
  name: string;
  pronouns: string;
  /** URL to the background image (`/api/storage/objects/...`). */
  backgroundUrl: string | null;
  textOptions: OverhypeTextOptions;
  aspectRatio: AspectRatio;
  /** Pan offset in canvas pixels. Positive x shifts image right, positive y down. */
  framingOffset?: { x: number; y: number };
  /** Optional ref to the canvas element — used by the wizard's drag-to-reposition gesture. */
  canvasRef?: React.RefObject<HTMLCanvasElement | null>;
  /**
   * Optional CSS styles applied directly to the `<canvas>` element.
   * Use to constrain the display size without clipping the canvas:
   * e.g. `{ maxWidth: "100%", maxHeight: "300px", width: "auto", height: "auto" }`
   * The inline style overrides Tailwind's `w-full` so portrait canvases scale down
   * proportionally rather than being cropped by an `overflow-hidden` wrapper.
   */
  canvasStyle?: React.CSSProperties;
  /** Draw "overhype.me" (Q41): false only when a member allowed to remove it unticked it. Default true. */
  includeWatermark?: boolean;
  /**
   * The background is an AI Image (Issue #1399): it is drawn here from its
   * unmarked picture like a photo, and "Made with AI" is drawn over it on this
   * canvas where the save will burn it in, the caption kept clear of it. The
   * marks reach a file only when Make my Overhype saves it.
   */
  madeWithAi?: boolean;
  /** The picture it has loaded and is drawing, or null: how far that one overhangs the canvas is what dragging can move. */
  onPicture?: (size: { w: number; h: number } | null) => void;
  /** Whether that picture could not be loaded. */
  onPictureFailed?: (failed: boolean) => void;
  /** Raised to ask for a picture that could not be loaded again. */
  pictureTry?: number;
  /** Where the words go is still being worked out: they are not drawn until it is. */
  captionWaiting?: boolean;
}

/**
 * Client-side canvas preview, drawn by `drawOverhype` from `@workspace/api-zod`:
 * the same routine, in the same logical canvas, that draws the saved file on
 * the server (#870), so what this shows is what is saved — the crop, the
 * caption's lines and colours (the name in its own colour), and the
 * watermark.
 *
 * Performance:
 *   - The background image is loaded once per URL and cached in state so
 *     drag/slider updates don't trigger a new `Image()` per render.
 *   - Canvas redraws are coalesced through `requestAnimationFrame` so rapid
 *     prop changes (drag-to-reposition, slider scrubbing) paint at most one
 *     frame per tick.
 */
export function LivePreview({
  factText,
  name,
  pronouns,
  backgroundUrl,
  textOptions,
  aspectRatio,
  framingOffset,
  canvasRef: externalCanvasRef,
  canvasStyle,
  includeWatermark = true,
  madeWithAi = false,
  onPicture,
  onPictureFailed,
  pictureTry = 0,
  captionWaiting = false,
}: Props) {
  const internalCanvasRef = useRef<HTMLCanvasElement>(null);
  const canvasRef = externalCanvasRef ?? internalCanvasRef;
  const dims = OVERHYPE_CANVAS_DIMS[aspectRatio];
  // The caption is drawn only once its face has loaded, in that face at its
  // fixed weight, so the preview never shows a fallback font the saved Overhype
  // would not have (names-and-fonts plan).
  const fontId = captionFontOf(textOptions);
  const captionFont = captionFontById(fontId);
  const { status: fontStatus } = useCaptionFont(fontId);
  const { status: watermarkStatus } = useCaptionFont(WATERMARK_FONT_ID);

  // Cached by URL so redraws do not reload it.
  const { image: bgImage, failed } = useLoadedImage(backgroundUrl, pictureTry);
  useEffect(() => { onPictureFailed?.(failed); }, [failed, onPictureFailed]);
  useEffect(() => { onPicture?.(bgImage ? { w: bgImage.width, h: bgImage.height } : null); }, [bgImage, onPicture]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const rafId = requestAnimationFrame(() => {
      canvas.width = dims.w;
      canvas.height = dims.h;
      // The caption is drawn only once its face has loaded, and the watermark
      // only once its own has, each independently, so the preview never shows a
      // fallback face the saved Overhype would not have, and a slow or failed
      // watermark face never hides the caption (#872).
      const watermarkReady = watermarkStatus === "ready";
      // On an AI Image the caption also waits while the marks' face is still
      // loading, then the caption and "Made with AI" arrive together: the
      // caption never jumps to clear the mark, and the mark is never drawn in a
      // fallback face. A failed face still shows the caption (#872).
      const markFaceSettled = watermarkStatus !== "loading";
      const captionReady = !captionWaiting && fontStatus === "ready" && (!madeWithAi || markFaceSettled);
      drawOverhype(ctx, {
        image: bgImage,
        drawImage: (image, x, y, w, h) => ctx.drawImage(image, x, y, w, h),
        aspectRatio,
        framingOffset: framingOffset ? { x: framingOffset.x, y: framingOffset.y } : null,
        caption: captionReady
          ? overhypeCaption(factText, textOptions, name || "___", pronouns || "they/them")
          : { mode: "single", text: [] },
        style: textOptions,
        captionFont: builderCaptionFont(textOptions),
        captionUnitsPerEm: captionFont.unitsPerEm,
        watermarkFont: (size) => `${watermarkFont.weight} ${size}px ${captionFontStack(watermarkFont)}`,
        watermark: watermarkReady && includeWatermark,
        madeWithAi: madeWithAi && markFaceSettled,
      });
    });
    return () => cancelAnimationFrame(rafId);
  }, [
    canvasRef,
    bgImage,
    factText,
    name,
    pronouns,
    textOptions,
    captionFont,
    fontStatus,
    watermarkStatus,
    aspectRatio,
    dims.w,
    dims.h,
    framingOffset?.x,
    framingOffset?.y,
    includeWatermark,
    madeWithAi,
    captionWaiting,
  ]);

  return (
    <div className="relative flex justify-center overflow-hidden rounded-md border border-border bg-black">
      <canvas
        ref={canvasRef}
        className="block h-auto w-full"
        style={canvasStyle}
        aria-label="Overhype preview"
        data-caption-font={captionFont.family}
        data-caption-font-status={fontStatus}
        data-made-with-ai={madeWithAi ? "true" : "false"}
      />
    </div>
  );
}

/** An image loaded once per URL, so redraws never recreate it (which would re-fire `onload` and flicker). */
function useLoadedImage(url: string | null, attempt: number): { image: HTMLImageElement | null; failed: boolean } {
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
    if (!url) { setImage(null); return; }
    let cancelled = false;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => { if (!cancelled) setImage(img); };
    img.onerror = () => { if (!cancelled) { setImage(null); setFailed(true); } };
    img.src = url;
    return () => { cancelled = true; };
  }, [url, attempt]);
  return { image, failed };
}
