/**
 * @purpose The admin Safety screen (launch Phase 14, increments 7 and 7b.2): every child-safety case with its state in words — needs filing, queued or being sent to NCMEC, retrying (with the error), failed, in manual handling, waiting on you, filed (NCMEC's number, and whether NCMEC issued it or it was typed), on hold, evidence deleted — and its actions: record a filing, hold, retry, send to NCMEC's test system, take into manual handling and back, settle a report NCMEC may already hold; plus the filing switch panel (connectivity check, the test-filing acknowledgement, the switches). It never shows content or where evidence is stored.
 * @subsystem legal-safety
 */
import { useCallback, useEffect, useState } from "react";
import { useSearch } from "wouter";
import { AdminLayout } from "@/components/admin/AdminLayout";
import { Button } from "@/components/ui/Button";
import { AlertTriangle, CheckCircle2, Clock, Hand, Loader2, Lock, RefreshCw, Send, Trash2 } from "lucide-react";

export /** One file of a case, in words: never where it is stored. */
interface CaseFile {
  number: number;
  label: string;
  state: "held" | "gone" | "deleted";
  deletedAt: string | null;
  goneInReport: string | null;
  addedAt: string | null;
  addedAfterFiling: boolean;
}

interface SafetyCase {
  id: number;
  createdAt: string;
  filingStatus: "needs_filing" | "filed" | "not_reportable";
  filedAt: string | null;
  ncmecReportId: string | null;
  filedBy?: "automated" | "manual" | null;
  onHold: boolean;
  holdReason: string | null;
  evidenceRetentionUntil: string | null;
  evidenceDeletedAt: string | null;
  evidenceDeletionFailed: boolean;
  files: CaseFile[];
  lastAlertedAt: string | null;
  report: {
    incidentAt: string;
    matchSource: string;
    uploaderEmail: string | null;
    uploaderDisplayName: string | null;
    uploaderAccountId: string | null;
    ipAddress: string | null;
    userAgent: string | null;
    accountDeleted: boolean;
  };
  automation?: CaseAutomation | null;
}

export type AutomationState =
  | "manual_handling" | "identity_unresolved" | "test_attempt_uncertain" | "submission_disabled"
  | "test_mode_not_submitted" | "test_mode_submitted" | "awaiting_reconciliation" | "in_flight"
  | "filed" | "failed" | "not_reportable";

export interface CaseAutomation {
  state: AutomationState;
  liveJob: "queued" | "running" | null;
  liveJobMode: "production" | "test" | null;
  retrying: boolean;
  attempts: number;
  lastError: string | null;
  lastErrorAt: string | null;
  heldReportId: string | null;
  manualHandlingSince: string | null;
  test: {
    reportId: string | null; submittedAt: string | null; startedAt: string | null; uncertain: boolean;
    lastSend: { outcome: "completed" | "failed" | "not_sent" | "not_completed"; reason: string | null; at: string | null } | null;
  };
}

export interface FilingPanel {
  submissionEnabled: boolean;
  environment: "test" | "production";
  publishedApp: boolean;
  credentialsConfigured: boolean;
  reportingContactConfigured: boolean;
  testAcknowledged: { testReportId: string; at: string; by: string } | null;
  inFlight: number;
  productionBlockers: string[];
}

export interface SafetySummary {
  needsFiling: number;
  casesLast90Days: number;
  automationTrigger: number;
  automationTriggerPassed: boolean;
  lastSuccessfulRunAt: string | null;
  lastRunAt: string | null;
  lastRunOk: boolean | null;
  safetyAlertAddress: string;
}

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "—");
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : "—");
const daysSince = (iso: string) => Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000));
/** Today in the admin's own time zone, as YYYY-MM-DD (an evening in the US is already tomorrow in UTC). */
const today = () => new Date().toLocaleDateString("en-CA");

/** Where a case stands, for the counts above the cards: from the same function that words each card, so the two cannot disagree. */
export type CaseBucket = "sending" | "test_sending" | "retrying" | "failed" | "waiting_on_you" | "waiting_for_switch" | "filed" | "closed";

export const BUCKET_WORDS: Record<CaseBucket, string> = {
  sending: "Queued or being sent",
  test_sending: "Test sends running",
  retrying: "Retrying",
  failed: "Failed",
  waiting_on_you: "Waiting on you",
  waiting_for_switch: "Waiting for automatic filing",
  filed: "Filed",
  closed: "Not reportable or evidence deleted",
};

/** The one-line state of a case, with its colour, icon and bucket. Every state has words, not only a colour. */
export function caseState(c: SafetyCase): { label: string; className: string; icon: typeof Clock; bucket: CaseBucket } {
  if (c.evidenceDeletedAt) return { label: `Evidence deleted ${day(c.evidenceDeletedAt)}`, className: "text-muted-foreground", icon: Trash2, bucket: "closed" };
  if (c.filingStatus === "not_reportable") return { label: "Recorded as not reportable", className: "text-muted-foreground", icon: CheckCircle2, bucket: "closed" };
  if (c.filingStatus === "filed") {
    const how = c.filedBy === "automated" ? "filed automatically" : "filed by hand";
    return { label: `Filed ${day(c.filedAt)}${c.ncmecReportId ? ` — NCMEC ${c.ncmecReportId}` : ""} (${how})`, className: "text-green-600", icon: CheckCircle2, bucket: "filed" };
  }
  const a = c.automation;
  const waited = `waiting ${daysSince(c.createdAt)} day(s)`;
  const urgent = "text-destructive";
  if (a?.heldReportId) return { label: `Waiting on you — NCMEC may already hold report ${a.heldReportId}; settle it before anything else`, className: urgent, icon: AlertTriangle, bucket: "waiting_on_you" };
  switch (a?.state) {
    case "failed": return { label: `Failed — ${a.lastError ?? "no reason recorded"}`, className: urgent, icon: AlertTriangle, bucket: "failed" };
    case "manual_handling": return { label: `In manual handling — file it on NCMEC's form, then record it (${waited})`, className: urgent, icon: Hand, bucket: "waiting_on_you" };
    case "identity_unresolved": return { label: `Waiting on you — the uploader's details were not captured (${waited})`, className: urgent, icon: AlertTriangle, bucket: "waiting_on_you" };
    case "test_attempt_uncertain": return { label: "Waiting on you — a test send did not report back", className: urgent, icon: AlertTriangle, bucket: "waiting_on_you" };
    case "in_flight":
      if (a.retrying) return { label: `Retrying — last error: ${a.lastError ?? "unknown"} (${waited})`, className: "text-amber-600", icon: Clock, bucket: "retrying" };
      if (a.liveJobMode === "test") return { label: a.liveJob === "running" ? "Being sent to NCMEC's test system" : "Queued for NCMEC's test system", className: "text-amber-600", icon: Send, bucket: "test_sending" };
      return { label: a.liveJob === "running" ? "Being sent to NCMEC" : "Queued for NCMEC", className: "text-amber-600", icon: Send, bucket: "sending" };
    case "awaiting_reconciliation": return { label: "Queued for NCMEC within minutes", className: "text-amber-600", icon: Send, bucket: "sending" };
    case "test_mode_submitted": return { label: `Needs filing — sent to NCMEC's test system (test ${a.test.reportId ?? "—"}), not filed (${waited})`, className: urgent, icon: AlertTriangle, bucket: "waiting_for_switch" };
    case "test_mode_not_submitted":
    case "submission_disabled":
    default:
      return { label: `Needs filing — automatic filing is off; file it by hand (${waited})`, className: urgent, icon: AlertTriangle, bucket: "waiting_for_switch" };
  }
}

async function post(path: string, body: Record<string, unknown>): Promise<string | null> {
  try {
    const res = await fetch(path, { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (res.ok) return null;
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    return data.error ?? `The save failed (${res.status}). Nothing was changed.`;
  } catch {
    return "Couldn't reach the server. Nothing was changed.";
  }
}

function Field({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="grid grid-cols-[10rem_1fr] gap-2 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="font-mono break-all select-all">{value ?? "—"}</span>
    </div>
  );
}

/** The server refuses a reason shorter than this (`minReason` in safetyFiling.ts). */
const MIN_REASON = 10;
const inputClass = "w-full rounded-md border bg-background px-2 py-1.5 text-sm";

function FilingForm({ c, onSaved }: { c: SafetyCase; onSaved: () => void }) {
  const correcting = c.filingStatus === "filed";
  const [id1, setId1] = useState("");
  const [id2, setId2] = useState("");
  const [filedOn, setFiledOn] = useState(today());
  const [reason, setReason] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ready = id1.trim() !== "" && id1.trim() === id2.trim() && (!correcting || reason.trim() !== "");
  const save = async () => {
    setSaving(true);
    setError(null);
    const err = await post(`/api/admin/safety/cases/${c.id}/filing`, { ncmecReportId: id1, ncmecReportIdConfirm: id2, filedOn, ...(correcting ? { reason } : {}) });
    setSaving(false);
    setConfirming(false);
    if (err) setError(err);
    else onSaved();
  };

  return (
    <div className="flex flex-col gap-2 rounded-md border p-3">
      <p className="text-sm font-medium">{correcting ? "Correct the recorded filing" : "Record the filing"}</p>
      <label className="text-xs">NCMEC report number
        <input className={inputClass} value={id1} onChange={(e) => { setId1(e.target.value); setConfirming(false); }} autoComplete="off" />
      </label>
      <label className="text-xs">The same number again
        <input className={inputClass} value={id2} onChange={(e) => { setId2(e.target.value); setConfirming(false); }} autoComplete="off" onPaste={(e) => e.preventDefault()} />
      </label>
      {id2 !== "" && id1.trim() !== id2.trim() && <p className="text-xs text-destructive">The two numbers don't match.</p>}
      <label className="text-xs">Filed on
        <input type="date" className={inputClass} value={filedOn} max={today()} onChange={(e) => { setFiledOn(e.target.value); setConfirming(false); }} />
      </label>
      {correcting && (
        <label className="text-xs">Why you're correcting it
          <input className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
      )}
      {!confirming ? (
        <Button type="button" disabled={!ready} onClick={() => setConfirming(true)}>Continue</Button>
      ) : (
        <div className="flex flex-col gap-2 rounded-md bg-muted/50 p-2 text-sm">
          <p>Record case {c.id} as filed with NCMEC on {filedOn}, report number <strong className="font-mono">{id1.trim()}</strong>? Its evidence will then be kept for one year and 30 days from that date.</p>
          <div className="flex gap-2">
            <Button type="button" disabled={saving} onClick={save}>{saving ? <Loader2 className="w-4 h-4 animate-spin" /> : "Yes, record it"}</Button>
            <Button type="button" disabled={saving} onClick={() => setConfirming(false)}>Back</Button>
          </div>
        </div>
      )}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
  );
}

function HoldForm({ c, onSaved }: { c: SafetyCase; onSaved: () => void }) {
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const place = !c.onHold;
  const save = async () => {
    setSaving(true);
    setError(null);
    const err = await post(`/api/admin/safety/cases/${c.id}/${place ? "hold" : "release-hold"}`, { reason });
    setSaving(false);
    if (err) setError(err);
    else { setReason(""); onSaved(); }
  };
  return (
    <div className="flex flex-col gap-2 rounded-md border p-3">
      <p className="text-sm font-medium">{place ? "Place a hold" : "Release the hold"}</p>
      <p className="text-xs text-muted-foreground">
        {place ? "A hold keeps this case's evidence past its date, for example when law enforcement or counsel asks you to preserve it." : `Held because: ${c.holdReason ?? "—"}`}
      </p>
      <label className="text-xs">Reason
        <input className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <Button type="button" disabled={saving || reason.trim() === ""} onClick={save}>{saving ? <Loader2 className="w-4 h-4 animate-spin" /> : place ? "Place hold" : "Release hold"}</Button>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
  );
}

/**
 * One audited action: a reason (a sentence), optional extra fields, then a
 * button. The server decides whether it may happen and says why not.
 */
function ActionForm({ title, help, path, button, onSaved, extra, confirmText }: {
  title: string;
  help: string;
  path: string;
  button: string;
  onSaved: () => void;
  extra?: { fields: React.ReactNode; body: Record<string, unknown>; ready: boolean };
  confirmText?: string;
}) {
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const ready = reason.trim().length >= MIN_REASON && (extra?.ready ?? true);
  const save = async () => {
    if (confirmText && !window.confirm(confirmText)) return;
    setSaving(true);
    setError(null);
    const err = await post(path, { reason, ...(extra?.body ?? {}) });
    setSaving(false);
    if (err) setError(err);
    else { setReason(""); setDone(true); onSaved(); }
  };
  return (
    <div className="flex flex-col gap-2 rounded-md border p-3">
      <p className="text-sm font-medium">{title}</p>
      <p className="text-xs text-muted-foreground">{help}</p>
      {extra?.fields}
      <label className="text-xs">Why (a sentence)
        <input className={inputClass} value={reason} onChange={(e) => { setReason(e.target.value); setDone(false); }} />
      </label>
      {/* The button stays off until the reason is a sentence; say so, rather than leave it silently disabled. */}
      {reason.trim().length < MIN_REASON && (
        <p className="text-xs text-muted-foreground">
          {reason.trim() === "" ? `Write a reason of at least ${MIN_REASON} characters to continue.` : `${MIN_REASON - reason.trim().length} more character${MIN_REASON - reason.trim().length === 1 ? "" : "s"} to continue.`}
        </p>
      )}
      <Button type="button" disabled={saving || !ready} onClick={save}>{saving ? <Loader2 className="w-4 h-4 animate-spin" /> : button}</Button>
      {done && <p role="status" className="text-xs text-green-600">Done.</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
  );
}

/** Settle a report NCMEC may already hold: ask NCMEC, or record what its portal shows. */
function SettleHeldReport({ c, reportId, onSaved }: { c: SafetyCase; reportId: string; onSaved: () => void }) {
  const [outcome, setOutcome] = useState<"" | "already_filed" | "not_filed">("");
  return (
    <>
      <ActionForm
        title={`Settle NCMEC report ${reportId}`}
        help="An automatic attempt opened this report with NCMEC and its outcome was never confirmed. Ask NCMEC: if it was finished, the case is recorded as filed; if not, the case can be sent again or filed by hand."
        path={`/api/admin/safety/cases/${c.id}/resolve-report`}
        button="Ask NCMEC"
        onSaved={onSaved}
        extra={{ fields: null, body: { reportId }, ready: true }}
      />
      <ActionForm
        title="Or record what NCMEC's portal shows"
        help="Only when NCMEC's service cannot answer: look the report up in NCMEC's own portal and record what it shows."
        path={`/api/admin/safety/cases/${c.id}/resolve-report/portal`}
        button="Record it"
        onSaved={onSaved}
        extra={{
          fields: (
            <label className="text-xs">The portal shows
              <select className={inputClass} value={outcome} onChange={(e) => setOutcome(e.target.value as typeof outcome)}>
                <option value="">Choose…</option>
                <option value="already_filed">The report is finished (filed)</option>
                <option value="not_filed">The report is not filed</option>
              </select>
            </label>
          ),
          body: { reportId, outcome, confirm: "PORTAL RESOLUTION" },
          ready: outcome !== "",
        }}
        confirmText={`Record from NCMEC's portal that report ${reportId} is ${outcome === "already_filed" ? "filed" : "not filed"}?`}
      />
    </>
  );
}

function SettleTestAttempt({ c, onSaved }: { c: SafetyCase; onSaved: () => void }) {
  const [outcome, setOutcome] = useState<"" | "found" | "not_found">("");
  const [testId, setTestId] = useState("");
  return (
    <ActionForm
      title="Settle the test send"
      help="A send to NCMEC's test system did not report back. Look in NCMEC's test portal and record whether a report is there. Recording its number does not make it a complete test filing: the next test send finishes or withdraws it."
      path={`/api/admin/safety/cases/${c.id}/resolve-test-attempt`}
      button="Record it"
      onSaved={onSaved}
      extra={{
        fields: (
          <>
            <label className="text-xs">The test portal shows
              <select className={inputClass} value={outcome} onChange={(e) => setOutcome(e.target.value as typeof outcome)}>
                <option value="">Choose…</option>
                <option value="found">A report is there (record its number)</option>
                <option value="not_found">It is not there</option>
              </select>
            </label>
            {outcome === "found" && <label className="text-xs">Its test report number<input className={inputClass} value={testId} onChange={(e) => setTestId(e.target.value)} /></label>}
          </>
        ),
        body: { outcome, startedAt: c.automation?.test.startedAt ?? "", ...(outcome === "found" ? { testReportId: testId } : {}) },
        ready: outcome === "not_found" || (outcome === "found" && testId.trim() !== ""),
      }}
    />
  );
}

/** How the latest test send ended, in words: a test number is a test filing only once its completion was recorded. */
function testSendWords(t: NonNullable<CaseAutomation["test"]["lastSend"]>, reportId: string | null): string {
  const number = reportId ? ` (test report ${reportId})` : "";
  const at = t.at ? `, ${when(t.at)}` : "";
  switch (t.outcome) {
    case "completed": return `Completed in NCMEC's test system${number}${at} — not a filing`;
    case "failed": return `Failed${number}${at} — ${t.reason ?? "no reason recorded"}`;
    case "not_sent": return `Not sent${at} — ${t.reason ?? "no reason recorded"}`;
    default: return `Did not complete${number}${at}; its details are no longer kept`;
  }
}

/** The automatic-filing facts and actions for one case not yet filed. */
function AutomationPanel({ c, filing, onSaved }: { c: SafetyCase; filing: FilingPanel | null; onSaved: () => void }) {
  const a = c.automation;
  if (!a || c.filingStatus !== "needs_filing" || c.evidenceDeletedAt) return null;
  const base = `/api/admin/safety/cases/${c.id}`;
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm font-medium">Automatic filing</p>
      <div className="flex flex-col gap-1 text-sm">
        <Field label="Attempts" value={String(a.attempts)} />
        {a.lastError && <Field label="Last error" value={`${a.lastError} (${when(a.lastErrorAt)})`} />}
        {a.test.lastSend && <Field label="Last test send" value={testSendWords(a.test.lastSend, a.test.reportId)} />}
      </div>
      {a.heldReportId && <SettleHeldReport c={c} reportId={a.heldReportId} onSaved={onSaved} />}
      {a.test.uncertain && <SettleTestAttempt c={c} onSaved={onSaved} />}
      {a.state === "failed" && !a.heldReportId && (
        <ActionForm title="Retry" help="Send it to NCMEC again, with a fresh set of attempts. While automatic filing is off it waits until it is switched on." path={`${base}/retry`} button="Retry" onSaved={onSaved} />
      )}
      {a.manualHandlingSince ? (
        <ActionForm title="Resume automatic filing" help={`In manual handling since ${when(a.manualHandlingSince)}. Resuming hands it back to automatic filing; a failed case stays failed until you retry it.`} path={`${base}/resume-automatic`} button="Resume automatic filing" onSaved={onSaved} />
      ) : !a.heldReportId && !a.liveJob && (
        <ActionForm title="Take into manual handling" help="Stops automatic filing for this case so you can file it on NCMEC's form and record it here." path={`${base}/manual-handling`} button="Take into manual handling" onSaved={onSaved} />
      )}
      {!a.heldReportId && !a.liveJob && !a.test.uncertain && (
        <ActionForm title="Mark not reportable" help="Only for a case that is not a real case (A8). It is closed with your reason and never sent; its evidence and any hold are kept. Reopen undoes it." path={`${base}/not-reportable`} button="Mark not reportable" onSaved={onSaved} confirmText={`Record case ${c.id} as not reportable? It will not be sent to NCMEC.`} />
      )}
      {filing?.environment === "test" && !a.manualHandlingSince && !a.heldReportId && !a.liveJob && (
        <ActionForm title="Send to NCMEC's test system" help="Runs the whole filing against NCMEC's test system. Nothing is filed for real, and the case stays to be filed." path={`${base}/send-to-test`} button="Send to the test system" onSaved={onSaved} />
      )}
    </div>
  );
}

/** A file's line: which version it is, and what became of it. */
export function fileLine(f: CaseFile): string {
  const notes = [
    f.state === "gone" ? `gone for good when report ${f.goneInReport ?? "—"} was confirmed` : null,
    f.addedAt ? `added ${day(f.addedAt)}${f.addedAfterFiling ? ", after the case was filed" : ""}` : null,
    f.state === "deleted" ? `deleted ${day(f.deletedAt)}` : f.state === "held" ? "held" : null,
  ].filter(Boolean);
  return `File ${f.number}: ${f.label} — ${notes.join("; ")}`;
}

function CaseCard({ c, filing, onSaved }: { c: SafetyCase; filing: FilingPanel | null; onSaved: () => void }) {
  const state = caseState(c);
  const Icon = state.icon;
  const [open, setOpen] = useState(c.filingStatus === "needs_filing");
  return (
    <div className="rounded-lg border bg-card" data-testid={`safety-case-${c.id}`}>
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="w-full px-3 py-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-left hover:bg-muted/50 rounded-lg">
        <span className="font-mono text-sm">Case {c.id}</span>
        <span className={`inline-flex items-center gap-1 text-sm font-medium ${state.className}`}>
          {IN_PROGRESS.has(state.bucket)
            ? <Loader2 className="w-4 h-4 shrink-0 animate-spin" aria-hidden data-testid={`safety-case-${c.id}-spinner`} />
            : <Icon className="w-4 h-4 shrink-0" />}
          {state.label}
        </span>
        {c.onHold && <span className="inline-flex items-center gap-1 text-sm font-medium text-amber-600"><Lock className="w-4 h-4" />On hold</span>}
        {c.files.some((f) => f.addedAfterFiling) && <span className="inline-flex items-center gap-1 text-sm font-medium text-amber-600"><AlertTriangle className="w-4 h-4" />A file was added after it was filed</span>}
        <span className="text-xs text-muted-foreground ml-auto">Found {day(c.createdAt)}</span>
      </button>
      {open && (
        <div className="px-3 pb-3 flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <p className="text-sm font-medium">For NCMEC's form</p>
            <Field label="Incident time (UTC)" value={c.report.incidentAt} />
            <Field label="How it was found" value={c.report.matchSource} />
            <Field label="Uploader email" value={c.report.uploaderEmail} />
            <Field label="Uploader name" value={c.report.uploaderDisplayName} />
            <Field label="Our account id" value={c.report.uploaderAccountId} />
            <Field label="IP address" value={c.report.ipAddress} />
            <Field label="Browser" value={c.report.userAgent} />
            {c.report.accountDeleted && <p className="text-xs text-amber-600">The account has since been deleted; these are its details as of the upload.</p>}
          </div>
          <div className="flex flex-col gap-1 text-sm">
            <p className="text-sm font-medium">Evidence</p>
            <ul data-testid={`safety-case-${c.id}-files`}>
              {c.files.map((f) => <li key={f.number}>{fileLine(f)}</li>)}
            </ul>
            <Field label="Evidence kept until" value={c.evidenceDeletedAt ? `deleted ${when(c.evidenceDeletedAt)}` : c.evidenceRetentionUntil ? day(c.evidenceRetentionUntil) : "until the case is filed"} />
            <Field label="Last alert" value={when(c.lastAlertedAt)} />
            {c.evidenceDeletionFailed && <p className="text-xs text-destructive">The last attempt to delete its evidence failed. The next daily run tries again.</p>}
          </div>
          <AutomationPanel c={c} filing={filing} onSaved={onSaved} />
          {c.filingStatus !== "not_reportable" && !c.automation?.heldReportId && !c.automation?.liveJob && <FilingForm c={c} onSaved={onSaved} />}
          {c.filingStatus === "not_reportable" && !c.evidenceDeletedAt && (
            <ActionForm title="Reopen" help="Undo 'not reportable'. The case returns in manual handling: file it by hand, or resume automatic filing." path={`/api/admin/safety/cases/${c.id}/reopen`} button="Reopen" onSaved={onSaved} />
          )}
          {!c.evidenceDeletedAt && <HoldForm c={c} onSaved={onSaved} />}
        </div>
      )}
    </div>
  );
}

/** The filing switches, their preconditions, the connectivity check and the test-filing acknowledgement (A8). */
function SwitchPanel({ filing, toSend, onSaved }: { filing: FilingPanel; toSend: number[]; onSaved: () => void }) {
  const [check, setCheck] = useState<{ environment: string; reachable: boolean; message: string; checkedAt: string } | null>(null);
  const [checking, setChecking] = useState(false);
  const [enabled, setEnabled] = useState(filing.submissionEnabled);
  const [environment, setEnvironment] = useState(filing.environment);
  const [ackId, setAckId] = useState("");
  const realFiling = enabled && environment === "production";
  const runCheck = async (env: "test" | "production") => {
    setChecking(true);
    try {
      const res = await fetch(`/api/admin/safety/connectivity?environment=${env}`, { credentials: "include" });
      setCheck(await res.json());
    } catch {
      setCheck({ environment: env, reachable: false, message: "Couldn't reach the server.", checkedAt: new Date().toISOString() });
    } finally {
      setChecking(false);
    }
  };
  return (
    <div className="flex flex-col gap-3 rounded-lg border p-3" data-testid="safety-switch-panel">
      <p className="text-sm font-medium">Automatic filing with NCMEC</p>
      <div className="flex flex-col gap-1 text-sm">
        <Field label="Now" value={`${filing.submissionEnabled ? "On" : "Off"} — ${filing.environment === "production" ? "real filing" : "NCMEC's test system"}`} />
        <Field label="Filings in flight" value={String(filing.inFlight)} />
        <Field label="Test filing seen" value={filing.testAcknowledged ? `test report ${filing.testAcknowledged.testReportId}, ${when(filing.testAcknowledged.at)} by ${filing.testAcknowledged.by}` : "not yet"} />
        {filing.productionBlockers.length > 0 && (
          <div className="text-xs text-amber-700">
            <p className="font-medium">Real filing cannot be switched on here yet:</p>
            <ul className="list-disc pl-5">{filing.productionBlockers.map((b) => <li key={b}>{b}</li>)}</ul>
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" disabled={checking} onClick={() => void runCheck("test")}>Check the test system</Button>
        <Button type="button" disabled={checking || !filing.publishedApp} onClick={() => void runCheck("production")}>Check real filing</Button>
        {checking && <Loader2 className="w-4 h-4 animate-spin" />}
        {check && <span role="status" className={`text-xs ${check.reachable ? "text-green-600" : "text-destructive"}`}>{check.environment}: {check.reachable ? "connected" : "not connected"} — {check.message}</span>}
      </div>
      <ActionForm
        title="Acknowledge a complete test filing"
        help="After you have seen a case go all the way through NCMEC's test system (on the dev app), record its test report number here. Real filing needs this on this app."
        path="/api/admin/safety/acknowledge-test-filing"
        button="Acknowledge it"
        onSaved={onSaved}
        extra={{ fields: <label className="text-xs">Test report number<input className={inputClass} value={ackId} onChange={(e) => setAckId(e.target.value)} /></label>, body: { testReportId: ackId }, ready: ackId.trim() !== "" }}
      />
      <ActionForm
        title="Set the switches"
        help={realFiling ? "This switches on real filing: every case owed a report is filed with NCMEC. A report NCMEC receives cannot be unsent." : "Off, or the test system, never files a real report."}
        path="/api/admin/safety/filing-switches"
        button={realFiling ? "Switch on real filing" : "Save the switches"}
        onSaved={onSaved}
        confirmText={realFiling ? `Switch on real filing with NCMEC? ${toSend.length} case(s) will be sent now${toSend.length ? ` (${toSend.map((id) => `case ${id}`).join(", ")})` : ""}. Before this, mark any that is not a real case as not reportable, and record any already filed by hand. A filed report cannot be unsent.` : undefined}
        extra={{
          fields: (
            <div className="flex flex-wrap gap-3 text-xs">
              <label className="inline-flex items-center gap-1"><input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />Automatic filing on</label>
              <label className="inline-flex items-center gap-1">Environment
                <select className="rounded-md border bg-background px-2 py-1" value={environment} onChange={(e) => setEnvironment(e.target.value as "test" | "production")}>
                  <option value="test">NCMEC's test system</option>
                  <option value="production">Real filing</option>
                </select>
              </label>
            </div>
          ),
          body: { submissionEnabled: enabled, environment },
          ready: enabled !== filing.submissionEnabled || environment !== filing.environment,
        }}
      />
    </div>
  );
}

/** Buckets where work is under way: their state line and count show a turning spinner. */
const IN_PROGRESS = new Set<CaseBucket>(["sending", "test_sending", "retrying"]);

/** How many cases stand where, from the same states the cards show (the plan's "aggregate counts per state"). */
function StateCounts({ cases }: { cases: SafetyCase[] }) {
  const counts = new Map<CaseBucket, number>();
  for (const c of cases) {
    const b = caseState(c).bucket;
    counts.set(b, (counts.get(b) ?? 0) + 1);
  }
  const shown = (Object.keys(BUCKET_WORDS) as CaseBucket[]).filter((b) => counts.get(b));
  if (shown.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-2" data-testid="safety-state-counts">
      {shown.map((b) => (
        <span key={b} className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs">
          {IN_PROGRESS.has(b) && <Loader2 className="w-3 h-3 animate-spin" aria-hidden />}
          {BUCKET_WORDS[b]}: <strong>{counts.get(b)}</strong>
        </span>
      ))}
    </div>
  );
}

export default function AdminSafety() {
  const [data, setData] = useState<{ cases: SafetyCase[]; summary: SafetySummary; filing?: FilingPanel } | null>(null);
  // `?case=<id>` shows that case alone: a member's quarantine record or case links here from the Users page (PLAN_ADMIN_USERS_SUPPORT.md, increment 4).
  const askedCase = Number(new URLSearchParams(useSearch()).get("case"));
  const [only, setOnly] = useState<number | null>(Number.isSafeInteger(askedCase) && askedCase > 0 ? askedCase : null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // `quiet`: a background re-read, which never shows the loading state.
  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const res = await fetch("/api/admin/safety", { credentials: "include" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setData(await res.json());
      setError(null);
    } catch (e) {
      setError(`Couldn't load the cases (${e instanceof Error ? e.message : "unknown error"}).`);
    } finally {
      if (!quiet) setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  // While anything is being filed, read again every few seconds, so a send's
  // outcome shows without a refresh (the async-status contract). Forms keep
  // what is typed in them: a re-read re-renders the same cards.
  const outstanding = (data?.filing?.inFlight ?? 0) > 0
    || (data?.cases ?? []).some((c) => c.automation?.liveJob != null || c.automation?.state === "awaiting_reconciliation");
  useEffect(() => {
    if (!outstanding) return;
    const t = setInterval(() => { void load(true); }, 5000);
    return () => clearInterval(t);
  }, [outstanding, load]);

  const s = data?.summary;
  return (
    <AdminLayout title="Safety">
      <div className="flex flex-col gap-4">
        <div className="flex items-center gap-2">
          <p className="text-sm text-muted-foreground flex-1">
            Child-safety cases and their filing with NCMEC's CyberTipline. While automatic filing is off, file each one on NCMEC's form and record it here. Alerts go to {s?.safetyAlertAddress ?? "the safety address"} and to admins with notifications on, daily until a case is filed.
          </p>
          <Button type="button" onClick={() => void load()} disabled={loading} aria-label="Refresh">
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
          </Button>
        </div>
        {error && <div role="alert" className="p-3 rounded-lg bg-destructive/10 border border-destructive/30 text-sm">{error}</div>}
        {!data && !error && <p className="text-sm text-muted-foreground inline-flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" />Loading cases…</p>}
        {s && (
          <div className="grid gap-2 sm:grid-cols-3">
            <div className="rounded-lg border p-3">
              <p className="text-xs text-muted-foreground">Needs filing</p>
              <p className={`text-2xl font-semibold ${s.needsFiling > 0 ? "text-destructive" : ""}`}>{s.needsFiling}</p>
            </div>
            <div className="rounded-lg border p-3">
              <p className="text-xs text-muted-foreground">Automatic filing</p>
              <p className="text-2xl font-semibold">{data?.filing?.submissionEnabled ? "On" : "Off"}</p>
              <p className="text-xs text-muted-foreground">{data?.filing ? (data.filing.environment === "production" ? "Real filing" : "NCMEC's test system") : "—"} · {s.casesLast90Days} case(s) in 90 days</p>
            </div>
            <div className="rounded-lg border p-3">
              <p className="text-xs text-muted-foreground">Last successful daily run</p>
              <p className="text-sm font-medium">{when(s.lastSuccessfulRunAt)}</p>
              {s.lastRunOk === false && <p className="text-xs text-destructive">The latest run ({when(s.lastRunAt)}) had a failure.</p>}
              {s.lastSuccessfulRunAt == null && <p className="text-xs text-amber-600">No successful run is recorded yet.</p>}
            </div>
          </div>
        )}
        {data && data.cases.length === 0 && (
          <div className="rounded-lg border p-6 text-center text-sm text-muted-foreground">No child-safety cases exist.</div>
        )}
        {data && <StateCounts cases={data.cases} />}
        {data?.filing && <SwitchPanel filing={data.filing} toSend={(data.cases ?? []).filter((c) => caseState(c).bucket === "waiting_for_switch").map((c) => c.id)} onSaved={() => void load()} />}
        {only != null && (
          <div className="flex items-center gap-2 text-sm" data-testid="safety-one-case">
            <p className="flex-1 text-muted-foreground">Showing case #{only} only.</p>
            <Button type="button" size="sm" variant="outline" onClick={() => setOnly(null)}>Show every case</Button>
          </div>
        )}
        {data && only != null && !data.cases.some((c) => c.id === only) && (
          <div className="rounded-lg border p-6 text-center text-sm text-muted-foreground">No case #{only} exists.</div>
        )}
        {data?.cases.filter((c) => only == null || c.id === only).map((c) => <CaseCard key={c.id} c={c} filing={data.filing ?? null} onSaved={() => void load()} />)}
      </div>
    </AdminLayout>
  );
}
