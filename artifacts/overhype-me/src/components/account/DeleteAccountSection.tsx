/**
 * @purpose The "Delete your account" section of Profile (launch Phase 5, plan S14; David's answer 2: "it should be HARD to do without really meaning to"): says exactly what deleting does and what stays, asks the person to tick that they understand, then re-authenticates — the password for an account that has one, a fresh Google or Apple sign-in for one that does not — and on success sends them, signed out everywhere, to the screen that confirms the date.
 * @subsystem accounts-auth
 */
import { useEffect, useState } from "react";
import { AlertTriangle, Eye, EyeOff, Loader2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { useForgetThisBrowser } from "@/hooks/use-sign-out";
import { pageNavigation } from "@/lib/navigation";
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";
import { useUnsavedChanges } from "@/lib/unsavedChanges";
import { ProfileCard } from "@/components/profile/ProfileGroup";
import { PROFILE_SECTIONS } from "@/lib/profileLanding";
import { failureCopy, failureOf, TRY_AGAIN } from "@/lib/failure-copy";
import { ProviderButtonLabel, ProviderSignInNotice, useProviderSignIn } from "@/hooks/use-provider-sign-in";

const BASE_URL = import.meta.env.BASE_URL ?? "/";

type Provider = "google" | "apple";
const PROVIDER_LABEL: Record<Provider, string> = { google: "Google", apple: "Apple" };

/**
 * A provider re-authentication comes back to the page this section is on
 * (Profile, or the adults-only screen), open and ready to confirm.
 */
function providerReauthUrl(provider: Provider): string {
  // Back at the Delete account section, where the form waits (same class as UAT T1 of PR #1770).
  return `${BASE_URL}api/login/${provider}?returnTo=${encodeURIComponent(`${window.location.pathname}?delete=confirm#${PROFILE_SECTIONS.deleteAccount}`)}`;
}

function backFromSignIn(): boolean {
  return typeof window !== "undefined" && new URLSearchParams(window.location.search).get("delete") === "confirm";
}

export function DeleteAccountSection({ hasPassword, linkedProviders }: { hasPassword: boolean; linkedProviders: string[] }) {
  // Opened by the person, or already open when they come back from the
  // provider sign-in this section sent them to.
  const [open, setOpen] = useState(backFromSignIn);
  const [returned] = useState(backFromSignIn);

  // Clean the address once read, so a reload does not reopen the form.
  useEffect(() => {
    if (!returned) return;
    const params = new URLSearchParams(window.location.search);
    params.delete("delete");
    const rest = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${rest ? `?${rest}` : ""}${window.location.hash}`);
  }, [returned]);

  return (
    <ProfileCard title="Delete your account" icon={<Trash2 className="w-5 h-5 text-destructive" />} tone="danger">
      {open ? (
        <DeleteForm
          hasPassword={hasPassword}
          providers={linkedProviders.filter((p): p is Provider => p === "google" || p === "apple")}
          returned={returned}
          onCancel={() => setOpen(false)}
        />
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">
            Remove your account, your Overhypes, photos and images from Overhype.me. You get 14 days to change your mind.
          </p>
          <Button variant="outline" size="sm" onClick={() => setOpen(true)} className="gap-2 border-destructive/50 text-destructive hover:bg-destructive/10">
            <Trash2 className="w-4 h-4" /> Delete my account…
          </Button>
        </div>
      )}
    </ProfileCard>
  );
}

/**
 * The credits this account paid for and has not spent, which deleting it
 * loses (launch Phase 7, plan §5, Q8: 1). Null until read, or if it could not
 * be: the rest of the form never waits on it.
 */
function useUnspentPaidCredits(): number | null {
  const [credits, setCredits] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    fetch(`${BASE_URL}api/users/me/deletion`, { credentials: "include" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { unspentPaidCredits?: number } | null) => {
        if (live && typeof data?.unspentPaidCredits === "number") setCredits(data.unspentPaidCredits);
      })
      .catch(() => {});
    return () => { live = false; };
  }, []);
  return credits;
}

/** The open form. Closing it unmounts it, which clears everything typed. */
function DeleteForm({ hasPassword, providers, returned, onCancel }: { hasPassword: boolean; providers: Provider[]; returned: boolean; onCancel: () => void }) {
  const [understood, setUnderstood] = useState(false);
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [reauthProviders, setReauthProviders] = useState<Provider[] | null>(null);
  const forgetThisBrowser = useForgetThisBrowser();
  // Deletion keeps its own confirmation as the only one (plan PLAN_PROFILE_REDESIGN.md):
  // its success has revoked the session, so no stay-or-leave can be offered after it.
  const { allowLeave } = useUnsavedChanges();
  const providerSignIn = useProviderSignIn({ signedIn: true });
  const unspentPaidCredits = useUnspentPaidCredits();

  async function submit() {
    setSubmitting(true);
    setError("");
    try {
      const res = await fetch(`${BASE_URL}api/users/me/deletion`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(hasPassword ? { password } : {}),
      });
      const data = (await res.json().catch(() => ({}))) as { purgeAfter?: string; code?: string; providers?: Provider[] };
      if (res.ok && data.purgeAfter) {
        // Every session is gone now, this one included. Forget the person in
        // this browser as Sign out does, then a full load starts the
        // signed-out page fresh.
        await forgetThisBrowser();
        allowLeave();
        pageNavigation.go(`${BASE_URL}account/deletion?scheduled=${encodeURIComponent(data.purgeAfter)}`);
        return;
      }
      if (data.code === "REAUTH_REQUIRED") {
        setReauthProviders(data.providers?.length ? data.providers : providers);
        return;
      }
      setError(failureCopy(failureOf(res.status, data), TRY_AGAIN));
    } catch (err) {
      setError(failureCopy(err, TRY_AGAIN));
    } finally {
      setSubmitting(false);
    }
  }

  const canSubmit = understood && (!hasPassword || password.length > 0) && !submitting;

  return (
    <div className="space-y-4">
      {returned && !reauthProviders && (
        <p className="text-sm text-foreground">You signed in again. You can delete your account now.</p>
      )}
      <div className="text-sm text-muted-foreground space-y-2">
        <p className="font-bold text-foreground">What happens</p>
        <ul className="list-disc pl-5 space-y-1">
          <li>You're signed out everywhere, at once.</li>
          <li>Your Overhypes, photos and images are hidden at once.</li>
          <li>A paid membership is cancelled at once.</li>
          <li>For 14 days you can sign in and choose Keep my account to bring everything back.</li>
          <li>After that your account, Overhypes, photos and images are removed for good.</li>
          <li>Facts, comments and suggestions you submitted stay on the site, credited to a former member.</li>
          <li>Your reactions stay in the totals, without your name.</li>
          <li>Someone who already loaded one of your Overhypes may still see it for up to a day.</li>
        </ul>
        {unspentPaidCredits != null && unspentPaidCredits > 0 && (
          <p className="text-foreground font-medium flex items-start gap-2" data-testid="delete-unspent-credits">
            <AlertTriangle className="w-4 h-4 mt-0.5 text-destructive shrink-0" />
            <span>
              You will lose {unspentPaidCredits} unspent Hy you paid for.
              Hypium is not refunded when you delete your account.
            </span>
          </p>
        )}
      </div>

      <label className="flex items-start gap-3 cursor-pointer">
        <input
          type="checkbox"
          checked={understood}
          onChange={(e) => setUnderstood(e.target.checked)}
          className="mt-0.5 h-4 w-4 accent-[hsl(var(--destructive))]"
        />
        <span className="text-sm text-foreground">I understand that after 14 days this can't be undone.</span>
      </label>

      {hasPassword && (
        <div>
          <label htmlFor="delete-password" className="block text-xs font-bold text-muted-foreground uppercase tracking-wide mb-1">
            Your password
          </label>
          <div className="relative">
            <Input
              id="delete-password"
              type={showPassword ? "text" : "password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              placeholder="Confirm it's you"
              className="pr-10"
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

      {reauthProviders && (
        <div className="space-y-3 border border-border rounded-sm p-4">
          <p className="text-sm text-foreground flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
            To confirm it's you, sign in again. You'll come back here to finish. A sign-in counts for 10 minutes.
          </p>
          <div className="flex flex-wrap gap-2">
            {reauthProviders.map((p) => (
              <Button
                key={p}
                variant="outline"
                size="sm"
                disabled={providerSignIn.opening !== null}
                onClick={() => providerSignIn.start(p, () => { allowLeave(); pageNavigation.go(providerReauthUrl(p)); })}
              >
                <ProviderButtonLabel provider={p} opening={providerSignIn.opening}>Sign in with {PROVIDER_LABEL[p]}</ProviderButtonLabel>
              </Button>
            ))}
          </div>
          <ProviderSignInNotice unfinished={providerSignIn.unfinished} signedIn />
        </div>
      )}

      {error && <p className="text-sm text-destructive font-medium" role="alert">{error}</p>}

      <div className="flex flex-wrap gap-2">
        <PausedWhenReadOnly>
        <Button variant="danger" size="sm" onClick={() => void submit()} disabled={!canSubmit} className="gap-2">
          {submitting ? <><Loader2 className="w-4 h-4 animate-spin" /> Deleting…</> : <><Trash2 className="w-4 h-4" /> Delete my account</>}
        </Button>
        </PausedWhenReadOnly>
        <Button variant="outline" size="sm" onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}
