/**
 * @purpose Admin → Reports (launch Phase 9, increments 2 and 3; a copyright report is a notice David accepts or rejects, the owner's copyright strikes show with "third strike" at three in twelve months, and the Copyright tab holds notices, counter-notices and restorations): every open report, urgent first with its deadline in clock hours, its target's preview (never for a report about a minor), its history, what is keeping it hidden and whether its material is preserved; and what David can do: uphold, dismiss, lift one restriction, and for a minor report the one audited view and the hand-off to child safety. Nothing here destroys content.
 * @subsystem community
 */
import { useCallback, useEffect, useState } from "react";
import { Link } from "wouter";
import { AlertTriangle, Clock, Eye, ShieldCheck } from "lucide-react";
import { AdminLayout } from "@/components/admin/AdminLayout";
import { Button } from "@/components/ui/Button";
import { ConfirmedAction, ThirdStrike, post, type StrikeStanding } from "@/components/admin/reportControls";
import { CopyrightNotices } from "@/components/admin/CopyrightNotices";

type Kind = "meme" | "overhype" | "photo" | "fact" | "comment";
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
  knownCopies: Array<{ kind: Kind; key: string; why: "exact" | "embeds" }>;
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

const KIND: Record<Kind, string> = { meme: "Meme", overhype: "Overhype", photo: "Photo", fact: "Fact", comment: "Comment" };

const CAUSE: Record<string, string> = {
  report: "hidden by a report",
  member_threshold: "hidden after 3 members reported it",
  known_copy: "a copy of a confirmed intimate image",
  child_safety: "child safety governs it",
};

const PRESERVATION: Record<Report["preservation"], string | null> = {
  none: null,
  pending: "Preservation pending: the copy has not been made yet",
  kept: "A copy is kept for handling",
  held: "Held in place until you decide",
  unavailable: "Nothing by that link existed when it was reported",
};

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
  if (r.targetKind === "meme" && r.preview.slug) return `/m/${r.preview.slug}`;
  if (r.targetKind === "overhype" && r.preview.slug) return `/o/${r.preview.slug}`;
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

function MinorActions({ r, onDone, setError }: { r: Report; onDone: () => void; setError: (e: string | null) => void }) {
  const [seen, setSeen] = useState<{ kind: "text"; text: string } | { kind: "image"; dataUrl: string } | { kind: "gone" } | null>(null);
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
      {seen?.kind === "image" && <img src={seen.dataUrl} alt="The reported item, shown once" className="max-h-80 rounded-sm border border-border" />}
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
  const picture = !!r.preview && (r.targetKind === "meme" || r.targetKind === "overhype" || r.targetKind === "photo");
  const closed = r.status === "closed";
  const preservation = PRESERVATION[r.preservation];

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

      {r.knownCopies.length > 0 && (
        <p className="text-xs">Known copies ({r.knownCopies.length}), hidden with it when you uphold: {r.knownCopies.map((c) => `${KIND[c.kind]} ${c.why === "exact" ? "(same picture)" : "(built on it)"}`).join(", ")}</p>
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
      ) : r.category === "copyright" ? (
        <div className="flex flex-wrap gap-2">
          {/* A copyright notice (launch Phase 9, increment 3): accepting removes the item, records a strike and mails the poster the counter-notice link. */}
          <ConfirmedAction label="Accept notice: remove and strike" variant="danger" testId="uphold"
            confirmText="Accept only a notice with every element the Copyright Policy lists: signature, the work, the material, name, address, telephone and email, and both statements. The item is hidden (nothing is deleted), the poster gets a strike and an email with the counter-notice link, and the complainant is told."
            onRun={action(`/api/admin/reports/${r.id}/uphold`, onDone, setError, "That failed.")} />
          <ConfirmedAction label="Reject notice" testId="dismiss"
            confirmText="The item stays up and nobody gets a strike. The complainant is told it was not removed; say why in the note."
            onRun={action(`/api/admin/reports/${r.id}/dismiss`, onDone, setError, "That failed.")} />
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <ConfirmedAction label="Uphold: keep it hidden" variant="danger" testId="uphold"
            confirmText="It stays hidden (or is hidden now), with any confirmed copies. Nothing is deleted. Its owner is told; a reporter who left an address is told the outcome."
            onRun={action(`/api/admin/reports/${r.id}/uphold`, onDone, setError, "That failed.")} />
          <ConfirmedAction label="Dismiss" testId="dismiss"
            confirmText="This report's restriction lifts. Anything else keeping it hidden stays."
            onRun={action(`/api/admin/reports/${r.id}/dismiss`, onDone, setError, "That failed.")} />
        </div>
      )}
      {error && <p className="text-xs text-destructive" role="alert">{error}</p>}
    </div>
  );
}

export default function AdminReports() {
  const [tab, setTab] = useState<"open" | "closed" | "copyright">("open");
  const [reports, setReports] = useState<Report[] | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    setFailed(false);
    if (tab === "copyright") return;
    fetch(`/api/admin/reports?status=${tab}`, { credentials: "include" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d: { reports: Report[] }) => setReports(d.reports))
      .catch(() => setFailed(true));
  }, [tab]);

  useEffect(() => { setReports(null); load(); }, [load]);

  return (
    <AdminLayout title="Reports">
      <div className="space-y-4">
        <div className="flex gap-2" role="tablist">
          {(["open", "closed", "copyright"] as const).map((t) => (
            <Button key={t} size="sm" variant={tab === t ? "primary" : "outline"} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>
              {t === "open" ? "Waiting" : t === "closed" ? "Closed" : "Copyright"}
            </Button>
          ))}
        </div>
        {tab === "copyright" && <CopyrightNotices />}
        {tab !== "copyright" && failed && (
          <div className="text-sm text-destructive" role="alert">
            The reports could not be loaded. <Button size="sm" variant="outline" onClick={load}>Try again</Button>
          </div>
        )}
        {tab !== "copyright" && !failed && reports === null && <p className="text-sm text-muted-foreground" aria-busy="true">Loading reports…</p>}
        {tab !== "copyright" && reports?.length === 0 && <p className="text-sm text-muted-foreground">{tab === "open" ? "No reports are waiting." : "No closed reports yet."}</p>}
        {tab !== "copyright" && reports?.map((r) => <ReportCard key={r.id} r={r} onDone={load} />)}
      </div>
    </AdminLayout>
  );
}
