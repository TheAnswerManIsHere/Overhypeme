/**
 * @purpose The Costs page's AI pause: whether new paid AI work is running or paused and why, the stop, the resume, the $25 warning, and the day's uncovered spending past which AI pauses for everyone
 * @subsystem cost-ledger
 *
 * Launch Phase 11, increment 4 (plan docs/plans/PLAN_PHASE11_SPEND_CONTROLS.md,
 * *The pause (stop and tripwire) is one state with a reason*; *Admin/User UX
 * Impact*: "paused (reason, since when, the resume button)"). Only
 * uncovered spending counts: AI cost no purchase paid for, a failed picture
 * whose bought Hypium was returned included (PLAN_AI_SPEND_ALERT.md, which
 * also puts the public site in read-only mode while AI is paused). Its own load, so a failure here never hides the
 * figures, and the figures' failure never hides the pause.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { Button } from "@/components/ui/Button";
import { AlertTriangle, Loader2, PauseCircle, PlayCircle } from "lucide-react";
import { applyReadOnlyRead, fetchReadOnlyFlag } from "@/lib/readOnlyNotice";
import { usd } from "./costsFormat";

export interface PauseStatus {
  state: {
    paused: boolean;
    reason: "stop" | "tripwire" | null;
    since: string | null;
    rearmDay: string | null;
    rearmUsd: number | null;
    /** What the tripwire saw when it tripped (UTC day, uncovered total, the figure passed); absent on an older pause. */
    trip?: { day: string; unpaidUsd: number; thresholdUsd: number } | null;
  };
  levelUsd: number;
  /** The day's uncovered spending past which the phone rings while AI keeps running. */
  warningUsd: number;
  day: string;
  unpaidTodayUsd: number;
  thresholdTodayUsd: number;
  enforcement: { enforcing: "paused" | "running" | "unconfirmed"; confirmedAt: string | null };
}

function isPauseStatus(v: unknown): v is PauseStatus {
  const s = v as Partial<PauseStatus> | null;
  return !!s && typeof s === "object" && !!s.state && typeof s.state.paused === "boolean" && typeof s.levelUsd === "number" && typeof s.warningUsd === "number";
}

/** One call to the pause's routes: the validated state, or the server's words as the error. */
async function pauseRequest(path: string, init?: RequestInit): Promise<PauseStatus> {
  const res = await fetch(path, { credentials: "include", ...init });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
  if (!isPauseStatus(body)) throw new Error("the answer was not the pause's state");
  return body;
}

/** How often the panel re-reads the pause while open: the daily limit or another admin can change it meanwhile. */
export const PAUSE_POLL_MS = 30_000;

function when(iso: string | null): string {
  return iso ? new Date(iso).toLocaleString() : "an unknown time";
}

/** The sentence that says why AI is paused. */
export function pauseSentence(s: PauseStatus): string {
  const since = `since ${when(s.state.since)}`;
  if (s.state.reason === "tripwire") {
    // The figures the trip itself saw, never today's: after midnight UTC
    // today's are a different day's, and read "$0.00, past $25.00" (#1567).
    const trip = s.state.trip;
    if (!trip) return `New paid AI work is paused by the daily limit, ${since}: that day's uncovered AI spending passed its figure.`;
    const day = trip.day === s.day ? "today's" : `${trip.day}'s (UTC)`;
    return `New paid AI work is paused by the daily limit, ${since}: ${day} uncovered AI spending reached ${usd(trip.unpaidUsd)}, past ${usd(trip.thresholdUsd)}.`;
  }
  return `New paid AI work is stopped, ${since}. Nothing on the site can use AI until it is resumed.`;
}

export function AiPausePanel({ onChanged }: { onChanged?: () => void }) {
  const [status, setStatus] = useState<PauseStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"stop" | "resume" | "level" | null>(null);
  const [confirmStop, setConfirmStop] = useState(false);
  const [level, setLevel] = useState("");
  const [saved, setSaved] = useState<string | null>(null);

  // The level last shown from the server: the field differing from it is an
  // edit in progress, which a background refresh leaves alone.
  const shownLevel = useRef<string | null>(null);
  const busyRef = useRef(false);

  const show = useCallback((body: PauseStatus, keepEdit = false) => {
    setStatus(body);
    const next = String(body.levelUsd);
    setLevel((current) => (keepEdit && shownLevel.current !== null && current !== shownLevel.current ? current : next));
    shownLevel.current = next;
    setError(null);
  }, []);

  const load = useCallback(async () => {
    try {
      show(await pauseRequest("/api/admin/costs/pause"));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [show]);

  // A background re-read: the state as it is now, an edit in progress kept,
  // and a failed read keeping what is shown (its error is for the first load).
  const refresh = useCallback(async () => {
    if (busyRef.current) return;
    try {
      const body = await pauseRequest("/api/admin/costs/pause");
      if (!busyRef.current) show(body, true);
    } catch {
      // Kept as shown; the next read tries again.
    }
  }, [show]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void refresh(), PAUSE_POLL_MS);
    const onVisible = () => { if (document.visibilityState === "visible") void refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load, refresh]);

  const send = async (what: "stop" | "resume" | "level", path: string, init: RequestInit) => {
    setBusy(what);
    busyRef.current = true;
    setSaved(null);
    try {
      const body = await pauseRequest(path, { headers: { "Content-Type": "application/json" }, ...init });
      show(body);
      setConfirmStop(false);
      if (what === "level") setSaved(`AI now pauses past ${usd(body.levelUsd)} of uncovered AI spending a day.`);
      if (what !== "level") {
        // This tab's banner follows the pause at once: the public config of the
        // server that saved it already says whether the site is read-only.
        const readOnly = await fetchReadOnlyFlag();
        if (readOnly !== null) applyReadOnlyRead(readOnly);
      }
      onChanged?.();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
      busyRef.current = false;
    }
  };

  if (!status) {
    return (
      <section id="paid-ai-work" className="p-4 rounded-lg border flex flex-col gap-2 scroll-mt-4" data-testid="costs-pause" aria-busy={!error}>
        <h2 className="text-sm font-semibold">Paid AI work</h2>
        {error
          ? (
            <div className="flex flex-col gap-2" role="alert">
              <p className="text-xs text-destructive">Whether AI is paused could not be loaded ({error}).</p>
              <Button variant="outline" size="sm" className="self-start" onClick={() => void load()}>Retry</Button>
            </div>
          )
          : <div className="h-10 rounded bg-muted animate-pulse" />}
      </section>
    );
  }

  const { state } = status;
  const nextLevel = state.reason === "tripwire" ? status.unpaidTodayUsd + status.levelUsd : null;
  const levelNumber = Number(level);
  const levelValid = level.trim() !== "" && Number.isFinite(levelNumber) && levelNumber >= 0.01 && levelNumber <= 100_000;

  return (
    <section
      id="paid-ai-work"
      className={`p-4 rounded-lg border flex flex-col gap-3 scroll-mt-4 ${state.paused ? "bg-destructive/10 border-destructive/40" : ""}`}
      data-testid="costs-pause"
    >
      <h2 className="text-sm font-semibold flex items-center gap-2">
        {state.paused ? <PauseCircle className="w-4 h-4 text-destructive" /> : <PlayCircle className="w-4 h-4 text-emerald-600" />}
        Paid AI work: {state.paused ? (state.reason === "tripwire" ? "paused by the daily limit" : "stopped") : "running"}
      </h2>

      {state.paused
        ? (
          <div className="flex flex-col gap-2" role="alert" data-testid="costs-pause-paused">
            <p className="text-sm">{pauseSentence(status)}</p>
            <p className="text-xs text-muted-foreground">
              The public site is read-only with the maintenance banner: people can browse, but not submit, upload, make anything, sign up or buy. Background jobs wait and carry on after the resume. Resuming ends it, unless read-only mode is also on under <Link href="/admin/operations#read-only" className="underline">Operations</Link>.
            </p>
            {nextLevel != null && (
              <p className="text-xs text-muted-foreground">
                After a resume, AI pauses again today at {usd(nextLevel)}: today's uncovered spending so far plus one full figure. Tomorrow (UTC) starts from the figure again.
              </p>
            )}
            <Button size="sm" className="self-start" disabled={busy != null} onClick={() => void send("resume", "/api/admin/costs/pause/resume", { method: "POST" })}>
              {busy === "resume" && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              Resume paid AI work
            </Button>
          </div>
        )
        : (
          <div className="flex flex-col gap-2" data-testid="costs-pause-running">
            <p className="text-sm">
              Uncovered AI spending today (UTC day {status.day}): <span className="font-mono">{usd(status.unpaidTodayUsd)}</span>.
              {" "}Past <span className="font-mono">{usd(status.warningUsd)}</span> your phone rings once and AI keeps running.
              {" "}Past <span className="font-mono">{usd(status.thresholdTodayUsd)}</span> AI pauses for everyone within about a minute, the public site goes read-only, and your phone rings.
            </p>
            <p className="text-xs text-muted-foreground">
              Uncovered means no purchase paid for it: free Hypium, every safety check, Max its, the site's own jobs and admin work, yours included, and a failed picture whose Hypium was returned. A delivered picture drawn on bought Hypium never counts.
              {status.thresholdTodayUsd !== status.levelUsd && ` Today's pause figure is higher than the one below because AI was resumed today.`}
            </p>
            {confirmStop
              ? (
                <div className="flex flex-col gap-2 p-3 rounded border border-destructive/40" role="alertdialog" aria-label="Stop all paid AI work?">
                  <p className="text-sm">Stop all paid AI work? The public site goes read-only with the maintenance banner until you resume.</p>
                  <div className="flex gap-2">
                    <Button size="sm" variant="danger" disabled={busy != null} onClick={() => void send("stop", "/api/admin/costs/pause/stop", { method: "POST" })}>
                      {busy === "stop" && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                      Stop paid AI work
                    </Button>
                    <Button size="sm" variant="outline" disabled={busy != null} onClick={() => setConfirmStop(false)}>Keep it running</Button>
                  </div>
                </div>
              )
              : (
                <Button size="sm" variant="outline" className="self-start" onClick={() => setConfirmStop(true)}>
                  Stop paid AI work…
                </Button>
              )}
          </div>
        )}

      <form
        className="flex flex-wrap items-end gap-2 text-xs"
        onSubmit={(e) => {
          e.preventDefault();
          if (levelValid) void send("level", "/api/admin/costs/pause/level", { method: "PUT", body: JSON.stringify({ levelUsd: levelNumber }) });
        }}
      >
        <label className="flex flex-col">
          Pause AI for everyone past this much uncovered AI spending a day, in US dollars
          <input
            className="border rounded px-2 py-1 bg-background w-40 font-mono"
            inputMode="decimal"
            value={level}
            onChange={(e) => setLevel(e.target.value)}
            aria-invalid={!levelValid}
          />
        </label>
        <Button size="sm" variant="outline" type="submit" disabled={busy != null || !levelValid || levelNumber === status.levelUsd}>
          {busy === "level" && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
          Save pause figure
        </Button>
        {!levelValid && <span className="text-destructive">From $0.01 to $100,000.</span>}
      </form>
      {saved && <p className="text-xs text-muted-foreground" role="status">{saved}</p>}

      {status.enforcement.enforcing === "unconfirmed" && (
        <p className="text-xs text-amber-700 flex items-center gap-1" role="alert">
          <AlertTriangle className="w-4 h-4" /> The server that answered could not confirm the pause state, so it is refusing new paid AI work until it can.
        </p>
      )}
      {error && <p className="text-xs text-destructive" role="alert">{error}</p>}
    </section>
  );
}
