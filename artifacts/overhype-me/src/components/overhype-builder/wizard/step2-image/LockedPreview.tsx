import { useCallback, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type TouchEvent as ReactTouchEvent } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from "lucide-react";
import { OVERHYPE_CANVAS_DIMS, coverPlacement } from "@workspace/api-zod";
import { STACKED_HEIGHT_SHARE } from "../../hooks/useWideBuilderLayout";
import { LivePreview } from "../../parts/LivePreview";
import type { AspectRatio, OverhypeTextOptions } from "../../types";

interface Props {
  factText: string;
  name: string;
  pronouns: string;
  backgroundUrl: string | null;
  textOptions: OverhypeTextOptions;
  aspectRatio: AspectRatio;
  framingOffset: { x: number; y: number };
  onFramingChange: (next: { x: number; y: number }) => void;
  /**
   * The wide layout (Issue #850): the preview fills the space it is given,
   * in proportion, and has no resize handle. The remembered handle height
   * is neither read nor erased here, so the stacked layout still finds it.
   */
  fill?: boolean;
  /** Draw "overhype.me" (Q41). */
  includeWatermark?: boolean;
  /** The background is an AI Image: "Made with AI" is drawn over it on the canvas, where the save will burn it in (Issue #1399). */
  madeWithAi?: boolean;
  /** The size of the picture it is drawing, or null; and whether that picture could not be loaded. */
  onPicture?: (size: { w: number; h: number } | null) => void;
  onPictureFailed?: (failed: boolean) => void;
  /** Raised to ask for a picture that could not be loaded again. */
  pictureTry?: number;
  /** Where the words go is still being worked out: they are not drawn until it is. */
  captionWaiting?: boolean;
}

/** The preview's 1px border on each side, which the fitted canvas must clear. */
const FILL_BORDER_PX = 2;

/**
 * The largest canvas display size that keeps `ratio` (width / height) and
 * fits inside `area`. Pure, so the wide layout's fitting is unit-testable.
 */
export function fitCanvas(area: { w: number; h: number }, ratio: number): { w: number; h: number } {
  const maxW = Math.max(0, area.w - FILL_BORDER_PX);
  const maxH = Math.max(0, area.h - FILL_BORDER_PX);
  // Whichever side limits the fit is used exactly; the other follows the ratio.
  if (maxW / ratio <= maxH) return { w: Math.floor(maxW), h: Math.floor(maxW / ratio) };
  return { w: Math.floor(maxH * ratio), h: Math.floor(maxH) };
}

/**
 * Where the removed resize handle used to remember a preview height. Nothing
 * reads it now (Issue #850, amendment 2); the builder deletes it on opening
 * so an old value can never come back into play.
 */
const RETIRED_HEIGHT_KEY = "mbfo_locked_preview_max_h";

/** How far a finger goes before a sideways drag is told from the page being scrolled. */
const DRAG_PX = 8;

/**
 * The ways the photo can move in this layout: those it overhangs the canvas
 * by, in the geometry that draws it. `shown` is displayed pixels per canvas
 * pixel; an overhang of less than one that is seen is none.
 */
export function photoMoves(photo: { w: number; h: number } | null, canvas: { w: number; h: number }, shown: number): { x: boolean; y: boolean } {
  if (!photo || !photo.w || !photo.h) return { x: false, y: false };
  const p = coverPlacement(photo.w, photo.h, canvas.w, canvas.h);
  return { x: (p.w - canvas.w) * shown >= 1, y: (p.h - canvas.h) * shown >= 1 };
}

/** Presses of a move button from the photo's centre to its edge. */
const NUDGES_TO_EDGE = 10;

/**
 * The framing after one press of a move button (Issue #2247), or null at the
 * edge. It starts from what is drawn: a drag past the edge leaves a framing
 * the drawing clamps, and pressing back must be seen to move at once.
 */
export function nudgedFraming(
  photo: { w: number; h: number }, canvas: { w: number; h: number }, framing: { x: number; y: number }, axis: "x" | "y", direction: 1 | -1,
): { x: number; y: number } | null {
  const p = coverPlacement(photo.w, photo.h, canvas.w, canvas.h);
  const edge = (axis === "x" ? p.w - canvas.w : p.h - canvas.h) / 2;
  const at = Math.min(edge, Math.max(-edge, framing[axis]));
  const next = Math.min(edge, Math.max(-edge, at + (direction * edge) / NUDGES_TO_EDGE));
  // Only rounding error, from adding tenths, is taken for the edge: a photo with little to spare moves by less than a pixel.
  return Math.abs(next - at) < 1e-6 ? null : { ...framing, [axis]: next };
}

const MOVE_BUTTONS = {
  x: [{ direction: -1, way: "left", Icon: ChevronLeft }, { direction: 1, way: "right", Icon: ChevronRight }],
  y: [{ direction: -1, way: "up", Icon: ChevronUp }, { direction: 1, way: "down", Icon: ChevronDown }],
} as const;

/**
 * The preview, locked in view on the Overhype builder's page. Hosts the LivePreview
 * canvas and owns:
 *   - drag-to-reposition (mouse + touch), only along a way the photo can move
 *     (walk item W10), with its hint below the canvas, never over it (#881),
 *     between two buttons that move it the same way without a drag (#2247);
 *   - its size: stacked, at most STACKED_HEIGHT_SHARE of the screen's height
 *     (the layout choice compares against the same cap); side by side, fitted
 *     to the area beside the controls. There is no resize handle (Issue #850,
 *     amendment 2: a remembered height kept a sideways phone stacked).
 *
 * `touch-action` leaves the browser every way the photo cannot move, so a
 * swipe up or down here scrolls the page unless it moves the photo.
 */
export function LockedPreview({
  factText,
  name,
  pronouns,
  backgroundUrl,
  textOptions,
  aspectRatio,
  framingOffset,
  onFramingChange,
  fill = false,
  includeWatermark = true,
  madeWithAi = false,
  onPicture,
  onPictureFailed,
  pictureTry,
  captionWaiting,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dragStateRef = useRef<{
    startX: number;
    startY: number;
    startOX: number;
    startOY: number;
    /** Moving the photo; until then it may still be the page being scrolled. */
    moving: boolean;
  } | null>(null);
  const [grabbing, setGrabbing] = useState(false);

  useEffect(() => {
    try {
      window.localStorage.removeItem(RETIRED_HEIGHT_KEY);
    } catch {
      /* localStorage may be disabled — non-fatal */
    }
  }, []);

  useEffect(() => {
    return () => {
      dragStateRef.current = null;
    };
  }, []);

  const scaleFromEvent = useCallback((): { sx: number; sy: number } => {
    const c = canvasRef.current;
    if (!c) return { sx: 1, sy: 1 };
    const rect = c.getBoundingClientRect();
    return {
      sx: rect.width === 0 ? 1 : c.width / rect.width,
      sy: rect.height === 0 ? 1 : c.height / rect.height,
    };
  }, []);

  const dims = OVERHYPE_CANVAS_DIMS[aspectRatio];
  const [photo, setPhoto] = useState<{ w: number; h: number } | null>(null);
  const drawing = useCallback((size: { w: number; h: number } | null) => { setPhoto(size); onPicture?.(size); }, [onPicture]);
  // Displayed pixels per canvas pixel, as it stands.
  const [shown, setShown] = useState(1);
  useEffect(() => {
    const c = canvasRef.current;
    if (!c || typeof ResizeObserver === "undefined") return;
    const measure = () => { if (c.offsetWidth) setShown(c.offsetWidth / dims.w); };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(c);
    return () => ro.disconnect();
  }, [dims.w]);
  const moves = photoMoves(backgroundUrl ? photo : null, dims, shown);
  const canMove = moves.x || moves.y;

  const begin = useCallback(
    (clientX: number, clientY: number, moving: boolean) => {
      dragStateRef.current = {
        startX: clientX,
        startY: clientY,
        startOX: framingOffset.x,
        startOY: framingOffset.y,
        moving,
      };
      setGrabbing(true);
    },
    [framingOffset.x, framingOffset.y],
  );

  const move = useCallback(
    (clientX: number, clientY: number) => {
      const drag = dragStateRef.current;
      if (!drag) return;
      const [dx, dy] = [clientX - drag.startX, clientY - drag.startY];
      if (!drag.moving) {
        if (Math.abs(dx) < DRAG_PX || Math.abs(dx) <= Math.abs(dy)) return;
        drag.moving = true;
      }
      const { sx, sy } = scaleFromEvent();
      onFramingChange({
        x: moves.x ? drag.startOX + dx * sx : drag.startOX,
        y: moves.y ? drag.startOY + dy * sy : drag.startOY,
      });
    },
    [onFramingChange, scaleFromEvent, moves.x, moves.y],
  );

  const end = useCallback(() => {
    dragStateRef.current = null;
    setGrabbing(false);
  }, []);

  // Wide layout: measure the area beside the controls and fit the canvas to it.
  const areaRef = useRef<HTMLDivElement>(null);
  const [area, setArea] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    if (!fill) return;
    const el = areaRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      setArea({ w: r.width, h: r.height });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [fill]);

  const fitted = fill && area ? fitCanvas(area, dims.w / dims.h) : null;

  const dragHandlers = {
    onMouseDown: (e: ReactMouseEvent) => {
      if (!canMove) return;
      begin(e.clientX, e.clientY, true);
    },
    onMouseMove: (e: ReactMouseEvent) => move(e.clientX, e.clientY),
    onMouseUp: end,
    onMouseLeave: end,
    onTouchStart: (e: ReactTouchEvent) => {
      if (!canMove) return;
      const t = e.touches[0];
      if (!t) return;
      // Only a photo that moves up and down takes a swipe that way from the page.
      begin(t.clientX, t.clientY, moves.y);
    },
    onTouchMove: (e: ReactTouchEvent) => {
      const t = e.touches[0];
      if (!t) return;
      move(t.clientX, t.clientY);
    },
    onTouchEnd: end,
    onTouchCancel: end,
  };
  const touchAction = moves.x && moves.y ? "none" : moves.y ? "pan-x" : moves.x ? "pan-y" : "auto";
  const dragStyle = { touchAction, cursor: canMove ? (grabbing ? "grabbing" : "grab") : "default" } as const;
  // A photo that fills the canvas overhangs it one way at most.
  const axis = moves.x ? "x" : "y";
  const moveButton = ({ direction, way, Icon }: (typeof MOVE_BUTTONS)["x" | "y"][number]) => {
    const next = photo && nudgedFraming(photo, dims, framingOffset, axis, direction);
    // Kept focusable at the edge, so a keyboard user's place is not lost there.
    return (
      <button
        type="button"
        aria-label={`Move the photo ${way}`}
        aria-disabled={!next}
        onClick={() => { if (next) onFramingChange(next); }}
        className="flex h-6 w-10 items-center justify-center rounded-md text-white/80 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary aria-disabled:cursor-default aria-disabled:opacity-40"
      >
        <Icon className="h-4 w-4" aria-hidden="true" />
      </button>
    );
  };
  // Its row is always there, so nothing under the preview moves when it comes and goes.
  // Its 24 px are counted in useWideBuilderLayout's WIDE_PAD_Y.
  const hint = (
    <div className="mx-auto flex h-6 max-w-md select-none items-center justify-center gap-1">
      {canMove && (
        <>
          {moveButton(MOVE_BUTTONS[axis][0])}
          <p className="text-center text-[10px] text-white/60">Drag the photo to reposition</p>
          {moveButton(MOVE_BUTTONS[axis][1])}
        </>
      )}
    </div>
  );

  const livePreview = (
    <LivePreview
      factText={factText}
      name={name}
      pronouns={pronouns}
      backgroundUrl={backgroundUrl}
      textOptions={textOptions}
      aspectRatio={aspectRatio}
      framingOffset={framingOffset}
      includeWatermark={includeWatermark}
      madeWithAi={madeWithAi}
      canvasRef={canvasRef}
      onPicture={drawing}
      onPictureFailed={onPictureFailed}
      pictureTry={pictureTry}
      captionWaiting={captionWaiting}
      canvasStyle={
        !fill
          ? { maxWidth: "100%", maxHeight: `${STACKED_HEIGHT_SHARE * 100}vh`, width: "auto", height: "auto" }
          : fitted
            ? { width: `${fitted.w}px`, height: `${fitted.h}px`, maxWidth: "none" }
            : { visibility: "hidden", width: 0, height: 0 }
      }
    />
  );

  if (fill) {
    return (
      <div className="flex h-full min-h-0 flex-col bg-[#111] px-6 pt-4 pb-3" data-testid="locked-preview-fill">
        <div ref={areaRef} className="flex min-h-0 flex-1 items-center justify-center" data-testid="locked-preview-area">
          <div className="relative select-none" style={dragStyle} {...dragHandlers} data-testid="locked-preview">
            {livePreview}
          </div>
        </div>
        {hint}
      </div>
    );
  }

  return (
    <div className="bg-[#111] px-4 pb-2">
      <div
        className="relative mx-auto select-none"
        style={dragStyle}
        {...dragHandlers}
        data-testid="locked-preview"
      >
        {livePreview}
        {/* Nothing is drawn over the canvas: the preview must show the Overhype
            exactly as it is saved (#870), watermark included, and the
            watermark can sit in any corner — so the drag hint lives in the
            row below (#881). */}
      </div>

      {hint}
    </div>
  );
}
