/**
 * @purpose Admin → Reports (launch Phase 9, increments 2 and 3; a copyright report is a notice David accepts or rejects, the owner's copyright strikes show with "third strike" at three in twelve months, and the Copyright tab holds notices, counter-notices and restorations): every open report, urgent first with its deadline in clock hours, its target's preview (never for a report about a minor), its history, what is keeping it hidden and whether its material is preserved; an intimate image's known copies, each with when it was found, whether it is hidden and its own lift (#1635); one report by id from `?report=`, open or closed; and what David can do: uphold, dismiss, lift one restriction, and for a minor report the one audited view and the hand-off to child safety. Nothing here destroys content.
 * @subsystem community
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearch } from "wouter";
import { AlertTriangle, Clock, Eye, ShieldCheck } from "lucide-react";
import { AdminLayout } from "@/components/admin/AdminLayout";
import { Button } from "@/components/ui/Button";
import { ConfirmedAction, KIND, ThirdStrike, post, type Kind, type StrikeStanding } from "@/components/admin/reportControls";
import { CopyrightNotices } from "@/components/admin/CopyrightNotices";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { rovingKeys, rovingTabIndex } from "@/lib/rovingFocus";
import { useFocusWhenLost } from "@/lib/dialogFocus";

type Category = "spam" | "harassment" | "sexual_violent" | "minor" | "about_me" | "copyright" | "other";

interface Report {
  id: number;
  reference: string;
  targetKind: Kind;
  targetKey: string;
  existed: boolean;
  preview: { text: string | null; slug: string | null; factId: number | null } | null;
  category: Category;
  intimate: boolean;
  intake: "member" | "legal";
  details: string | null;
  form: Record<string, unknown> | null;
  reporter: { name?: string | null; email?: string | null; memberId?: string | null };
  status: "open" | "awaiting_handoff" | "closed";
  createdAt: string;
  deadlineAt: string | null;
  /** A "that's me" report on a Someone Else picture (increment 4 of PLAN_FRIEND_PHOTO_PROTECTIONS.md). */
  someoneElse?: boolean;
  assessed: boolean;
  resolution: string | null;
  resolutionNote: string | null;
  closedAt: string | null;
  quarantineId: number | null;
  restrictions: Array<{ id: number; cause: string; reportId: number | null }>;
  preservation: "none" | "pending" | "kept" | "held" | "unavailable";
  addressDismissed: number;
  itemReports: number;
  ownerReports: number;
  ownerId: string | null;
  ownerStrikes: StrikeStanding | null;
  /** Each known copy with its state (#1635): when it was found, and this report's restriction on it. */
  copies: CopyRow[];
}

interface CopyRow {
  kind: Kind;
  key: string;
  why: "exact" | "embeds" | "source";
  found: "receipt" | "before_decision" | "after_decision";
  foundAt: string | null;
  restriction: { id: number; active: boolean } | null;
  childSafety: boolean;
  /** What tells this copy apart beside its Lift (Codex, PR #1661 round 1): its page, its owner. */
  ref: { slug: string | null; owner: { id: string; label: string } | null };
}

/** A copy's public page, when it has one and child safety does not hold it. */
function copyLink(c: CopyRow): string | null {
  if (!c.ref.slug) return null;
  if (c.kind === "overhype") return `/o/${c.ref.slug}`;
  if (c.kind === "ai_image") return `/i/${c.ref.slug}`;
  return null;
}

const FOUND: Record<CopyRow["found"], string> = {
  receipt: "found when the report arrived",
  before_decision: "uploaded before your decision",
  after_decision: "uploaded after you upheld it, hidden on arrival",
};

/** A copy's state in words: whether it is hidden, by this report, now. */
function copyState(c: CopyRow): string {
  if (c.childSafety) return "child safety governs it";
  if (!c.restriction) return "not hidden yet: hidden when you uphold";
  return c.restriction.active ? "hidden" : "lifted";
}

const CATEGORY: Record<Category, string> = {
  spam: "Spam",
  harassment: "Harassment or hate",
  sexual_violent: "Sexual or violent content",
  minor: "Involves a minor",
  about_me: "A picture of me, or about me, without my permission",
  copyright: "Copyright",
  other: "Something else",
};


const CAUSE: Record<string, string> = {
  report: "hidden by a report",
  member_threshold: "hidden after 3 members reported it",
  known_copy: "hidden with the reported picture",
  same_photo: "made by the same member from the same photo as an upheld \"that's me\" report",
  child_safety: "child safety governs it",
};

const PRESERVATION: Record<Report["preservation"], string | null> = {
  none: null,
  pending: "Preservation pending: the copy has not been made yet",
  kept: "A copy is kept for handling",
  held: "Held in place until you decide",
  unavailable: "Nothing by that link existed when it was reported",
};

/**
 * What uphold and dismiss say. A copyright report is a notice (launch Phase 9,
 * increment 3): accepting it removes the item, records a strike and mails the
 * poster the counter-notice link.
 */
const DECISION = {
  report: {
    uphold: "Uphold: keep it hidden",
    upholdText: "It stays hidden (or is hidden now), with any confirmed copies. Nothing is deleted. Its owner is told; a reporter who left an address is told the outcome.",
    dismiss: "Dismiss",
    dismissText: "This report's restriction lifts. Anything else keeping it hidden stays.",
  },
  someoneElse: {
    uphold: "Uphold: remove, and turn off Someone Else",
    upholdText: "It stays hidden, with the AI Image and every Overhype made from it. Also: Someone Else is turned off for the member who made it until you restore it on their profile; every AI Image and Overhype they made from the same photo is hidden; that photo can't be used for Someone Else by anyone; and our copies of it at the image engine are deleted. Nothing is deleted from our site. Its owner is told; a reporter who left an address is told the outcome.",
    dismiss: "Dismiss",
    dismissText: "The AI Image and its Overhypes come back unless something else keeps them hidden. Nothing else changes.",
  },
  copyright: {
    uphold: "Accept notice: remove and strike",
    upholdText: "Accept only a notice with every element the Copyright Policy lists: signature, the work, the material, name, address, telephone and email, and both statements. The item is hidden (nothing is deleted), the poster gets a strike and an email with the counter-notice link, and the complainant is told.",
    dismiss: "Reject notice",
    dismissText: "The item stays up and nobody gets a strike. The complainant is told it was not removed; say why in the note.",
  },
} as const;

function hoursLeft(deadline: string): { text: string; overdue: boolean } {
  const ms = new Date(deadline).getTime() - Date.now();
  const h = Math.floor(Math.abs(ms) / 3_600_000);
  const m = Math.floor((Math.abs(ms) % 3_600_000) / 60_000);
  return ms >= 0 ? { text: `${h}h ${m}m left`, overdue: false } : { text: `${h}h ${m}m overdue`, overdue: true };
}

function age(iso: string): string {
  const h = Math.floor((Date.now() - new Date(iso).getTime()) / 3_600_000);
  return h < 1 ? "under an hour ago" : h < 48 ? `${h} hours ago` : `${Math.floor(h / 24)} days ago`;
}

function itemLink(r: Report): string | null {
  if (!r.preview) return null;
  if (r.targetKind === "overhype" && r.preview.slug) return `/o/${r.preview.slug}`;
  if (r.targetKind === "ai_image" && r.preview.slug) return `/i/${r.preview.slug}`;
  if (r.targetKind === "fact") return `/facts/${r.targetKey}`;
  if (r.targetKind === "comment" && r.preview.factId) return `/facts/${String(r.preview.factId)}`;
  return null;
}

/**
 * An action's handler: post, then refresh the list, or show the server's
 * reason (or `fail`). A note is sent only when one was written.
 */
function action(path: string, onDone: () => void, setError: (e: string | null) => void, fail = "That failed.") {
  return async (note: string) => {
    const { ok, data } = await post(path, { note: note || undefined });
    if (ok) onDone();
    else setError(String(data.error ?? fail));
  };
}

/** One version of a maxed AI Image in the one view to assess. */
type AssessedVersion = { label: string; contentType: string; dataUrl: string } | { label: string; gone: true };

function MinorActions({ r, onDone, setError }: { r: Report; onDone: () => void; setError: (e: string | null) => void }) {
  const [seen, setSeen] = useState<{ kind: "text"; text: string } | { kind: "image"; dataUrl: string; versions?: AssessedVersion[] } | { kind: "gone" } | null>(null);
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">
        Nothing is previewed for a report about a minor. You may view it once, on the record, to judge it.
      </p>
      {!r.assessed && !seen && (
        <ConfirmedAction label="View once to assess" variant="outline" testId="assess"
          confirmText="This shows the item once, as it was publicly shown, and records that you looked. It cannot be shown again."
          onRun={async () => {
            const { ok, data } = await post(`/api/admin/reports/${r.id}/assess`);
            if (!ok) { setError(String(data.error ?? "The view failed.")); return; }
            setSeen(data.material as never);
          }} />
      )}
      {seen?.kind === "image" && !seen.versions && <img src={seen.dataUrl} alt="The reported item, shown once" className="max-h-80 rounded-sm border border-border" />}
      {seen?.kind === "image" && seen.versions && (
        // A maxed AI Image: both versions it showed when it was reported, each named, since an enlargement can change a face.
        <div className="space-y-2" data-testid="assessed-versions">
          <p className="text-xs text-muted-foreground">This picture had been maxed when it was reported, so both versions people could see are shown.</p>
          {seen.versions.map((v) => (
            <figure key={v.label} className="space-y-1">
              <figcaption className="text-xs font-medium">{v.label}</figcaption>
              {"dataUrl" in v
                ? <img src={v.dataUrl} alt={`The reported item, ${v.label.toLowerCase()}, shown once`} className="max-h-80 rounded-sm border border-border" />
                : <p className="text-xs text-muted-foreground">This version's file is gone.</p>}
            </figure>
          ))}
        </div>
      )}
      {seen?.kind === "text" && <blockquote className="border-l-2 border-border pl-2 text-sm">{seen.text}</blockquote>}
      {seen?.kind === "gone" && <p className="text-xs text-muted-foreground">Its files are gone; nothing was shown and your one view is not used.</p>}
      {r.assessed && !seen && <p className="text-xs text-muted-foreground">Already viewed once.</p>}
      <div className="flex flex-wrap gap-2">
        <ConfirmedAction label="Confirm: hand to child safety" variant="danger" testId="child-safety"
          confirmText="The evidence is preserved as a child-safety case in manual handling. You file it on NCMEC's form and record the filing on the Safety screen. The item stays hidden for good."
          onRun={action(`/api/admin/reports/${r.id}/child-safety`, onDone, setError, "The hand-off failed.")} />
        <ConfirmedAction label="Not a child-safety matter" testId="not-child-safety"
          confirmText="The hold is released and this report's restriction lifts. Anything else keeping it hidden stays."
          onRun={action(`/api/admin/reports/${r.id}/not-child-safety`, onDone, setError, "That failed.")} />
      </div>
      {r.status === "closed" && r.quarantineId && <Link href="/admin/safety" className="text-xs text-primary underline">Open the Safety screen to file it</Link>}
    </div>
  );
}

function ReportCard({ r, onDone }: { r: Report; onDone: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const urgent = r.category === "minor" || (r.category === "about_me" && r.intimate);
  const deadline = r.deadlineAt ? hoursLeft(r.deadlineAt) : null;
  const link = itemLink(r);
  const picture = !!r.preview && (r.targetKind === "overhype" || r.targetKind === "ai_image" || r.targetKind === "photo");
  const closed = r.status === "closed";
  const preservation = PRESERVATION[r.preservation];
  const decision = r.category === "copyright" ? DECISION.copyright : r.someoneElse ? DECISION.someoneElse : DECISION.report;

  return (
    <div className={`rounded-sm border p-3 space-y-3 ${urgent && !closed ? "border-destructive" : "border-border"}`} data-testid="report-card">
      <div className="flex flex-wrap items-center gap-2">
        {urgent && !closed && <AlertTriangle className="w-4 h-4 text-destructive" aria-label="Urgent" />}
        <span className="text-sm font-bold">{CATEGORY[r.category]}{r.intimate ? " (intimate or sexual)" : ""}</span>
        <span className="text-xs text-muted-foreground">{KIND[r.targetKind]} · {r.reference} · {age(r.createdAt)}</span>
        {deadline && !closed && (
          <span className={`text-xs font-bold inline-flex items-center gap-1 ${deadline.overdue ? "text-destructive" : "text-foreground"}`}>
            <Clock className="w-3 h-3" />{deadline.text}
          </span>
        )}
        {r.status === "awaiting_handoff" && <span className="text-xs font-bold text-destructive">Awaiting hand-off: try again</span>}
      </div>

      {!r.existed && <p className="text-xs text-muted-foreground">Nothing by that link existed when this was reported.</p>}
      {r.preview?.text && <blockquote className="border-l-2 border-border pl-2 text-sm whitespace-pre-wrap">{r.preview.text}</blockquote>}
      {picture && <img src={`/api/admin/reports/${r.id}/image`} alt="The reported picture" loading="lazy" className="max-h-64 rounded-sm border border-border" />}
      {link && <Link href={link} className="text-xs text-primary underline">Where it was shown</Link>}

      {r.details && <p className="text-sm"><span className="text-muted-foreground">They said: </span>{r.details}</p>}
      {r.form && Object.keys(r.form).length > 0 && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 text-xs">
          {Object.entries(r.form).flatMap(([k, v]) => [
            <dt className="text-muted-foreground" key={`${k}-k`}>{k}</dt>,
            <dd key={`${k}-v`}>{String(v)}</dd>,
          ])}
        </dl>
      )}
      <p className="text-xs text-muted-foreground">
        {r.intake === "legal" ? `From ${r.reporter.name ?? "someone"}${r.reporter.email ? ` (${r.reporter.email})` : ""}` : "From a member"}
        {r.addressDismissed > 0 ? ` · ${r.addressDismissed} earlier report${r.addressDismissed === 1 ? "" : "s"} from this address dismissed` : ""}
        {` · ${r.itemReports} report${r.itemReports === 1 ? "" : "s"} on this item · ${r.ownerReports} on this account's items`}
      </p>

      {r.ownerId && <ThirdStrike ownerId={r.ownerId} standing={r.ownerStrikes} />}

      {r.copies.length > 0 && (
        <div className="text-xs space-y-1" data-testid="known-copies">
          <p>Known copies ({r.copies.length}){closed ? "" : ", hidden with it when you uphold"}:</p>
          <ul className="space-y-1">
            {r.copies.map((c) => (
              <li key={`${c.kind}:${c.key}`} className="flex flex-wrap items-center gap-2" data-testid="known-copy">
                <span data-testid="known-copy-ref">
                  {copyLink(c) ? <Link href={copyLink(c)!} className="text-primary underline">{KIND[c.kind]}</Link> : KIND[c.kind]}
                  {c.ref.owner ? <> by <Link href={`/admin/users?search=${encodeURIComponent(c.ref.owner.id)}`} className="text-primary underline">{c.ref.owner.label}</Link></> : null}
                  {c.foundAt ? ` · ${new Date(c.foundAt).toLocaleString()}` : ""}
                </span>
                <span>{c.why === "exact" ? "(same picture)" : c.why === "source" ? "(the AI Image it was made from)" : "(built on it)"} · {FOUND[c.found]} · <span className="font-bold">{copyState(c)}</span></span>
                {/* A copy's own lift: it releases that copy only and tells nobody (#1635, Q22: 1). */}
                {c.restriction?.active && !c.childSafety && (
                  <ConfirmedAction label="Lift this copy" testId={`lift-copy-${c.restriction.id}`}
                    confirmText="Lifts only this copy's restriction. New copies of the picture are still hidden while the report stands."
                    onRun={async (note) => {
                      const { ok, data } = await post(`/api/admin/restrictions/${c.restriction!.id}/lift`, { reason: note || "copy lifted on the Reports page" });
                      if (!ok) { setError(String(data.error ?? "That failed.")); return; }
                      onDone();
                    }} />
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {preservation && <p className={`text-xs ${r.preservation === "pending" ? "text-destructive font-bold" : "text-muted-foreground"}`}><ShieldCheck className="inline w-3 h-3 mr-1" />{preservation}</p>}

      {r.restrictions.length > 0 && (
        <ul className="text-xs space-y-1">
          {r.restrictions.map((x) => (
            <li key={x.id} className="flex flex-wrap items-center gap-2">
              <Eye className="w-3 h-3" /> Hidden: {CAUSE[x.cause] ?? x.cause}
              {/* Lifting outlives the report: it is how an upheld report is reversed (Codex, PR #1517 round 3). */}
              {x.cause !== "child_safety" && (
                <ConfirmedAction label="Lift this" testId={`lift-${x.id}`}
                  confirmText="Lifts only this restriction. Anything else keeping it hidden stays, and nothing deleted comes back."
                  onRun={async (note) => {
                    const { ok, data } = await post(`/api/admin/restrictions/${x.id}/lift`, { reason: note || "lifted on the Reports page" });
                    if (!ok) { setError(String(data.error ?? "That failed.")); return; }
                    onDone();
                  }} />
              )}
            </li>
          ))}
        </ul>
      )}

      {closed ? (
        <p className="text-xs text-muted-foreground">Closed {r.closedAt ? age(r.closedAt) : ""}: {r.resolution}{r.resolutionNote ? ` — ${r.resolutionNote}` : ""}</p>
      ) : r.category === "minor" ? (
        <MinorActions r={r} onDone={onDone} setError={setError} />
      ) : (
        <div className="flex flex-wrap gap-2">
          <ConfirmedAction label={decision.uphold} variant="danger" testId="uphold" confirmText={decision.upholdText}
            onRun={action(`/api/admin/reports/${r.id}/uphold`, onDone, setError, "That failed.")} />
          <ConfirmedAction label={decision.dismiss} testId="dismiss" confirmText={decision.dismissText}
            onRun={action(`/api/admin/reports/${r.id}/dismiss`, onDone, setError, "That failed.")} />
        </div>
      )}
      {error && <p className="text-xs text-destructive" role="alert">{error}</p>}
    </div>
  );
}

/** One tab of reports, waiting or closed, with its own loading and error states. */
function ReportsList({ status, reportId }: { status: "open" | "closed"; reportId?: number }) {
  const [reports, setReports] = useState<Report[] | null>(null);
  const [failed, setFailed] = useState(false);
  // After an action the acted-on card can leave the list with focus in it: the list then takes focus (Issue #1618).
  const acted = useRef(false);
  const list = useRef<HTMLDivElement>(null);
  useFocusWhenLost(list, acted.current ? reports : null);

  const load = useCallback(() => {
    setFailed(false);
    fetch(reportId ? `/api/admin/reports?report=${reportId}` : `/api/admin/reports?status=${status}`, { credentials: "include" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d: { reports: Report[] }) => setReports(d.reports))
      .catch(() => setFailed(true));
  }, [status, reportId]);

  useEffect(() => { setReports(null); load(); }, [load]);

  if (failed) {
    return (
      <div className="text-sm text-destructive" role="alert">
        The reports could not be loaded. <Button size="sm" variant="outline" onClick={load}>Try again</Button>
      </div>
    );
  }
  if (reports === null) return <p className="text-sm text-muted-foreground" aria-busy="true"><BusyLabel>Loading reports…</BusyLabel></p>;
  const onDone = () => { acted.current = true; load(); };
  return (
    <div ref={list} className="space-y-4" data-testid="reports-list">
      {reports.length === 0 ? <p className="text-sm text-muted-foreground">{reportId ? `There is no report ${reportId}.` : status === "open" ? "No reports are waiting." : "No closed reports yet."}</p>
        : reports.map((r) => <ReportCard key={r.id} r={r} onDone={onDone} />)}
    </div>
  );
}

const TABS = [
  { id: "open", label: "Waiting" },
  { id: "closed", label: "Closed" },
  { id: "copyright", label: "Copyright" },
] as const;

export default function AdminReports() {
  const [tab, setTab] = useState<(typeof TABS)[number]["id"]>("open");
  // One report by id, open or closed (#1635): where the "copy hidden on
  // arrival" alert sends David. Choosing a tab leaves it.
  const params = new URLSearchParams(useSearch());
  const asked = Number(params.get("report"));
  const [only, setOnly] = useState<number | null>(Number.isSafeInteger(asked) && asked > 0 ? asked : null);
  return (
    <AdminLayout title="Reports">
      <div className="space-y-4">
        <div className="flex gap-2" role="tablist" aria-label="Reports" onKeyDown={rovingKeys}>
          {TABS.map((t, i) => (
            // With one report asked for, no tab is chosen; the first is the list's Tab stop.
            <Button key={t.id} size="sm" variant={!only && tab === t.id ? "primary" : "outline"} role="tab" aria-selected={!only && tab === t.id}
              tabIndex={rovingTabIndex(only ? i === 0 : tab === t.id)} onClick={() => { setOnly(null); setTab(t.id); }}>
              {t.label}
            </Button>
          ))}
        </div>
        {only ? <ReportsList key={`report-${only}`} status="open" reportId={only} />
          : tab === "copyright" ? <CopyrightNotices /> : <ReportsList key={tab} status={tab} />}
      </div>
    </AdminLayout>
  );
}
