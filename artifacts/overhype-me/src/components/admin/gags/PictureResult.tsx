/**
 * @purpose PROTOTYPE (Issue #2235; plan PLAN_FACT_GAG_WORKSPACE.md): a picture gag's result: the male, female and pet tiles, the one picture on screen and which picture it is, and every render of the gag. Looking at an old one never approves it.
 * @subsystem visual-pipeline
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, Loader2 } from "lucide-react";
import {
  GAG_EXAMPLE_KINDS, KIND_LABEL,
  type GagExample, type GagExampleKind, type GagExampleOutOfDate, type GagPictureRoles, type GagView, type RenderHistoryEntry, type RenderRole, type VisualPromptStrategyOverride,
} from "@workspace/api-zod";
import type { ReelPartText } from "@workspace/api-zod/reelDirection";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { renderHistoryApi } from "./gagApi";
import { IN_FLIGHT, historyStatusWords, roleWords } from "./RenderHistory";
import type { Version } from "../workspace/Versions";

/** A picture's official renders (D1): the live example, then the draft's pick when it differs. */
export function officialOf(r: GagPictureRoles): Array<{ role: "live" | "approved_next"; example: GagExample }> {
  const out: Array<{ role: "live" | "approved_next"; example: GagExample }> = [];
  if (r.live) out.push({ role: "live", example: r.live });
  if (r.approvedNext) out.push({ role: "approved_next", example: r.approvedNext });
  return out;
}

/**
 * What changes when a gag's renders change (a draw starting or settling, an
 * approval): the versions and an open history reload on it. Queued and drawing
 * read as one, so a draw reloads them twice, not three times.
 */
export function gagRendersKey(g: GagView): string {
  return GAG_EXAMPLE_KINDS.map((k) => {
    const r = g.roles[k];
    const status = r.working ? (IN_FLIGHT.has(r.working.status) ? "drawing" : r.working.status) : "-";
    return `${r.working?.latestAttemptId ?? "-"}:${status}:${r.live?.attemptId ?? "-"}:${r.approvedNext?.attemptId ?? "-"}`;
  }).join("|");
}

/**
 * Why a live example is out of date, in words (Issue #1368). The server reads
 * the reasons from the "Example stale" badge's own check, so the line shows
 * exactly where the badge's reason does; with a current replacement already
 * approved (Q55: 1) it says when the replacement takes over instead.
 */
function outOfDateWords(o: GagExampleOutOfDate): string {
  const provenance = o.olderEngine && o.olderPrompt
    ? `Drawn by an older engine (${o.olderEngine}) from an older prompt format.`
    : o.olderEngine
      ? `Drawn by an older engine (${o.olderEngine}).`
      : o.olderPrompt ? "Drawn from an older prompt format." : null;
  // A gag rewritten since it was drawn (Issue #1281), with or without an older engine or prompt.
  const gag = o.olderGag ? "Drawn from an earlier version of this gag." : null;
  const next = o.replacementApproved ? "Its approved replacement goes live at Publish changes." : "Draw it again to replace it.";
  return [provenance, gag, next].filter(Boolean).join(" ");
}

/**
 * A picture's state in words, when it has no image to show. An in-flight render
 * reads its progress (plan PLAN_JOB_RESUME.md §D): "Drawing…" only while the
 * image service reports the picture in progress.
 */
function statusWords(status: string, message: string | null, progress?: string | null, engineRefused = false): string {
  // The engine's content refusal is final: it is never retried, so the screen
  // says so with the engine's reason (plan PLAN_GAG_DIRECT_RENDER.md, B).
  if (status === "failed" && engineRefused) {
    return `The engine refused this picture: ${message ?? "no reason was given"}. Change the scene, then draw it again.`;
  }
  switch (progress) {
    case "queued": return "Queued…";
    case "drawing": return "Drawing…";
    case "resuming": return "Picking back up…";
    case "saving": return "Saving…";
    case "retrying": return "Retrying shortly…";
  }
  switch (status) {
    case "missing": return "Not drawn yet.";
    case "queued": return "Queued…";
    case "rendering": return "Drawing…";
    case "failed": return `Failed: ${message ?? "the render did not finish"}. Draw it again.`;
    case "blocked": return `Blocked: ${message ?? "the render was refused"}.`;
    case "done": return "Drawn, but the image is not available.";
    default: return message ?? status;
  }
}

/** The one picture on screen: a role of the chosen star, or an earlier render from the versions. */
export type Showing = { kind: GagExampleKind; role: RenderRole } | { old: RenderHistoryEntry };

/** What a star's tile opens on: the picture being worked on, else the one waiting, else the live one. */
export function firstRole(r: GagPictureRoles): RenderRole {
  if (r.working && r.working.status !== "missing") return "working";
  return r.approvedNext ? "approved_next" : r.live ? "live" : "working";
}

export interface OnScreen {
  imageUrl: string | null;
  attemptId: number | null;
  /** The working render, finished, not yet the pick: the one thing Approve may act on. */
  approvable: boolean;
  /** It is the draft's or the published pick. */
  picked: boolean;
}

/** The scene and the bubbles, which are everything that shapes a picture. */
const drawnWords = (c: VisualPromptStrategyOverride | null | undefined) =>
  JSON.stringify([c?.coreSceneOverride?.trim() ?? "", (c?.bubbles ?? []).map((b) => Object.entries(b).sort(([a], [z]) => a.localeCompare(z)))]);

export function onScreen(gag: GagView, showing: Showing, pickId: number | null): OnScreen {
  if ("old" in showing) {
    const { old } = showing;
    const picked = old.roles.some((r) => r !== "working");
    // Any finished render of the words as they are now can be the example, not only the newest.
    const sameWords = old.gag != null && drawnWords(old.gag) === drawnWords(gag.pendingContent ?? gag.approvedContent);
    return { imageUrl: old.imageUrl, attemptId: old.attemptId, picked, approvable: !picked && old.kind != null && old.status === "done" && !!old.imageUrl && sameWords };
  }
  const r = gag.roles[showing.kind];
  if (showing.role !== "working") {
    const e = showing.role === "live" ? r.live : r.approvedNext;
    return { imageUrl: e?.imageUrl ?? null, attemptId: e?.attemptId ?? null, approvable: false, picked: true };
  }
  const w = r.working;
  const picked = pickId != null && pickId === w?.latestAttemptId;
  return { imageUrl: w?.imageUrl ?? null, attemptId: w?.latestAttemptId ?? null, picked, approvable: w?.status === "done" && w.latestAttemptId != null && !!w.imageUrl && !picked };
}

/** The three stars, each with its picture and whether it is approved. */
export function KindTiles({ gag, picks, kind, onKind }: { gag: GagView; picks: Record<GagExampleKind, GagExample | null>; kind: GagExampleKind; onKind: (k: GagExampleKind) => void }) {
  return (
    <div role="group" aria-label="Which star" className="grid shrink-0 grid-cols-3 gap-1 p-1.5 group-data-[small]/result:hidden" data-testid="gag-kinds">
      {GAG_EXAMPLE_KINDS.map((k) => {
        const w = gag.roles[k].working;
        const src = (picks[k] ?? w)?.imageUrl;
        const drawing = IN_FLIGHT.has(w?.status ?? "");
        const state = picks[k] ? "Approved" : w?.status === "failed" || w?.status === "blocked" ? "Not drawn" : w?.imageUrl ? "To approve" : "Not drawn";
        return (
          <button
            key={k} type="button" onClick={() => onKind(k)} aria-pressed={k === kind} data-testid="gag-kind" data-kind={k}
            className={`flex min-h-11 min-w-0 items-center gap-2 rounded-md border p-1 text-left ${k === kind ? "border-primary bg-primary/10" : "border-border hover:bg-muted"}`}
          >
            {src ? <img src={src} alt="" className="h-9 w-9 shrink-0 rounded-sm object-cover" /> : <span className="h-9 w-9 shrink-0 rounded-sm bg-muted" />}
            <span className="min-w-0">
              <span className="block truncate text-xs font-semibold text-foreground">{KIND_LABEL[k]}</span>
              <span className={`flex items-center gap-1 truncate text-[11px] ${picks[k] ? "text-green-700 dark:text-green-400" : "text-muted-foreground"}`} data-testid="gag-kind-state">
                {drawing ? <><Loader2 className="h-3 w-3 shrink-0 animate-spin" />Drawing…</> : <>{picks[k] && <CheckCircle2 className="h-3 w-3 shrink-0" />}{state}</>}
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** The picture itself, or its state in words. */
export function Picture({ gag, showing, screen, factLive, onOpen }: { gag: GagView; showing: Showing; screen: OnScreen; factLive: boolean; onOpen: () => void }) {
  if (screen.imageUrl) {
    return (
      <button type="button" onClick={onOpen} title="Open full screen" data-testid="gag-render-open" className="flex h-full w-full items-center justify-center">
        <img src={screen.imageUrl} alt={"old" in showing ? "An earlier render" : `${KIND_LABEL[showing.kind]}: ${roleWords(showing.role, factLive).toLowerCase()}`} className="max-h-full max-w-full object-contain" />
      </button>
    );
  }
  if ("old" in showing) return <span className="p-3">{historyStatusWords(showing.old)}</span>;
  const w = gag.roles[showing.kind].working;
  const status = showing.role === "working" ? w?.status ?? "missing" : "done";
  const words = statusWords(status, w?.message ?? null, w?.progress ?? null, w?.engineRefused ?? false);
  return (
    <span className="p-3" role="status" data-testid="gag-render-status" data-refused={w?.engineRefused ? "true" : undefined}>
      {IN_FLIGHT.has(status) ? <BusyLabel>{words}</BusyLabel> : words}
    </span>
  );
}

/** Which picture this is, the others there are to look at, and whether it still matches the words. */
export function PictureNote({ gag, showing, screen, factLive, dirty, onShow }: {
  gag: GagView; showing: Showing; screen: OnScreen; factLive: boolean; dirty: boolean; onShow: (s: Showing) => void;
}) {
  const amber = "text-amber-700 dark:text-amber-400";
  if ("old" in showing) {
    const { old } = showing;
    return (
      <p className="flex flex-wrap items-center gap-x-2 text-foreground" data-testid="gag-showing">
        <span><strong>An earlier render</strong>, {(old.kind ? KIND_LABEL[old.kind] : "Custom").toLowerCase()}, {when(old.createdAt)}.</span>
        <button type="button" className="min-h-8 text-primary hover:underline" onClick={() => { const k = old.kind ?? "male"; onShow({ kind: k, role: firstRole(gag.roles[k]) }); }}>Back to the current one</button>
      </p>
    );
  }
  const { kind, role } = showing;
  const r = gag.roles[kind];
  const w = r.working;
  const official = officialOf(r);
  const working = role === "working";
  // The official roles the working render holds itself; a pick with no role of its own reads "Approved".
  const holds = working ? official.filter((o) => o.example.attemptId === screen.attemptId).map((o) => o.role) : [role as "live" | "approved_next"];
  const others: RenderRole[] = [
    ...(!working && w && w.status !== "missing" ? ["working" as const] : []),
    ...official.filter((o) => o.role !== role && o.example.attemptId !== w?.latestAttemptId).map((o) => o.role),
  ];
  const live = holds.includes("live") ? r.live : null;
  return (
    <>
      <p className="flex flex-wrap items-center gap-x-2 text-foreground">
        <strong data-testid="gag-showing">{working && !holds.length ? (screen.picked ? "Approved" : "The one you are working on") : holds.map((h) => roleWords(h, factLive)).join(" · ")}</strong>
        {others.map((o) => (
          <button key={o} type="button" onClick={() => onShow({ kind, role: o })} data-testid={`gag-show-${o}`} className="min-h-8 text-primary hover:underline">
            {o === "live" ? "See the one members see" : o === "approved_next" ? "See the one waiting to replace it" : "See the one you are working on"}
          </button>
        ))}
      </p>
      {live && r.approvedNext && <p className="text-muted-foreground" data-testid="gag-render-members-see">Members see this until you publish.</p>}
      {live?.outOfDate && <p className={amber} data-testid="gag-render-out-of-date" data-kind={kind}>{outOfDateWords(live.outOfDate)}</p>}
      {working && w?.imageUrl && (dirty || w.stale) && (
        <p className={amber} data-testid="gag-render-stale">The words have changed since this was drawn. Draw it again to see the gag as it is now.</p>
      )}
      {working && w?.imageUrl && w.engineFallback && <p className={amber} data-testid="gag-render-fallback">GPT Image refused this picture; Nano Banana drew it.</p>}
    </>
  );
}

/** The gag's renders, newest first, a page at a time; read again whenever they change. */
export function useRenders(factId: number, gagId: number, refreshKey: string) {
  const [entries, setEntries] = useState<RenderHistoryEntry[] | null>(null);
  const [older, setOlder] = useState<RenderHistoryEntry[]>([]);
  const [firstCursor, setFirstCursor] = useState<string | null>(null);
  const [olderCursor, setOlderCursor] = useState<string | null | undefined>(undefined);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [again, setAgain] = useState(0);
  useEffect(() => {
    let live = true;
    void renderHistoryApi.page(factId, gagId).then((r) => {
      if (!live) return;
      if (r.ok) { setEntries(r.data.entries); setFirstCursor(r.data.nextBefore); setError(null); } else setError(r.error);
    });
    return () => { live = false; };
  }, [factId, gagId, refreshKey, again]);
  // Where the next older page starts: after the last older page loaded, else after the first page.
  const next = olderCursor === undefined ? firstCursor : olderCursor;
  const loading = useRef(false);
  const loadOlder = useCallback(async () => {
    if (!next || loading.current) return;
    loading.current = true;
    setLoadingOlder(true);
    const r = await renderHistoryApi.page(factId, gagId, next);
    loading.current = false;
    setLoadingOlder(false);
    if (r.ok) { setOlder((o) => [...o, ...r.data.entries]); setOlderCursor(r.data.nextBefore); } else setError(r.error);
  }, [factId, gagId, next]);
  const all = useMemo(() => {
    const seen = new Set((entries ?? []).map((e) => e.attemptId));
    return [...(entries ?? []), ...older.filter((e) => !seen.has(e.attemptId))];
  }, [entries, older]);
  /** A render was deleted: drop it here and read the newest page again. */
  const dropped = useCallback(() => { setOlder([]); setOlderCursor(undefined); setAgain((n) => n + 1); }, []);
  return { entries: all, loaded: entries !== null, error, more: next != null, loadOlder, loadingOlder, dropped };
}

export function pictureWords(c: VisualPromptStrategyOverride | null): ReelPartText[] {
  return [
    { key: "scene", label: "Scene", text: c?.coreSceneOverride?.trim() ?? "" },
    { key: "bubbles", label: "Bubbles", text: (c?.bubbles ?? []).filter((b) => b.text.trim()).map((b) => `${b.entity || "No speaker"} ${b.type === "thought" ? "thinks" : "says"}: ${b.text}`).join("\n") },
  ];
}

export function renderVersions(entries: RenderHistoryEntry[]): Version[] {
  return entries.map((e) => {
    const label = e.kind ? KIND_LABEL[e.kind] : "Custom";
    const words = <span className="p-1 text-[10px] text-white">{IN_FLIGHT.has(e.status) ? <Loader2 aria-label="Drawing" className="h-4 w-4 animate-spin" /> : "No picture"}</span>;
    return {
      id: e.attemptId, label, when: when(e.createdAt), words: pictureWords(e.gag),
      mark: e.roles.includes("live") ? "✓ Live" : e.roles.includes("approved_next") ? "✓ Approved" : null,
      thumb: e.imageUrl ? <img src={e.imageUrl} alt="" loading="lazy" className="h-full w-full object-cover" /> : words,
      full: e.imageUrl ? <img src={e.imageUrl} alt={`${label}, ${when(e.createdAt)}`} className="max-h-full max-w-full object-contain" /> : words,
    };
  });
}
