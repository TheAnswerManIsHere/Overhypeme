/**
 * @purpose The face cut-out drawn over a gag example where the public sees it (Issue #1733; plan docs/plans/PLAN_EXAMPLE_MASK_HARDENING.md): the stored picture as an ordinary image with a screen-size canvas over it, the cut-out painted in the picture's own pixels under one transform and clipped to the picture, drawn only near the screen and let go of when scrolled away, a loading shimmer until it is painted, and the plain picture (reported) when it cannot be drawn.
 * @subsystem public-site
 */
import { useEffect, useRef, useState, type ImgHTMLAttributes } from "react";
import type { ExampleFaceMask } from "@workspace/api-client-react";
import { Sentry } from "@/lib/sentry";
import { drawCutout, LABEL_FONT_FAMILY } from "./drawCutout";
import { labelText, maskForRegion, visibleRegion, type Box } from "./geometry";

/** How the picture fills its frame: whole (`contain`, also a frame sized to the picture) or cropped to fill it (`cover`). */
export type Fit = "contain" | "cover";

/** How long the cut-out waits for its lettering before the visitor is shown the plain picture. */
export const FONT_DEADLINE_MS = 1500;

/** The most device pixels per CSS pixel the overlay is drawn at: sharp on a phone, bounded in memory. */
const MAX_DPR = 2;

/**
 * Where `object-fit` puts a picture `naturalW` × `naturalH` in a frame
 * `boxW` × `boxH` (CSS pixels): `scale` takes the picture's pixels to the
 * frame's, the picture's top-left lands at (`dx`, `dy`), and `clip` is the
 * part of the frame the picture covers.
 */
export function overlayFrame(naturalW: number, naturalH: number, boxW: number, boxH: number, fit: Fit): { scale: number; dx: number; dy: number; clip: Box } {
  const scale = fit === "cover" ? Math.max(boxW / naturalW, boxH / naturalH) : Math.min(boxW / naturalW, boxH / naturalH);
  const dx = (boxW - naturalW * scale) / 2, dy = (boxH - naturalH * scale) / 2;
  const x0 = Math.max(0, dx), y0 = Math.max(0, dy);
  const x1 = Math.min(boxW, dx + naturalW * scale), y1 = Math.min(boxH, dy + naturalH * scale);
  return { scale, dx, dy, clip: { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) } };
}

/**
 * The cut-out painted onto an overlay context whose backing store is the
 * frame × `dpr`: clipped to where the picture shows, then drawn in the
 * picture's own pixels, so every stroke is what the editor shows. A cropping
 * frame draws the placement with its label and bend kept in view.
 */
export function paintOverlay(ctx: CanvasRenderingContext2D, mask: ExampleFaceMask, natural: { w: number; h: number }, box: { w: number; h: number }, fit: Fit, text: string, dpr = 1): void {
  const f = overlayFrame(natural.w, natural.h, box.w, box.h, fit);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, box.w * dpr, box.h * dpr);
  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.beginPath();
  ctx.rect(f.clip.x, f.clip.y, f.clip.w, f.clip.h);
  ctx.clip();
  ctx.setTransform(dpr * f.scale, 0, 0, dpr * f.scale, dpr * f.dx, dpr * f.dy);
  const shown = fit === "cover" ? maskForRegion(mask, visibleRegion(natural.w, natural.h, box.w / box.h)) : mask;
  drawCutout(ctx, shown, natural.w, natural.h, text);
  ctx.restore();
}

/** Why a cut-out could not be drawn; each is reported once per page. */
type CutoutFailure = "image-failed" | "font-timeout" | "font-failed" | "no-canvas" | "draw-error";

const reported = new Set<CutoutFailure>();
function report(kind: CutoutFailure, attemptRef: string, err?: unknown): void {
  if (reported.has(kind)) return;
  reported.add(kind);
  Sentry.captureMessage(`Face cut-out not drawn: ${kind}`, { level: "warning", tags: { cutout_failure: kind }, extra: { picture: attemptRef, error: err instanceof Error ? err.message : err ? String(err) : undefined } });
}
/** Forgets what was reported, for tests. */
export function resetCutoutReports(): void {
  reported.clear();
}

let fontReady: Promise<unknown> | null = null;
/** The label's font, loaded once per page. */
function loadLabelFont(): Promise<unknown> {
  return (fontReady ??= document.fonts ? document.fonts.load(`700 40px ${LABEL_FONT_FAMILY}`) : Promise.resolve());
}
/** Forgets the font load, for tests. */
export function resetLabelFont(): void {
  fontReady = null;
}

/** The frame's state for a placed example. */
type Phase = "preparing" | "drawn" | "fallback";

/**
 * A gag example as the public sees it. With a placement, the frame shows a
 * loading shimmer until the cut-out is painted over the picture; without one,
 * or when it cannot be drawn, the plain picture. Only frames within a screen's
 * distance of the viewport hold a drawn overlay.
 */
export function MaskedExampleImage({ src, faceMask, suppliedName, wrapperClassName, fit = "contain", ...img }: {
  src: string;
  faceMask: ExampleFaceMask | null | undefined;
  /** The name the visitor supplied (`useSuppliedName`), or null: the label then says "your". */
  suppliedName: string | null;
  /** The frame's classes; rounding given here clips the picture and the overlay alike. */
  wrapperClassName?: string;
  /** How the picture fills the frame (its `object-fit`). */
  fit?: Fit;
} & Omit<ImgHTMLAttributes<HTMLImageElement>, "src">) {
  const text = labelText(suppliedName);
  const frame = useRef<HTMLDivElement>(null);
  const picture = useRef<HTMLImageElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [loaded, setLoaded] = useState(false);
  const [font, setFont] = useState<"waiting" | "ready" | "late" | "failed">("waiting");
  const [near, setNear] = useState(false);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [phase, setPhase] = useState<Phase>("preparing");
  const placed = faceMask != null;

  // A new picture starts over; one already broken by now goes straight to the plain picture.
  useEffect(() => {
    const i = picture.current;
    const broken = !!i?.complete && !i.naturalWidth && !!i.currentSrc;
    setLoaded(!!i?.complete && !!i.naturalWidth);
    setPhase(placed && broken ? "fallback" : "preparing");
    if (placed && broken) report("image-failed", src);
  }, [src, placed]);

  // The lettering: ready, or past its deadline (still drawn once it arrives), or failed.
  useEffect(() => {
    if (!placed) return;
    let off = false;
    const timer = setTimeout(() => { if (!off) setFont((f) => (f === "waiting" ? "late" : f)); }, FONT_DEADLINE_MS);
    loadLabelFont().then(
      () => { if (!off) setFont("ready"); },
      (err) => { if (!off) { setFont("failed"); report("font-failed", src, err); } },
    );
    return () => { off = true; clearTimeout(timer); };
  }, [placed, src]);
  useEffect(() => { if (font === "late") report("font-timeout", src); }, [font, src]);

  // Near the screen: within a viewport's height of it.
  useEffect(() => {
    const el = frame.current;
    if (!placed || !el) return;
    if (typeof IntersectionObserver === "undefined") { setNear(true); return; }
    const io = new IntersectionObserver((entries) => setNear(entries.some((e) => e.isIntersecting)), { rootMargin: "100% 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [placed]);

  // The frame's size, kept current.
  useEffect(() => {
    const el = frame.current;
    if (!placed || !el) return;
    const read = () => { const r = el.getBoundingClientRect(); setSize((s) => (s && s.w === r.width && s.h === r.height ? s : { w: r.width, h: r.height })); };
    read();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [placed]);

  // Draw when everything is in hand; let go of the backing store when far from the screen.
  useEffect(() => {
    const c = canvas.current, i = picture.current;
    if (!placed || !c) return;
    if (!near) { c.width = 0; c.height = 0; return; }
    if (font === "failed") { setPhase("fallback"); return; }
    if (font === "late") setPhase((p) => (p === "drawn" ? p : "fallback"));
    if (font !== "ready" || !loaded || !i || !i.naturalWidth || !size || size.w <= 0 || size.h <= 0) return;
    const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
    c.width = Math.round(size.w * dpr);
    c.height = Math.round(size.h * dpr);
    const ctx = c.getContext("2d");
    if (!ctx) { report("no-canvas", src); setPhase("fallback"); return; }
    try {
      paintOverlay(ctx, faceMask, { w: i.naturalWidth, h: i.naturalHeight }, size, fit, text, dpr);
      setPhase("drawn");
    } catch (err) {
      c.width = 0; c.height = 0;
      report("draw-error", src, err);
      setPhase("fallback");
    }
  }, [placed, near, font, loaded, size, faceMask, fit, text, src]);

  const preparing = placed && phase === "preparing";
  return (
    <div ref={frame} className={`relative ${wrapperClassName ?? ""}`} data-testid="masked-example" data-mask-state={!placed ? "none" : phase}>
      <img
        {...img}
        ref={picture}
        src={src}
        onLoad={(e) => { setLoaded(true); img.onLoad?.(e); }}
        onError={(e) => { setLoaded(false); if (placed) { setPhase("fallback"); report("image-failed", src); } img.onError?.(e); }}
        style={{ ...img.style, visibility: preparing ? "hidden" : undefined }}
      />
      {placed && (
        <canvas
          ref={canvas}
          aria-hidden
          className="pointer-events-none absolute inset-0 h-full w-full"
          style={{ visibility: phase === "drawn" ? undefined : "hidden" }}
          data-testid="masked-example-overlay"
        />
      )}
      {preparing && <div aria-hidden className="absolute inset-0 animate-pulse bg-primary/10" data-testid="masked-example-loading" />}
    </div>
  );
}
