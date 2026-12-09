/**
 * @purpose The admin's face cut-out placement on one male gag example (prototype, Issue #1733; plan docs/plans/PLAN_EXAMPLE_MASK.md): an oval in a free bounding box (drag the middle to move, a corner to resize, no fixed aspect ratio, a knob on a stalk to turn it), the "{Subj} face here" label in its own box, and the cartoon arrow bent by its middle handle with its tip swung round the oval's rim, every handle finger-sized, previewed as the public will see it, then saved or cleared.
 * @subsystem public-site
 */
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import type { ExampleFaceMask } from "@workspace/api-client-react";
import { Loader2, RotateCw } from "lucide-react";
import { drawCutout, LABEL_FONT_FAMILY } from "./drawCutout";
import { defaultLabelBox, ellipseAngleOf, labelText, maskToPixels, type Box, type Pt } from "./geometry";

type Corner = "nw" | "ne" | "sw" | "se";
type Drag =
  | { kind: "move"; target: "oval" | "label"; from: Pt; box: Box }
  | { kind: "resize"; target: "label"; fixed: Pt }
  | { kind: "resize-oval"; fixed: Pt }
  | { kind: "rotate"; below: boolean }
  | { kind: "bend" }
  | { kind: "tip" };

const MIN = 0.03;
const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const rad = (deg: number) => (deg * Math.PI) / 180;
const turn = (v: Pt, deg: number): Pt => ({ x: v.x * Math.cos(rad(deg)) - v.y * Math.sin(rad(deg)), y: v.x * Math.sin(rad(deg)) + v.y * Math.cos(rad(deg)) });

/** A new placement: an upright oval in the upper middle, the label well under it so the arrow and its handles have room, the automatic arrow. */
export function startingPlacement(): ExampleFaceMask {
  const oval = { x: 0.4, y: 0.18, w: 0.2, h: 0.28 };
  return { oval, label: { x: 0.3, y: 0.62, w: 0.4, h: 0.07 }, bend: null, rotation: null, tip: null };
}

/** A box moved by (dx, dy), kept inside the picture. */
export function movedBox(b: Box, dx: number, dy: number): Box {
  return { ...b, x: clamp(b.x + dx, 0, 1 - b.w), y: clamp(b.y + dy, 0, 1 - b.h) };
}

/** The box between a fixed corner and the pointer, inside the picture, never smaller than the minimum. */
export function resizedBox(fixed: Pt, p: Pt): Box {
  const px = clamp(p.x), py = clamp(p.y);
  let x0 = Math.min(fixed.x, px), x1 = Math.max(fixed.x, px);
  let y0 = Math.min(fixed.y, py), y1 = Math.max(fixed.y, py);
  if (x1 - x0 < MIN) { if (px < fixed.x) x0 = Math.max(0, x1 - MIN); else x1 = Math.min(1, x0 + MIN); }
  if (y1 - y0 < MIN) { if (py < fixed.y) y0 = Math.max(0, y1 - MIN); else y1 = Math.min(1, y0 + MIN); }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/**
 * The oval's box when a corner is dragged while it is turned: worked in the
 * picture's pixels (`width` by `height`) in the oval's own frame, so the
 * opposite corner `fixedPx` stays put and the sides stay along the turn.
 * Returned relative to the picture, its unturned box kept inside it.
 */
export function resizedOval(fixedPx: Pt, pointerPx: Pt, rotationDeg: number, width: number, height: number): Box {
  const d = turn({ x: pointerPx.x - fixedPx.x, y: pointerPx.y - fixedPx.y }, -rotationDeg);
  const w = Math.min(width, Math.max(Math.abs(d.x), MIN * width));
  const h = Math.min(height, Math.max(Math.abs(d.y), MIN * height));
  const half = turn({ x: (Math.sign(d.x) || 1) * w / 2, y: (Math.sign(d.y) || 1) * h / 2 }, rotationDeg);
  const cx = fixedPx.x + half.x, cy = fixedPx.y + half.y;
  const rw = w / width, rh = h / height;
  return { x: clamp((cx - w / 2) / width, 0, 1 - rw), y: clamp((cy - h / 2) / height, 0, 1 - rh), w: rw, h: rh };
}

/** The oval's turn for a pointer at (dx, dy) pixels from its centre: the knob stands above it (or below, near the picture's top), and snaps upright and to quarter turns within 4 degrees. */
export function rotationFor(dx: number, dy: number, below: boolean): number {
  let deg = (Math.atan2(below ? -dx : dx, below ? dy : -dy) * 180) / Math.PI;
  for (const q of [-180, -90, 0, 90, 180]) if (Math.abs(deg - q) < 4) deg = q;
  return Math.round(deg * 10) / 10;
}

/** The oval's corner in its own frame, as a sign pair. */
const CORNER_SIGN: Record<Corner, Pt> = { nw: { x: -1, y: -1 }, ne: { x: 1, y: -1 }, sw: { x: -1, y: 1 }, se: { x: 1, y: 1 } };

async function call(method: "GET" | "PUT" | "DELETE", attemptId: number, body?: ExampleFaceMask): Promise<{ ok: true; faceMask: ExampleFaceMask | null } | { ok: false; error: string }> {
  try {
    const r = await fetch(`/api/admin/example-face-masks/${attemptId}`, {
      method,
      credentials: "include",
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = (await r.json().catch(() => null)) as { faceMask?: ExampleFaceMask | null; error?: string } | null;
    if (!r.ok || !data) return { ok: false, error: data?.error ?? `Request failed (${r.status}).` };
    return { ok: true, faceMask: data.faceMask ?? null };
  } catch {
    return { ok: false, error: "Network error: could not reach the server." };
  }
}

const pct = (v: number) => `${v * 100}%`;

/**
 * One draggable handle: a finger-sized (44px) invisible target around a
 * smaller visible mark, so it is easy to catch on an iPad.
 */
function Grip({ at, onDown, testId, cursor, title, children }: { at: Pt; onDown: (e: ReactPointerEvent) => void; testId: string; cursor: string; title?: string; children: ReactNode }) {
  return (
    <div
      className="absolute z-10 flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center touch-none"
      style={{ left: pct(at.x), top: pct(at.y), cursor }}
      onPointerDown={onDown}
      data-testid={testId}
      title={title}
    >
      {children}
    </div>
  );
}

const SQUARE = "h-[22px] w-[22px] rounded-[3px] border-2 border-black bg-white shadow";
const DOT = "h-[22px] w-[22px] rounded-full border-2 border-black shadow";

/** The editor itself: picture, live preview, the handles, Save and Clear. */
export function FaceMaskEditor({ attemptId, imageUrl }: { attemptId: number; imageUrl: string }) {
  const [saved, setSaved] = useState<ExampleFaceMask | null | undefined>(undefined);
  const [mask, setMask] = useState<ExampleFaceMask>(startingPlacement);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const frame = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const img = useRef<HTMLImageElement | null>(null);
  const drag = useRef<Drag | null>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);

  useEffect(() => {
    let off = false;
    void call("GET", attemptId).then((r) => {
      if (off) return;
      if (r.ok) { setSaved(r.faceMask); if (r.faceMask) setMask(r.faceMask); }
      else setStatus(r.error);
    });
    const i = new Image();
    i.src = imageUrl;
    const decoded = typeof i.decode === "function" ? i.decode() : new Promise<void>((ok, fail) => { i.onload = () => ok(); i.onerror = () => fail(new Error("image")); });
    void Promise.all([decoded, document.fonts?.load(`700 40px ${LABEL_FONT_FAMILY}`).catch(() => undefined)])
      .then(() => { if (!off) { img.current = i; setSize({ w: i.naturalWidth, h: i.naturalHeight }); } })
      .catch(() => { if (!off) setStatus("The picture could not be loaded."); });
    return () => { off = true; };
  }, [attemptId, imageUrl]);

  // The preview: the cut-out exactly as the public draws it, at the picture's own size.
  useEffect(() => {
    const c = canvas.current, i = img.current;
    if (!size || !c || !i) return;
    c.width = size.w;
    c.height = size.h;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(i, 0, 0);
    drawCutout(ctx, mask, c.width, c.height, labelText(null));
  }, [mask, size]);

  const at = useCallback((e: { clientX: number; clientY: number }): Pt => {
    const r = frame.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  }, []);

  const label = mask.label ?? defaultLabelBox(mask.oval);
  const rotation = mask.rotation ?? 0;
  const W = size?.w ?? 1, H = size?.h ?? 1;
  const px = maskToPixels({ ...mask, label }, W, H);
  const rel = (p: Pt): Pt => ({ x: p.x / W, y: p.y / H });
  const centre = { x: px.oval.x + px.oval.w / 2, y: px.oval.y + px.oval.h / 2 };
  const ovalCorner = (c: Corner): Pt => {
    const v = turn({ x: (CORNER_SIGN[c].x * px.oval.w) / 2, y: (CORNER_SIGN[c].y * px.oval.h) / 2 }, rotation);
    return { x: centre.x + v.x, y: centre.y + v.y };
  };
  // The rotate knob on a stalk off the oval's top (its bottom when the top would leave the picture), turning with it.
  const stalk = px.oval.h / 2 + Math.max(px.oval.h * 0.18, Math.min(W, H) * 0.07);
  const knobAbove = turn({ x: 0, y: -stalk }, rotation);
  const knobBelow = knobAbove.y + centre.y < 0 || knobAbove.x + centre.x < 0 || knobAbove.x + centre.x > W;
  const knob = { x: centre.x + (knobBelow ? -knobAbove.x : knobAbove.x), y: centre.y + (knobBelow ? -knobAbove.y : knobAbove.y) };

  function down(e: ReactPointerEvent, d: Drag | { kind: "grab"; target: "oval" | "label" } | { kind: "corner"; target: "oval" | "label"; corner: Corner }) {
    e.preventDefault();
    e.stopPropagation();
    frame.current?.setPointerCapture(e.pointerId);
    if (d.kind === "grab") drag.current = { kind: "move", target: d.target, from: at(e), box: d.target === "oval" ? mask.oval : label };
    else if (d.kind === "corner") {
      const opp: Corner = (({ nw: "se", ne: "sw", sw: "ne", se: "nw" }) as const)[d.corner];
      drag.current = d.target === "oval"
        ? { kind: "resize-oval", fixed: ovalCorner(opp) }
        : { kind: "resize", target: "label", fixed: { x: opp.includes("w") ? label.x : label.x + label.w, y: opp.includes("n") ? label.y : label.y + label.h } };
    } else drag.current = d;
  }

  function move(e: ReactPointerEvent) {
    const d = drag.current;
    if (!d) return;
    const p = at(e);
    const pp = { x: p.x * W, y: p.y * H };
    setMask((m) => {
      const lab = m.label ?? defaultLabelBox(m.oval);
      const rot = m.rotation ?? 0;
      const ovalPx = { x: m.oval.x * W, y: m.oval.y * H, w: m.oval.w * W, h: m.oval.h * H };
      switch (d.kind) {
        case "bend": return { ...m, label: lab, bend: { x: clamp(p.x), y: clamp(p.y) } };
        case "tip": return { ...m, label: lab, tip: Math.round(ellipseAngleOf(ovalPx, pp, rot) * 10) / 10 };
        case "rotate": {
          const c = { x: ovalPx.x + ovalPx.w / 2, y: ovalPx.y + ovalPx.h / 2 };
          return { ...m, label: lab, rotation: rotationFor(pp.x - c.x, pp.y - c.y, d.below) };
        }
        case "resize-oval": return { ...m, label: lab, oval: resizedOval(d.fixed, pp, rot, W, H) };
        case "resize": return { ...m, label: resizedBox(d.fixed, p) };
        case "move": {
          const box = movedBox(d.box, p.x - d.from.x, p.y - d.from.y);
          return d.target === "oval" ? { ...m, label: lab, oval: box } : { ...m, label: box };
        }
      }
    });
  }

  function up(e: ReactPointerEvent) {
    drag.current = null;
    if (frame.current?.hasPointerCapture(e.pointerId)) frame.current.releasePointerCapture(e.pointerId);
  }

  const full = (m: ExampleFaceMask | null | undefined): ExampleFaceMask | null =>
    m ? { oval: m.oval, label: m.label ?? defaultLabelBox(m.oval), bend: m.bend ?? null, rotation: m.rotation ?? null, tip: m.tip ?? null } : null;

  async function save() {
    setBusy(true);
    const r = await call("PUT", attemptId, full(mask)!);
    setBusy(false);
    if (r.ok) { setSaved(r.faceMask); setStatus("Saved. The public pictures show it now."); } else setStatus(r.error);
  }

  async function clear() {
    setBusy(true);
    const r = await call("DELETE", attemptId);
    setBusy(false);
    if (r.ok) { setSaved(null); setMask(startingPlacement()); setStatus("Cleared. The public pictures show this example untouched."); } else setStatus(r.error);
  }

  const dirty = JSON.stringify(full(saved)) !== JSON.stringify(full(mask));
  const corners: Corner[] = ["nw", "ne", "sw", "se"];
  const cursorFor = (c: Corner) => (c === "nw" || c === "se" ? "nwse-resize" : "nesw-resize");

  return (
    <div className="space-y-2 rounded-sm border border-border p-2" data-testid="face-mask-editor" data-attempt-id={attemptId}>
      <p className="text-xs text-muted-foreground">
        Drag the oval over the star&apos;s face and the label to a clear spot; resize either from its corners, and turn the oval with the round knob on its stalk. Drag the white dot on the arrow to bend it, and the orange dot on the oval&apos;s rim to swing where the arrow points in. <span className="font-semibold">Prototype.</span>
      </p>
      <div
        ref={frame}
        className="relative w-full max-w-[560px] select-none touch-none"
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
      >
        <canvas ref={canvas} className="block h-auto w-full rounded-sm" data-testid="face-mask-preview" />
        {size && (
          <>
            {/* The oval's body: drag to move. Turned with the oval. */}
            <div
              className="absolute cursor-move border-2 border-dashed border-white/90 outline outline-1 outline-black/60"
              style={{ left: pct(mask.oval.x), top: pct(mask.oval.y), width: pct(mask.oval.w), height: pct(mask.oval.h), borderRadius: "50%", transform: `rotate(${rotation}deg)` }}
              onPointerDown={(e) => down(e, { kind: "grab", target: "oval" })}
              data-testid="face-mask-oval"
              data-rotation={rotation}
            />
            <div
              className="absolute cursor-move border-2 border-dashed border-white/90 outline outline-1 outline-black/60"
              style={{ left: pct(label.x), top: pct(label.y), width: pct(label.w), height: pct(label.h), borderRadius: 4 }}
              onPointerDown={(e) => down(e, { kind: "grab", target: "label" })}
              data-testid="face-mask-label"
            />
            {/* The stalk from the oval's centre to the rotate knob. */}
            <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden>
              <line x1={centre.x} y1={centre.y} x2={knob.x} y2={knob.y} stroke="white" strokeWidth={Math.max(2, W / 300)} strokeDasharray={`${W / 120} ${W / 160}`} />
            </svg>
            <Grip at={rel(px.arrow.handle)} cursor="grab" testId="face-mask-bend" title="Drag to bend the arrow" onDown={(e) => down(e, { kind: "bend" })}>
              <div className={`${DOT} bg-white`} />
            </Grip>
            <Grip at={rel(px.arrow.end)} cursor="grab" testId="face-mask-tip" title="Drag round the oval to swing where the arrow points in" onDown={(e) => down(e, { kind: "tip" })}>
              <div className={`${DOT} bg-orange-500`} />
            </Grip>
            {corners.map((c) => (
              <Grip key={`oval-${c}`} at={rel(ovalCorner(c))} cursor={cursorFor(c)} testId={`face-mask-oval-${c}`} onDown={(e) => down(e, { kind: "corner", target: "oval", corner: c })}>
                <div className={SQUARE} style={{ transform: `rotate(${rotation}deg)` }} />
              </Grip>
            ))}
            {corners.map((c) => (
              <Grip key={`label-${c}`} cursor={cursorFor(c)} testId={`face-mask-label-${c}`}
                at={{ x: c.includes("w") ? label.x : label.x + label.w, y: c.includes("n") ? label.y : label.y + label.h }}
                onDown={(e) => down(e, { kind: "corner", target: "label", corner: c })}>
                <div className={SQUARE} />
              </Grip>
            ))}
            <Grip at={rel(knob)} cursor="grab" testId="face-mask-rotate" title="Drag to turn the oval" onDown={(e) => down(e, { kind: "rotate", below: knobBelow })}>
              <div className="flex h-7 w-7 items-center justify-center rounded-full border-2 border-black bg-white shadow">
                <RotateCw className="h-4 w-4 text-black" aria-hidden />
              </div>
            </Grip>
          </>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => void save()} disabled={busy || !size || !dirty} data-testid="face-mask-save"
          className="px-3 py-1.5 text-sm font-medium border border-primary/50 text-primary rounded-sm hover:bg-primary/10 disabled:opacity-40">
          Save placement
        </button>
        {saved && (
          <button type="button" onClick={() => void clear()} disabled={busy} data-testid="face-mask-clear"
            className="px-3 py-1.5 text-sm border border-border rounded-sm hover:bg-muted disabled:opacity-40">
            Clear
          </button>
        )}
        <button type="button" onClick={() => setMask((m) => ({ ...m, rotation: null }))} disabled={!size || rotation === 0} data-testid="face-mask-straighten"
          className="px-3 py-1.5 text-sm border border-border rounded-sm hover:bg-muted disabled:opacity-40">
          Straighten ({Math.round(rotation)}°)
        </button>
        <button type="button" onClick={() => setMask((m) => ({ ...m, bend: null, tip: null }))} disabled={!size || (mask.bend == null && mask.tip == null)} data-testid="face-mask-arrow-reset"
          className="px-3 py-1.5 text-sm border border-border rounded-sm hover:bg-muted disabled:opacity-40">
          Reset arrow
        </button>
        <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground" data-testid="face-mask-status">
          {status ?? (saved === undefined ? <><Loader2 className="h-3 w-3 animate-spin" aria-hidden /> Loading…</> : saved ? "Placed." : "No placement yet: the public sees this example untouched.")}
        </span>
      </div>
    </div>
  );
}

/** The editor behind a disclosure, mounted only once opened so a panel of many gags loads no extra pictures. */
export function FaceMaskDisclosure({ title, attemptId, imageUrl, role }: { title: string; attemptId: number; imageUrl: string; role: string }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="rounded-sm" data-testid="face-mask-details" data-role={role} onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary className="cursor-pointer text-xs font-semibold text-primary">{title}</summary>
      {open && <FaceMaskEditor attemptId={attemptId} imageUrl={imageUrl} />}
    </details>
  );
}
