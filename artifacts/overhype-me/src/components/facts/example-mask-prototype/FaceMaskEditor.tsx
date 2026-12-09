/**
 * @purpose The admin's face cut-out placement on one male gag example (prototype, Issue #1733; plan docs/plans/PLAN_EXAMPLE_MASK.md): an oval in a free bounding box (drag the middle to move, a corner to resize, no fixed aspect ratio), the "{Subj} face here" label in its own box, and the cartoon arrow bent by its middle handle, previewed as the public will see it, then saved or cleared.
 * @subsystem public-site
 */
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import type { ExampleFaceMask } from "@workspace/api-client-react";
import { Loader2 } from "lucide-react";
import { drawCutout, LABEL_FONT_FAMILY } from "./drawCutout";
import { arrowPath, defaultLabelBox, labelText, type Box, type Pt } from "./geometry";

type Corner = "nw" | "ne" | "sw" | "se";
type Drag =
  | { kind: "move"; target: "oval" | "label"; from: Pt; box: Box }
  | { kind: "resize"; target: "oval" | "label"; fixed: Pt }
  | { kind: "bend" };

const MIN = 0.03;
const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));

/** A new placement: an oval in the upper middle, the label under it, the automatic bend. */
export function startingPlacement(): ExampleFaceMask {
  const oval = { x: 0.4, y: 0.18, w: 0.2, h: 0.28 };
  return { oval, label: defaultLabelBox(oval), bend: null };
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

function oppositeCorner(b: Box, c: Corner): Pt {
  return { x: c.includes("w") ? b.x + b.w : b.x, y: c.includes("n") ? b.y + b.h : b.y };
}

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

function Handles({ box, target, onDown }: { box: Box; target: "oval" | "label"; onDown: (e: ReactPointerEvent, d: { target: "oval" | "label"; corner?: Corner }) => void }) {
  const corners: [Corner, number, number][] = [["nw", box.x, box.y], ["ne", box.x + box.w, box.y], ["sw", box.x, box.y + box.h], ["se", box.x + box.w, box.y + box.h]];
  return (
    <>
      <div
        className="absolute cursor-move border-2 border-dashed border-white/90 outline outline-1 outline-black/60"
        style={{ left: pct(box.x), top: pct(box.y), width: pct(box.w), height: pct(box.h), borderRadius: target === "oval" ? "50%" : 4 }}
        onPointerDown={(e) => onDown(e, { target })}
        data-testid={`face-mask-${target}`}
      />
      {corners.map(([c, x, y]) => (
        <div
          key={c}
          className="absolute h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-sm border-2 border-black bg-white"
          style={{ left: pct(x), top: pct(y), cursor: c === "nw" || c === "se" ? "nwse-resize" : "nesw-resize" }}
          onPointerDown={(e) => onDown(e, { target, corner: c })}
          data-testid={`face-mask-${target}-${c}`}
        />
      ))}
    </>
  );
}

/** The editor itself: picture, live preview, the three handles' kinds, Save and Clear. */
export function FaceMaskEditor({ attemptId, imageUrl }: { attemptId: number; imageUrl: string }) {
  const [saved, setSaved] = useState<ExampleFaceMask | null | undefined>(undefined);
  const [mask, setMask] = useState<ExampleFaceMask>(startingPlacement);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const frame = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const img = useRef<HTMLImageElement | null>(null);
  const drag = useRef<Drag | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let off = false;
    void call("GET", attemptId).then((r) => {
      if (off) return;
      if (r.ok) { setSaved(r.faceMask); if (r.faceMask) setMask(r.faceMask); }
      else setStatus(r.error);
    });
    const i = new Image();
    i.src = imageUrl;
    void Promise.all([i.decode(), document.fonts?.load(`700 40px ${LABEL_FONT_FAMILY}`).catch(() => undefined)])
      .then(() => { if (!off) { img.current = i; setReady(true); } })
      .catch(() => { if (!off) setStatus("The picture could not be loaded."); });
    return () => { off = true; };
  }, [attemptId, imageUrl]);

  // The preview: the cut-out exactly as the public draws it, at the picture's own size.
  useEffect(() => {
    const c = canvas.current, i = img.current;
    if (!ready || !c || !i) return;
    c.width = i.naturalWidth;
    c.height = i.naturalHeight;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(i, 0, 0);
    drawCutout(ctx, mask, c.width, c.height, labelText(null));
  }, [mask, ready]);

  const at = useCallback((e: { clientX: number; clientY: number }): Pt => {
    const r = frame.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  }, []);

  const label = mask.label ?? defaultLabelBox(mask.oval);
  const handle = arrowPath(label, mask.oval, mask.bend).handle;

  function down(e: ReactPointerEvent, d: { target: "oval" | "label"; corner?: Corner } | "bend") {
    e.preventDefault();
    e.stopPropagation();
    frame.current?.setPointerCapture(e.pointerId);
    if (d === "bend") drag.current = { kind: "bend" };
    else {
      const box = d.target === "oval" ? mask.oval : label;
      drag.current = d.corner
        ? { kind: "resize", target: d.target, fixed: oppositeCorner(box, d.corner) }
        : { kind: "move", target: d.target, from: at(e), box };
    }
  }

  function move(e: ReactPointerEvent) {
    const d = drag.current;
    if (!d) return;
    const p = at(e);
    setMask((m) => {
      const lab = m.label ?? defaultLabelBox(m.oval);
      if (d.kind === "bend") return { ...m, label: lab, bend: { x: clamp(p.x), y: clamp(p.y) } };
      const box = d.kind === "move" ? movedBox(d.box, p.x - d.from.x, p.y - d.from.y) : resizedBox(d.fixed, p);
      return d.target === "oval" ? { ...m, label: lab, oval: box } : { ...m, label: box };
    });
  }

  function up(e: ReactPointerEvent) {
    drag.current = null;
    if (frame.current?.hasPointerCapture(e.pointerId)) frame.current.releasePointerCapture(e.pointerId);
  }

  async function save() {
    setBusy(true);
    const full = { ...mask, label };
    const r = await call("PUT", attemptId, full);
    setBusy(false);
    if (r.ok) { setSaved(r.faceMask); setStatus("Saved. The public pictures show it now."); } else setStatus(r.error);
  }

  async function clear() {
    setBusy(true);
    const r = await call("DELETE", attemptId);
    setBusy(false);
    if (r.ok) { setSaved(null); setMask(startingPlacement()); setStatus("Cleared. The public pictures show this example untouched."); } else setStatus(r.error);
  }

  const dirty = JSON.stringify(saved ?? null) !== JSON.stringify({ ...mask, label });

  return (
    <div className="space-y-2 rounded-sm border border-border p-2" data-testid="face-mask-editor" data-attempt-id={attemptId}>
      <p className="text-xs text-muted-foreground">
        Drag the oval over the star&apos;s face and the label to a clear spot; resize either from its corners. Drag the dot on the arrow to bend it. <span className="font-semibold">Prototype.</span>
      </p>
      <div
        ref={frame}
        className="relative w-full max-w-[560px] select-none touch-none"
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
      >
        <canvas ref={canvas} className="block h-auto w-full rounded-sm" data-testid="face-mask-preview" />
        {ready && (
          <>
            <Handles box={mask.oval} target="oval" onDown={down} />
            <Handles box={label} target="label" onDown={down} />
            <div
              className="absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 cursor-grab rounded-full border-2 border-black bg-white shadow"
              style={{ left: pct(handle.x), top: pct(handle.y) }}
              onPointerDown={(e) => down(e, "bend")}
              data-testid="face-mask-bend"
              title="Drag to bend the arrow"
            />
          </>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => void save()} disabled={busy || !ready || !dirty} data-testid="face-mask-save"
          className="px-3 py-1.5 text-sm font-medium border border-primary/50 text-primary rounded-sm hover:bg-primary/10 disabled:opacity-40">
          Save placement
        </button>
        {saved && (
          <button type="button" onClick={() => void clear()} disabled={busy} data-testid="face-mask-clear"
            className="px-3 py-1.5 text-sm border border-border rounded-sm hover:bg-muted disabled:opacity-40">
            Clear
          </button>
        )}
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
