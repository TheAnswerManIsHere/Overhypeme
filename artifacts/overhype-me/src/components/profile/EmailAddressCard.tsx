/**
 * @purpose The Account group's email card (plan PLAN_PROFILE_REDESIGN.md): the address on the account and whether it is verified, the pending-change and unverified notices with Resend, and the change-email field with its own Save. A change asks for the account's password, or a sign-in in the last 10 minutes by any method, Google and Apple included (Issue #1717), and still waits for the new address to be verified; the field keeps what was typed until a request for exactly that address is accepted.
 * @subsystem accounts-auth
 */
import { useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getGetMyProfileQueryKey, useUpdateMyProfile, type UserProfile } from "@workspace/api-client-react";
import { AlertTriangle, Eye, EyeOff, Mail, Send } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { pageNavigation } from "@/lib/navigation";
import { useUnsavedChanges } from "@/lib/unsavedChanges";
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";
import { isReadOnlyNow, noteReadOnlyRefusal } from "@/lib/readOnlyNotice";
import { resendVerification } from "@/lib/resendVerification";
import { useReportUnsaved } from "@/lib/unsavedChanges";
import { ProfileCard, SaveStatusLine, saveFailureMessage, useSaveStatus } from "@/components/profile/ProfileGroup";
import { BusyLabel } from "@/components/ui/BusyLabel";

const BASE_URL = import.meta.env.BASE_URL ?? "/";

type Provider = "google" | "apple";
const PROVIDER_LABEL: Record<Provider, string> = { google: "Google", apple: "Apple" };

/** A fresh provider sign-in comes back to this page, where the change is typed again. */
function providerReauthUrl(provider: Provider): string {
  return `${BASE_URL}api/login/${provider}?returnTo=${encodeURIComponent(window.location.pathname)}`;
}

/** The refusal's code and the providers it names, read off the failed request. */
function refusalOf(err: unknown): { code?: string; providers?: string[] } {
  const data = (err as { data?: { code?: unknown; providers?: unknown } } | null)?.data;
  return {
    code: typeof data?.code === "string" ? data.code : undefined,
    providers: Array.isArray(data?.providers) ? data.providers.filter((p): p is string => typeof p === "string") : undefined,
  };
}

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
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [reauthProviders, setReauthProviders] = useState<Provider[] | null>(null);
  const { allowLeave } = useUnsavedChanges();
  const hasPassword = profile.hasPassword === true;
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
    // A typed password is sent; without one, the server accepts a sign-in in
    // the last 10 minutes and otherwise says how to confirm (Issue #1717).
    const sent = draft;
    const email = sent.trim();
    setStatus({ kind: "saving" });
    setReauthProviders(null);
    try {
      const result = await updateProfile.mutateAsync({ data: hasPassword && password !== "" ? { email, password } : { email } });
      await queryClient.invalidateQueries({ queryKey: getGetMyProfileQueryKey() });
      // Typing after Save was pressed is newer than this request, and stays.
      setDraft((d) => (d === sent ? "" : d));
      setPassword("");
      setStatus({
        kind: "saved",
        message: result.emailVerificationPending
          ? `We've sent a link to ${email}. Your email changes once you open it.`
          : "Saved.",
      });
    } catch (err: unknown) {
      const refusal = refusalOf(err);
      if (refusal.code === "REAUTH_REQUIRED") {
        const named = (refusal.providers ?? profile.linkedProviders ?? []).filter((p): p is Provider => p === "google" || p === "apple");
        setReauthProviders(named);
        setStatus(hasPassword ? { kind: "failed", message: saveFailureMessage(err) } : { kind: "idle" });
        return;
      }
      if (refusal.code === "REAUTH_FAILED") setPassword("");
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
              className="w-full max-w-md bg-secondary border border-border rounded-sm px-3 py-2 text-foreground focus:border-primary transition-colors"
            />
          </PausedWhenReadOnly>
          <PausedWhenReadOnly>
            <Button onClick={() => { void save(); }} disabled={!dirty || saving} variant="outline" className="gap-2 shrink-0" data-testid="profile-email-save">
              {saving ? <BusyLabel>Sending…</BusyLabel> : <><Send className="w-4 h-4" /> Send link</>}
            </Button>
          </PausedWhenReadOnly>
        </div>
        {hasPassword && dirty && (
          <div className="mt-3 max-w-md">
            <label htmlFor="profile-email-password" className="block text-xs font-bold text-muted-foreground uppercase tracking-wide mb-1">Your password</label>
            <p className="text-xs text-muted-foreground mb-1">Signed in with Google or Apple in the last 10 minutes? You can leave this blank.</p>
            <div className="relative">
              <input
                id="profile-email-password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") void save(); }}
                placeholder="Confirm it's you"
                className="w-full bg-secondary border border-border rounded-sm px-3 py-2 pr-10 text-foreground focus:border-primary transition-colors"
                data-testid="profile-email-password"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>
        )}
        {reauthProviders && (reauthProviders.length > 0 || !hasPassword) && (
          <div className="space-y-3 border border-border rounded-sm p-4 mt-3 max-w-md" data-testid="profile-email-reauth">
            <p className="text-sm text-foreground flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
              {hasPassword
                ? "Or confirm it's you by signing in again, then type the new address once more. A sign-in counts for 10 minutes."
                : "To confirm it's you, sign in again, then type the new address once more. A sign-in counts for 10 minutes."}
            </p>
            <div className="flex flex-wrap gap-2">
              {reauthProviders.map((p) => (
                <Button key={p} variant="outline" size="sm" onClick={() => { allowLeave(); pageNavigation.go(providerReauthUrl(p)); }}>
                  Sign in with {PROVIDER_LABEL[p]}
                </Button>
              ))}
            </div>
          </div>
        )}
        <p className="text-xs text-muted-foreground mt-1">We'll send a link to the new address and tell your current address. Your email changes once you open the link.</p>
        <div className="mt-2"><SaveStatusLine status={status} testId="profile-email-status" /></div>
      </div>
    </ProfileCard>
  );
}
