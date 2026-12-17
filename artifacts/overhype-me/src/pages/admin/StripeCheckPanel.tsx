/**
 * @purpose The admin Billing page's "Check against Stripe" panel (launch Phase 10, increment 4): the newest automatic run — when, by whom, complete or not, in which Stripe mode, and what it repaired — every payment mismatch still waiting, each with why it was not fixed, what to do and Repair from Stripe where that applies, and a Check now button that is never required.
 * @subsystem payments
 *
 * The check runs itself daily on the server (lib/stripeCheck/run.ts). This
 * panel reads its result and can start the same job; while a run is queued or
 * in progress it shows the step and how many objects have been read, and
 * re-reads every few seconds until the run ends. An incomplete run is shown
 * as incomplete, never as "nothing wrong".
 *
 * Increment 4b: a run repairs what it can from Stripe by itself, so the panel
 * lists what it repaired, says when the brake on removals held some, and
 * offers Repair from Stripe on each remaining row a repair applies to — the
 * same repair, run as the admin, with no brake. Each row's button shows its
 * own running, repaired, nothing-to-change, refused and failed states.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle, ExternalLink, Loader2, RefreshCw, ShieldCheck } from "lucide-react";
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
  repaired?: number;
  brake?: { limit: number; members: number; engaged: boolean; held: string[] };
  replayed?: number;
  replayFailed?: number;
  replayWithheld?: number;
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
  repairable: boolean;
  heldByBrake: boolean;
  member: { id: string; label: string } | null;
  firstSeenAt: string;
  lastVerifiedAt: string;
  notRechecked: boolean;
  /** Where to research it in Stripe's dashboard, deepest first (Issue #1622). */
  links: Array<{ label: string; href: string }>;
}

export interface CheckView {
  mode: "live" | "test";
  declared: boolean;
  lastRun: RunSummary | null;
  lastCompleteRunAt: string | null;
  running: { jobId: number; status: string; progress: { step: "reading" | "repairing" | "recording"; examined: number; startedAt: string } | null } | null;
  overdue: boolean;
  items: CheckItem[];
  repaired: Array<{ objectId: string; kind: string; title: string; sentence: string; removed: boolean; member: { id: string; label: string } | null }>;
}

/** One row's Repair from Stripe, as it goes. */
type RepairState =
  | { state: "running" }
  | { state: "done"; text: string; ok: boolean };

const POLL_MS = 3_000;

const REPAIR_WORDS: Record<string, string> = {
  repaired: "Repaired from Stripe.",
  nothing_to_change: "Nothing to change: our record already matches Stripe.",
};

function when(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "an unknown time" : d.toLocaleString();
}

function runningLine(r: NonNullable<CheckView["running"]>): string {
  if (!r.progress) return "Queued: the check starts in a moment.";
  if (r.progress.step === "recording") return `Recording what it found (${r.progress.examined} objects read).`;
  if (r.progress.step === "repairing") return `Repairing what it found from Stripe (${r.progress.examined} objects read).`;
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
  const fixed = r.repaired ?? 0;
  const fixedWords = fixed > 0 ? ` It repaired ${fixed} from Stripe.` : "";
  if (v.items.length === 0) {
    return fixed > 0
      ? { text: `Repaired ${fixed} from Stripe, nothing remaining. Last checked ${by} on ${when(r.finishedAt)}: ${r.examined} payments and records compared.`, tone: "ok" }
      : { text: `Nothing wrong. Last checked ${by} on ${when(r.finishedAt)}: ${r.examined} payments and records compared.`, tone: "ok" };
  }
  return { text: `${v.items.length} ${v.items.length === 1 ? "mismatch is" : "mismatches are"} waiting. Last checked ${by} on ${when(r.finishedAt)}.${fixedWords}`, tone: "warn" };
}

export function StripeCheckPanel({ onChanged }: { onChanged?: () => void } = {}) {
  const [view, setView] = useState<CheckView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [starting, setStarting] = useState(false);
  const [startNote, setStartNote] = useState<{ text: string; ok: boolean } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [repairs, setRepairs] = useState<Record<number, RepairState>>({});
  // A run that was in progress and has ended has written its record: the Payment history re-reads (Issue #1275).
  const wasRunning = useRef(false);
  useEffect(() => {
    if (!view) return;
    if (wasRunning.current && !view.running) onChanged?.();
    wasRunning.current = !!view.running;
  }, [view, onChanged]);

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

  async function repair(item: CheckItem) {
    setRepairs((r) => ({ ...r, [item.id]: { state: "running" } }));
    let done: RepairState;
    try {
      const res = await fetch(`/api/admin/stripe/check/items/${item.id}/repair`, { method: "POST", credentials: "include" });
      const body = (await res.json().catch(() => null)) as { outcome?: string; reason?: string; error?: string } | null;
      if (!res.ok) done = { state: "done", text: body?.error ?? `The repair could not be run (HTTP ${res.status}).`, ok: false };
      else if (body?.outcome && REPAIR_WORDS[body.outcome]) done = { state: "done", text: REPAIR_WORDS[body.outcome]!, ok: true };
      else if (body?.outcome === "refused") done = { state: "done", text: `Refused: ${body.reason ?? "no repair from Stripe applies"}`, ok: false };
      else done = { state: "done", text: `The repair failed: ${body?.reason ?? "unknown reason"}. Nothing was changed.`, ok: false };
    } catch {
      done = { state: "done", text: "The repair could not be run: the connection was lost.", ok: false };
    }
    setRepairs((r) => ({ ...r, [item.id]: done }));
    onChanged?.();
    if (done.state === "done" && done.ok) await load();
  }

  const state = view ? stateLine(view) : null;
  const brake = view?.lastRun?.complete ? view.lastRun.brake : undefined;

  return (
    <div id="check-against-stripe" className="bg-card border border-border rounded-lg overflow-hidden scroll-mt-4" data-testid="stripe-check-panel">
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
        Once a day, by itself, the site compares every payment Stripe holds for it with its own records, repairs what it
        can from Stripe, and lists anything it could not. You never need to press Check now.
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

          {brake?.engaged && (
            <p className="text-sm text-destructive" data-testid="stripe-check-brake">
              Removals held: the last check would have removed access or Hypium from {brake.members} members, more than
              its limit of {brake.limit} a run, so it removed none. Each is listed below; confirm it in Stripe and press
              Repair from Stripe. The limit is set below, under the check.
            </p>
          )}
          {view.lastRun?.complete && ((view.lastRun.replayed ?? 0) > 0 || (view.lastRun.replayFailed ?? 0) > 0) && (
            <p className="text-xs text-muted-foreground">
              After its repairs it replayed {view.lastRun.replayed ?? 0} missed Stripe {view.lastRun.replayed === 1 ? "event" : "events"}
              {(view.lastRun.replayFailed ?? 0) > 0 ? `; ${view.lastRun.replayFailed} could not be replayed (listed under Missed Stripe events)` : ""}.
            </p>
          )}
          {view.repaired.length > 0 && (
            <details className="text-sm" data-testid="stripe-check-repaired">
              <summary className="cursor-pointer text-foreground">What the last check repaired ({view.lastRun?.repaired ?? view.repaired.length})</summary>
              <ul className="mt-2 space-y-1">
                {view.repaired.map((r) => (
                  <li key={`${r.kind}:${r.objectId}`} className="text-xs text-muted-foreground">
                    <span className="text-foreground">{r.title}</span> · {r.member ? r.member.label : "no account"} · {r.sentence}
                    {r.removed ? " (access or Hypium removed)" : ""}
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-muted-foreground">Earlier checks' repairs are under Payment history.</p>
            </details>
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
                  {item.links.length > 0 && (
                    <p className="text-xs flex flex-wrap gap-x-4 gap-y-1" data-testid="stripe-check-links">
                      {item.links.map((l) => (
                        <a key={l.href} href={l.href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
                          {l.label}
                          <ExternalLink className="w-3 h-3 shrink-0" />
                        </a>
                      ))}
                    </p>
                  )}
                  <p className="text-xs text-muted-foreground">
                    First found {when(item.firstSeenAt)}
                    {item.notRechecked ? ` · not rechecked since ${when(item.lastVerifiedAt)}` : ` · last checked ${when(item.lastVerifiedAt)}`}
                  </p>
                  {item.repairable && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 px-2 text-xs gap-1"
                        onClick={() => void repair(item)}
                        disabled={repairs[item.id]?.state === "running"}
                        data-testid="stripe-check-repair"
                      >
                        {repairs[item.id]?.state === "running" ? <Loader2 className="w-3 h-3 animate-spin" /> : null}
                        Repair from Stripe
                      </Button>
                      {repairs[item.id]?.state === "running" && <span className="text-xs text-muted-foreground">Re-reading Stripe and repairing…</span>}
                      {(() => {
                        const r = repairs[item.id];
                        return r?.state === "done"
                          ? <span className={`text-xs ${r.ok ? "text-foreground" : "text-destructive"}`} role={r.ok ? "status" : "alert"} data-testid="stripe-check-repair-result">{r.text}</span>
                          : null;
                      })()}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
