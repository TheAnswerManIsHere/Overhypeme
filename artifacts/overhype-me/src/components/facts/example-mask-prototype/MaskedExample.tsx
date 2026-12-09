/**
 * @purpose The face cut-out drawn over a gag example where the public sees it (prototype, Issue #1733; plan docs/plans/PLAN_EXAMPLE_MASK.md): the picture with the cut-out composited at its own size, the "cut-out | untouched" switch every example on the page follows, and the "no oval yet" tag.
 * @subsystem public-site
 */
import { useEffect, useRef, useState, useSyncExternalStore, type ImgHTMLAttributes, type RefObject } from "react";
import type { ExampleFaceMask } from "@workspace/api-client-react";
import { drawCutout, LABEL_FONT_FAMILY } from "./drawCutout";
import { labelText, maskForRegion, visibleRegion } from "./geometry";

export type MaskMode = "cutout" | "untouched";

const STORAGE_KEY = "overhype.prototype.exampleMask";
const listeners = new Set<() => void>();

function readMode(): MaskMode {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "untouched" ? "untouched" : "cutout";
  } catch {
    return "cutout";
  }
}

export function setMaskMode(mode: MaskMode): void {
  try { window.localStorage.setItem(STORAGE_KEY, mode); } catch { /* private mode: this page only */ }
  current = mode;
  listeners.forEach((l) => l());
}

let current: MaskMode | null = null;

/** The switch's setting, shared by every example on the page and remembered in the browser; cut-out by default. */
export function useMaskMode(): MaskMode {
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => listeners.delete(l); },
    () => (current ??= readMode()),
    () => "cutout",
  );
}

/**
 * The picture with its cut-out drawn in, as an object URL; null until drawn, or
 * when it cannot be (the caller shows the original). `frameAspect`, where the
 * picture is cropped to fill a frame of that width / height, keeps the label
 * inside the part that shows; null draws for the whole picture.
 */
export function useCutoutPicture(src: string | null | undefined, mask: ExampleFaceMask | null | undefined, text: string, on: boolean, frameAspect: number | null = null): { url: string | null; failed: boolean } {
  const [state, setState] = useState<{ key: string; url: string | null; failed: boolean }>({ key: "", url: null, failed: false });
  const key = on && src && mask && frameAspect !== 0 ? `${src}|${JSON.stringify(mask)}|${text}|${frameAspect ?? "whole"}` : "";
  useEffect(() => {
    if (!key || !src || !mask) return;
    let cancelled = false;
    let made: string | null = null;
    (async () => {
      try {
        await document.fonts?.load(`700 40px ${LABEL_FONT_FAMILY}`).catch(() => undefined);
        const img = new Image();
        img.decoding = "async";
        img.src = src;
        await img.decode();
        const canvas = document.createElement("canvas");
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("no canvas");
        ctx.drawImage(img, 0, 0);
        const shown = frameAspect ? maskForRegion(mask, visibleRegion(canvas.width, canvas.height, frameAspect)) : mask;
        drawCutout(ctx, shown, canvas.width, canvas.height, text);
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
        if (!blob) throw new Error("no blob");
        made = URL.createObjectURL(blob);
        if (cancelled) { URL.revokeObjectURL(made); return; }
        setState({ key, url: made, failed: false });
      } catch {
        if (!cancelled) setState({ key, url: null, failed: true });
      }
    })();
    return () => {
      cancelled = true;
      if (made) URL.revokeObjectURL(made);
    };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps -- the key carries src, mask and text
  return state.key === key ? { url: state.url, failed: state.failed } : { url: null, failed: false };
}

/**
 * The frame's width / height, rounded so a pixel of resizing does not redraw
 * the picture; 0 until measured. Measured only when `on`.
 */
function useFrameAspect(on: boolean): { ref: RefObject<HTMLDivElement | null>; aspect: number } {
  const ref = useRef<HTMLDivElement | null>(null);
  const [aspect, setAspect] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!on || !el) return;
    const read = () => {
      const { width, height } = el.getBoundingClientRect();
      if (width > 0 && height > 0) setAspect(Math.round((width / height) * 50) / 50);
    };
    read();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [on]);
  return { ref, aspect };
}

/**
 * A gag example as the public sees it: with the cut-out when the switch says
 * so and a moderator placed one; untouched, tagged "no oval yet", when none is
 * placed. Until the cut-out is drawn the picture is held hidden, so the face
 * never flashes.
 */
export function MaskedExampleImage({ src, faceMask, suppliedName, wrapperClassName, cover = false, ...img }: {
  src: string;
  faceMask: ExampleFaceMask | null | undefined;
  /** The name the visitor supplied (`useSuppliedName`), or null: the label then says "your". */
  suppliedName: string | null;
  wrapperClassName?: string;
  /** The picture is cropped to fill its frame (object-cover): the label is kept inside what shows. */
  cover?: boolean;
} & Omit<ImgHTMLAttributes<HTMLImageElement>, "src">) {
  const mode = useMaskMode();
  const text = labelText(suppliedName);
  const wantCutout = mode === "cutout" && faceMask != null;
  const frameAspect = useFrameAspect(cover);
  const { url, failed } = useCutoutPicture(src, faceMask, text, wantCutout, cover ? frameAspect.aspect : null);
  const pending = wantCutout && !url && !failed;
  return (
    <div ref={frameAspect.ref} className={`relative ${wrapperClassName ?? ""}`} data-testid="masked-example" data-mask-state={!faceMask ? "no-oval" : wantCutout ? (url ? "cutout" : failed ? "failed" : "drawing") : "untouched"}>
      <img {...img} src={wantCutout && url ? url : src} style={{ ...img.style, visibility: pending ? "hidden" : undefined }} />
      {mode === "cutout" && !faceMask && (
        <span className="absolute left-1.5 top-1.5 rounded bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white" data-testid="no-oval-tag">
          no oval yet
        </span>
      )}
    </div>
  );
}

/** The prototype's switch: cut-out or untouched for every example on the page, with the build so feedback can name it. */
export function MaskSwitch({ className }: { className?: string }) {
  const mode = useMaskMode();
  const build = String(import.meta.env.VITE_SENTRY_RELEASE ?? "dev");
  return (
    <div className={`flex items-center justify-center gap-2 text-xs text-muted-foreground ${className ?? ""}`} data-testid="mask-switch">
      <span className="font-display uppercase tracking-wider">Face:</span>
      {(["cutout", "untouched"] as const).map((m) => (
        <button
          key={m}
          type="button"
          onClick={() => setMaskMode(m)}
          aria-pressed={mode === m}
          className={`rounded-full px-2.5 py-1 font-display uppercase tracking-wider ${mode === m ? "bg-primary/15 text-primary ring-1 ring-primary" : "bg-secondary text-foreground"}`}
          data-testid={`mask-switch-${m}`}
        >
          {m === "cutout" ? "Cut-out" : "Untouched"}
        </button>
      ))}
      <span className="ml-1 opacity-60" data-testid="mask-switch-build">prototype · {build}</span>
    </div>
  );
}
