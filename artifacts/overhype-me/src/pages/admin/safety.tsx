/**
 * @purpose The admin Safety screen (launch Phase 14, increment 7): every child-safety case with its state — needs filing (and how long it has waited), filed (date and NCMEC number), on hold, evidence deleted — the details to type into NCMEC's CyberTipline form, recording a filing with the number typed twice and confirmed, and placing or releasing a hold. It never shows content or where evidence is stored.
 * @subsystem legal-safety
 */
import { useCallback, useEffect, useState } from "react";
import { AdminLayout } from "@/components/admin/AdminLayout";
import { Button } from "@/components/ui/Button";
import { AlertTriangle, CheckCircle2, Clock, Loader2, Lock, RefreshCw, Trash2 } from "lucide-react";

export interface SafetyCase {
  id: number;
  createdAt: string;
  filingStatus: "needs_filing" | "filed" | "not_reportable";
  filedAt: string | null;
  ncmecReportId: string | null;
  onHold: boolean;
  holdReason: string | null;
  evidenceRetentionUntil: string | null;
  evidenceDeletedAt: string | null;
  evidenceDeletionError: string | null;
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

/** The one-word state of a case, with its colour and icon. Every state has words, not only a colour. */
export function caseState(c: SafetyCase): { label: string; className: string; icon: typeof Clock } {
  if (c.evidenceDeletedAt) return { label: `Evidence deleted ${day(c.evidenceDeletedAt)}`, className: "text-muted-foreground", icon: Trash2 };
  if (c.filingStatus === "needs_filing") return { label: `Needs filing — waiting ${daysSince(c.createdAt)} day(s)`, className: "text-destructive", icon: AlertTriangle };
  if (c.filingStatus === "not_reportable") return { label: "Recorded as not reportable", className: "text-muted-foreground", icon: CheckCircle2 };
  return { label: `Filed ${day(c.filedAt)}${c.ncmecReportId ? ` — NCMEC ${c.ncmecReportId}` : ""}`, className: "text-green-600", icon: CheckCircle2 };
}

async function post(path: string, body: Record<string, string>): Promise<string | null> {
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

function CaseCard({ c, onSaved }: { c: SafetyCase; onSaved: () => void }) {
  const state = caseState(c);
  const Icon = state.icon;
  const [open, setOpen] = useState(c.filingStatus === "needs_filing");
  return (
    <div className="rounded-lg border bg-card" data-testid={`safety-case-${c.id}`}>
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="w-full px-3 py-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-left hover:bg-muted/50 rounded-lg">
        <span className="font-mono text-sm">Case {c.id}</span>
        <span className={`inline-flex items-center gap-1 text-sm font-medium ${state.className}`}><Icon className="w-4 h-4 shrink-0" />{state.label}</span>
        {c.onHold && <span className="inline-flex items-center gap-1 text-sm font-medium text-amber-600"><Lock className="w-4 h-4" />On hold</span>}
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
            <Field label="Evidence kept until" value={c.evidenceDeletedAt ? `deleted ${when(c.evidenceDeletedAt)}` : c.evidenceRetentionUntil ? day(c.evidenceRetentionUntil) : "until the case is filed"} />
            <Field label="Last alert" value={when(c.lastAlertedAt)} />
            {c.evidenceDeletionError && <p className="text-xs text-destructive">The last attempt to delete its evidence failed: {c.evidenceDeletionError}</p>}
          </div>
          {c.filingStatus !== "not_reportable" && <FilingForm c={c} onSaved={onSaved} />}
          {!c.evidenceDeletedAt && <HoldForm c={c} onSaved={onSaved} />}
        </div>
      )}
    </div>
  );
}

export default function AdminSafety() {
  const [data, setData] = useState<{ cases: SafetyCase[]; summary: SafetySummary } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/safety", { credentials: "include" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setData(await res.json());
      setError(null);
    } catch (e) {
      setError(`Couldn't load the cases (${e instanceof Error ? e.message : "unknown error"}).`);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const s = data?.summary;
  return (
    <AdminLayout title="Safety">
      <div className="flex flex-col gap-4">
        <div className="flex items-center gap-2">
          <p className="text-sm text-muted-foreground flex-1">
            Child-safety cases. File each one through NCMEC's CyberTipline form, then record it here. Alerts go to {s?.safetyAlertAddress ?? "the safety address"} and to admins with notifications on, daily until a case is filed.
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
              <p className="text-xs text-muted-foreground">Cases in the last 90 days</p>
              <p className="text-2xl font-semibold">{s.casesLast90Days}</p>
              <p className={`text-xs ${s.automationTriggerPassed ? "text-amber-600 font-medium" : "text-muted-foreground"}`}>
                {s.automationTriggerPassed
                  ? `More than ${s.automationTrigger}: automated filing is now to be built. Keep filing by hand meanwhile.`
                  : `Automated filing is built after more than ${s.automationTrigger}.`}
              </p>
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
        {data?.cases.map((c) => <CaseCard key={c.id} c={c} onSaved={() => void load()} />)}
      </div>
    </AdminLayout>
  );
}
