/**
 * @purpose The preview of a meme on an Overhype, drawn by the server (plan docs/plans/PLAN_OVERHYPE_WHO_2.md): the clean Overhype never reaches a browser, so its meme preview comes from `POST /api/render-preview`. Edits are coalesced and paced below the render rate limit (docs/cloudflare-rate-limits.md: 10 preview or download requests per 10 seconds per IP), leaving room for downloads; the latest edit always wins; a rate-limit answer (plain text or HTML, with Retry-After) keeps the draft, waits, and recovers from the latest state; a failed or stale preview is said so, never shown as current.
 * @subsystem meme-studio
 */
import { useEffect, useRef, useState } from "react";

export type ServerPreviewStatus = "idle" | "drawing" | "current" | "waiting" | "failed";

/** At most one request starts per this interval: five per ten seconds, half the limit. */
export const SERVER_PREVIEW_MIN_INTERVAL_MS = 2_000;
/** How long an edit settles before it is sent. */
export const SERVER_PREVIEW_DEBOUNCE_MS = 350;

export interface ServerPreview {
  /** An object URL of the latest preview the server drew, or null before the first. */
  url: string | null;
  status: ServerPreviewStatus;
}

/** `body` is the render request; null when the background is not an Overhype (the local preview draws then). */
export function useServerPreview(body: Record<string, unknown> | null): ServerPreview {
  const key = body ? JSON.stringify(body) : null;
  const [url, setUrl] = useState<string | null>(null);
  const [status, setStatus] = useState<ServerPreviewStatus>("idle");
  const latest = useRef<string | null>(null);
  const lastStart = useRef(0);
  /** A rate-limit answer's Retry-After: nothing is sent before it, whatever is edited meanwhile. */
  const retryUntil = useRef(0);
  const inFlight = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const shownKey = useRef<string | null>(null);

  useEffect(() => {
    latest.current = key;
    if (!key) { setStatus("idle"); return; }
    if (key === shownKey.current) { setStatus("current"); return; }
    setStatus((s) => (s === "waiting" ? s : "drawing"));

    const schedule = (delayMs: number) => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(run, delayMs);
    };
    const run = async () => {
      timer.current = null;
      const sending = latest.current;
      if (!sending || sending === shownKey.current) return;
      if (inFlight.current) return; // the answer in flight schedules the next
      const wait = Math.max(lastStart.current + SERVER_PREVIEW_MIN_INTERVAL_MS, retryUntil.current) - Date.now();
      if (wait > 0) { schedule(wait); return; }
      inFlight.current = true;
      lastStart.current = Date.now();
      try {
        const res = await fetch("/api/render-preview", {
          method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: sending,
        });
        if (res.status === 429) {
          // The edge's answer may be plain text or HTML: only its Retry-After is read.
          const retryAfter = Number(res.headers.get("Retry-After"));
          const delay = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 10_000;
          retryUntil.current = Date.now() + delay;
          setStatus("waiting");
          inFlight.current = false;
          schedule(delay);
          return;
        }
        if (!res.ok) throw new Error(`preview ${res.status}`);
        const blob = await res.blob();
        inFlight.current = false;
        if (sending === latest.current) {
          shownKey.current = sending;
          setUrl((old) => { if (old) URL.revokeObjectURL(old); return URL.createObjectURL(blob); });
          setStatus("current");
        } else {
          // A newer edit arrived while this one was drawn: it is never shown as current.
          schedule(0);
        }
      } catch {
        inFlight.current = false;
        if (sending === latest.current) setStatus("failed");
        schedule(SERVER_PREVIEW_MIN_INTERVAL_MS * 2);
      }
    };
    schedule(SERVER_PREVIEW_DEBOUNCE_MS);
  }, [key]);

  useEffect(() => () => {
    // Leaving the screen ends the preview: an answer still in flight finds no
    // composition to retry or resend (PR #1377, round 1). A remount's `[key]`
    // effect sets it again.
    latest.current = null;
    if (timer.current) clearTimeout(timer.current);
    setUrl((old) => { if (old) URL.revokeObjectURL(old); return null; });
  }, []);

  return { url, status };
}
