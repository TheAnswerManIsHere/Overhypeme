/**
 * @purpose The Account group's sign-in card (plan PLAN_PROFILE_REDESIGN.md): connected Google and Apple sign-ins, the email-and-password method, and setting or changing the password, which is its own save unit (the current password is still required to change one). The result of returning from a provider's link flow is shown here.
 * @subsystem accounts-auth
 */
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getGetMyProfileQueryKey, type UserProfile } from "@workspace/api-client-react";
import { AlertTriangle, Check, CheckCircle, Eye, EyeOff, KeyRound, Loader2, Mail } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";
import { SignInMethods } from "@/components/account/SignInMethods";
import { useReportUnsaved } from "@/lib/unsavedChanges";
import { ProfileCard } from "@/components/profile/ProfileGroup";
import { failureCopy, failureOf } from "@/lib/failure-copy";

const BASE_URL = import.meta.env.BASE_URL ?? "/";

function PasswordInput({ label, value, onChange, placeholder, disabled }: { label: string; value: string; onChange: (v: string) => void; placeholder: string; disabled: boolean }) {
  const [visible, setVisible] = useState(false);
  return (
    <div>
      <label className="block text-xs font-bold text-muted-foreground uppercase tracking-wide mb-1">{label}</label>
      <div className="relative max-w-sm">
        <input
          type={visible ? "text" : "password"}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          aria-label={label}
          disabled={disabled}
          className="w-full bg-secondary border border-border rounded-sm px-3 py-2 pr-10 text-foreground focus:border-primary transition-colors text-sm disabled:opacity-60"
        />
        <button type="button" onClick={() => setVisible((v) => !v)} aria-label={visible ? "Hide password" : "Show password"} className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground">
          {visible ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
        </button>
      </div>
    </div>
  );
}

export function SignInCard({ profile, linkSuccess, linkError }: { profile: UserProfile; linkSuccess: string; linkError: string }) {
  const queryClient = useQueryClient();
  const hasPassword = profile.hasPassword ?? false;
  const linkedProviders = profile.linkedProviders ?? [];

  const [open, setOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [loading, setLoading] = useState(false);
  // Closing the form clears its fields, so a typed field means the form is open.
  useReportUnsaved("your password", currentPassword !== "" || newPassword !== "" || confirmPassword !== "");

  function close() {
    setOpen(false);
    setError("");
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
  }

  async function save() {
    setError("");
    setSuccess("");
    if (!newPassword) { setError("New password is required."); return; }
    if (newPassword.length < 8) { setError("Password must be at least 8 characters."); return; }
    if (newPassword !== confirmPassword) { setError("Passwords do not match."); return; }
    setLoading(true);
    try {
      const body: Record<string, string> = { newPassword };
      if (hasPassword) body.currentPassword = currentPassword;
      const res = await fetch(`${BASE_URL}api/auth/set-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(body),
      });
      const data = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) { setError(failureCopy(failureOf(res.status, data), { fallback: "Your password didn't change. Try again." })); return; }
      setSuccess("Your password is updated.");
      close();
      await queryClient.invalidateQueries({ queryKey: getGetMyProfileQueryKey() });
    } catch (err) {
      setError(failureCopy(err, { fallback: "That didn't work. Try again." }));
    } finally {
      setLoading(false);
    }
  }

  return (
    <ProfileCard title="Sign-in methods" icon={<KeyRound className="w-5 h-5 text-primary" />} testId="profile-sign-in">
      {linkSuccess && (
        <div className="flex items-center gap-3 bg-green-500/20 border border-green-500/40 rounded-sm p-3 mb-3">
          <CheckCircle className="w-4 h-4 text-green-500 shrink-0" />
          <p className="text-sm text-foreground">{linkSuccess}</p>
        </div>
      )}
      {linkError && (
        <div className="flex items-center gap-3 bg-destructive/10 border border-destructive/40 rounded-sm p-3 mb-3">
          <AlertTriangle className="w-4 h-4 text-destructive shrink-0" />
          <p className="text-sm text-foreground">{linkError}</p>
        </div>
      )}

      <div className="flex flex-col gap-3 mb-5">
        {/* Google and Apple: each connected account, Confirm for an older link, Connect (Issue #846) */}
        <SignInMethods hasPassword={hasPassword} onChanged={() => { void queryClient.invalidateQueries({ queryKey: getGetMyProfileQueryKey() }); }} />

        <div className={`flex items-center gap-3 px-4 py-3 rounded-sm border ${hasPassword ? "border-green-500/40 bg-green-500/5" : "border-border bg-secondary/30 opacity-60"}`}>
          <Mail className="w-5 h-5 shrink-0 text-muted-foreground" />
          <div className="flex-1">
            <p className="font-bold text-sm text-foreground">Email + Password</p>
            <p className="text-xs text-muted-foreground">{hasPassword ? "Password set — you can sign in with your email and password" : "No password set"}</p>
          </div>
          {hasPassword && (
            <span className="text-xs bg-green-500/20 text-green-400 border border-green-500/40 px-2 py-0.5 rounded-sm font-bold">Active</span>
          )}
        </div>
      </div>

      {success && (
        <div className="flex items-center gap-3 bg-green-500/20 border border-green-500/40 rounded-sm p-3 mb-4" role="status">
          <CheckCircle className="w-4 h-4 text-green-500 shrink-0" />
          <p className="text-sm text-foreground">{success}</p>
        </div>
      )}

      {!open ? (
        <div className="space-y-2">
          <PausedWhenReadOnly>
            <Button variant="outline" size="sm" onClick={() => { setOpen(true); setError(""); setSuccess(""); }} className="gap-2">
              <KeyRound className="w-4 h-4" />
              {hasPassword ? "Change Password" : "Set a Password"}
            </Button>
          </PausedWhenReadOnly>
          {linkedProviders.length > 0 && !hasPassword && (
            <p className="text-xs text-amber-500/80">Setting a password also lets you disconnect your social sign-in later.</p>
          )}
        </div>
      ) : (
        <div className="border border-border rounded-sm p-4 bg-secondary/20 space-y-4">
          <p className="text-sm font-bold text-muted-foreground uppercase tracking-wide">
            {hasPassword ? "Change Password" : "Set a Password"}
          </p>
          {!hasPassword && (
            <div className="space-y-1">
              <p className="text-xs text-muted-foreground">Adding a password lets you sign in with your email and password in addition to any linked social accounts.</p>
              {linkedProviders.length > 0 && (
                <p className="text-xs text-amber-500/80">Setting a password also lets you disconnect your social sign-in later.</p>
              )}
            </div>
          )}
          {/* Locked while the save is in flight: success closes the form and clears these fields, so typing in them meanwhile would be lost (PR #1584 round 1). */}
          {hasPassword && <PasswordInput label="Current Password" value={currentPassword} onChange={setCurrentPassword} placeholder="Your current password" disabled={loading} />}
          <PasswordInput label="New Password" value={newPassword} onChange={setNewPassword} placeholder="At least 8 characters" disabled={loading} />
          <PasswordInput label="Confirm New Password" value={confirmPassword} onChange={setConfirmPassword} placeholder="Repeat new password" disabled={loading} />
          {error && <p className="text-xs text-destructive font-medium" role="alert">{error}</p>}
          <div className="flex gap-3">
            <PausedWhenReadOnly>
              <Button onClick={() => { void save(); }} disabled={loading} size="sm" className="gap-2">
                {loading ? <><Loader2 className="w-4 h-4 animate-spin" /> Saving…</> : <><Check className="w-4 h-4" /> Save Password</>}
              </Button>
            </PausedWhenReadOnly>
            <Button variant="outline" size="sm" onClick={close} disabled={loading}>Cancel</Button>
          </div>
        </div>
      )}
    </ProfileCard>
  );
}
