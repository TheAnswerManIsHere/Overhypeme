/**
 * @purpose The member sheet: one member in a large tabbed modal (full screen on a phone), the Users page's support desk (plan docs/plans/PLAN_ADMIN_USERS_SUPPORT.md, increments 1 and 2; the Billing tab is its own file, BillingTab.tsx). Six tabs carry what the page could do before, each in its logical home: Overview (who, and every problem flag linking to its tab), Billing, Credits, Account, Sign-in, and Content and safety. A switch saves the moment it moves and returns to the stored position if the server refuses; a typed form's Save is enabled only while it differs from what was last loaded or saved and is valid; leaving a tab or the sheet with a typed change unsaved asks first.
 * @subsystem accounts-auth
 *
 * Built to the FactSheet pattern (components/admin/factSheet/FactSheet.tsx):
 * the same overlay, header tabs and leave question. Escape, unlike the fact
 * sheet's window listener, goes through FocusedDialog's onEscape, because the
 * member sheet opens a window over itself (the delete dialog) and only the
 * window in front may answer the key.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, Ban, Loader2, MailCheck, Save, Shield, Trash2, X } from "lucide-react";
import { joinWithAnd } from "@workspace/api-zod";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/textarea";
import { FocusedDialog } from "@/components/FocusedDialog";
import { PronounEditor } from "@/components/ui/PronounEditor";
import { UserCredits } from "@/components/admin/UserCredits";
import { NameFieldHint, useNameField } from "@/hooks/use-name-field";
import { suspensionResultMessage, type SuspensionNotice } from "@/lib/suspension-notice";
import { formatShortDate } from "@/lib/formatDate";
import { MemberDeleteDialog } from "./MemberDeleteDialog";
import { BillingTab } from "./BillingTab";
import { Field, Fields, InstantSwitch, runSave, SaveStatus, Section, type SaveState, type TabProps } from "./sheetParts";
import { SomeoneElseAbuse } from "./SomeoneElseAbuse";
import {
  MEMBER_SHEET_TABS,
  loadMember,
  memberAction,
  memberFlags,
  memberName,
  patchMember,
  when,
  type AdminMember,
  type MemberFlag,
  type MemberSheetTab,
} from "./memberSheetView";

// ── Overview ─────────────────────────────────────────────────────────────────

function OverviewTab({ member, flags, onJump }: { member: AdminMember; flags: MemberFlag[]; onJump: (tab: MemberSheetTab) => void }) {
  const [balance, setBalance] = useState<number | null | "error">(null);
  useEffect(() => {
    const ctrl = new AbortController();
    fetch(`/api/admin/users/${encodeURIComponent(member.id)}/credits`, { credentials: "include", signal: ctrl.signal })
      .then(async (r) => { if (!r.ok) throw new Error(); setBalance(((await r.json()) as { balance: number }).balance); })
      .catch(() => { if (!ctrl.signal.aborted) setBalance("error"); });
    return () => ctrl.abort();
  }, [member.id]);
  return (
    <div className="space-y-3">
      <SomeoneElseAbuse memberId={member.id} compact onOpen={() => onJump("content")} />
      <Section title="Needs attention" testId="member-flags">
        {flags.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing needs attention.</p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {flags.map((f) => (
              <li key={f.id}>
                <button
                  type="button"
                  onClick={() => onJump(f.tab)}
                  data-testid={`member-flag-${f.id}`}
                  className={`px-2 py-1 text-xs font-semibold rounded-sm border ${f.tone === "danger" ? "border-destructive/40 bg-destructive/10 text-destructive" : "border-amber-500/40 bg-amber-500/10 text-amber-600"} hover:underline`}
                >
                  {f.label} → {MEMBER_SHEET_TABS.find((t) => t.id === f.tab)?.label}
                </button>
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section title="Who">
        <div className="flex items-center gap-3">
          {member.profileImageUrl ? (
            <img src={member.profileImageUrl} alt="" className="w-12 h-12 rounded-full object-cover shrink-0" />
          ) : (
            <div className="w-12 h-12 rounded-full bg-muted flex items-center justify-center text-sm font-bold text-muted-foreground shrink-0">
              {(member.displayName?.[0] ?? member.email?.[0] ?? "?").toUpperCase()}
            </div>
          )}
          <Fields>
            <Field label="Name">{member.displayName ?? "—"}</Field>
            <Field label="Email">{member.email ?? "—"}</Field>
            <Field label="Handle" mono>{member.handle ? `@${member.handle}` : "—"}</Field>
          </Fields>
        </div>
        <Fields>
          <Field label="Joined">{when(member.createdAt)}</Field>
          <Field label="Tier">{member.membershipTier.replace(/^./, (c) => c.toUpperCase())}</Field>
          <Field label="Credits">
            <span data-testid="member-overview-credits">{balance === null ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-label="Loading the credit balance" /> : balance === "error" ? "Couldn't load" : balance}</span>
          </Field>
          <Field label="Member id" mono><span className="select-all text-xs">{member.id}</span></Field>
          {member.isAdmin && <Field label="Role"><span className="inline-flex items-center gap-1"><Shield className="w-3.5 h-3.5 text-primary" /> Administrator</span></Field>}
        </Fields>
      </Section>
    </div>
  );
}

// ── Credits ──────────────────────────────────────────────────────────────────

function CreditsTab({ member, onDirty }: TabProps) {
  const onCreditsDirty = useCallback((dirty: boolean) => onDirty("the credit adjustment", dirty), [onDirty]);
  useEffect(() => () => onDirty("the credit adjustment", false), [onDirty]);
  return (
    <Section title="Credits">
      <UserCredits key={`${member.id}:${member.emailVerifiedAt ?? ""}`} userId={member.id} onDirtyChange={onCreditsDirty} />
    </Section>
  );
}

// ── Account ──────────────────────────────────────────────────────────────────

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * The name, email and pronouns form. The sheet keys it by the stored values,
 * so a newer stored member (a save, or another tab's change) starts it afresh;
 * its save status lives in the tab, so Saved outlives that fresh start. Undo
 * starts it afresh the same way (onUndo), so a nested editor's own state (the
 * custom pronoun fields) is discarded with the draft rather than kept.
 */
function AccountDetails({ member, onMember, onDirty, state, setState, onUndo }: TabProps & { state: SaveState; setState: (s: SaveState) => void; onUndo: () => void }) {
  const stored = { displayName: member.displayName ?? "", email: member.email ?? "", pronouns: member.pronouns ?? "" };
  const [draft, setDraft] = useState(stored);
  const nameField = useNameField(draft.displayName, (v) => { setDraft((d) => ({ ...d, displayName: v })); setState({ kind: "idle" }); });
  const dirty = draft.displayName.trim() !== stored.displayName || draft.email.trim() !== stored.email || draft.pronouns !== stored.pronouns;
  const emailValid = draft.email.trim() === "" || EMAIL_SHAPE.test(draft.email.trim());
  const valid = emailValid && !nameField.tooLong;
  useEffect(() => { onDirty("the account details", dirty); return () => onDirty("the account details", false); }, [dirty, onDirty]);

  async function save() {
    await runSave(setState, async () => {
      onMember(await patchMember(member.id, {
        displayName: draft.displayName.trim() || null,
        email: draft.email.trim() || null,
        // Never a default: an account with no pronouns keeps none until it chooses.
        ...(draft.pronouns ? { pronouns: draft.pronouns } : {}),
      }));
    }, "Save failed");
  }

  return (
    <Section title="Details" testId="member-account-details">
      <div>
        <label htmlFor="member-display-name" className="block text-xs font-bold uppercase tracking-wider text-muted-foreground mb-1">Display name</label>
        <Input id="member-display-name" {...nameField.inputProps} placeholder="Name inserted into personalized facts" />
        <NameFieldHint hint={nameField.hint} />
      </div>
      <div>
        <label htmlFor="member-email" className="block text-xs font-bold uppercase tracking-wider text-muted-foreground mb-1">Email</label>
        <Input id="member-email" type="email" value={draft.email} onChange={(e) => { setDraft((d) => ({ ...d, email: e.target.value })); setState({ kind: "idle" }); }} placeholder="user@example.com" aria-invalid={!emailValid} />
        {!emailValid && <p className="text-xs text-destructive mt-1">That isn't an email address.</p>}
      </div>
      <div>
        <p className="block text-xs font-bold uppercase tracking-wider text-muted-foreground mb-1">Pronouns</p>
        <PronounEditor value={draft.pronouns} onChange={(val) => { setDraft((d) => ({ ...d, pronouns: val || "" })); setState({ kind: "idle" }); }} />
      </div>
      <div className="flex items-center gap-3 flex-wrap">
        <Button onClick={() => void save()} disabled={!dirty || !valid || state.kind === "saving"} isLoading={state.kind === "saving"} data-testid="admin-user-save">
          <Save className="w-4 h-4" /> Save changes
        </Button>
        {dirty && (
          <Button variant="outline" onClick={() => { setState({ kind: "idle" }); onUndo(); }} disabled={state.kind === "saving"}>Undo changes</Button>
        )}
        <SaveStatus state={state} testId="admin-user-save-status" />
      </div>
    </Section>
  );
}

function AccountTab({ member, onMember, onDirty, viewerId }: TabProps & { viewerId: string | null }) {
  const [detailsState, setDetailsState] = useState<SaveState>({ kind: "idle" });
  const [undos, setUndos] = useState(0);

  // The date-of-birth correction: its own typed form.
  const [dob, setDob] = useState("");
  const [dobState, setDobState] = useState<SaveState>({ kind: "idle" });
  useEffect(() => { onDirty("the date of birth", dob !== ""); return () => onDirty("the date of birth", false); }, [dob, onDirty]);
  async function correctDob() {
    await runSave(setDobState, async () => {
      await memberAction(member.id, "correct-date-of-birth", { dateOfBirth: dob });
      onMember(await loadMember(member.id));
      setDob("");
      return member.onboardingCompletedAt ? "Date of birth corrected." : "Date of birth corrected. They can sign in and finish set-up now; it shows this date.";
    }, "Correction failed");
  }

  const [handleState, setHandleState] = useState<SaveState>({ kind: "idle" });
  async function reassignHandle() {
    if (!member.handle) return;
    if (!window.confirm(`Replace @${member.handle} with a system-assigned handle? The old one stops working and nobody can take it for 30 days.`)) return;
    await runSave(setHandleState, async () => {
      const body = await memberAction<{ to?: string }>(member.id, "handle/reassign");
      if (!body.to) throw new Error("Reassigning the handle failed");
      onMember({ ...member, handle: body.to });
      return `Handle replaced: now @${body.to}.`;
    }, "Reassigning the handle failed");
  }

  return (
    <div className="space-y-3">
      <AccountDetails key={`${undos}\u0000${member.displayName ?? ""}\u0000${member.email ?? ""}\u0000${member.pronouns ?? ""}`} member={member} onMember={onMember} onDirty={onDirty} state={detailsState} setState={setDetailsState} onUndo={() => setUndos((n) => n + 1)} />

      <Section title="Access">
        <InstantSwitch
          id="member-admin-access"
          label="Admin access"
          note={member.id === viewerId ? "This is you. You can't remove your own access." : "Can open this console and act on every member."}
          checked={member.isAdmin}
          save={async (next) => { onMember(await patchMember(member.id, { isAdmin: next })); }}
          testId="member-admin-access"
        />
      </Section>

      <Section title="Handle" testId="admin-user-handle">
        {member.handle ? (
          <div className="flex items-center justify-between gap-2 text-sm flex-wrap">
            <span>Handle: <a href={`/@${member.handle}`} target="_blank" rel="noreferrer" className="font-mono underline">@{member.handle}</a></span>
            <Button variant="outline" size="sm" onClick={() => void reassignHandle()} isLoading={handleState.kind === "saving"} data-testid="admin-user-handle-reassign">Reassign handle</Button>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No handle yet (set-up not finished).</p>
        )}
        <SaveStatus state={handleState} />
      </Section>

      <Section title="Set-up and age" testId="admin-dob">
        <Fields>
          <Field label="Set-up">{member.onboardingCompletedAt ? `Finished ${when(member.onboardingCompletedAt)}` : "Not finished"}</Field>
          <Field label="Date of birth">
            {member.ageRefusedAt
              ? `Gave a date under 18 at set-up on ${formatShortDate(member.ageRefusedAt)}; it was not stored, and the account is shown the adults-only screen.`
              : member.dateOfBirth ?? "None stored yet."}
          </Field>
        </Fields>
        <div className="space-y-1">
          <label htmlFor="admin-dob-input" className="block text-sm font-medium">New date of birth</label>
          {/* Stacked at every width: Safari draws a date field wider than any
              width it is given, so a button beside it can be overlapped. */}
          <div className="flex flex-col items-start gap-2">
            <div className="w-full max-w-sm">
              <Input id="admin-dob-input" type="date" aria-label="Corrected date of birth" value={dob} onChange={(e) => { setDob(e.target.value); setDobState({ kind: "idle" }); }} />
            </div>
            <Button variant="outline" className="shrink-0 whitespace-nowrap" onClick={() => void correctDob()} isLoading={dobState.kind === "saving"} disabled={!dob || dobState.kind === "saving"}>Correct date of birth</Button>
          </div>
        </div>
        <SaveStatus state={dobState} />
      </Section>
    </div>
  );
}

// ── Sign-in ──────────────────────────────────────────────────────────────────

function SignInTab({ member, onMember }: TabProps) {
  const [state, setState] = useState<SaveState>({ kind: "idle" });
  async function verify() {
    await runSave(setState, async () => {
      const body = await memberAction<{ user?: AdminMember }>(member.id, "verify-email");
      if (body.user) onMember(body.user);
      return "Marked as verified.";
    }, "Verification failed");
  }
  return (
    <div className="space-y-3">
      <Section title="Sign-in">
        <Fields>
          <Field label="Password">{member.hasPassword ? "Set" : "None (signs in with Google or Apple, or hasn't set one)"}</Field>
          <Field label="Email verified">{member.emailVerifiedAt ? when(member.emailVerifiedAt) : "Not yet"}</Field>
        </Fields>
        {!member.emailVerifiedAt && (
          <Button variant="outline" onClick={() => void verify()} isLoading={state.kind === "saving"} data-testid="member-verify-email">
            <MailCheck className="w-4 h-4" /> Mark as verified
          </Button>
        )}
        <SaveStatus state={state} />
      </Section>
    </div>
  );
}

// ── Content and safety ───────────────────────────────────────────────────────

function ContentTab({ member, onMember, onDirty, onDeleted }: TabProps & { onDeleted: () => void }) {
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

// ── The sheet ────────────────────────────────────────────────────────────────

export function MemberSheet({
  memberId,
  initialMember,
  initialTab = "overview",
  viewerId,
  onClose,
  onChanged,
  onTabChange,
}: {
  memberId: string;
  /** The member as a search result already holds it: shown at once while the sheet reads it afresh. */
  initialMember?: AdminMember;
  initialTab?: MemberSheetTab;
  /** The signed-in admin's id, to say when a control would act on themselves. */
  viewerId: string | null;
  onClose: () => void;
  /** The member as now stored (a list row shows it), or null once deleted. */
  onChanged: (id: string, member: AdminMember | null) => void;
  onTabChange?: (tab: MemberSheetTab) => void;
}) {
  const [member, setMember] = useState<AdminMember | null>(initialMember?.id === memberId ? initialMember : null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<MemberSheetTab>(initialTab);
  const [unsaved, setUnsaved] = useState<string[]>([]);
  const [pendingLeave, setPendingLeave] = useState<(() => void) | null>(null);

  const seq = useRef(0);
  const load = useCallback(() => {
    const mine = ++seq.current;
    setError("");
    loadMember(memberId)
      .then((m) => { if (mine === seq.current) setMember(m); })
      .catch((err: unknown) => { if (mine === seq.current) setError(err instanceof Error ? err.message : "Could not load the member."); });
  }, [memberId]);
  // A result row is shown at once; the read replaces it with the member as
  // stored now. The page keys the sheet by member, so a new member is a new sheet.
  useEffect(() => { load(); }, [load]);

  const onMember = useCallback((m: AdminMember) => {
    // A result for another member (a slow answer after a switch) never lands here.
    if (m.id !== memberId) return;
    // A saved change is newer than any read still in flight: supersede it, so a
    // slow opening read can't put the old member back beside "Saved".
    seq.current++;
    setMember(m);
    onChanged(m.id, m);
  }, [memberId, onChanged]);

  const onDirty = useCallback((name: string, dirty: boolean) => {
    setUnsaved((prev) => {
      const has = prev.includes(name);
      if (dirty === has) return prev;
      return dirty ? [...prev, name] : prev.filter((n) => n !== name);
    });
  }, []);

  const guard = useCallback((leave: () => void) => {
    if (unsaved.length > 0) setPendingLeave(() => leave);
    else leave();
  }, [unsaved.length]);
  const close = useCallback(() => guard(onClose), [guard, onClose]);
  const goTo = useCallback((next: MemberSheetTab) => {
    if (next === tab) return;
    guard(() => { setTab(next); onTabChange?.(next); });
  }, [guard, onTabChange, tab]);

  // Escape goes through the shared dialog stack, so only the window in front answers it: while the
  // delete dialog is open over the sheet, Escape is that dialog's (and does nothing mid-deletion).
  const onEscape = useCallback(() => {
    if (pendingLeave) setPendingLeave(null); // Escape on the question keeps editing
    else close();
  }, [close, pendingLeave]);

  const flags = member ? memberFlags(member) : [];
  const tabProps = member ? { member, onMember, onDirty } : null;

  return (
    <div data-modal-overlay className="fixed inset-0 z-50 bg-black/60 flex items-stretch sm:items-start justify-center sm:p-4 sm:pt-[5vh]" onClick={close}>
      <FocusedDialog
        aria-label={member ? `Member ${memberName(member)}` : "Member"}
        data-testid="member-sheet"
        onEscape={onEscape}
        className="bg-card sm:border-2 border-border sm:rounded-sm w-full h-full sm:h-auto sm:max-w-4xl sm:max-h-[90vh] shadow-2xl flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="border-b border-border px-4 sm:px-6 pt-4 pb-3 shrink-0 space-y-2">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              {member?.profileImageUrl ? (
                <img src={member.profileImageUrl} alt="" className="w-9 h-9 rounded-full object-cover shrink-0" />
              ) : (
                <div className="w-9 h-9 rounded-full bg-muted flex items-center justify-center text-sm font-bold text-muted-foreground shrink-0">
                  {(member?.displayName?.[0] ?? member?.email?.[0] ?? "?").toUpperCase()}
                </div>
              )}
              <div className="min-w-0">
                <h2 className="font-display font-bold uppercase tracking-wide text-foreground truncate" data-testid="member-sheet-name">{member ? memberName(member) : "Member"}</h2>
                {member && <p className="text-xs text-muted-foreground truncate">{member.email ?? member.id}{member.handle ? ` · @${member.handle}` : ""}</p>}
              </div>
              {flags.filter((f) => f.tone === "danger").map((f) => (
                <span key={f.id} className="px-2 py-0.5 text-xs font-bold rounded-sm border border-destructive/40 bg-destructive/10 text-destructive shrink-0">{f.label}</span>
              ))}
            </div>
            <button onClick={close} className="flex items-center justify-center w-11 h-11 -mr-2 -mt-2 text-muted-foreground hover:text-foreground rounded-sm shrink-0" aria-label="Close the member">
              <X className="w-5 h-5" />
            </button>
          </div>
          <div role="tablist" aria-label="Member" className="flex flex-wrap gap-x-1 -mb-3">
            {MEMBER_SHEET_TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                data-testid={`member-tab-${t.id}`}
                onClick={() => goTo(t.id)}
                className={`px-3 py-2 text-xs font-bold uppercase tracking-wide whitespace-nowrap border-b-2 transition-colors ${tab === t.id ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground"}`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </header>

        {pendingLeave && (
          <div className="border-b border-amber-500/40 bg-amber-500/10 px-4 sm:px-6 py-3 shrink-0 space-y-2" role="alertdialog" aria-label="Unsaved changes" data-testid="member-leave-confirm">
            <p className="text-sm text-foreground">
              <AlertTriangle className="w-4 h-4 inline -mt-0.5 mr-1 text-amber-600" />
              {joinWithAnd(unsaved).replace(/^./, (c) => c.toUpperCase())} {unsaved.length > 1 ? "have" : "has"} changes that aren&apos;t saved. Leave without saving them?
            </p>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={() => setPendingLeave(null)} data-testid="member-leave-cancel">Keep editing</Button>
              <Button
                size="sm"
                variant="outline"
                className="text-destructive border-destructive/30 hover:bg-destructive/10"
                onClick={() => { const leave = pendingLeave; setPendingLeave(null); setUnsaved([]); leave(); }}
                data-testid="member-leave-confirm-button"
              >
                Leave without saving
              </Button>
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4" role="tabpanel" data-testid={`member-panel-${tab}`}>
          {error ? (
            <p className="text-sm text-destructive flex items-center gap-2" role="alert">
              <AlertTriangle className="w-4 h-4" /> {error} <Button size="sm" variant="outline" onClick={load}>Retry</Button>
            </p>
          ) : !member || !tabProps ? (
            <p className="text-sm text-muted-foreground flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Loading the member…</p>
          ) : tab === "overview" ? (
            <OverviewTab member={member} flags={flags} onJump={goTo} />
          ) : tab === "billing" ? (
            <BillingTab {...tabProps} />
          ) : tab === "credits" ? (
            <CreditsTab {...tabProps} />
          ) : tab === "account" ? (
            <AccountTab {...tabProps} viewerId={viewerId} />
          ) : tab === "signin" ? (
            <SignInTab {...tabProps} />
          ) : (
            <ContentTab {...tabProps} onDeleted={() => { onChanged(memberId, null); onClose(); }} />
          )}
        </div>
      </FocusedDialog>
    </div>
  );
}
