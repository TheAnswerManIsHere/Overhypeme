/**
 * @purpose The You group's names-and-pronouns card: display name, pronouns, and first and last name, edited where they sit with one Save, because one profile update saves them all (plan PLAN_PROFILE_REDESIGN.md, Editing model; Q8). The Save enables exactly when something here differs from what is saved, sends only what changed, and acknowledges only what the server then confirms; while the site is read-only it sends only a name and pronouns and keeps the rest, shown as not saved (#1109 D5).
 * @subsystem accounts-auth
 */
import { forwardRef, useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@workspace/replit-auth-web";
import { getGetMyProfileQueryKey, useUpdateMyProfile, type UserProfile } from "@workspace/api-client-react";
import { Check, UserRound } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { PronounEditor } from "@/components/ui/PronounEditor";
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";
import { NameFieldHint, useNameField } from "@/hooks/use-name-field";
import { isReadOnlyNow, isReadOnlyRefusal, READ_ONLY_REFUSED_FULL } from "@/lib/readOnlyNotice";
import { changed, settle, shown, typed, type Drafts } from "@/lib/fieldDrafts";
import { useReportUnsaved } from "@/lib/unsavedChanges";
import { ProfileCard, SaveStatusLine, type SaveStatus } from "@/components/profile/ProfileGroup";

type Field = "displayName" | "pronouns" | "firstName" | "lastName";

/** The profile fields the server lets through while the site is read-only (api-server readOnlyGate, READ_ONLY_PROFILE_FIELDS). */
export const READ_ONLY_SAVABLE_FIELDS: readonly Field[] = ["displayName", "pronouns"];
export const PROFILE_HELD_BACK_MESSAGE =
  "Your other changes aren't saved yet: they stay here, and you can save them once Overhype.me's maintenance is over.";

// The server keeps names trimmed; pronouns are kept exactly as chosen.
const normalise = (field: Field, value: string) => (field === "pronouns" ? value : value.trim());

function savedValues(profile: UserProfile): Record<Field, string> {
  return {
    displayName: profile.displayName ?? "",
    pronouns: profile.pronouns ?? "",
    firstName: profile.firstName ?? "",
    lastName: profile.lastName ?? "",
  };
}

const inputClass =
  "w-full bg-secondary border border-border rounded-sm px-3 py-2 text-foreground outline-none focus:border-primary transition-colors";
const labelClass = "block text-sm font-bold text-muted-foreground uppercase tracking-wide mb-1";

/** The display-name input is forwarded so the identity prompt's Add Name can move focus to it. */
export const IdentityCard = forwardRef<HTMLInputElement, { profile: UserProfile }>(function IdentityCard({ profile }, displayNameRef) {
  const queryClient = useQueryClient();
  const { refreshUser } = useAuth();
  const updateProfile = useUpdateMyProfile();
  const saved = savedValues(profile);
  const [drafts, setDrafts] = useState<Drafts<Field>>({});
  const [status, setStatus] = useState<SaveStatus>({ kind: "idle" });
  const saving = status.kind === "saving";

  const set = (field: Field) => (value: string) => setDrafts((d) => typed(d, savedValues(profileRef()), field, value));
  // The saved values a keystroke compares against are the newest the cache holds.
  const profileRef = () => queryClient.getQueryData<UserProfile>(getGetMyProfileQueryKey()) ?? profile;

  const displayName = useNameField(shown(drafts, saved, "displayName"), set("displayName"));
  const firstName = useNameField(shown(drafts, saved, "firstName"), set("firstName"));
  const lastName = useNameField(shown(drafts, saved, "lastName"), set("lastName"));

  const dirty = changed(drafts, saved, normalise);
  useReportUnsaved("your name and pronouns", dirty.length > 0);

  // A "Saved." fades; anything else stays until the next change.
  useEffect(() => {
    if (status.kind !== "saved") return;
    const t = window.setTimeout(() => setStatus({ kind: "idle" }), 4000);
    return () => window.clearTimeout(t);
  }, [status]);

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
    try {
      await updateProfile.mutateAsync({ data: body });
      await queryClient.invalidateQueries({ queryKey: getGetMyProfileQueryKey() });
      // The browser copy takes the saved identity from the account's re-read,
      // through AccountIdentityMirror (identity-flow Phase 2), never from what
      // was submitted: a re-read that did not land confirms nothing.
      const confirmed = await refreshUser();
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
      const errObj = err as { response?: { data?: { error?: string } }; data?: { error?: string }; message?: string };
      // The server's own words, never the client's "HTTP 503 …:" wrapper around them (#1109 D8).
      setStatus({
        kind: "failed",
        message: isReadOnlyRefusal(err)
          ? READ_ONLY_REFUSED_FULL
          : errObj?.response?.data?.error ?? errObj?.data?.error ?? errObj?.message ?? "That didn't save. Try again.",
      });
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
          <p className="text-xs text-muted-foreground mt-1">This is the name on your facts and memes, and the one people see.</p>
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
          <p className="text-xs text-muted-foreground mb-4">We use your first name to greet you in emails about your account. It isn't shown on the site.</p>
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
          <Check className="w-4 h-4" /> {saving ? "Saving…" : "Save"}
        </Button>
        {dirty.length > 0 && !saving && status.kind !== "note" && status.kind !== "failed" && (
          <p className="text-xs text-muted-foreground" data-testid="profile-identity-unsaved">Not saved yet.</p>
        )}
        <SaveStatusLine status={status} testId="profile-identity-status" />
      </div>
    </ProfileCard>
  );
});
