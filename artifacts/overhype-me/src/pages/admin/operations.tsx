/**
 * @purpose The admin Operations page: whether each alert source is healthy now, the recent incidents Sentry holds, and a test alert to David's phone.
 * @subsystem operations
 *
 * Launch Phase 16 (Issue #1029; plan design A, "the in-app half"). Every read
 * that can fail says so: a first load that fails never shows a healthy page,
 * a later failure keeps the last data marked stale, and incidents Sentry
 * cannot supply read "unavailable", never "none".
 */
import { SentryDiagnostics } from "@/components/admin/SentryDiagnostics";
import { useCallback, useEffect, useRef, useState } from "react";
import { AdminLayout } from "@/components/admin/AdminLayout";
import { Button } from "@/components/ui/Button";
import { noteReadOnlySaved } from "@/lib/readOnlyNotice";
import { Link } from "wouter";
import { AlertTriangle, BellRing, CheckCircle2, ExternalLink, Loader2, RefreshCw, Timer, XCircle } from "lucide-react";

const POLL_INTERVAL_MS = 15_000;

interface Lane {
  lane: string;
  liveInstanceCount: number;
  lastScheduledAt: string | null;
  inFlightCount: number;
  stalled: boolean;
}

interface Incident {
  title: string;
  source: string;
  /** The server's label for the source. */
  label: string;
  /** Still open in Sentry; false once resolved. */
  ongoing: boolean;
  lastSeen: string;
  count: number;
  link: string;
}

type Part<T> = { status: "ok"; healthy: boolean; detail: T } | { status: "unjudgeable"; reason?: string };

interface TaskRow {
  id: string;
  label: string;
  cadenceMs: number;
  lastCompletedAt: string | null;
  dueBy: string;
  overdue: boolean;
}

interface AlertVerdict {
  checkedAt: string;
  healthy: boolean;
  tasks: Part<TaskRow[]>;
  jobs: Part<{ unclaimedQueues: string[]; held: Array<{ id: number; queue: string; heldForMs: number }> }>;
  payments: Part<{ expected: number; unprocessed: number; oldestUnprocessedAt: string | null }>;
  /** The automatic check against Stripe (launch Phase 10, increment 4); absent from a server before it. */
  reconciliation?: Part<{ open: number; oldestOpenAt: string | null }>;
  /** The Stripe delivery checks (Operations watch, Phase 1); absent from a server before them. */
  canary?: Part<{ checks: DeliveryCheckRow[] }>;
}

interface DeliveryCheckRow {
  id: string;
  label: string;
  /** never | pending | passing | failing | not_running | interrupted | asleep */
  status: string;
  reason: string | null;
  failing: boolean;
  /** No result for over two hours while this server has been up past its wake allowance. */
  overdue: boolean;
  failingSince: string | null;
  lastAttemptAt: string | null;
  lastPassAt: string | null;
  lastJudgedAt: string | null;
}

interface OperationsPayload {
  checkedAt: string;
  lanes: { status: "ok"; lanes: Lane[] } | { status: "unavailable" };
  /** The verdict the uptime check reads, with its detail. */
  alerts?: { status: "ok"; health: AlertVerdict } | { status: "unavailable" };
  incidents:
    | { status: "ok"; incidents: Incident[] }
    | { status: "unavailable"; reason: "not_configured" | "refused" | "unreachable" };
  /** Read-only mode as the server that answered is enforcing it. */
  readOnly?: ReadOnlyState;
  /** The Someone Else switch and its last change (plan PLAN_FRIEND_PHOTO_PROTECTIONS.md, increment 1). */
  someoneElse?: SomeoneElseReading;
  /** Each change of the verdict in the last 30 days (launch Phase 18, increment 2); absent from a server before it. */
  healthRecord?: HealthRecordReading;
}

interface HealthPart {
  part: string;
  state: "unhealthy" | "unjudgeable";
  reason: string;
}

interface HealthChange {
  at: string;
  verdict: "healthy" | "unhealthy" | "unjudgeable";
  failedParts: HealthPart[];
}

type HealthRecordReading =
  | { status: "ok"; transitions: HealthChange[]; unstored: HealthChange | null; sentryLink: string | null }
  | { status: "unavailable"; unstored: HealthChange | null; sentryLink: string | null };

/** The verdict's parts, in the words the uptime-check section above uses. */
const PART_LABEL: Record<string, string> = {
  lanes: "Background work",
  tasks: "Scheduled tasks",
  jobs: "Stuck jobs",
  payments: "Stripe events",
  reconciliation: "Payment check",
  canary: "Stripe delivery checks",
};

const VERDICT_LABEL: Record<HealthChange["verdict"], string> = {
  healthy: "Healthy again",
  unhealthy: "Unhealthy",
  unjudgeable: "Could not be judged",
};

function HealthChangeLine({ change }: { change: HealthChange }) {
  return (
    <>
      {change.verdict === "healthy" ? (
        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-green-600" />
      ) : (
        <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
      )}
      <span>
        <span className="font-medium">{VERDICT_LABEL[change.verdict]}</span>
        <span className="text-muted-foreground"> · {formatTime(change.at)}</span>
        {change.failedParts.map((p) => (
          <span key={p.part} className="block text-muted-foreground">
            {PART_LABEL[p.part] ?? p.part}: {p.state === "unjudgeable" ? `could not be judged (${p.reason})` : p.reason}
          </span>
        ))}
      </span>
    </>
  );
}

/**
 * The health-transition record (launch Phase 18, increment 2): every time the
 * verdict the uptime check reads changed in the last 30 days, and which parts
 * failed, newest first. A change this server could not store is said, with
 * where its diagnosis went.
 */
function HealthRecordPanel({ reading }: { reading: HealthRecordReading | undefined }) {
  if (!reading) return <p className="text-sm text-muted-foreground">This server does not keep the record yet.</p>;
  return (
    <div className="space-y-2 text-sm">
      {reading.unstored && (
        <p className="text-amber-600" data-testid="operations-health-unstored">
          A change at {formatTime(reading.unstored.at)} ({VERDICT_LABEL[reading.unstored.verdict].toLowerCase()}) could not be stored here.
          Its diagnosis was sent to Sentry instead
          {reading.sentryLink ? (
            <>
              {": "}
              <a href={reading.sentryLink} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary underline">
                open it in Sentry <ExternalLink className="h-3 w-3" />
              </a>
            </>
          ) : "."}
        </p>
      )}
      {reading.status === "unavailable" ? (
        <p className="text-destructive" data-testid="operations-health-record-unavailable">
          The record could not be read just now. This does not mean nothing changed.
        </p>
      ) : reading.transitions.length === 0 ? (
        <p className="text-muted-foreground" data-testid="operations-health-record-none">
          No change in the last 30 days.
        </p>
      ) : (
        <ul className="space-y-1" data-testid="operations-health-record">
          {reading.transitions.map((t, i) => (
            <li key={`${t.at}-${i}`} className="flex items-start gap-2">
              <HealthChangeLine change={t} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

type SomeoneElseReading = { status: "ok"; state: { on: boolean; savedAt: string | null; savedBy: string | null } } | { status: "unavailable" };

/**
 * Saving one of this page's switches, and what a failed save means (Issue
 * #1534). The server refusing (any 4xx, or its 503) says nothing changed. With
 * no answer from it, a dropped reply or a gateway's error, the change may have
 * taken effect: the state shown is unconfirmed until a newer reading replaces
 * it, and `reread` asks for one at once. Another try does not settle that
 * doubt, so it stands until a reading does.
 */
function useSwitchSave<T>(path: string, reading: unknown, reread: () => void) {
  const [saving, setSaving] = useState(false);
  const [refused, setRefused] = useState<number | null>(null);
  const [doubted, setDoubted] = useState<unknown>(null);
  // The reading on screen when the save fails, not when it was pressed: a
  // routine read landing in between may predate the change.
  const shown = useRef(reading);
  useEffect(() => { shown.current = reading; }, [reading]);
  const put = async (on: boolean, onSaved: (body: T) => void): Promise<void> => {
    setSaving(true);
    setRefused(null);
    try {
      const res = await fetch(path, {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ on }),
      });
      if (res.status === 503 || (res.status >= 400 && res.status < 500)) {
        setRefused(res.status);
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      onSaved((await res.json()) as T);
    } catch {
      setDoubted(shown.current);
      reread();
    } finally {
      setSaving(false);
    }
  };
  return { saving, refused, unconfirmed: doubted !== null && doubted === reading, put };
}

function SwitchSaveResult({ refused, unconfirmed, testId }: { refused: number | null; unconfirmed: boolean; testId: string }) {
  if (unconfirmed) {
    return (
      <p role="alert" className="text-amber-600" data-testid={`${testId}-unconfirmed`}>
        No answer came back, so the change may have taken effect. The state shown here is unconfirmed until this page reads it again.
        {refused !== null && ` The latest try was refused (HTTP ${refused}) and changed nothing.`}
      </p>
    );
  }
  return refused !== null ? (
    <p role="alert" className="text-destructive">The switch could not be saved (HTTP {refused}). Nothing changed.</p>
  ) : null;
}

/**
 * The Someone Else switch (plan PLAN_FRIEND_PHOTO_PROTECTIONS.md, increment 1):
 * whether members can make an AI Image from a friend's photo. Off by default;
 * when on, the United States only. The next request on every server follows a
 * change; a picture already started finishes.
 */
function SomeoneElsePanel({ reading, onChanged, reread }: { reading: SomeoneElseReading | undefined; onChanged: (r: SomeoneElseReading) => void; reread: () => void }) {
  const { saving, refused, unconfirmed, put } = useSwitchSave<{ someoneElse: SomeoneElseReading }>("/api/admin/operations/someone-else", reading, reread);
  if (!reading || reading.status === "unavailable") {
    return <p className="text-sm text-destructive" data-testid="someone-else-unavailable">The Someone Else switch could not be read. Members are refused while it cannot be read.</p>;
  }
  const { on, savedAt, savedBy } = reading.state;
  const save = async (next: boolean): Promise<void> => {
    if (next && !window.confirm("Turn Someone Else on? Members in the United States will be able to make an AI Image from a friend's photo.")) return;
    await put(next, (body) => onChanged(body.someoneElse));
  };
  return (
    <div className="space-y-2 text-sm" data-testid="someone-else-panel">
      <div className="flex flex-wrap items-center gap-3">
        <span className={on ? "font-semibold text-green-700" : "font-semibold text-muted-foreground"} data-testid="someone-else-state">
          {on ? "On: members in the United States can make an AI Image from a friend's photo" : "Off: nobody is offered Someone Else"}
        </span>
        <Button size="sm" variant={on ? "danger" : "primary"} disabled={saving} onClick={() => void save(!on)} data-testid="someone-else-toggle">
          {saving ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : null}
          {on ? "Turn Someone Else off" : "Turn Someone Else on"}
        </Button>
      </div>
      <SwitchSaveResult refused={refused} unconfirmed={unconfirmed} testId="someone-else" />
      <p className="text-xs text-muted-foreground" data-testid="someone-else-last-change">
        {savedAt ? `Last changed ${formatTime(savedAt)}${savedBy ? ` by ${savedBy}` : ""}.` : "Never changed: off by default."}
        {" "}Every new request follows the switch at once; an AI Image already started finishes. Me is never affected.
      </p>
    </div>
  );
}

interface ReadOnlyState {
  instanceId: string;
  /** The saved switch; the site is also read-only while `aiPaused`. */
  enforcing: "on" | "off";
  /** Paid AI work is paused, which keeps the public site read-only by itself. */
  aiPaused: boolean;
  status: "ok" | "stale" | "unavailable";
  confirmedAt: string | null;
  savedAt: string | null;
  refreshSeconds: number;
}

/**
 * The read-only switch (launch Phase 16, increment 4, plan design D). Each
 * server keeps its own copy and picks a change up within its refresh
 * interval, so the panel shows what the server that answered is enforcing.
 */
function ReadOnlyPanel({ state, onChanged, reread }: { state: ReadOnlyState | undefined; onChanged: (s: ReadOnlyState) => void; reread: () => void }) {
  const { saving, refused, unconfirmed, put } = useSwitchSave<{ readOnly: ReadOnlyState }>("/api/admin/operations/read-only", state, reread);
  if (!state) {
    return <p className="text-sm text-destructive" data-testid="read-only-unavailable">The read-only switch could not be read.</p>;
  }
  const on = state.enforcing === "on";
  const save = async (next: boolean): Promise<void> => {
    if (next && !window.confirm("Turn read-only mode on? Visitors and members will not be able to change anything until you turn it off.")) return;
    await put(next, (body) => {
      onChanged(body.readOnly);
      // The banner in this tab follows the switch at once rather than on its
      // next minute's read (Issue #1111), and a read from a server that has
      // not picked the save up yet does not undo it (Issue #1114); other tabs
      // keep the minute's pickup.
      noteReadOnlySaved(next || body.readOnly.aiPaused);
    });
  };
  return (
    <div className="space-y-2 text-sm" data-testid="read-only-panel">
      <div className="flex flex-wrap items-center gap-3">
        <span className={on ? "font-semibold text-destructive" : "font-semibold text-green-700"} data-testid="read-only-state">
          {on ? "On: new accounts, submissions, Overhypes, comments and purchases are paused" : "Off: the site is open for changes"}
        </span>
        <Button size="sm" variant={on ? "primary" : "danger"} disabled={saving} onClick={() => void save(!on)} data-testid="read-only-toggle">
          {saving ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : null}
          {on ? "Turn read-only mode off" : "Turn read-only mode on"}
        </Button>
      </div>
      {state.aiPaused && (
        <p className="text-destructive" data-testid="read-only-ai-paused">
          {on ? "Paid AI work is paused too, so the site stays read-only until you turn both off. " : "The site is read-only right now anyway, because paid AI work is paused. "}
          <Link href="/admin/costs#paid-ai-work" className="underline">Resume AI on the Costs page</Link>.
          {!on && " Turning the switch on keeps the site read-only after AI is resumed."}
        </p>
      )}
      {state.status === "stale" && (
        <p className="text-amber-600" data-testid="read-only-stale">
          Stale: this server could not re-read the switch; it is holding the last value it confirmed ({formatTime(state.confirmedAt)}).
        </p>
      )}
      {state.status === "unavailable" && (
        <p className="text-destructive" data-testid="read-only-server-unavailable">
          Unavailable: this server has never been able to read the switch, so it is refusing changes.
        </p>
      )}
      <SwitchSaveResult refused={refused} unconfirmed={unconfirmed} testId="read-only" />
      <p className="text-xs text-muted-foreground">
        While on, these carry on: browsing, personalising, saving a name and pronouns, signing in to an existing account,
        password recovery, cancelling an account deletion or a subscription, Stripe's billing page, confirming a checkout
        already paid for, admin work, background jobs and payment webhooks. Each server picks up a change within about {state.refreshSeconds} seconds. This reading is from
        server {state.instanceId.slice(0, 8)}, confirmed {formatTime(state.confirmedAt)}
        {state.savedAt ? `; last saved ${formatTime(state.savedAt)}` : ""}.
      </p>
    </div>
  );
}

function minutes(ms: number): string {
  const m = Math.round(ms / 60_000);
  return m < 1 ? "under a minute" : m < 120 ? `${m} min` : `${Math.round(m / 60)} h`;
}

const UNJUDGEABLE = "Could not be judged right now, so the uptime check is failing on it. This is not a healthy reading.";

function PartState({ healthy, testId }: { healthy: boolean | null; testId: string }) {
  if (healthy === null) return <XCircle className="h-4 w-4 text-destructive" data-testid={`${testId}-icon-unjudgeable`} />;
  return healthy ? <CheckCircle2 className="h-4 w-4 text-green-600" data-testid={`${testId}-icon-ok`} /> : <XCircle className="h-4 w-4 text-destructive" data-testid={`${testId}-icon-failing`} />;
}

/** What a check's state means when the server gave no reason of its own. */
const CHECK_STATE: Record<string, string> = {
  never: "Not run yet on this server since this release started.",
  pending: "This hour's test event was sent; waiting for Stripe to deliver it.",
  passing: "Passing.",
  failing: "Failing.",
  not_running: "Not running.",
  interrupted: "The last attempt was interrupted before it could be judged.",
  asleep: "The development app is asleep, not checked.",
};

function DeliveryCheck({ check }: { check: DeliveryCheckRow }) {
  const bad = check.failing || check.overdue;
  const times = [
    check.lastAttemptAt ? `last attempt ${formatTime(check.lastAttemptAt)}` : "no attempt yet",
    check.lastPassAt ? `last pass ${formatTime(check.lastPassAt)}` : "no pass yet",
    check.failing && check.failingSince ? `failing since ${formatTime(check.failingSince)}` : null,
  ].filter(Boolean).join("; ");
  return (
    <li data-testid={`operations-canary-${check.id}`} data-state={check.overdue ? "overdue" : check.status}>
      <span className="flex items-center gap-2 font-medium">
        <PartState healthy={!bad} testId={`operations-canary-${check.id}`} /> {check.label}
      </span>
      {check.overdue && (
        <p className="text-destructive" data-testid={`operations-canary-${check.id}-overdue`}>
          No result for over two hours: this check has stopped running.
        </p>
      )}
      <p className={check.failing ? "text-destructive" : "text-muted-foreground"} data-testid={`operations-canary-${check.id}-reason`}>
        {check.reason ?? CHECK_STATE[check.status] ?? check.status}
      </p>
      <p className="text-xs text-muted-foreground">{times}.</p>
    </li>
  );
}

function DeliveryChecks({ canary }: { canary: NonNullable<AlertVerdict["canary"]> }) {
  return (
    <div>
      <h3 className="mb-1 flex items-center gap-2 font-semibold">
        <PartState healthy={canary.status === "ok" ? canary.healthy : null} testId="operations-canary" /> Stripe delivery checks
      </h3>
      {canary.status !== "ok" ? (
        <p className="text-destructive" data-testid="operations-canary-unjudgeable">{UNJUDGEABLE}</p>
      ) : canary.detail.checks.length === 0 ? (
        <p className="text-muted-foreground" data-testid="operations-canary-none">
          No delivery check runs on this server (Stripe here is the test double).
        </p>
      ) : (
        <ul className="space-y-2" data-testid="operations-canary">
          {canary.detail.checks.map((c) => <DeliveryCheck key={c.id} check={c} />)}
        </ul>
      )}
      {canary.status === "ok" && !canary.detail.checks.some((c) => c.id === "dev_webhook_probe") && canary.detail.checks.length > 0 && (
        <p className="mt-1 text-xs text-muted-foreground" data-testid="operations-canary-probe-elsewhere">
          The outside check of the development payment address runs from production.
        </p>
      )}
    </div>
  );
}

function AlertParts({ verdict }: { verdict: AlertVerdict }) {
  const { tasks, jobs, payments, reconciliation, canary } = verdict;
  return (
    <div className="space-y-4 text-sm">
      <p data-testid="operations-alert-verdict" className={verdict.healthy ? "text-green-600" : "font-medium text-destructive"}>
        {verdict.healthy
          ? "Healthy: the uptime check reads 200."
          : "Unhealthy: the uptime check reads 503, and after three failed checks your phone rings."}
      </p>

      <div>
        <h3 className="mb-1 flex items-center gap-2 font-semibold">
          <PartState healthy={tasks.status === "ok" ? tasks.healthy : null} testId="operations-tasks" /> Recurring tasks
        </h3>
        {tasks.status !== "ok" ? (
          <p className="text-destructive">{UNJUDGEABLE}</p>
        ) : (
          <ul className="space-y-0.5" data-testid="operations-tasks">
            {tasks.detail.map((t) => (
              <li key={t.id} className={t.overdue ? "text-destructive" : undefined}>
                <span className="font-medium">{t.label}</span>
                <span className="text-muted-foreground">
                  {" "}· every {minutes(t.cadenceMs)} · last completed {formatTime(t.lastCompletedAt)}
                  {t.overdue ? ` · overdue since ${formatTime(t.dueBy)}` : ""}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div id="stuck-jobs" className="scroll-mt-4">
        <h3 className="mb-1 flex items-center gap-2 font-semibold">
          <PartState healthy={jobs.status === "ok" ? jobs.healthy : null} testId="operations-jobs" /> Stuck jobs
        </h3>
        {jobs.status !== "ok" ? (
          <p className="text-destructive">{UNJUDGEABLE}</p>
        ) : jobs.healthy ? (
          <p className="text-muted-foreground">None: every due job is being picked up, and no job is held too long.</p>
        ) : (
          <ul className="space-y-0.5 text-destructive" data-testid="operations-jobs">
            {jobs.detail.unclaimedQueues.map((q) => (
              <li key={`u-${q}`}>{q}: due jobs waiting over 30 min with nothing picked up</li>
            ))}
            {jobs.detail.held.map((h) => (
              <li key={`h-${h.id}`}>
                {h.queue} job {h.id}: held for {minutes(h.heldForMs)}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div>
        <h3 className="mb-1 flex items-center gap-2 font-semibold">
          <PartState healthy={payments.status === "ok" ? payments.healthy : null} testId="operations-payments" /> Payment webhooks
        </h3>
        {payments.status !== "ok" ? (
          <p className="text-destructive" data-testid="operations-payments-unjudgeable">
            {payments.reason === "incomplete"
              ? "Stripe holds more recent events than one check reads, so the comparison is incomplete. This is not a healthy reading."
              : UNJUDGEABLE}
          </p>
        ) : (
          <p className={payments.healthy ? "text-muted-foreground" : "text-destructive"} data-testid="operations-payments">
            {payments.detail.unprocessed === 0
              ? `Every event Stripe sent over the last week has been processed (${payments.detail.expected} checked).`
              : `${payments.detail.unprocessed} of ${payments.detail.expected} Stripe events from the last week have not been processed; the oldest is from ${formatTime(payments.detail.oldestUnprocessedAt)}.`}
          </p>
        )}
      </div>

      {reconciliation && (
        <div>
          <h3 className="mb-1 flex items-center gap-2 font-semibold">
            <PartState healthy={reconciliation.status === "ok" ? reconciliation.healthy : null} testId="operations-reconciliation" /> Payment check against Stripe
          </h3>
          {reconciliation.status !== "ok" ? (
            <p className="text-destructive" data-testid="operations-reconciliation-unjudgeable">{UNJUDGEABLE}</p>
          ) : (
            <p className={reconciliation.healthy ? "text-muted-foreground" : "text-destructive"} data-testid="operations-reconciliation">
              {reconciliation.detail.open === 0
                ? "Nothing the automatic check found is waiting."
                : `${reconciliation.detail.open} payment ${reconciliation.detail.open === 1 ? "mismatch is" : "mismatches are"} waiting, the oldest found ${formatTime(reconciliation.detail.oldestOpenAt)}. They are listed on Billing.`}
            </p>
          )}
        </div>
      )}

      {canary && <DeliveryChecks canary={canary} />}
    </div>
  );
}

/** What the spend-recording drill's answer means, in words: a drill that did not ring is a fault, never a pass. */
function spendDrillMessage({ rang, rearmed, rings }: { rang: boolean; rearmed: boolean; rings: boolean }): string {
  if (!rang) return "The alert did not fire on the third failure. That is a fault in the check, not a pass.";
  const phone = rings ? "Watch for the phone." : "This is not the live site, so the phone will not ring.";
  if (!rearmed) return `The alert fired on the third failure, but the success did not re-arm it. ${phone}`;
  return `The alert fired on the third failure and the success re-armed it. ${phone}`;
}

function formatTime(iso: string | null): string {
  if (!iso) return "never";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "unknown" : d.toLocaleString();
}

export default function AdminOperations() {
  const [data, setData] = useState<OperationsPayload | null>(null);
  const [initialError, setInitialError] = useState<string | null>(null);
  const [staleSince, setStaleSince] = useState<string | null>(null);
  const [test, setTest] = useState<
    { status: "idle" | "sending" | "failed" | "not_connected" } | { status: "sent"; rings: boolean }
  >({ status: "idle" });
  const [drill, setDrill] = useState<
    { status: "idle" | "starting" | "failed" } | { status: "started"; alreadyRunning: boolean; holdMinutes: number; alertAfterMinutes: number }
  >({ status: "idle" });
  const [crash, setCrash] = useState<{ status: "idle" | "sending" | "failed" } | { status: "sent"; rings: boolean }>({ status: "idle" });
  const [spend, setSpend] = useState<
    { status: "idle" | "running" | "failed" } | { status: "done"; rang: boolean; rearmed: boolean; rings: boolean }
  >({ status: "idle" });
  const hasData = useRef(false);
  const seq = useRef(0);
  const appliedSeq = useRef(0);

  const load = useCallback(async (): Promise<void> => {
    const mine = ++seq.current;
    try {
      const res = await fetch("/api/admin/operations", { credentials: "include" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const payload = (await res.json()) as OperationsPayload;
      if (mine < appliedSeq.current) return;
      appliedSeq.current = mine;
      setData(payload);
      hasData.current = true;
      setInitialError(null);
      setStaleSince(null);
    } catch (err) {
      if (mine < appliedSeq.current) return;
      appliedSeq.current = mine;
      const msg = err instanceof Error ? err.message : String(err);
      if (hasData.current) setStaleSince((prev) => prev ?? new Date().toISOString());
      else setInitialError(msg);
    }
  }, []);

  // After a save whose outcome was lost: a read already in flight may predate
  // the save, so none of them may be shown as the newer reading.
  const reread = useCallback((): void => {
    appliedSeq.current = seq.current + 1;
    void load();
  }, [load]);

  // No polling while the tab is hidden; a fresh read when it comes back.
  useEffect(() => {
    void load();
    const id = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, POLL_INTERVAL_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load]);

  const sendTest = async (): Promise<void> => {
    setTest({ status: "sending" });
    try {
      const res = await fetch("/api/admin/operations/test-alert", { method: "POST", credentials: "include" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { sent?: boolean; rings?: boolean };
      setTest(body.sent === true ? { status: "sent", rings: body.rings === true } : { status: "not_connected" });
    } catch {
      setTest({ status: "failed" });
    }
  };

  const startDrill = async (): Promise<void> => {
    setDrill({ status: "starting" });
    try {
      const res = await fetch("/api/admin/operations/drill", { method: "POST", credentials: "include" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { alreadyRunning: boolean; holdMinutes: number; alertAfterMinutes: number };
      setDrill({ status: "started", ...body });
    } catch {
      setDrill({ status: "failed" });
    }
  };

  const crashServer = async (): Promise<void> => {
    if (!window.confirm("End the server process now? The site stops answering for about 15 seconds while it restarts, and any request in flight on this server is dropped.")) return;
    setCrash({ status: "sending" });
    try {
      const res = await fetch("/api/admin/operations/crash-drill", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: "crash" }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { rings?: boolean };
      setCrash({ status: "sent", rings: body.rings === true });
    } catch {
      setCrash({ status: "failed" });
    }
  };

  const runSpendDrill = async (): Promise<void> => {
    if (!window.confirm("Run the spend-recording drill? Three cost writes fail on purpose and one succeeds, on this server. Nothing is paid for or recorded. On the live site your phone rings.")) return;
    setSpend({ status: "running" });
    try {
      const res = await fetch("/api/admin/operations/spend-drill", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: "spend" }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { rang?: boolean; rearmed?: boolean; rings?: boolean };
      setSpend({ status: "done", rang: body.rang === true, rearmed: body.rearmed === true, rings: body.rings === true });
    } catch {
      setSpend({ status: "failed" });
    }
  };

  return (
    <AdminLayout title="Operations">
      <div className="space-y-6">
        <p className="text-sm text-muted-foreground">
          Whether each part of the site that can fail quietly is healthy right now, and the recent incidents that rang
          your phone. Alerts go out from Sentry, so they arrive even when this page cannot load.
        </p>

        {initialError && (
          <div className="flex items-center gap-2 rounded-md border border-destructive p-3 text-sm" data-testid="operations-load-error">
            <XCircle className="h-4 w-4 text-destructive" />
            Could not read the current state ({initialError}). This is not a healthy reading.
            <Button size="sm" variant="outline" onClick={() => void load()}>
              <RefreshCw className="mr-1 h-3 w-3" /> Retry
            </Button>
          </div>
        )}
        {staleSince && (
          <div className="flex items-center gap-2 rounded-md border border-amber-500 p-3 text-sm" data-testid="operations-stale">
            <AlertTriangle className="h-4 w-4 text-amber-500" />
            Showing the last reading; refreshing has failed since {formatTime(staleSince)}.
          </div>
        )}
        {!data && !initialError && (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Reading the current state…
          </div>
        )}

        {data && (
          <>
            <section id="read-only" className="scroll-mt-4">
              <h2 className="mb-2 text-lg font-semibold">Read-only mode</h2>
              <ReadOnlyPanel state={data.readOnly} onChanged={(readOnly) => setData((d) => (d ? { ...d, readOnly } : d))} reread={reread} />
            </section>

            <section>
              <h2 className="mb-2 text-lg font-semibold">Someone Else</h2>
              <SomeoneElsePanel reading={data.someoneElse} onChanged={(someoneElse) => setData((d) => (d ? { ...d, someoneElse } : d))} reread={reread} />
            </section>

            <section id="background-work" className="scroll-mt-4">
              <h2 className="mb-2 text-lg font-semibold">Background work</h2>
              {data.lanes.status === "unavailable" ? (
                <p className="text-sm text-destructive" data-testid="operations-lanes-unavailable">
                  The background-work state could not be read. This is not a healthy reading.
                </p>
              ) : (
                <ul className="space-y-1 text-sm" data-testid="operations-lanes">
                  {data.lanes.lanes.map((l) => (
                    <li key={l.lane} className="flex items-center gap-2">
                      {l.stalled ? <XCircle className="h-4 w-4 text-destructive" /> : <CheckCircle2 className="h-4 w-4 text-green-600" />}
                      <span className="font-medium">{l.lane}</span>
                      <span className="text-muted-foreground">
                        {l.stalled ? "stopped" : "running"} · {l.liveInstanceCount} server(s) · {l.inFlightCount} in progress · last
                        scheduled {formatTime(l.lastScheduledAt)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-1 text-xs text-muted-foreground">Checked {formatTime(data.checkedAt)}.</p>
            </section>

            <section id="uptime-check" className="scroll-mt-4">
              <h2 className="mb-2 text-lg font-semibold">What the uptime check reads</h2>
              {!data.alerts || data.alerts.status !== "ok" ? (
                <p className="text-sm text-destructive" data-testid="operations-alerts-unavailable">
                  The alert verdict could not be read. This is not a healthy reading.
                </p>
              ) : (
                <AlertParts verdict={data.alerts.health} />
              )}
            </section>

            <section>
              <h2 className="mb-2 text-lg font-semibold">Health changes (last 30 days)</h2>
              <HealthRecordPanel reading={data.healthRecord} />
            </section>

            <section id="incidents" className="scroll-mt-4">
              <h2 className="mb-2 text-lg font-semibold">Recent incidents (last 7 days, live site, open and resolved)</h2>
              {data.incidents.status === "unavailable" ? (
                <p className="text-sm text-amber-600" data-testid="operations-incidents-unavailable">
                  {data.incidents.reason === "not_configured"
                    ? "Unavailable: the server has no Sentry token, so it cannot list incidents. Alerts are sent by Sentry, not by this page."
                    : data.incidents.reason === "refused"
                      ? "Unavailable: Sentry rejected the server's access key (SENTRY_API_TOKEN), so it cannot list incidents. The key needs replacing; retrying will not help. Alerts are sent by Sentry, not by this page."
                      : "Unavailable: Sentry could not be reached just now. Alerts are sent by Sentry, not by this page."}
                </p>
              ) : data.incidents.incidents.length === 0 ? (
                <p className="text-sm text-muted-foreground" data-testid="operations-incidents-none">
                  None in the last 7 days.
                </p>
              ) : (
                <ul className="space-y-1 text-sm" data-testid="operations-incidents">
                  {data.incidents.incidents.map((i) => (
                    <li key={i.link || i.title} className="flex flex-wrap items-center gap-2">
                      <span className="rounded bg-muted px-1.5 py-0.5 text-xs">{i.label}</span>
                      <span className={i.ongoing ? "text-xs font-medium text-destructive" : "text-xs text-muted-foreground"}>
                        {i.ongoing ? "ongoing" : "resolved"}
                      </span>
                      <span>{i.title}</span>
                      <span className="text-muted-foreground">
                        · {i.count}× · last {formatTime(i.lastSeen)}
                      </span>
                      {i.link && (
                        <a href={i.link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary underline">
                          Open in Sentry <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}

        <section>
          <h2 className="mb-2 text-lg font-semibold">Test the alert route</h2>
          <p className="mb-2 text-sm text-muted-foreground">
            Sends a real alert through Sentry and Pushover. On the live site your phone should ring within a minute; at
            most one test alert rings every five minutes.
          </p>
          <Button onClick={() => void sendTest()} disabled={test.status === "sending"} data-testid="operations-test-alert">
            {test.status === "sending" ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <BellRing className="mr-1 h-4 w-4" />}
            Send test alert
          </Button>
          {test.status === "sent" && (
            <p className="mt-2 text-sm" data-testid="operations-test-sent">
              Sent to Sentry.
              {test.rings ? " Your phone should ring shortly." : " This is not the live site, so it is recorded in Sentry but does not ring your phone."}
            </p>
          )}
          {test.status === "not_connected" && (
            <p className="mt-2 text-sm text-destructive" data-testid="operations-test-not-connected">
              Not sent: this server is not connected to Sentry, so no alert from it can reach your phone. Its Sentry
              connection setting is missing.
            </p>
          )}
          {test.status === "failed" && (
            <p className="mt-2 text-sm text-destructive">The test alert could not be sent. Try again in a minute.</p>
          )}
        </section>

        <section>
          <h2 className="mb-2 text-lg font-semibold">Drill: a background job that stops</h2>
          <p className="mb-2 text-sm text-muted-foreground">
            Starts a job that holds one background slot for ten minutes and does nothing else: it spends nothing and
            changes nothing. After two minutes the check above reads it as stuck; on the live site your phone rings a few
            minutes later. It ends by itself.
          </p>
          <Button variant="outline" onClick={() => void startDrill()} disabled={drill.status === "starting"} data-testid="operations-drill">
            {drill.status === "starting" ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Timer className="mr-1 h-4 w-4" />}
            Start the drill
          </Button>
          {drill.status === "started" && (
            <p className="mt-2 text-sm" data-testid="operations-drill-started">
              {drill.alreadyRunning
                ? "A drill is already running; no second one was started."
                : `Started. It reads as stuck after ${drill.alertAfterMinutes} minutes and ends after ${drill.holdMinutes}.`}
            </p>
          )}
          {drill.status === "failed" && (
            <p className="mt-2 text-sm text-destructive">The drill could not be started. Try again in a minute.</p>
          )}
        </section>

        <section>
          <h2 className="mb-2 text-lg font-semibold">Drill: the server crashes</h2>
          <p className="mb-2 text-sm text-muted-foreground">
            Ends the server process that answers, the way a real crash would: the error goes to Sentry, the process
            exits, and the platform starts it again. The site stops answering for about 15 seconds and any request in
            flight on that server is dropped. On the live site your phone rings for the error.
          </p>
          <Button variant="danger" onClick={() => void crashServer()} disabled={crash.status === "sending"} data-testid="operations-crash-drill">
            {crash.status === "sending" ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : null}
            Crash the server
          </Button>
          {crash.status === "sent" && (
            <p className="mt-2 text-sm" data-testid="operations-crash-drill-sent">
              {crash.rings
                ? "Sent. The server ends in half a second; this page reconnects when it is back. Watch for the phone."
                : "Sent. The server ends in half a second; this is not the live site, so the phone will not ring."}
            </p>
          )}
          {crash.status === "failed" && (
            <p className="mt-2 text-sm text-destructive">The crash drill could not be sent. Try again in a minute.</p>
          )}
        </section>

        <section>
          <h2 className="mb-2 text-lg font-semibold">Drill: spend could not be recorded</h2>
          <p className="mb-2 text-sm text-muted-foreground">
            Sends three cost writes that fail on purpose, then one that succeeds, through the same check that watches
            real AI spend being recorded. Three failures in a row raise the alert; the success re-arms it. No AI work is
            paid for and nothing is added to the spend record. On the live site your phone rings.
          </p>
          <Button variant="outline" onClick={() => void runSpendDrill()} disabled={spend.status === "running"} data-testid="operations-spend-drill">
            {spend.status === "running" ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : null}
            Run the spend drill
          </Button>
          {spend.status === "done" && (
            <p className={spend.rang && spend.rearmed ? "mt-2 text-sm" : "mt-2 text-sm text-destructive"} data-testid="operations-spend-drill-result">
              {spendDrillMessage(spend)}
            </p>
          )}
          {spend.status === "failed" && (
            <p className="mt-2 text-sm text-destructive">The drill could not run. Nothing was recorded; try again in a minute.</p>
          )}
        </section>

        <SentryDiagnostics />
      </div>
    </AdminLayout>
  );
}
