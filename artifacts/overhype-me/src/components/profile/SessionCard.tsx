/**
 * @purpose The Account group's session card (plan PLAN_PROFILE_REDESIGN.md): Sign Out for everyone, and for a real admin the Admin Panel, Exit/Resume Admin (the public site's way out of view-as-user mode) and Forget Me. Each of these leaves the page or changes the session, so each asks about unsaved changes before it acts.
 * @subsystem accounts-auth
 */
import { useState } from "react";
import { useLocation } from "wouter";
import { AlertTriangle, Eraser, Loader2, LogOut, ShieldCheck, ShieldOff } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useSignOut } from "@/hooks/use-sign-out";
import { useUnsavedChanges } from "@/lib/unsavedChanges";
import { ProfileCard } from "@/components/profile/ProfileGroup";

const BASE_URL = import.meta.env.BASE_URL ?? "/";

/** Logs out, wipes every client-side trace, and reloads to the homepage as a brand-new visitor. */
async function forgetMe(): Promise<void> {
  try {
    // Destroy the server-side session and clear the auth cookie
    const csrfToken = document.cookie
      .split(";")
      .find((c) => c.trim().startsWith("csrf_token="))
      ?.split("=")?.[1];
    await fetch("/api/auth/logout", {
      method: "POST",
      credentials: "include",
      headers: csrfToken ? { "x-csrf-token": csrfToken } : {},
    });
  } catch {
    // Best-effort — continue with client wipe even if the request fails
  }
  localStorage.clear();
  sessionStorage.clear();
  document.cookie.split(";").forEach((c) => {
    document.cookie = c
      .replace(/^ +/, "")
      .replace(/=.*/, `=;expires=${new Date(0).toUTCString()};path=/`);
  });
  // Hard reload to the homepage — no cached state
  window.location.replace("/");
}

export function SessionCard({ email, isRealAdmin, isAdminModeOn }: { email: string | null | undefined; isRealAdmin: boolean; isAdminModeOn: boolean }) {
  const [, setLocation] = useLocation();
  const signOut = useSignOut();
  const { guard } = useUnsavedChanges();
  const [forgetMeConfirm, setForgetMeConfirm] = useState(false);
  const [forgetMeLoading, setForgetMeLoading] = useState(false);

  return (
    <ProfileCard title="Signed in" icon={<LogOut className="w-5 h-5 text-primary" />} testId="profile-session">
      {email && <p className="text-sm text-muted-foreground mb-4">You're signed in as <span className="text-foreground break-all">{email}</span>.</p>}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={() => guard(() => { void signOut(); })} className="gap-2" data-testid="profile-sign-out">
          <LogOut className="w-4 h-4" /> Sign Out
        </Button>
        {isRealAdmin && isAdminModeOn && (
          <Button variant="outline" size="sm" onClick={() => setLocation("/admin")} className="gap-2 border-primary/40 text-primary hover:text-primary hover:border-primary">
            <ShieldCheck className="w-4 h-4" /> Admin Panel
          </Button>
        )}
        {isRealAdmin && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => guard(async () => {
              await fetch(`${BASE_URL}api/auth/toggle-admin-mode`, { method: "POST", credentials: "include" });
              window.location.reload();
            })}
            className="gap-2 text-muted-foreground hover:text-foreground"
          >
            {isAdminModeOn ? (
              <><ShieldOff className="w-4 h-4" /> Exit Admin</>
            ) : (
              <><ShieldCheck className="w-4 h-4 text-primary" /> Resume Admin</>
            )}
          </Button>
        )}
        {isRealAdmin && !forgetMeConfirm && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setForgetMeConfirm(true)}
            className="gap-2 text-muted-foreground hover:text-destructive"
          >
            <Eraser className="w-4 h-4" /> Forget Me
          </Button>
        )}
      </div>
      {isRealAdmin && forgetMeConfirm && (
        <div className="border border-destructive/40 bg-destructive/5 rounded-sm p-3 space-y-2 mt-4 max-w-md">
          <p className="text-xs text-destructive font-medium flex items-start gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            This logs you out and wipes ALL local data — cookies, storage, preferences — so the site treats you as a brand-new visitor.
          </p>
          <div className="flex gap-2">
            <Button
              variant="danger"
              size="sm"
              onClick={() => guard(() => { setForgetMeLoading(true); void forgetMe(); })}
              disabled={forgetMeLoading}
              className="flex-1 gap-1.5"
            >
              {forgetMeLoading ? <><Loader2 className="w-3.5 h-3.5 animate-spin" /> Wiping…</> : <><Eraser className="w-3.5 h-3.5" /> Yes, forget me</>}
            </Button>
            <Button variant="outline" size="sm" onClick={() => setForgetMeConfirm(false)} disabled={forgetMeLoading} className="flex-1">Cancel</Button>
          </div>
        </div>
      )}
    </ProfileCard>
  );
}
