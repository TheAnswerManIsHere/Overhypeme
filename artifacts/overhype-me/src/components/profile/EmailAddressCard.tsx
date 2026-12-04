/**
 * @purpose The Account group's email card (plan PLAN_PROFILE_REDESIGN.md): the address on the account and whether it is verified, the pending-change and unverified notices with Resend, and the change-email field with its own Save. A change still waits for the new address to be verified; the field keeps what was typed until a request for exactly that address is accepted.
 * @subsystem accounts-auth
 */
import { useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getGetMyProfileQueryKey, useUpdateMyProfile, type UserProfile } from "@workspace/api-client-react";
import { AlertTriangle, Mail, Send } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";
import { isReadOnlyNow, noteReadOnlyRefusal } from "@/lib/readOnlyNotice";
import { resendVerification } from "@/lib/resendVerification";
import { useReportUnsaved } from "@/lib/unsavedChanges";
import { ProfileCard, SaveStatusLine, saveFailureMessage, useSaveStatus } from "@/components/profile/ProfileGroup";
import { BusyLabel } from "@/components/ui/BusyLabel";

/** An amber notice about the address with its Resend link (paused while the site is read-only). */
function ResendNotice({ testId, onResend, children }: { testId: string; onResend: () => void; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 bg-amber-500/15 border border-amber-500/60 rounded-sm p-3 mt-4" data-testid={testId}>
      <div className="text-sm text-foreground">{children}</div>
      <PausedWhenReadOnly>
        <button onClick={onResend} className="text-xs text-amber-400 hover:text-amber-300 underline shrink-0 transition-colors">
          Resend
        </button>
      </PausedWhenReadOnly>
    </div>
  );
}

export function EmailAddressCard({ profile }: { profile: UserProfile }) {
  const queryClient = useQueryClient();
  const updateProfile = useUpdateMyProfile();
  const [draft, setDraft] = useState("");
  const [status, setStatus] = useSaveStatus(8000);
  const [resendStatus, setResendStatus] = useState("");
  const saving = status.kind === "saving";
  const dirty = draft.trim() !== "";
  useReportUnsaved("your new email address", dirty);

  async function resend() {
    setResendStatus("");
    setResendStatus((await resendVerification()).message);
  }

  async function save() {
    if (!dirty || saving) return;
    // Changing the email is paused while the site is read-only; the field keeps it.
    if (isReadOnlyNow()) { noteReadOnlyRefusal(); return; }
    const sent = draft;
    const email = sent.trim();
    setStatus({ kind: "saving" });
    try {
      const result = await updateProfile.mutateAsync({ data: { email } });
      await queryClient.invalidateQueries({ queryKey: getGetMyProfileQueryKey() });
      // Typing after Save was pressed is newer than this request, and stays.
      setDraft((d) => (d === sent ? "" : d));
      setStatus({
        kind: "saved",
        message: result.emailVerificationPending
          ? `We've sent a link to ${email}. Your email changes once you open it.`
          : "Saved.",
      });
    } catch (err: unknown) {
      setStatus({ kind: "failed", message: saveFailureMessage(err) });
    }
  }

  return (
    <ProfileCard title="Email address" icon={<Mail className="w-5 h-5 text-primary" />} testId="profile-email-address">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-foreground font-medium break-all" data-testid="profile-email-current">{profile.email ?? "No email on file"}</span>
        {profile.emailVerified ? (
          <span className="text-xs bg-green-500/20 text-green-400 border border-green-500/40 px-2 py-0.5 rounded-sm font-bold">Verified</span>
        ) : profile.email ? (
          <span className="text-xs bg-amber-500/20 text-amber-400 border border-amber-500/40 px-2 py-0.5 rounded-sm font-bold">Unverified</span>
        ) : null}
      </div>

      {profile.pendingEmail && (
        <ResendNotice testId="profile-email-pending" onResend={() => { void resend(); }}>
          <span className="font-bold">Email change pending.</span> Open the link we sent to <strong className="break-all">{profile.pendingEmail}</strong> to finish.
        </ResendNotice>
      )}
      {profile.email && !profile.emailVerified && !profile.pendingEmail && (
        <ResendNotice testId="profile-email-unverified" onResend={() => { void resend(); }}>
          <p className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
            <span><span className="font-bold">Check your email.</span> We sent a verification link to <strong className="break-all">{profile.email}</strong>. Verify to unlock all features.</span>
          </p>
        </ResendNotice>
      )}
      {resendStatus && <p className="text-sm text-muted-foreground mt-2" role="status">{resendStatus}</p>}

      <div className="mt-5">
        <label htmlFor="profile-new-email" className="block text-sm font-bold text-muted-foreground uppercase tracking-wide mb-1">Change your email</label>
        <div className="flex flex-col sm:flex-row gap-2 sm:items-start">
          <PausedWhenReadOnly className="w-full max-w-md">
            <input
              id="profile-new-email"
              type="email"
              autoComplete="email"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") void save(); }}
              placeholder="New email address"
              className="w-full max-w-md bg-secondary border border-border rounded-sm px-3 py-2 text-foreground outline-none focus:border-primary transition-colors"
            />
          </PausedWhenReadOnly>
          <PausedWhenReadOnly>
            <Button onClick={() => { void save(); }} disabled={!dirty || saving} variant="outline" className="gap-2 shrink-0" data-testid="profile-email-save">
              {saving ? <BusyLabel>Sending…</BusyLabel> : <><Send className="w-4 h-4" /> Send link</>}
            </Button>
          </PausedWhenReadOnly>
        </div>
        <p className="text-xs text-muted-foreground mt-1">We'll send a link to the new address. Your email changes once you open it.</p>
        <div className="mt-2"><SaveStatusLine status={status} testId="profile-email-status" /></div>
      </div>
    </ProfileCard>
  );
}
