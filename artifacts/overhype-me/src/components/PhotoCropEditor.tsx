/**
 * @purpose The profile-photo zoom-and-crop editor shared by onboarding's photo step and Profile's "Change photo": shows the picked photo in a square stage under a round frame, lets the member drag (mouse, one finger, arrow keys) and zoom (pinch, wheel, slider, +/-) it, and on "Use this photo" hands the parent exactly the framed square as a JPEG of at most 1024 px; the preview and the saved file are drawn from the same still snapshot by the same crop calculation; while the site is paused the confirm is grayed out, and a pause that began while framing refuses it; once the parent says the photo was refused, the main button becomes "Upload a different photo" and hands back to the parent's upload step (#1836); uploading stays the parent's. A HEIC the browser cannot open is made ready first, in the editor's place (HeicPreparing; Issue #2189).
 * @subsystem studio
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Minus, Plus, RotateCw } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Slider } from "@/components/ui/slider";
import { HeicPreparing } from "@/components/HeicPreparing";
import { StaysInView, type Foot } from "@/components/layout/StaysInView";
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";
import { browserShows, imageTypeOf } from "@/lib/image-types";
import { carryConfirmation } from "@/lib/prepareHeic";
import { isReadOnlyNow, noteReadOnlyRefusal } from "@/lib/readOnlyNotice";
import {
  MAX_ZOOM,
  MIN_ZOOM,
  clampView,
  decodeForCrop,
  maxZoomFor,
  type CropSource,
  defaultView,
  drawSquare,
  exportSquareJpeg,
  panView,
  sourceSquare,
  zoomView,
  type CropView,
} from "@/lib/photo-crop";

/** The stage's size on screen, in CSS pixels, where there is height for it. */
const STAGE_PX = 256;
const KEY_PAN_PX = 8;
/** One press of +/− (key or button). */
const ZOOM_STEP = 0.25;

export interface PhotoCropEditorProps {
  /** The photo the member picked; a new file restarts the editor. */
  file: File;
  /**
   * Called with the framed square as a JPEG when the member confirms. Never called while
   * the site is read-only — a pause that began while framing refuses the confirm and
   * cancels instead, checked after the JPEG is encoded, immediately before handing it over.
   */
  onConfirm: (cropped: File) => void;
  /** Open framed like this: a photo brought back as its member had framed it. */
  startAt?: CropView | null;
  /** The framing being confirmed, just before `onConfirm`. */
  onFramed?: (view: CropView) => void;
  /** "Pick a different one" / cancel, and a confirm refused by a pause — nothing is uploaded. */
  onCancel: () => void;
  /** Called when the picked file cannot be opened; the parent shows its message. */
  onDecodeError: () => void;
  /** A HEIC this browser cannot open, now a JPEG it can: the parent hands it back as `file`, the photo being framed. */
  onPrepared: (jpeg: File) => void;
  /** False when the page opened this photo by itself, not the member: a HEIC it cannot open is then not asked about or sent. */
  mayPrepare?: boolean;
  /** The parent is uploading the confirmed photo. */
  busy?: boolean;
  /** What the busy control says; "Uploading…" unless the parent says otherwise (e.g. while the photo is checked). */
  busyLabel?: string;
  /** The parent's upload or save error, shown under the editor. */
  error?: string;
  cancelLabel?: string;
  /**
   * The photo check refused this photo (#1836): confirming it again gets the same
   * refusal, so the main button reads "Upload a different photo" and calls
   * `onChooseAnother` — the parent's way back to choosing a file.
   */
  refused?: boolean;
  onChooseAnother?: () => void;
  /** The foot of the screen or window, where the main button stays while its own place is out of view. */
  foot?: Foot;
}

export function PhotoCropEditor({
  file,
  onConfirm,
  startAt = null,
  onFramed,
  onCancel,
  onDecodeError,
  onPrepared,
  mayPrepare = true,
  busy = false,
  busyLabel = "Uploading…",
  error,
  cancelLabel = "Pick a different one",
  refused = false,
  onChooseAnother,
  foot = null,
}: PhotoCropEditorProps) {
  const [snapshot, setSnapshot] = useState<HTMLCanvasElement | null>(null);
  const [original, setOriginal] = useState<Pick<CropSource, "original" | "originalSize"> | null>(null);
  const [view, setView] = useState<CropView | null>(null);
  const [encoding, setEncoding] = useState(false);
  // The picked HEIC this browser could not open.
  const [toPrepare, setToPrepare] = useState<File | null>(null);
  // Saving the framed square failed here, before anything was sent: the framing stays.
  const [exportFailed, setExportFailed] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  // The file whose work may still publish; a replaced or cancelled file's late result is dropped.
  const liveFile = useRef<File | null>(file);
  const startAtRef = useRef(startAt);
  startAtRef.current = startAt;
  const decodeErrorRef = useRef(onDecodeError);
  // Only a photo that could not be opened gets here: a HEIC is made ready, anything else is the parent's to refuse.
  decodeErrorRef.current = () => {
    if (mayPrepare && !browserShows(imageTypeOf(file))) setToPrepare(file);
    else onDecodeError();
  };

  useEffect(() => {
    liveFile.current = file;
    let stale = false;
    setSnapshot(null);
    setOriginal(null);
    setView(null);
    setToPrepare(null);
    setExportFailed(false);
    decodeForCrop(file).then(
      (decoded) => {
        if (stale) return;
        setSnapshot(decoded.snapshot);
        setOriginal({ original: decoded.original, originalSize: decoded.originalSize });
        const size = { width: decoded.snapshot.width, height: decoded.snapshot.height };
        const start = startAtRef.current;
        setView(start ? clampView({ ...size, maxZoom: maxZoomFor(decoded.originalSize) }, start) : defaultView(size));
      },
      () => {
        if (!stale) decodeErrorRef.current();
      },
    );
    return () => {
      stale = true;
      liveFile.current = null;
    };
  }, [file]);

  // Every zoom control stops where the square would hold fewer than the
  // minimum photo size of the original (plan PLAN_MIN_PHOTO_SIZE.md).
  const size = useMemo(
    () => (snapshot && original ? { width: snapshot.width, height: snapshot.height, maxZoom: maxZoomFor(original.originalSize) } : null),
    [snapshot, original],
  );
  const maxZoom = size?.maxZoom ?? MAX_ZOOM;

  // The preview: the same snapshot and the same square the export draws.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !snapshot || !view || !size) return;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const px = Math.round(STAGE_PX * dpr);
    if (canvas.width !== px) canvas.width = px;
    if (canvas.height !== px) canvas.height = px;
    const ctx = canvas.getContext("2d");
    if (ctx) drawSquare(ctx, snapshot, sourceSquare(size, view));
  }, [snapshot, view, size]);

  const stageScale = useCallback(() => stageRef.current?.getBoundingClientRect().width || STAGE_PX, []);

  const update = useCallback(
    (fn: (v: CropView) => CropView) => {
      if (!size) return;
      setView((v) => (v ? clampView(size, fn(v)) : v));
    },
    [size],
  );

  const zoomBy = (delta: number) => size && update((v) => zoomView(size, v, v.zoom + delta, stageScale()));

  const locked = busy || encoding || !view;

  function onPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (locked) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
  }

  function onPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const prev = pointers.current.get(e.pointerId);
    if (!prev || !size || locked) return;
    const stage = stageScale();
    const others = [...pointers.current.entries()].filter(([id]) => id !== e.pointerId);
    const next = { x: e.clientX, y: e.clientY };
    if (others.length === 0) {
      update((v) => panView(size, v, next.x - prev.x, next.y - prev.y, stage));
    } else {
      const other = others[0][1];
      const rect = stageRef.current!.getBoundingClientRect();
      const before = Math.hypot(prev.x - other.x, prev.y - other.y);
      const after = Math.hypot(next.x - other.x, next.y - other.y);
      const midBefore = { x: (prev.x + other.x) / 2, y: (prev.y + other.y) / 2 };
      const midAfter = { x: (next.x + other.x) / 2, y: (next.y + other.y) / 2 };
      update((v) => {
        const zoomed = before > 0
          ? zoomView(size, v, v.zoom * (after / before), stage, midBefore.x - rect.left, midBefore.y - rect.top)
          : v;
        return panView(size, zoomed, midAfter.x - midBefore.x, midAfter.y - midBefore.y, stage);
      });
    }
    pointers.current.set(e.pointerId, next);
  }

  function onPointerUp(e: React.PointerEvent<HTMLDivElement>) {
    pointers.current.delete(e.pointerId);
  }

  // Wheel zoom needs a non-passive listener to keep the page from scrolling.
  useEffect(() => {
    const el = stageRef.current;
    if (!el || !size) return;
    function onWheel(e: WheelEvent) {
      if (!size || locked) return;
      e.preventDefault();
      const rect = el!.getBoundingClientRect();
      update((v) => zoomView(size, v, v.zoom * Math.exp(-e.deltaY * 0.002), rect.width, e.clientX - rect.left, e.clientY - rect.top));
    }
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [size, locked, update]);

  function onKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    if (!size || locked) return;
    const stage = stageScale();
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [KEY_PAN_PX, 0],
      ArrowRight: [-KEY_PAN_PX, 0],
      ArrowUp: [0, KEY_PAN_PX],
      ArrowDown: [0, -KEY_PAN_PX],
    };
    if (moves[e.key]) {
      e.preventDefault();
      const [dx, dy] = moves[e.key];
      update((v) => panView(size, v, dx, dy, stage));
    } else if (e.key === "+" || e.key === "=") {
      e.preventDefault();
      zoomBy(ZOOM_STEP);
    } else if (e.key === "-" || e.key === "_") {
      e.preventDefault();
      zoomBy(-ZOOM_STEP);
    }
  }

  async function confirm() {
    if (!snapshot || !view || locked) return;
    const forFile = file;
    setEncoding(true);
    setExportFailed(false);
    try {
      const cropped = await exportSquareJpeg(snapshot, view, file.name, undefined, original ?? undefined);
      if (liveFile.current !== forFile) return;
      if (isReadOnlyNow()) {
        noteReadOnlyRefusal();
        onCancel();
        return;
      }
      carryConfirmation(forFile, cropped);
      onFramed?.(view);
      onConfirm(cropped);
    } catch {
      if (liveFile.current === forFile) setExportFailed(true);
    } finally {
      if (liveFile.current === forFile) setEncoding(false);
    }
  }

  if (toPrepare === file) return <HeicPreparing file={file} onReady={onPrepared} onCancel={onCancel} cancelLabel={cancelLabel} />;

  const confirmButton = refused && onChooseAnother ? (
    <Button type="button" onClick={onChooseAnother} disabled={busy} className="w-full gap-2" data-testid="photo-crop-choose-another">
      Upload a different photo
    </Button>
  ) : (
    <Button type="button" onClick={confirm} disabled={locked} className="w-full gap-2" data-testid="photo-crop-confirm">
      {busy || encoding ? (
        <>
          <Loader2 className="w-4 h-4 animate-spin" /> {busy ? busyLabel : "Preparing…"}
        </>
      ) : (
        <>Use this photo</>
      )}
    </Button>
  );

  return (
    <div className="space-y-4" data-testid="photo-crop-editor">
      <div
        ref={stageRef}
        data-testid="photo-crop-stage"
        role="application"
        aria-label="Photo framing. Drag to move, pinch or use the slider to zoom. Arrow keys move, plus and minus zoom."
        tabIndex={0}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onKeyDown={onKeyDown}
        className="relative mx-auto overflow-hidden rounded-sm bg-black select-none cursor-grab active:cursor-grabbing focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        style={{ width: `min(${STAGE_PX}px, 50svh)`, aspectRatio: "1", touchAction: "none" }}
      >
        <canvas
          ref={canvasRef}
          data-testid="photo-crop-preview"
          className="absolute inset-0 w-full h-full"
          aria-hidden="true"
        />
        {/* The round frame: the circle of the saved square; the corners outside it are dimmed. */}
        <div
          className="pointer-events-none absolute inset-0 rounded-full border-2 border-primary"
          style={{ boxShadow: "0 0 0 9999px rgba(0,0,0,0.55)" }}
        />
        {!view && (
          <div className="absolute inset-0 flex items-center justify-center">
            <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
          </div>
        )}
      </div>

      <div className="flex items-center gap-3 px-2">
        <button
          type="button"
          aria-label="Zoom out"
          disabled={locked}
          onClick={() => zoomBy(-ZOOM_STEP)}
          className="text-muted-foreground hover:text-foreground disabled:opacity-50"
        >
          <Minus className="w-4 h-4" />
        </button>
        <Slider
          aria-label="Zoom"
          data-testid="photo-crop-zoom"
          min={MIN_ZOOM}
          max={maxZoom}
          step={0.01}
          disabled={locked}
          value={[view?.zoom ?? MIN_ZOOM]}
          onValueChange={([z]) => size && update((v) => zoomView(size, v, z, stageScale()))}
        />
        <button
          type="button"
          aria-label="Zoom in"
          disabled={locked}
          onClick={() => zoomBy(ZOOM_STEP)}
          className="text-muted-foreground hover:text-foreground disabled:opacity-50"
        >
          <Plus className="w-4 h-4" />
        </button>
      </div>

      <p className="text-center text-xs text-muted-foreground">
        Drag to move, pinch or slide to zoom. The whole square is saved: your picture shows the circle, and AI Images and Overhypes use the square.
      </p>

      {(error || exportFailed) && <p className="text-destructive text-sm font-medium text-center">{exportFailed ? "That didn't work. Try again, or choose a different photo." : error}</p>}

      <StaysInView foot={foot}><PausedWhenReadOnly className="w-full">{confirmButton}</PausedWhenReadOnly></StaysInView>

      <div className="flex justify-center">
        <button
          type="button"
          onClick={onCancel}
          disabled={busy}
          className="text-xs text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 underline transition-colors disabled:opacity-50"
        >
          <RotateCw className="w-3 h-3" /> {cancelLabel}
        </button>
      </div>
    </div>
  );
}
