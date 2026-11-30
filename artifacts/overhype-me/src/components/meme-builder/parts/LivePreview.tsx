import { useEffect, useRef, useState } from "react";
import {
  MEME_CANVAS_DIMS,
  WATERMARK_FONT_ID,
  captionFontById,
  captionFontStack,
  drawMeme,
  memeCaption,
} from "@workspace/api-zod";
import { useCaptionFont } from "@/lib/captionFontLoader";
import { captionFontOf } from "../captionFont";
import { builderCaptionFont } from "../captionLayout";
import type { AspectRatio, MemeTextOptions } from "../types";
import type { ServerPreview } from "../hooks/useServerPreview";

const watermarkFont = captionFontById(WATERMARK_FONT_ID);

interface Props {
  factText: string;
  name: string;
  pronouns: string;
  /** URL to the background image (`/api/storage/objects/...`). */
  backgroundUrl: string | null;
  textOptions: MemeTextOptions;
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
   * A meme on an Overhype is drawn by the server (plan PLAN_OVERHYPE_WHO_2.md):
   * the canvas shows that picture, and says when it is still being drawn, is
   * waiting, or could not be drawn. The clean Overhype never reaches here.
   */
  serverPreview?: ServerPreview | null;
}

const SERVER_PREVIEW_WORDS: Record<string, string | null> = {
  idle: null,
  current: null,
  drawing: "Drawing preview…",
  waiting: "Preview paused for a moment — it will update.",
  failed: "Couldn't update the preview — retrying.",
};

/**
 * Client-side canvas preview, drawn by `drawMeme` from `@workspace/api-zod`:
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
  serverPreview = null,
}: Props) {
  const internalCanvasRef = useRef<HTMLCanvasElement>(null);
  const canvasRef = externalCanvasRef ?? internalCanvasRef;
  const dims = MEME_CANVAS_DIMS[aspectRatio];
  // The caption is drawn only once its face has loaded, in that face at its
  // fixed weight, so the preview never shows a fallback font the saved meme
  // would not have (names-and-fonts plan).
  const fontId = captionFontOf(textOptions);
  const captionFont = captionFontById(fontId);
  const { status: fontStatus } = useCaptionFont(fontId);
  const { status: watermarkStatus } = useCaptionFont(WATERMARK_FONT_ID);

  // Cache the background image by URL so we don't recreate an `Image` on
  // every redraw (which would also re-fire `onload` and flicker).
  const [bgImage, setBgImage] = useState<HTMLImageElement | null>(null);
  const serverUrl = serverPreview?.url ?? null;
  const [serverImage, setServerImage] = useState<HTMLImageElement | null>(null);
  useEffect(() => {
    if (!serverUrl) { setServerImage(null); return; }
    let cancelled = false;
    const img = new Image();
    img.onload = () => { if (!cancelled) setServerImage(img); };
    img.src = serverUrl;
    return () => { cancelled = true; };
  }, [serverUrl]);

  useEffect(() => {
    if (serverPreview) { setBgImage(null); return; }
    if (!backgroundUrl) {
      setBgImage(null);
      return;
    }
    let cancelled = false;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      if (!cancelled) setBgImage(img);
    };
    img.onerror = () => {
      if (!cancelled) setBgImage(null);
    };
    img.src = backgroundUrl;
    return () => {
      cancelled = true;
    };
  }, [backgroundUrl, serverPreview]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const rafId = requestAnimationFrame(() => {
      canvas.width = dims.w;
      canvas.height = dims.h;
      if (serverPreview) {
        // The server's picture, as it will be saved: nothing is drawn here.
        ctx.fillStyle = "#111";
        ctx.fillRect(0, 0, dims.w, dims.h);
        if (serverImage) ctx.drawImage(serverImage, 0, 0, dims.w, dims.h);
        return;
      }
      // The caption is drawn only once its face has loaded, and the watermark
      // only once its own has, each independently, so the preview never shows a
      // fallback face the saved meme would not have, and a slow or failed
      // watermark face never hides the caption (#872).
      const captionReady = fontStatus === "ready";
      const watermarkReady = watermarkStatus === "ready";
      drawMeme(ctx, {
        image: bgImage,
        drawImage: (image, x, y, w, h) => ctx.drawImage(image, x, y, w, h),
        aspectRatio,
        framingOffset: framingOffset ? { x: framingOffset.x, y: framingOffset.y } : null,
        caption: captionReady
          ? memeCaption(factText, textOptions, name || "___", pronouns || "they/them")
          : { mode: "single", text: [] },
        style: textOptions,
        captionFont: builderCaptionFont(textOptions),
        watermarkFont: (size) => `${watermarkFont.weight} ${size}px ${captionFontStack(watermarkFont)}`,
        watermark: watermarkReady && includeWatermark,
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
    serverPreview,
    serverImage,
  ]);
  const serverWords = serverPreview ? SERVER_PREVIEW_WORDS[serverPreview.status] : null;

  return (
    <div className="relative flex justify-center overflow-hidden rounded-md border border-border bg-black">
      <canvas
        ref={canvasRef}
        className="block h-auto w-full"
        style={canvasStyle}
        aria-label="Meme preview"
        data-caption-font={captionFont.family}
        data-caption-font-status={fontStatus}
        data-preview-source={serverPreview ? "server" : "local"}
        data-preview-status={serverPreview?.status ?? "local"}
      />
      {serverWords && (
        <p role="status" aria-live="polite" className="absolute inset-x-0 bottom-0 bg-black/70 px-2 py-1 text-center text-xs text-white" data-testid="server-preview-status">
          {serverWords}
        </p>
      )}
    </div>
  );
}
