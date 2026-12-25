/**
 * @purpose The You group's names-and-pronouns card: display name, pronouns, and first and last name, edited where they sit with one Save, because one profile update saves them all (plan PLAN_PROFILE_REDESIGN.md, Editing model; Q8). The Save enables exactly when something here differs from what is saved, sends only what changed, and acknowledges only what the server then confirms; while the site is read-only it sends only a name and pronouns and keeps the rest, shown as not saved (#1109 D5).
 * @subsystem accounts-auth
 */
import { forwardRef, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@workspace/replit-auth-web";
import { getGetMyProfileQueryKey, useUpdateMyProfile, type UserProfile } from "@workspace/api-client-react";
import { Check, UserRound } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { PronounEditor } from "@/components/ui/PronounEditor";
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";
import { NameFieldHint, useNameField } from "@/hooks/use-name-field";
import { isReadOnlyNow } from "@/lib/readOnlyNotice";
import { normalizePersonalName, splitCustomPronounSet } from "@workspace/api-zod";
import { changed, movedOffSent, settle, shown, typed, type Drafts } from "@/lib/fieldDrafts";
import { useWriting } from "@/hooks/use-writing";
import { useReportUnsaved } from "@/lib/unsavedChanges";
import { ProfileCard, SaveStatusLine, saveFailureMessage, useSaveStatus } from "@/components/profile/ProfileGroup";
import { BusyLabel } from "@/components/ui/BusyLabel";

export type Field = "displayName" | "pronouns" | "firstName" | "lastName";

/** The profile fields the server lets through while the site is read-only (api-server readOnlyGate, READ_ONLY_PROFILE_FIELDS). */
const READ_ONLY_SAVABLE_FIELDS: readonly Field[] = ["displayName", "pronouns"];
const PROFILE_HELD_BACK_MESSAGE =
  "Your other changes aren't saved yet: they stay here, and you can save them once Overhype.me's maintenance is over.";

/**
 * What the server will store for a value it accepts, so a confirmed save is
 * recognised as one (PR #1584 round 3). Names go through the shared name rule
 * (NFC, apostrophes, whitespace runs collapsed, trimmed); a custom pronoun set
 * has each form trimmed, as the shared parser reads it; preset pronouns are
 * kept as chosen. Never re-implemented here: the rule is the shared one.
 * Not covered: a character the server strips from a custom pronoun form
 * (its own sanitizer, not shared), which stays shown as not saved.
 */
export function normaliseProfileField(field: Field, value: string): string {
  if (field !== "pronouns") return normalizePersonalName(value);
  const custom = splitCustomPronounSet(value);
  if (!custom) return value;
  const { subj, obj, poss, possPro, refl, plural } = custom;
  return [subj, obj, poss, possPro, refl, plural ? "p" : "s"].join("|");
}
const normalise = normaliseProfileField;

function savedValues(profile: UserProfile): Record<Field, string> {
  return {
    displayName: profile.displayName ?? "",
    pronouns: profile.pronouns ?? "",
    firstName: profile.firstName ?? "",
    lastName: profile.lastName ?? "",
  };
}

const inputClass =
  "w-full bg-secondary border border-border rounded-sm px-3 py-2 text-foreground focus:border-primary transition-colors";
const labelClass = "block text-sm font-bold text-muted-foreground uppercase tracking-wide mb-1";

/** The display-name input is forwarded so the identity prompt's Add Name can move focus to it. */
export const IdentityCard = forwardRef<HTMLInputElement, { profile: UserProfile }>(function IdentityCard({ profile }, displayNameRef) {
  const queryClient = useQueryClient();
  const { refreshUser } = useAuth();
  const updateProfile = useUpdateMyProfile();
  const saved = savedValues(profile);
  const [drafts, setDrafts] = useState<Drafts<Field>>({});
  const [status, setStatus] = useSaveStatus();
  const saving = status.kind === "saving";

  // The fields of the save in flight. Typing in one of them is kept as typed
  // even when it matches the saved value, which that save is about to replace
  // (PR #1584 round 1); `settle` decides once the save has finished.
  const pending = useRef<ReadonlySet<Field>>(new Set());
  // What that save sent, so typing that moves a sent field off it counts as
  // unsaved while the save runs (PR #1584 round 4).
  const [inFlight, setInFlight] = useState<Drafts<Field>>({});
  const set = (field: Field) => (value: string) => {
    // Read when the person types, not when React later runs the update.
    const inFlight = pending.current.has(field);
    setDrafts((d) => typed(d, saved, field, value, inFlight));
  };

  const displayName = useNameField(shown(drafts, saved, "displayName"), set("displayName"));
  const firstName = useNameField(shown(drafts, saved, "firstName"), set("firstName"));
  const lastName = useNameField(shown(drafts, saved, "lastName"), set("lastName"));

  const dirty = changed(drafts, saved, normalise);
  useReportUnsaved("your name and pronouns", dirty.length > 0 || movedOffSent(drafts, inFlight).length > 0, true);
  // Typing comes back after Pricing (PLAN_UPGRADE_RETURN.md); a field since saved to the same is clean again, but one put back while its save runs is newer than that save.
  useWriting<Drafts<Field>>({ form: "profile.names", value: drafts, isEmpty: (d) => changed(d, saved, normalise).length === 0 && movedOffSent(d, inFlight).length === 0, onRestore: setDrafts });

  async function save() {
    if (dirty.length === 0 || saving) return;
    // Exactly what each field held when Save was pressed; typing from here on is newer.
    const sent: Drafts<Field> = {};
    for (const f of dirty) sent[f] = drafts[f];

    // While the site is read-only only a name and pronouns can be saved (Phase 16
    // Q11). Other edits stay in their fields, shown as not saved, and save once the
    // pause ends; nothing is sent that the server would refuse (#1109 D5).
    const heldBack = isReadOnlyNow() ? dirty.filter((f) => !READ_ONLY_SAVABLE_FIELDS.includes(f)) : [];
    for (const f of heldBack) delete sent[f];
    if (Object.keys(sent).length === 0) {
      setStatus({ kind: "note", message: PROFILE_HELD_BACK_MESSAGE });
      return;
    }
    const body: Partial<Record<Field, string>> = {};
    for (const f of Object.keys(sent) as Field[]) body[f] = normalise(f, sent[f]!);

    setStatus({ kind: "saving" });
    pending.current = new Set(Object.keys(sent) as Field[]);
    setInFlight(sent);
    try {
      await updateProfile.mutateAsync({ data: body });
      // The browser copy takes the saved identity from the account's re-read,
      // through AccountIdentityMirror (identity-flow Phase 2), never from what
      // was submitted: a re-read that did not land confirms nothing. The two
      // re-reads are independent.
      const [, confirmed] = await Promise.all([
        queryClient.invalidateQueries({ queryKey: getGetMyProfileQueryKey() }),
        refreshUser(),
      ]);
      const fresh = queryClient.getQueryData<UserProfile>(getGetMyProfileQueryKey());
      if (fresh) setDrafts((d) => settle(d, sent, savedValues(fresh), normalise));
      if (heldBack.length > 0) {
        setStatus({ kind: "note", message: `Your name and pronouns are saved. ${PROFILE_HELD_BACK_MESSAGE}` });
      } else if (!confirmed && (body.displayName !== undefined || body.pronouns !== undefined)) {
        setStatus({ kind: "note", message: "Saved. We couldn't refresh it here yet; reload the page to see the change everywhere." });
      } else {
        setStatus({ kind: "saved" });
      }
    } catch (err: unknown) {
      // Nothing was saved: a field typed back to the saved value meanwhile is
      // clean again; everything else stays as typed.
      const current = queryClient.getQueryData<UserProfile>(getGetMyProfileQueryKey()) ?? profile;
      setDrafts((d) => settle(d, sent, savedValues(current), normalise));
      setStatus({ kind: "failed", message: saveFailureMessage(err) });
    } finally {
      pending.current = new Set();
      setInFlight({});
    }
  }

  return (
    <ProfileCard title="Name and pronouns" icon={<UserRound className="w-5 h-5 text-primary" />} testId="profile-identity">
      <div className="grid grid-cols-1 gap-5">
        <div>
          <label htmlFor="profile-display-name" className={labelClass}>Display name</label>
          <input
            id="profile-display-name"
            ref={displayNameRef}
            type="text"
            {...displayName.inputProps}
            placeholder="How you want to appear on the site"
            className={`${inputClass} max-w-md`}
          />
          <NameFieldHint hint={displayName.hint} />
          <p className="text-xs text-muted-foreground mt-1">This is the name on your facts and Overhypes, and the one people see.</p>
        </div>

        <div>
          <p className={labelClass} id="profile-pronouns-label">Pronouns</p>
          <div role="group" aria-labelledby="profile-pronouns-label">
            <PronounEditor value={shown(drafts, saved, "pronouns")} onChange={set("pronouns")} />
          </div>
          <p className="text-xs text-muted-foreground mt-1">Every fact about you uses them.</p>
        </div>

        {/* First and last name: account emails greet by first name (lib/email.ts greetingLine). */}
        <div className="border border-border/50 rounded-sm p-4 bg-secondary/30">
          <p className="text-xs font-bold text-muted-foreground uppercase tracking-wide mb-1">Your real name</p>
          <p className="text-xs text-muted-foreground mb-4">We use your first name to greet you in emails about your account. The site shows your display name, which includes your real name only if you put it there.</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="profile-first-name" className={labelClass}>First name</label>
              <PausedWhenReadOnly className="w-full">
                <input id="profile-first-name" type="text" {...firstName.inputProps} placeholder="First name" className={inputClass} />
              </PausedWhenReadOnly>
              <NameFieldHint hint={firstName.hint} />
            </div>
            <div>
              <label htmlFor="profile-last-name" className={labelClass}>Last name</label>
              <PausedWhenReadOnly className="w-full">
                <input id="profile-last-name" type="text" {...lastName.inputProps} placeholder="Last name" className={inputClass} />
              </PausedWhenReadOnly>
              <NameFieldHint hint={lastName.hint} />
            </div>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 mt-6">
        <Button onClick={() => { void save(); }} disabled={dirty.length === 0 || saving} className="gap-2" data-testid="profile-identity-save">
          {saving ? <BusyLabel>Saving…</BusyLabel> : <><Check className="w-4 h-4" /> Save</>}
        </Button>
        {dirty.length > 0 && !saving && status.kind !== "note" && status.kind !== "failed" && (
          <p className="text-xs text-muted-foreground" data-testid="profile-identity-unsaved">Not saved yet.</p>
        )}
        <SaveStatusLine status={status} testId="profile-identity-status" />
      </div>
    </ProfileCard>
  );
});
