/**
 * @purpose The admin Billing page's "Check against Stripe" panel (launch Phase 10, increment 4): the newest automatic run — when, by whom, complete or not, in which Stripe mode — every payment mismatch still waiting, each with why it was not fixed and what to do, and a Check now button that is never required.
 * @subsystem payments
 *
 * The check runs itself daily on the server (lib/stripeCheck/run.ts). This
 * panel reads its result and can start the same job; while a run is queued or
 * in progress it shows the step and how many objects have been read, and
 * re-reads every few seconds until the run ends. An incomplete run is shown
 * as incomplete, never as "nothing wrong".
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle, Loader2, RefreshCw, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/Button";

interface RunSummary {
  jobId: number | null;
  startedAt: string;
  finishedAt: string;
  actor: string;
  complete: boolean;
  incomplete: string[];
  windowFrom: string;
  windowTo: string;
  examined: number;
  findings: number;
  newItems: number;
  resolved: number;
  open: number;
  passedOverDeleted: number;
}

export interface CheckItem {
  id: number;
  objectId: string;
  kind: string;
  title: string;
  action: "repair" | "another_action" | "reread";
  sentence: string;
  explained: boolean;
  why: string;
  todo: string;
  member: { id: string; label: string } | null;
  firstSeenAt: string;
  lastVerifiedAt: string;
  notRechecked: boolean;
}

export interface CheckView {
  mode: "live" | "test";
  declared: boolean;
  lastRun: RunSummary | null;
  lastCompleteRunAt: string | null;
  running: { jobId: number; status: string; progress: { step: "reading" | "recording"; examined: number; startedAt: string } | null } | null;
  overdue: boolean;
  items: CheckItem[];
}

const POLL_MS = 3_000;

function when(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "an unknown time" : d.toLocaleString();
}

function runningLine(r: NonNullable<CheckView["running"]>): string {
  if (!r.progress) return "Queued: the check starts in a moment.";
  if (r.progress.step === "recording") return `Recording what it found (${r.progress.examined} objects read).`;
  return `Reading Stripe: ${r.progress.examined} objects read so far.`;
}

/** The one-line state of the newest run, as the plan lists the states. */
function stateLine(v: CheckView): { text: string; tone: "ok" | "warn" | "bad" } {
  if (!v.declared) return { text: "No Stripe account is declared for this mode, so the check cannot run.", tone: "bad" };
  if (!v.lastRun) return { text: "The check has not run yet. It runs by itself once a day.", tone: "warn" };
  const r = v.lastRun;
  const by = r.actor === "schedule" ? "automatically" : "by an admin";
  if (!r.complete) {
    const unavailable = r.incomplete.some((i) => i.startsWith("Stripe could not be reached"));
    return {
      text: unavailable
        ? `Stripe could not be reached when the check ran ${by} on ${when(r.finishedAt)}. Nothing was changed; the next run tries again.`
        : `The last check (${by}, ${when(r.finishedAt)}) could not read everything, so it is incomplete and resolved nothing: ${r.incomplete.slice(0, 2).join("; ")}.`,
      tone: "bad",
    };
  }
  if (v.items.length === 0) return { text: `Nothing wrong. Last checked ${by} on ${when(r.finishedAt)}: ${r.examined} payments and records compared.`, tone: "ok" };
  return { text: `${v.items.length} ${v.items.length === 1 ? "mismatch is" : "mismatches are"} waiting. Last checked ${by} on ${when(r.finishedAt)}.`, tone: "warn" };
}

export function StripeCheckPanel() {
  const [view, setView] = useState<CheckView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [starting, setStarting] = useState(false);
  const [startNote, setStartNote] = useState<{ text: string; ok: boolean } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/stripe/check", { credentials: "include", cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setView((await res.json()) as CheckView);
      setLoadError(null);
    } catch (err) {
      setLoadError(`The check against Stripe could not be loaded (${err instanceof Error ? err.message : String(err)}).`);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  // While a run is queued or in progress, re-read until it ends.
  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    if (view?.running) timer.current = setTimeout(() => void load(), POLL_MS);
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [view, load]);

  async function checkNow() {
    setStarting(true);
    setStartNote(null);
    try {
      const res = await fetch("/api/admin/stripe/check/run", { method: "POST", credentials: "include" });
      const body = (await res.json().catch(() => null)) as { started?: boolean; alreadyRunning?: boolean; error?: string } | null;
      if (res.ok) setStartNote({ text: body?.alreadyRunning ? "A check is already running; showing its progress." : "Check started.", ok: true });
      else setStartNote({ text: body?.error ?? `The check could not be started (HTTP ${res.status}).`, ok: false });
    } catch {
      setStartNote({ text: "The check could not be started: the connection was lost.", ok: false });
    } finally {
      setStarting(false);
      await load();
    }
  }

  const state = view ? stateLine(view) : null;

  return (
    <div className="bg-card border border-border rounded-lg overflow-hidden" data-testid="stripe-check-panel">
      <div className="px-5 py-4 border-b border-border flex items-center gap-3 flex-wrap">
        <ShieldCheck className="w-4 h-4 text-primary shrink-0" />
        <h2 className="font-display font-bold uppercase tracking-wide text-sm text-foreground">
          Check against Stripe{view ? ` — ${view.mode} mode` : ""}
        </h2>
        <div className="ml-auto flex items-center gap-3">
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
          </button>
          <Button
            variant="outline"
            size="sm"
            className="h-7 px-2 text-xs gap-1"
            onClick={() => void checkNow()}
            disabled={starting || !view?.declared || !!view?.running}
            data-testid="stripe-check-run"
          >
            {starting || view?.running ? <Loader2 className="w-3 h-3 animate-spin" /> : null}
            Check now
          </Button>
        </div>
      </div>

      <p className="px-5 pt-3 text-xs text-muted-foreground">
        Once a day, by itself, the site compares every payment Stripe holds for it with its own records and lists
        anything that does not match. You never need to press Check now.
      </p>

      {loadError && <p className="px-5 py-3 text-sm text-destructive" role="alert">{loadError}</p>}
      {view === null && !loadError && (
        <p className="px-5 py-3 text-sm text-muted-foreground flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</p>
      )}

      {view && (
        <div className="px-5 py-3 space-y-3">
          {view.running && (
            <p className="text-sm text-foreground flex items-center gap-2" data-testid="stripe-check-running">
              <Loader2 className="w-4 h-4 animate-spin text-primary" /> {runningLine(view.running)}
            </p>
          )}
          {startNote && (
            <p className={`text-xs ${startNote.ok ? "text-muted-foreground" : "text-destructive"}`} role={startNote.ok ? undefined : "alert"}>{startNote.text}</p>
          )}
          {state && (
            <p
              className={`text-sm flex items-start gap-2 ${state.tone === "ok" ? "text-foreground" : state.tone === "warn" ? "text-amber-600 dark:text-amber-400" : "text-destructive"}`}
              data-testid="stripe-check-state"
            >
              {state.tone === "ok" ? <CheckCircle className="w-4 h-4 mt-0.5 shrink-0 text-green-600" /> : <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />}
              <span>{state.text}</span>
            </p>
          )}
          {view.overdue && (
            <p className="text-sm text-destructive" data-testid="stripe-check-overdue">
              The check is overdue: no complete run since {view.lastCompleteRunAt ? when(view.lastCompleteRunAt) : "it started"}. The health check is reporting this too.
            </p>
          )}
          {view.lastRun?.complete && view.lastRun.passedOverDeleted > 0 && (
            <p className="text-xs text-muted-foreground">
              {view.lastRun.passedOverDeleted} {view.lastRun.passedOverDeleted === 1 ? "payment belongs" : "payments belong"} to deleted accounts and {view.lastRun.passedOverDeleted === 1 ? "was" : "were"} passed over, as intended.
            </p>
          )}

          {view.items.length > 0 && (
            <ul className="divide-y divide-border border border-border rounded-md" data-testid="stripe-check-items">
              {view.items.map((item) => (
                <li key={item.id} className="p-3 text-sm space-y-1" data-testid="stripe-check-item">
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <span className="font-semibold text-foreground">{item.title}</span>
                    <span className="text-xs text-muted-foreground">
                      {item.member ? item.member.label : "no account"} · <code className="break-all">{item.objectId}</code>
                    </span>
                  </div>
                  <p className="text-foreground">{item.sentence}</p>
                  <p className="text-xs text-muted-foreground">
                    {item.explained ? "A missed Stripe event explains this." : "No missed Stripe event explains this: a state changed with no event we could replay."}
                  </p>
                  <p className="text-xs text-muted-foreground"><span className="font-medium">Why it was not fixed:</span> {item.why}</p>
                  <p className="text-xs text-foreground"><span className="font-medium">What to do:</span> {item.todo}</p>
                  <p className="text-xs text-muted-foreground">
                    First found {when(item.firstSeenAt)}
                    {item.notRechecked ? ` · not rechecked since ${when(item.lastVerifiedAt)}` : ` · last checked ${when(item.lastVerifiedAt)}`}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
