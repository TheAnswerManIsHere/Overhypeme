import { useCallback, useEffect, useRef, useState } from "react";
import { AdminLayout } from "@/components/admin/AdminLayout";
import { Button } from "@/components/ui/Button";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Loader2,
  MinusCircle,
  RefreshCw,
  SkipForward,
  XCircle,
} from "lucide-react";
import { BusyLabel } from "@/components/ui/BusyLabel";

/** Steady cadence. Never a timeout: a legitimately long job may run for an hour. */
const POLL_INTERVAL_MS = 5_000;

type DisplayStatus =
  | "pending"
  | "recovering"
  | "processing"
  | "done"
  | "failed"
  | "skipped"
  | "abandoned_no_retry";

interface QueueRow {
  queue: string;
  lane: string | null;
  pending: number;
  /** Taken back from a server that stopped mid-run (Issue #1000). */
  recovering: number;
  processing: number;
  done: number;
  failed: number;
  skipped: number;
  abandonedNoRetry: number;
  done24h: number;
  failed24h: number;
  oldestPendingAgeSeconds: number | null;
}

interface LaneRow {
  lane: string;
  intervalMs: number;
  staleThresholdMs: number;
  liveInstanceCount: number;
  lastScheduledAt: string | null;
  lastScheduledAgeSeconds: number | null;
  lastTickCompletedAt: string | null;
  inFlightCount: number;
  stalled: boolean;
}

interface HealthPayload {
  ts: string;
  queues: QueueRow[];
  lanes: LaneRow[];
  /** Picture files on the durable cleanup list, still to delete (Issue #1304). */
  storedFileDeletions?: { outstanding: number; failing: number; oldestQueuedAt: string | null };
  pictureCopies?: { jobsWaiting: number; jobsFailed: number; attemptsPending: number; attemptsAwaitingDischarge: number; failedSources: string[]; moreFailedSources?: boolean };
  friendPhotos?: { open: number; awaitingCleanup: number; failing: number };
  /** Engine cleanup of members' photos (plan PLAN_FRIEND_PHOTO_PROTECTIONS.md, intent 8). */
  engineCleanup?: {
    filesInUse: number; filesWaiting: number; filesFailing: number; filesCleaned: number;
    requestsPending: number; requestsFailing: number; requestsCleaned: number; requestsUntraceable: number;
  };
}

interface JobRow {
  id: number;
  queue: string;
  status: string;
  displayStatus: DisplayStatus;
  skipReason: string | null;
  attempts: number;
  effectiveMaxAttempts: number;
  lastError: string | null;
  nextAttemptAt: string;
  createdAt: string;
  updatedAt: string;
}

function formatAge(seconds: number | null): string {
  if (seconds == null) return "—";
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)}h`;
  return `${Math.floor(seconds / 86_400)}d`;
}

/**
 * Every state gets a word, not only a colour.
 *
 * "Skipped" and "still running" are first-class terminal states in this
 * codebase's async-status contract, never collapsed into a checkmark or an
 * error — so each renders its own icon *and* its own label.
 */
function DisplayStatusBadge({ status, skipReason }: { status: DisplayStatus; skipReason: string | null }) {
  const map: Record<DisplayStatus, { icon: typeof CheckCircle2; label: string; className: string }> = {
    pending: { icon: Clock, label: "Queued", className: "text-muted-foreground" },
    // A job its server stopped in the middle of, taken back and waiting for a
    // worker that can pick it up again (Issue #1000).
    recovering: { icon: Clock, label: "Picking back up", className: "text-amber-600" },
    processing: { icon: Loader2, label: "Working", className: "text-blue-500" },
    done: { icon: CheckCircle2, label: "Done", className: "text-green-600" },
    failed: { icon: XCircle, label: "Failed", className: "text-destructive" },
    skipped: { icon: SkipForward, label: "Skipped", className: "text-amber-600" },
    // Covers two operator stories: a queue that never retries at all, and a
    // handler that gave up deterministically before reaching its own retry
    // ceiling — "never" would misdescribe the second, since some attempts did
    // happen.
    abandoned_no_retry: { icon: MinusCircle, label: "Failed — no more retries", className: "text-destructive" },
  };
  // An unknown status (a newer server than this page) still renders, as itself.
  const { icon: Icon, label, className } = map[status] ?? { icon: Clock, label: String(status), className: "text-muted-foreground" };
  return (
    <span className={`inline-flex items-center gap-1 text-xs font-medium ${className}`}>
      <Icon className={`w-3.5 h-3.5 shrink-0 ${status === "processing" ? "animate-spin" : ""}`} />
      {label}
      {skipReason ? <span className="text-muted-foreground">({skipReason})</span> : null}
    </span>
  );
}

export default function AdminQueueHealth() {
  const [data, setData] = useState<HealthPayload | null>(null);
  /** Set only when the FIRST load fails. Distinct from a poll failure. */
  const [initialError, setInitialError] = useState<string | null>(null);
  /** Set when a poll fails after data was already on screen. */
  const [staleSince, setStaleSince] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [jobs, setJobs] = useState<Record<string, JobRow[]>>({});
  /** Per-queue, not a single shared flag — a slow response from a queue the
   * admin has since collapsed must not land as an error under whatever queue
   * happens to be open when it arrives. */
  const [jobsLoading, setJobsLoading] = useState<Record<string, boolean>>({});
  const [jobsErrors, setJobsErrors] = useState<Record<string, string | null>>({});
  const hasData = useRef(false);
  const expandedRef = useRef<string | null>(null);
  useEffect(() => {
    expandedRef.current = expanded;
  }, [expanded]);

  // Sequence numbers track which request STARTED most recently; the applied*
  // refs track which response has actually been shown. A response is
  // discarded only if a MORE RECENT response has already been applied — never
  // merely because a newer request has since started but not yet resolved.
  // Comparing against "started" instead would starve every response once
  // requests routinely run longer than the 5s poll interval: the next tick's
  // request increments the counter before even a successful slow response
  // arrives, so every response — including the only one available — reads as
  // "superseded" and gets discarded forever.
  const loadSeq = useRef(0);
  const loadAppliedSeq = useRef(0);
  const jobsSeq = useRef<Record<string, number>>({});
  const jobsAppliedSeq = useRef<Record<string, number>>({});

  const load = useCallback(async (): Promise<void> => {
    const seq = ++loadSeq.current;
    try {
      const res = await fetch("/api/admin/queue-health", { credentials: "include" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const payload = (await res.json()) as HealthPayload;
      if (seq < loadAppliedSeq.current) return; // a newer response already applied
      loadAppliedSeq.current = seq;
      setData(payload);
      hasData.current = true;
      setInitialError(null);
      setStaleSince(null);
    } catch (err) {
      if (seq < loadAppliedSeq.current) return; // a newer response already applied
      loadAppliedSeq.current = seq;
      const msg = err instanceof Error ? err.message : String(err);
      // The distinction that matters. On a FIRST-load failure we must never fall
      // through to the empty/healthy view — "all queues healthy" and "we could
      // not ask" look identical to an operator, on the one page whose entire job
      // is to reveal that something is wrong. On a LATER failure we keep the
      // last-known data but mark it stale, because stale data is useful and
      // stale data presented as current is not.
      if (hasData.current) {
        setStaleSince((prev) => prev ?? new Date().toISOString());
      } else {
        setInitialError(msg);
      }
    }
  }, []);

  const loadJobs = useCallback(async (queue: string): Promise<void> => {
    const seq = (jobsSeq.current[queue] ?? 0) + 1;
    jobsSeq.current[queue] = seq;
    setJobsLoading((prev) => ({ ...prev, [queue]: true }));
    try {
      const res = await fetch(
        `/api/admin/queue-health/jobs?queue=${encodeURIComponent(queue)}&limit=25`,
        { credentials: "include" },
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const payload = (await res.json()) as { rows: JobRow[] };
      if (seq < (jobsAppliedSeq.current[queue] ?? 0)) return; // a newer response already applied
      jobsAppliedSeq.current[queue] = seq;
      setJobs((prev) => ({ ...prev, [queue]: payload.rows }));
      setJobsErrors((prev) => ({ ...prev, [queue]: null }));
      setJobsLoading((prev) => ({ ...prev, [queue]: false }));
    } catch (err) {
      if (seq < (jobsAppliedSeq.current[queue] ?? 0)) return;
      jobsAppliedSeq.current[queue] = seq;
      setJobsErrors((prev) => ({ ...prev, [queue]: err instanceof Error ? err.message : String(err) }));
      setJobsLoading((prev) => ({ ...prev, [queue]: false }));
    }
  }, []);

  useEffect(() => {
    void load();
    // Polling never stops on failure — it keeps retrying, because the backend's
    // retry/maxAttempts is what fails a job, not the UI giving up. It also
    // refreshes whichever queue is currently expanded, via a ref rather than an
    // effect dependency — restarting the 5s timer every time the admin
    // expands/collapses a row would desync the two altitudes' cadences.
    const handle = setInterval(() => {
      void load();
      if (expandedRef.current) void loadJobs(expandedRef.current);
    }, POLL_INTERVAL_MS);
    return () => clearInterval(handle);
  }, [load, loadJobs]);

  const toggle = useCallback((queue: string): void => {
    setExpanded((prev) => {
      const next = prev === queue ? null : queue;
      if (next) void loadJobs(next);
      return next;
    });
  }, [loadJobs]);

  // ── Initial-load failure: an explicit error state with a retry ────────────
  if (initialError !== null) {
    return (
      <AdminLayout title="Queue Health">
        <div className="p-6 rounded-lg bg-destructive/10 border border-destructive/30 flex flex-col gap-3">
          <div className="flex items-center gap-2 text-destructive">
            <AlertTriangle className="w-5 h-5 shrink-0" />
            <span className="font-semibold text-sm">Could not load queue health</span>
          </div>
          <p className="text-xs text-muted-foreground">
            This is <strong>not</strong> the same as the queues being healthy — we were unable to ask.
            ({initialError})
          </p>
          <Button onClick={() => void load()} variant="outline" size="sm" className="self-start">
            <RefreshCw className="w-4 h-4 mr-2" /> Retry
          </Button>
        </div>
      </AdminLayout>
    );
  }

  // ── First load in flight: a skeleton, not a spinner over the whole page ───
  if (data === null) {
    return (
      <AdminLayout title="Queue Health">
        <div className="flex flex-col gap-2" aria-busy="true">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="h-14 rounded-lg bg-muted animate-pulse" />
          ))}
        </div>
      </AdminLayout>
    );
  }

  const stalledLanes = data.lanes.filter((l) => l.stalled);
  const busyQueues = data.queues.filter(
    (q) => q.pending > 0 || (q.recovering ?? 0) > 0 || q.processing > 0 || q.failed > 0 || q.abandonedNoRetry > 0,
  );

  return (
    <AdminLayout title="Queue Health">
      <div className="flex flex-col gap-4">
        {staleSince !== null && (
          <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600" />
            <span>
              <strong>Showing data from {new Date(data.ts).toLocaleTimeString()}</strong> — the last refresh
              failed and we are still retrying. These numbers are not current.
            </span>
          </div>
        )}

        {/* Deleted pictures whose files are still being removed: the durable
            cleanup list (Issue #1304). Said in words, failures included. */}
        {data.storedFileDeletions && (
          <section className="flex flex-col gap-1" data-testid="stored-file-deletions">
            <h2 className="text-sm font-semibold">Deleted picture files</h2>
            {data.storedFileDeletions.outstanding === 0 ? (
              <p className="text-xs text-muted-foreground">Every deleted picture's file has been removed.</p>
            ) : (
              <p className={`text-xs ${data.storedFileDeletions.failing > 0 ? "text-amber-700" : "text-muted-foreground"}`}>
                {data.storedFileDeletions.outstanding} picture file{data.storedFileDeletions.outstanding === 1 ? " is" : "s are"} still
                being removed
                {data.storedFileDeletions.failing > 0
                  ? `; ${data.storedFileDeletions.failing} failed at least once and ${data.storedFileDeletions.failing === 1 ? "is" : "are"} retried every hour`
                  : ""}
                {data.storedFileDeletions.oldestQueuedAt
                  ? `. The oldest has waited since ${new Date(data.storedFileDeletions.oldestQueuedAt).toLocaleString()}.`
                  : "."}
              </p>
            )}
          </section>
        )}

        {/* Screen-size copies (Issue #2017): smaller copies of pictures still to
            make, failing, or left by a stopped worker. Said in words. */}
        {data.pictureCopies && (
          <section className="flex flex-col gap-1" data-testid="picture-copies">
            <h2 className="text-sm font-semibold">Screen-size copies</h2>
            {data.pictureCopies.jobsWaiting === 0 && data.pictureCopies.failedSources.length === 0 && data.pictureCopies.attemptsAwaitingDischarge === 0 ? (
              <p className="text-xs text-muted-foreground">Every picture's smaller copies are made.</p>
            ) : (
              <p className={`text-xs ${data.pictureCopies.failedSources.length > 0 ? "text-amber-700" : "text-muted-foreground"}`}>
                {data.pictureCopies.jobsWaiting} picture{data.pictureCopies.jobsWaiting === 1 ? " is" : "s are"} waiting for smaller copies
                {data.pictureCopies.failedSources.length > 0
                  ? `; ${data.pictureCopies.moreFailedSources ? `more than ${data.pictureCopies.failedSources.length}` : data.pictureCopies.failedSources.length} still failed after every retry and load full size until fixed${data.pictureCopies.moreFailedSources ? ` (the newest ${data.pictureCopies.failedSources.length} are listed)` : ""}`
                  : ""}
                {data.pictureCopies.attemptsAwaitingDischarge > 0
                  ? `; ${data.pictureCopies.attemptsAwaitingDischarge} unfinished cop${data.pictureCopies.attemptsAwaitingDischarge === 1 ? "y is" : "ies are"} being cleaned up`
                  : ""}.
              </p>
            )}
            {data.pictureCopies.failedSources.length > 0 && (
              <ul className="text-xs text-amber-700 list-disc pl-4" data-testid="picture-copies-failed">
                {data.pictureCopies.failedSources.map((p) => <li key={p} className="break-all">{p}</li>)}
              </ul>
            )}
          </section>
        )}

        {/* Friend's photos (plan PLAN_OVERHYPE_WHO.md, C3): each is used for one
            AI Image and then deleted. Said in words, failures included. */}
        {data.friendPhotos && (
          <section className="flex flex-col gap-1" data-testid="friend-photos">
            <h2 className="text-sm font-semibold">Friend's photos</h2>
            <p className={`text-xs ${data.friendPhotos.failing > 0 ? "text-amber-700" : "text-muted-foreground"}`}>
              {data.friendPhotos.open} still open for their AI Image; {data.friendPhotos.awaitingCleanup} closed and waiting to be deleted
              {data.friendPhotos.failing > 0 ? `; ${data.friendPhotos.failing} failed to delete at least once and ${data.friendPhotos.failing === 1 ? "is" : "are"} retried every minute` : ""}.
            </p>
          </section>
        )}

        {/* Engine cleanup (plan PLAN_FRIEND_PHOTO_PROTECTIONS.md, intent 8): every copy
            of a member's photo at the image engine, and every request made with
            one, deleted there once its use ends. Said in words, failures included. */}
        {data.engineCleanup && (
          <section className="flex flex-col gap-1" data-testid="engine-cleanup">
            <h2 className="text-sm font-semibold">Members' photos held by our image service (fal.ai)</h2>
            <p className="text-xs text-muted-foreground">
              To draw an AI Image, we send a copy of the member's photo to fal.ai, the service that runs our image
              models. fal.ai also keeps a record of each drawing request, which includes the photo and the pictures it
              drew. We delete both at fal.ai once they are no longer needed, so no member's photo is left there. A
              cleanup runs every 5 minutes.
            </p>
            <p className="text-xs text-muted-foreground">
              <strong>When to worry:</strong> if the "could not be deleted" numbers stay above zero for more than an
              hour, or the "waiting to be deleted" numbers keep growing, the cleanup has stalled and needs looking at.
            </p>
            <p className={`text-xs ${data.engineCleanup.filesFailing > 0 ? "text-amber-700" : "text-muted-foreground"}`}>
              <strong>Copies of members' photos sent to fal.ai:</strong> {data.engineCleanup.filesInUse} still needed (an AI Image is still being drawn from it, or it was sent for a photo check and is kept for up to 3 days),{" "}
              {data.engineCleanup.filesWaiting} no longer needed and waiting to be deleted, {data.engineCleanup.filesCleaned} deleted so far
              {data.engineCleanup.filesFailing > 0 ? `; ${data.engineCleanup.filesFailing} could not be deleted yet; we try again every 10 minutes` : ""}.
            </p>
            <p className={`text-xs ${data.engineCleanup.requestsFailing > 0 ? "text-amber-700" : "text-muted-foreground"}`}>
              <strong>Drawing requests kept by fal.ai</strong> (each holds the photo and the pictures drawn from it): {data.engineCleanup.requestsPending} still to be deleted (being drawn, or finished and waiting for the next cleanup),{" "}
              {data.engineCleanup.requestsCleaned} deleted so far
              {data.engineCleanup.requestsFailing > 0 ? `; ${data.engineCleanup.requestsFailing} could not be deleted yet; we try again every 10 minutes` : ""}
              {data.engineCleanup.requestsUntraceable > 0 ? `; ${data.engineCleanup.requestsUntraceable} could not be traced back to fal.ai, so we can't delete them; fal.ai removes them by itself within 90 days` : ""}.
            </p>
          </section>
        )}

        {/* Lane liveness. A stale lane is called out IN WORDS, not by colour alone. */}
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold flex items-center gap-2">
            <Activity className="w-4 h-4" /> Worker lanes
          </h2>
          {stalledLanes.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              All lanes are being scheduled. Last checked {new Date(data.ts).toLocaleTimeString()}.
            </p>
          ) : (
            <div className="p-3 rounded-lg bg-destructive/10 border border-destructive/30 text-xs">
              <strong className="text-destructive">
                {stalledLanes.length} lane{stalledLanes.length === 1 ? "" : "s"} not being scheduled by any live
                worker:
              </strong>{" "}
              {stalledLanes.map((l) => l.lane).join(", ")}. Queued work in {stalledLanes.length === 1 ? "it" : "them"}{" "}
              is not moving.
            </div>
          )}
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {data.lanes.map((l) => (
              <div key={l.lane} className="p-3 rounded-lg border bg-card flex flex-col gap-1">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs">{l.lane}</span>
                  {l.stalled ? (
                    <span className="text-xs font-medium text-destructive">Not scheduling</span>
                  ) : (
                    <span className="text-xs font-medium text-green-600">Scheduling</span>
                  )}
                </div>
                <div className="text-xs text-muted-foreground">
                  {l.liveInstanceCount} live instance{l.liveInstanceCount === 1 ? "" : "s"} · last fire{" "}
                  {formatAge(l.lastScheduledAgeSeconds)} ago · {l.inFlightCount} in flight
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Aggregate altitude, one row per queue, with per-item detail on expand. */}
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold">Queues</h2>
          {busyQueues.length === 0 && (
            <p className="text-xs text-muted-foreground">
              No queue has pending, working or failed items. Last checked{" "}
              {new Date(data.ts).toLocaleTimeString()}.
            </p>
          )}
          <div className="flex flex-col gap-1">
            {data.queues.map((q) => {
              const isOpen = expanded === q.queue;
              return (
                <div key={q.queue} className="rounded-lg border bg-card">
                  <button
                    type="button"
                    onClick={() => toggle(q.queue)}
                    className="w-full px-3 py-2 flex items-center gap-2 text-left hover:bg-muted/50 rounded-lg"
                    aria-expanded={isOpen}
                  >
                    {isOpen ? (
                      <ChevronDown className="w-4 h-4 shrink-0" />
                    ) : (
                      <ChevronRight className="w-4 h-4 shrink-0" />
                    )}
                    <span className="font-mono text-xs shrink-0">{q.queue}</span>
                    <span className="text-xs text-muted-foreground truncate">
                      {q.pending} queued · {(q.recovering ?? 0) > 0 ? `${q.recovering} picking back up · ` : ""}{q.processing} working · {q.done} done · {q.failed} failed
                      {q.skipped > 0 ? ` · ${q.skipped} skipped` : ""}
                      {/* Same wording as the per-item badge, and for the same reason: this
                          also counts a terminalFailure() that gave up after SOME retries, not
                          only a first-attempt failure, so "never retried" would misdescribe it. */}
                      {q.abandonedNoRetry > 0 ? ` · ${q.abandonedNoRetry} no more retries` : ""}
                      {q.oldestPendingAgeSeconds != null
                        ? ` · oldest ${formatAge(q.oldestPendingAgeSeconds)}`
                        : ""}
                      {" · 24h: "}
                      {q.done24h} done / {q.failed24h} failed
                    </span>
                  </button>
                  {isOpen && (
                    <div className="px-3 pb-3 border-t pt-2 flex flex-col gap-1">
                      {jobsLoading[q.queue] && !(q.queue in jobs) && (
                        <p className="text-xs text-muted-foreground"><BusyLabel>Loading…</BusyLabel></p>
                      )}
                      {jobsErrors[q.queue] != null && (
                        <p className="text-xs text-destructive">Could not load items: {jobsErrors[q.queue]}</p>
                      )}
                      {/* Empty only once THIS queue has actually completed a load — `q.queue in
                          jobs` is the "loaded at least once" signal, distinct from an in-flight
                          request that hasn't resolved yet. */}
                      {q.queue in jobs && !jobsLoading[q.queue] && jobsErrors[q.queue] == null
                        && (jobs[q.queue] ?? []).length === 0 && (
                        <p className="text-xs text-muted-foreground">No items in this queue.</p>
                      )}
                      {(jobs[q.queue] ?? []).map((j) => (
                        <div key={j.id} className="flex items-start gap-3 py-1 text-xs">
                          <span className="font-mono text-muted-foreground shrink-0">#{j.id}</span>
                          <DisplayStatusBadge status={j.displayStatus} skipReason={j.skipReason} />
                          <span className="text-muted-foreground shrink-0">
                            {j.attempts}/{j.effectiveMaxAttempts}
                          </span>
                          {j.lastError ? (
                            <span className="text-destructive/80 truncate">{j.lastError}</span>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </AdminLayout>
  );
}
