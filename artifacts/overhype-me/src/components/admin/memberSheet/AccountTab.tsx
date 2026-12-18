/**
 * @purpose The member sheet's Account tab (plan docs/plans/PLAN_ADMIN_USERS_SUPPORT.md, increments 1 and 3): their display, first and last names, email and pronouns, edited in one form; a pending change of address; admin access; their handle and every handle they had, paged; their profile picture, whether Google's picture can still be copied in, and the takedown; set-up and age with the date-of-birth correction; the Terms, Privacy and photo confirmations they gave, paged; what they answered about email at set-up; and the invite that brought them.
 * @subsystem accounts-auth
 */
import { useCallback, useEffect, useState } from "react";
import { ImageOff, Save } from "lucide-react";
import { PERSONAL_NAME_MAX_GRAPHEMES } from "@workspace/api-zod";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/textarea";
import { PronounEditor } from "@/components/ui/PronounEditor";
import { NameFieldHint, useNameField } from "@/hooks/use-name-field";
import { formatShortDate } from "@/lib/formatDate";
import { takeDownContent } from "@/lib/adminTakedown";
import { emailListCopy } from "@/lib/emailLists";
import { Field, Fields, InstantSwitch, PagedList, runSave, SaveStatus, Section, TabRead, useTabRead, type SaveState, type TabProps } from "./sheetParts";
import { loadAccount, loadMember, memberAction, patchMember, when, type HandleRelease, type LegalAcceptance } from "./memberSheetView";
import { sizedPictureUrl } from "@/lib/pictureSize";

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** Where an uploaded picture is served from; the takedown names it by the rest of its path. */
const PICTURE_PREFIX = "/api/storage";

const day = (iso: string | null | undefined) => (iso ? formatShortDate(iso) : "—");

const DOCUMENT_WORDS: Record<string, string> = {
  terms: "Terms of Service",
  privacy: "Privacy Policy",
  photo: "Photo confirmation: their own photo",
  friend_photo: "Photo confirmation: a friend's photo",
};

const CONSENT_WORDS: Record<string, string> = {
  ticked: "ticked the box",
  default_checked: "left the box ticked as offered",
  declined: "said no",
};

const HANDLE_KIND_WORDS: Record<string, string> = {
  changed: "they changed it",
  admin: "replaced by an admin",
  purged: "released when an account was deleted",
};

/**
 * The names, email and pronouns form. The sheet keys it by the stored values,
 * so a newer stored member (a save, or another tab's change) starts it afresh;
 * its save status lives in the tab, so Saved outlives that fresh start. Undo
 * starts it afresh the same way (onUndo), so a nested editor's own state (the
 * custom pronoun fields) is discarded with the draft rather than kept.
 */
function AccountDetails({ member, onMember, onDirty, state, setState, onUndo }: TabProps & { state: SaveState; setState: (s: SaveState) => void; onUndo: () => void }) {
  const stored = {
    displayName: member.displayName ?? "",
    firstName: member.firstName ?? "",
    lastName: member.lastName ?? "",
    email: member.email ?? "",
    pronouns: member.pronouns ?? "",
  };
  const [draft, setDraft] = useState(stored);
  const edit = (patch: Partial<typeof draft>) => { setDraft((d) => ({ ...d, ...patch })); setState({ kind: "idle" }); };
  const nameField = useNameField(draft.displayName, (v) => edit({ displayName: v }));
  const dirty = draft.displayName.trim() !== stored.displayName || draft.firstName.trim() !== stored.firstName
    || draft.lastName.trim() !== stored.lastName || draft.email.trim() !== stored.email || draft.pronouns !== stored.pronouns;
  const emailValid = draft.email.trim() === "" || EMAIL_SHAPE.test(draft.email.trim());
  // The server applies the whole name rule; this catches only the length, the one thing a typist can see.
  const tooLong = (v: string) => Array.from(v.trim()).length > PERSONAL_NAME_MAX_GRAPHEMES;
  const namesValid = !tooLong(draft.firstName) && !tooLong(draft.lastName);
  const valid = emailValid && namesValid && !nameField.tooLong;
  useEffect(() => { onDirty("the account details", dirty); return () => onDirty("the account details", false); }, [dirty, onDirty]);

  async function save() {
    await runSave(setState, async () => {
      onMember(await patchMember(member.id, {
        displayName: draft.displayName.trim() || null,
        firstName: draft.firstName.trim() || null,
        lastName: draft.lastName.trim() || null,
        email: draft.email.trim() || null,
        // Never a default: an account with no pronouns keeps none until it chooses.
        ...(draft.pronouns ? { pronouns: draft.pronouns } : {}),
      }));
    }, "Save failed");
  }

  const label = "block text-xs font-bold uppercase tracking-wider text-muted-foreground mb-1";
  return (
    <Section title="Details" testId="member-account-details">
      <div>
        <label htmlFor="member-display-name" className={label}>Display name</label>
        <Input id="member-display-name" {...nameField.inputProps} placeholder="Name inserted into personalized facts" />
        <NameFieldHint hint={nameField.hint} />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="member-first-name" className={label}>First name</label>
          <Input id="member-first-name" value={draft.firstName} onChange={(e) => edit({ firstName: e.target.value })} aria-invalid={tooLong(draft.firstName)} data-testid="member-first-name" />
        </div>
        <div>
          <label htmlFor="member-last-name" className={label}>Last name</label>
          <Input id="member-last-name" value={draft.lastName} onChange={(e) => edit({ lastName: e.target.value })} aria-invalid={tooLong(draft.lastName)} data-testid="member-last-name" />
        </div>
        {!namesValid && <p className="text-xs text-destructive sm:col-span-2">A name can be at most {PERSONAL_NAME_MAX_GRAPHEMES} characters.</p>}
      </div>
      <div>
        <label htmlFor="member-email" className={label}>Email</label>
        <Input id="member-email" type="email" value={draft.email} onChange={(e) => edit({ email: e.target.value })} placeholder="user@example.com" aria-invalid={!emailValid} />
        {!emailValid && <p className="text-xs text-destructive mt-1">That isn't an email address.</p>}
        {member.pendingEmail && (
          <p className="text-xs text-amber-600 mt-1" data-testid="member-pending-email">
            They asked to change it to <span className="font-mono">{member.pendingEmail}</span>; that address is not confirmed yet. The Sign-in tab can send the confirmation again.
          </p>
        )}
      </div>
      <div>
        <p className={label}>Pronouns</p>
        <PronounEditor value={draft.pronouns} onChange={(val) => edit({ pronouns: val || "" })} />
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

/** Their picture, whether Google's can be copied in again, and the takedown, which asks why. */
function Picture({ member, onMember, onDirty }: TabProps) {
  const [reason, setReason] = useState<string | null>(null);
  const [state, setState] = useState<SaveState>({ kind: "idle" });
  const dirty = reason !== null && reason.trim() !== "";
  useEffect(() => { onDirty("the takedown reason", dirty); return () => onDirty("the takedown reason", false); }, [dirty, onDirty]);
  const key = member.profileImageUrl?.startsWith(PICTURE_PREFIX) ? member.profileImageUrl.slice(PICTURE_PREFIX.length) : null;

  async function takeDown() {
    if (!key || !reason || reason.trim().length < 3) return;
    const ok = await runSave(setState, async () => {
      await takeDownContent("photo", key, reason.trim());
      onMember(await loadMember(member.id));
      return "Taken down. They show no picture now, and it is removed from storage within the hour.";
    }, "The takedown failed.");
    if (ok) setReason(null);
  }

  return (
    <Section title="Profile picture" testId="member-picture">
      <div className="flex items-center gap-3">
        {member.profileImageUrl ? (
          <img src={sizedPictureUrl(member.profileImageUrl, "avatar")} alt="" className="w-16 h-16 rounded-full object-cover shrink-0" />
        ) : (
          <div className="w-16 h-16 rounded-full bg-muted flex items-center justify-center text-muted-foreground shrink-0"><ImageOff className="w-5 h-5" /></div>
        )}
        <Fields>
          <Field label="Picture">{member.profileImageUrl ? "Their uploaded photo" : "None: their initial is shown"}</Field>
          <Field label="Google's picture">{member.noAutoPicture ? "Never copied in again" : "Can be copied in at a Google sign-in"}</Field>
        </Fields>
      </div>
      {key && reason === null && (
        <Button variant="outline" size="sm" onClick={() => { setReason(""); setState({ kind: "idle" }); }} className="text-destructive border-destructive/30" data-testid="member-picture-takedown">
          Take down this picture
        </Button>
      )}
      {key && reason !== null && (
        <div className="space-y-2">
          <label htmlFor="member-picture-reason" className="block text-xs text-muted-foreground">
            Why? Kept with the takedown in their History. It leaves the site now; they cannot restore it, and Google&apos;s picture is never copied in again.
          </label>
          <Textarea id="member-picture-reason" value={reason} rows={2} maxLength={500} onChange={(e) => { setReason(e.target.value); setState({ kind: "idle" }); }} data-testid="member-picture-reason" />
          <div className="flex gap-2">
            <Button size="sm" onClick={() => void takeDown()} disabled={reason.trim().length < 3 || state.kind === "saving"} isLoading={state.kind === "saving"} className="bg-destructive hover:bg-destructive/90 text-destructive-foreground border-destructive" data-testid="member-picture-takedown-confirm">
              Take it down
            </Button>
            <Button size="sm" variant="outline" onClick={() => setReason(null)} disabled={state.kind === "saving"}>Cancel</Button>
          </div>
        </div>
      )}
      <SaveStatus state={state} testId="member-picture-status" />
    </Section>
  );
}

export function AccountTab({ member, onMember, onDirty, viewerId }: TabProps & { viewerId: string | null }) {
  const [detailsState, setDetailsState] = useState<SaveState>({ kind: "idle" });
  const [undos, setUndos] = useState(0);
  const read = useCallback((signal: AbortSignal) => loadAccount(member.id, signal), [member.id]);
  const account = useTabRead(read, "Couldn't load the account.");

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
      account.reload();
      return `Handle replaced: now @${body.to}.`;
    }, "Reassigning the handle failed");
  }

  const tabProps = { member, onMember, onDirty };
  return (
    <div className="space-y-3">
      <AccountDetails
        key={`${undos}\u0000${member.displayName ?? ""}\u0000${member.firstName ?? ""}\u0000${member.lastName ?? ""}\u0000${member.email ?? ""}\u0000${member.pronouns ?? ""}`}
        {...tabProps}
        state={detailsState}
        setState={setDetailsState}
        onUndo={() => setUndos((n) => n + 1)}
      />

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
        <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Earlier handles</p>
        <TabRead state={account} loading="Loading their earlier handles">
          {(a) => (
            <PagedList<HandleRelease>
              memberId={member.id}
              list="handles"
              first={a.handles}
              empty="None: this is the only handle they have had."
              testId="member-handle-history"
              render={(h) => (
                <li key={h.id} className="px-2 py-1.5 flex flex-wrap gap-x-3">
                  <span className="font-mono">@{h.handle}</span>
                  <span className="text-muted-foreground">{day(h.releasedAt)}: {HANDLE_KIND_WORDS[h.kind] ?? h.kind}{h.kind === "admin" && h.actorName ? ` (${h.actorName})` : ""}</span>
                  <span className="text-muted-foreground">held from others until {day(h.heldUntil)}</span>
                </li>
              )}
            />
          )}
        </TabRead>
      </Section>

      <Picture {...tabProps} />

      <Section title="Set-up and age" testId="admin-dob">
        <Fields>
          <Field label="Set-up">{member.onboardingCompletedAt ? `Finished ${when(member.onboardingCompletedAt)}` : "Not finished"}</Field>
          <Field label="Joined">{when(member.createdAt)}</Field>
          <Field label="Date of birth">
            {member.ageRefusedAt
              ? `Gave a date under 18 at set-up on ${formatShortDate(member.ageRefusedAt)}; it was not stored, and the account is shown the adults-only screen.`
              : member.dateOfBirth ?? "None stored yet."}
          </Field>
        </Fields>
        <div className="space-y-1">
          <label htmlFor="admin-dob-input" className="block text-sm font-medium">New date of birth</label>
          {/* Stacked at every width: Safari draws a date field wider than any
              width it is given, so a button beside it can be overlapped (PR #1653). */}
          <div className="flex flex-col items-start gap-2">
            <div className="w-full max-w-sm">
              <Input id="admin-dob-input" type="date" aria-label="Corrected date of birth" value={dob} onChange={(e) => { setDob(e.target.value); setDobState({ kind: "idle" }); }} />
            </div>
            <Button variant="outline" className="shrink-0 whitespace-nowrap" onClick={() => void correctDob()} isLoading={dobState.kind === "saving"} disabled={!dob || dobState.kind === "saving"}>Correct date of birth</Button>
          </div>
        </div>
        <SaveStatus state={dobState} />
      </Section>

      <Section title="What they agreed to" testId="member-legal">
        <TabRead state={account} loading="Loading what they agreed to">
          {(a) => (
            <PagedList<LegalAcceptance>
              memberId={member.id}
              list="legal"
              first={a.legal}
              empty="No agreement recorded."
              testId="member-legal-list"
              render={(l) => (
                <li key={l.id} className="px-2 py-1.5 flex flex-wrap gap-x-3">
                  <span className="font-semibold">{DOCUMENT_WORDS[l.document] ?? l.document}</span>
                  <span className="text-muted-foreground">version {l.version}</span>
                  <span className="text-muted-foreground">{when(l.acceptedAt)}</span>
                  {l.forUpload && <span className="text-muted-foreground">for one upload</span>}
                </li>
              )}
            />
          )}
        </TabRead>
        <div className="text-xs text-muted-foreground space-y-0.5" data-testid="member-signup-answers">
          <p className="font-bold uppercase tracking-wider">Email, at set-up</p>
          <TabRead state={account} loading="Loading their set-up answers">
            {(a) => (a.signupAnswers.length === 0 ? (
              <p>Not recorded.</p>
            ) : (
              <ul>
                {a.signupAnswers.map((x) => (
                  <li key={x.topic}>
                    {emailListCopy(x.topic)?.name ?? x.topic}: {x.method ? CONSENT_WORDS[x.method] ?? x.method : x.subscribed ? "on" : "off"}, {day(x.at)}{x.wordingVersion ? ` (wording ${x.wordingVersion})` : ""}
                  </li>
                ))}
              </ul>
            ))}
          </TabRead>
          <p>Their choices now are on the Email and support tab.</p>
        </div>
      </Section>

      <Section title="How they joined" testId="member-invite">
        <TabRead state={account} loading="Loading how they joined">
          {(a) => (a.invite?.admitted ? (
            <Fields>
              <Field label="Admitted">{day(a.invite.joinedAt)}{a.invite.sentByName ? ` by ${a.invite.sentByName}` : ""}, invite #{a.invite.id}. Registered before invites; no invite was emailed.</Field>
            </Fields>
          ) : a.invite ? (
            <Fields>
              <Field label="Invited">{day(a.invite.sentAt)}{a.invite.sentByName ? ` by ${a.invite.sentByName}` : ""}</Field>
              <Field label="Opened">{day(a.invite.openedAt)}</Field>
              <Field label="Joined">{day(a.invite.joinedAt)}</Field>
            </Fields>
          ) : (
            <p className="text-sm text-muted-foreground">Signed up without an invite.</p>
          ))}
        </TabRead>
      </Section>
    </div>
  );
}
