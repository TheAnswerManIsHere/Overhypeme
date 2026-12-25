/**
 * @purpose The member sheet's Content and safety tab (plan docs/plans/PLAN_ADMIN_USERS_SUPPORT.md, increment 4): their pictures, uploads and Overhypes, read-only and newest first — a live one with its picture, read through the console's own admin route, and every other one as a line saying why it is not shown, linking to the page that governs it; picture attempts in progress or failed, with what happened to the credit and a link to the trace; counts of what they have made and done; reports about their content and by them, copyright strikes, quarantine records and child-safety cases, each linking to its page; Someone Else, suspension and deletion as before. The server decides which items have a picture; this tab never builds an image address.
 * @subsystem legal-safety
 */
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Ban, ExternalLink, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/textarea";
import { suspensionResultMessage, type SuspensionNotice } from "@/lib/suspension-notice";
import { formatShortDate } from "@/lib/formatDate";
import { MemberDeleteDialog } from "./MemberDeleteDialog";
import { Field, Fields, PagedList, runSave, SaveStatus, Section, TabRead, useTabRead, type SaveState, type TabProps } from "./sheetParts";
import { SomeoneElseAbuse } from "./SomeoneElseAbuse";
import {
  loadContent, loadMember, memberAction, when,
  type CaseLine, type ContentItem, type ContentItemState, type MemberListName, type Page, type PictureAttempt, type QuarantineLine, type ReportLine, type StrikeLine,
} from "./memberSheetView";
import { sizedPictureUrl } from "@/lib/pictureSize";

/** Why an item shows no picture, in words. */
const STATE_WORDS: Record<Exclude<ContentItemState, "live">, string> = {
  quarantined: "Quarantined. Not shown here; the Safety page governs it.",
  child_safety: "Held by child safety. Not shown here; the Safety page governs it.",
  preserved: "Preserved for a report. Not shown here.",
  restricted: "Hidden by a report. Not shown here.",
  rejected: "Rejected.",
  deleted: "Deleted",
  friend: "A friend's photo, kept only while their picture is made. Not shown here.",
};

const REPORT_CATEGORY: Record<string, string> = {
  spam: "Spam", harassment: "Harassment", sexual_violent: "Sexual or violent", minor: "Involves a minor",
  about_me: "About the reporter", copyright: "Copyright", other: "Other",
};
const REPORT_TARGET: Record<string, string> = { overhype: "Overhype", ai_image: "AI Image", photo: "photo", fact: "fact", comment: "comment" };
const RESOLUTION: Record<string, string> = { upheld: "upheld", dismissed: "dismissed", child_safety: "sent to child safety", not_child_safety: "not child safety" };
const CASE_STATUS: Record<string, string> = {
  pending: "waiting to be filed", in_progress: "being filed", submitted: "filed", filed_manually: "filed by hand", failed: "filing failed", not_reportable: "not reportable",
};
const ATTEMPT_CREDIT: Record<PictureAttempt["credit"], string> = {
  returned: "Hypium returned.",
  spent: "Hypium spent and not returned.",
  none: "No Hypium was taken.",
};

/** A link to the page that owns a record, opened beside the console. */
function Owns({ href, children, testId }: { href: string; children: ReactNode; testId?: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline" data-testid={testId}>
      {children} <ExternalLink className="w-3 h-3" />
    </a>
  );
}

const reportHref = (id: number) => `/admin/reports?report=${id}`;
const caseHref = (id: number) => `/admin/safety?case=${id}`;
/** The trace page reads a picture attempt by the attempt's image link (lib/provenance/trace.ts, parseTraceInput). */
const traceHref = (attemptId: number) => `/admin/trace?q=${encodeURIComponent(`/api/admin/eval/attempts/${attemptId}/image`)}`;

function ItemRow({ item, kind }: { item: ContentItem; kind: "ai_image" | "photo" | "overhype" }) {
  const page = item.slug && item.isPublic ? (kind === "overhype" ? `/o/${item.slug}` : kind === "ai_image" ? `/i/${item.slug}` : null) : null;
  return (
    <li className="px-2 py-2 flex items-center gap-3" data-testid={`member-content-item-${item.state}`}>
      {item.imageUrl ? (
        <img src={sizedPictureUrl(item.imageUrl, "thumb")} alt="" loading="lazy" className="w-14 h-14 rounded-sm object-cover bg-muted shrink-0" />
      ) : (
        <div className="w-14 h-14 rounded-sm bg-muted shrink-0" aria-hidden />
      )}
      <div className="min-w-0 space-y-0.5">
        <p className="text-muted-foreground font-mono">{when(item.createdAt)}{item.note ? ` · ${item.note}` : ""}{item.isPublic != null ? ` · ${item.isPublic ? "public" : "private"}` : ""}</p>
        {item.state === "live" ? (
          page ? <Owns href={page}>Its page</Owns> : null
        ) : (
          <p className={item.state === "deleted" || item.state === "rejected" ? "text-foreground" : "text-amber-600"}>
            {item.state === "deleted" ? `Deleted ${when(item.deletedAt)}.` : STATE_WORDS[item.state]}{" "}
            {item.reportId != null && <Owns href={reportHref(item.reportId)}>Report #{item.reportId}</Owns>}
            {(item.state === "quarantined" || item.state === "child_safety") && item.reportId == null && <Owns href="/admin/safety">Safety</Owns>}
          </p>
        )}
      </div>
    </li>
  );
}

function ItemList({ memberId, list, kind, first, empty }: { memberId: string; list: MemberListName; kind: "ai_image" | "photo" | "overhype"; first: Page<ContentItem>; empty: string }) {
  return <PagedList<ContentItem> memberId={memberId} list={list} first={first} empty={empty} testId={`member-${list}`} render={(item) => <ItemRow key={item.key} item={item} kind={kind} />} />;
}

/** One titled list among the safety records. */
function Titled({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <h4 className="text-xs font-semibold text-foreground">{title}</h4>
      {children}
    </div>
  );
}

function ReportRow({ r }: { r: ReportLine }) {
  return (
    <li key={r.id} className="px-2 py-1.5 flex flex-wrap gap-x-3">
      <span className="text-muted-foreground font-mono">{when(r.createdAt)}</span>
      <span className="font-semibold">{REPORT_CATEGORY[r.category] ?? r.category}</span>
      <span>a {REPORT_TARGET[r.targetKind] ?? r.targetKind}</span>
      <span>{r.status === "closed" ? `closed: ${RESOLUTION[r.resolution ?? ""] ?? r.resolution ?? "no outcome"}` : r.status === "awaiting_handoff" ? "waiting for hand-off" : "open"}</span>
      <Owns href={reportHref(r.id)}>Report #{r.id}</Owns>
    </li>
  );
}

function SafetyRecords({ memberId, c }: { memberId: string; c: { reportsAbout: Page<ReportLine>; reportsBy: Page<ReportLine>; strikes: Page<StrikeLine>; quarantines: Page<QuarantineLine>; cases: Page<CaseLine> } }) {
  return (
    <div className="space-y-3">
      <Titled title="Reports about their content">
        <PagedList<ReportLine> memberId={memberId} list="reports-about" first={c.reportsAbout} empty="No reports about their content." testId="member-reports-about" render={(r) => <ReportRow key={r.id} r={r} />} />
      </Titled>
      <Titled title="Reports they made">
        <PagedList<ReportLine> memberId={memberId} list="reports-by" first={c.reportsBy} empty="No reports made while signed in." testId="member-reports-by" render={(r) => <ReportRow key={r.id} r={r} />} />
      </Titled>
      <Titled title="Copyright strikes">
        <PagedList<StrikeLine>
          memberId={memberId} list="strikes" first={c.strikes} empty="No copyright strikes." testId="member-strikes"
          render={(s) => (
            <li key={s.id} className="px-2 py-1.5 flex flex-wrap gap-x-3">
              <span className="text-muted-foreground font-mono">{when(s.struckAt)}</span>
              <span className={s.voidedAt ? "text-muted-foreground" : "text-destructive font-semibold"}>{s.voidedAt ? `Voided ${when(s.voidedAt)}${s.voidReason ? `: ${s.voidReason}` : ""}` : "In force"}</span>
              <Owns href={reportHref(s.reportId)}>Notice, report #{s.reportId}</Owns>
            </li>
          )}
        />
      </Titled>
      <Titled title="Quarantine records">
        <PagedList<QuarantineLine>
          memberId={memberId} list="quarantines" first={c.quarantines} empty="No quarantine records." testId="member-quarantines"
          render={(q) => (
            <li key={q.id} className="px-2 py-1.5 flex flex-wrap gap-x-3">
              <span className="text-muted-foreground font-mono">{when(q.createdAt)}</span>
              <span className="font-semibold">Held by {q.source.replace(/_/g, " ")}</span>
              {q.classification && <span>{q.classification}</span>}
              {q.deletedAt && <span className="text-muted-foreground">evidence removed {when(q.deletedAt)}</span>}
              {q.caseId != null ? <Owns href={caseHref(q.caseId)}>Case #{q.caseId}</Owns> : <span className="text-muted-foreground">no child-safety case</span>}
            </li>
          )}
        />
      </Titled>
      <Titled title="Child-safety cases">
        <PagedList<CaseLine>
          memberId={memberId} list="cases" first={c.cases} empty="No child-safety cases." testId="member-cases"
          render={(k) => (
            <li key={k.id} className="px-2 py-1.5 flex flex-wrap gap-x-3">
              <span className="text-muted-foreground font-mono">{when(k.createdAt)}</span>
              <span className="font-semibold">{CASE_STATUS[k.status] ?? k.status}</span>
              <Owns href={caseHref(k.id)}>Case #{k.id}</Owns>
            </li>
          )}
        />
      </Titled>
    </div>
  );
}

export function ContentTab({ member, onMember, onDirty, onDeleted }: TabProps & { onDeleted: () => void }) {
  const read = useCallback((signal: AbortSignal) => loadContent(member.id, signal), [member.id]);
  const content = useTabRead(read, "Couldn't load content and safety.");
  const [draft, setDraft] = useState<{ reason: string; memberNote: string } | null>(null);
  const [state, setState] = useState<SaveState>({ kind: "idle" });
  const [deleting, setDeleting] = useState(false);
  useEffect(() => {
    onDirty("the suspension", draft != null && (draft.reason.trim() !== "" || draft.memberNote.trim() !== ""));
    return () => onDirty("the suspension", false);
  }, [draft, onDirty]);

  async function setSuspension(suspend: boolean) {
    const reason = (draft?.reason ?? "").trim();
    const memberNote = (draft?.memberNote ?? "").trim();
    await runSave(setState, async () => {
      const data = await memberAction<{ notice?: SuspensionNotice; alreadySuspended?: boolean; wasSuspended?: boolean }>(member.id, suspend ? "suspend" : "unsuspend", suspend ? { reason, memberNote } : {});
      onMember(await loadMember(member.id));
      setDraft(null);
      return suspensionResultMessage(suspend ? "suspend" : "unsuspend", data);
    }, "Request failed");
  }

  return (
    <div className="space-y-3">
      <Section title="Pictures" testId="member-content-pictures">
        <TabRead state={content} loading="Loading their pictures">
          {(c) => <ItemList memberId={member.id} list="pictures" kind="ai_image" first={c.pictures} empty="No pictures." />}
        </TabRead>
      </Section>

      <Section title="Picture attempts in progress or failed" testId="member-content-attempts">
        <TabRead state={content} loading="Loading their picture attempts">
          {(c) => (
            <PagedList<PictureAttempt>
              memberId={member.id} list="attempts" first={c.attempts} empty="None: every picture they asked for was made." testId="member-attempts"
              render={(a) => (
                <li key={a.id} className="px-2 py-1.5 space-y-0.5" data-testid={`member-attempt-${a.status}`}>
                  <div className="flex flex-wrap gap-x-3">
                    <span className="text-muted-foreground font-mono">{when(a.createdAt)}</span>
                    <span className={a.status === "failed" ? "font-semibold text-destructive" : "font-semibold"}>{a.status === "failed" ? "Failed" : "In progress"}</span>
                    <span className={a.credit === "spent" && a.status === "failed" ? "text-amber-600" : ""}>{ATTEMPT_CREDIT[a.credit]}</span>
                    <Owns href={traceHref(a.id)}>Trace</Owns>
                  </div>
                  {a.reason && <p className="text-muted-foreground">{a.reason}{a.errorCode ? ` (${a.errorCode})` : ""}</p>}
                </li>
              )}
            />
          )}
        </TabRead>
      </Section>

      <Section title="Uploads" testId="member-content-uploads">
        <TabRead state={content} loading="Loading their uploads">
          {(c) => <ItemList memberId={member.id} list="uploads" kind="photo" first={c.uploads} empty="No uploads." />}
        </TabRead>
      </Section>

      <Section title="Overhypes" testId="member-content-overhypes">
        <TabRead state={content} loading="Loading their Overhypes">
          {(c) => <ItemList memberId={member.id} list="overhypes" kind="overhype" first={c.overhypes} empty="No Overhypes." />}
        </TabRead>
      </Section>

      <Section title="What they have made and done" testId="member-content-counts">
        <TabRead state={content} loading="Counting">
          {(c) => (
            <Fields>
              <Field label="Submissions waiting">{c.counts.submissionsPending}</Field>
              <Field label="Submissions rejected">{c.counts.submissionsRejected}</Field>
              <Field label="Facts">{c.counts.facts}</Field>
              <Field label="Comments">{c.counts.comments}</Field>
              <Field label="Items reacted to">{c.counts.reactions}</Field>
              <Field label="Shares">{c.counts.shares}</Field>
              <Field label="Someone Else permissions">{c.counts.someonePermissions}</Field>
            </Fields>
          )}
        </TabRead>
      </Section>

      <Section title="Reports, strikes and safety" testId="member-content-safety">
        <TabRead state={content} loading="Loading their safety records">
          {(c) => <SafetyRecords memberId={member.id} c={c} />}
        </TabRead>
      </Section>

      <Section title="Someone Else" testId="member-someone-else">
        <SomeoneElseAbuse memberId={member.id} />
      </Section>

      <Section title="Suspension" testId="member-suspension">
        {member.suspendedAt ? (
          <>
            <p className="text-sm text-destructive flex items-start gap-2">
              <Ban className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                <span className="font-medium">Suspended {formatShortDate(member.suspendedAt)}.</span>{" "}
                <span className="text-muted-foreground">Reason (admins only): {member.suspendedReason ?? "none recorded"}</span>
              </span>
            </p>
            <Button variant="outline" onClick={() => void setSuspension(false)} isLoading={state.kind === "saving"}>
              <Ban className="w-4 h-4" /> Unsuspend
            </Button>
          </>
        ) : draft ? (
          <div className="flex flex-col gap-2">
            <label htmlFor="suspend-reason" className="text-xs text-muted-foreground">
              Why? Only admins see this. They are signed out everywhere and are told the account is suspended, never this reason.
            </label>
            <Input id="suspend-reason" value={draft.reason} maxLength={500 /* SUSPENSION_REASON_MAX in the API's lib/accountSuspension.ts */} onChange={(e) => setDraft({ ...draft, reason: e.target.value })} placeholder="e.g. spam comments" />
            <label htmlFor="suspend-member-note" className="text-xs text-muted-foreground">
              Note to the member (optional) — this goes in the email they receive. Don&apos;t repeat anything you wouldn&apos;t say to them.
            </label>
            <Textarea id="suspend-member-note" value={draft.memberNote} maxLength={1000 /* SUSPENSION_MEMBER_NOTE_MAX in the API's lib/email.ts */} onChange={(e) => setDraft({ ...draft, memberNote: e.target.value })} rows={3} />
            <div className="flex gap-2">
              <Button onClick={() => void setSuspension(true)} isLoading={state.kind === "saving"} disabled={!draft.reason.trim()} className="flex-1 bg-destructive hover:bg-destructive/90 text-destructive-foreground border-destructive">
                <Ban className="w-4 h-4" /> Suspend
              </Button>
              <Button variant="outline" onClick={() => setDraft(null)} className="flex-1" disabled={state.kind === "saving"}>Cancel</Button>
            </div>
          </div>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">Not suspended.</p>
            <Button variant="outline" onClick={() => { setDraft({ reason: "", memberNote: "" }); setState({ kind: "idle" }); }}>
              <Ban className="w-4 h-4" /> Suspend
            </Button>
          </>
        )}
        <SaveStatus state={state} />
      </Section>

      <Section title="Deletion" testId="member-deletion">
        {member.deletionPending ? (
          <p className="text-sm text-destructive">A deletion is in progress. Its stage, and Keep or Purge now, are on the Account deletions tab.</p>
        ) : (
          <p className="text-sm text-muted-foreground">No deletion requested.</p>
        )}
        <Button variant="outline" onClick={() => setDeleting(true)} className="text-destructive border-destructive/30 hover:bg-destructive/10 hover:border-destructive/60" data-testid="member-delete">
          <Trash2 className="w-4 h-4" /> Delete member
        </Button>
      </Section>

      {deleting && <MemberDeleteDialog member={member} onCancel={() => setDeleting(false)} onDeleted={() => { setDeleting(false); onDeleted(); }} />}
    </div>
  );
}
