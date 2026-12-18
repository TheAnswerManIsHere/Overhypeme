/**
 * @purpose Profile's Google and Apple sign-in methods (Issue #846, plan PLAN_LINKED_SIGN_IN.md): each connected account with its email and Disconnect, "Confirm" for a link made before identities were recorded, and Connect (or Connect another) whatever email the provider holds, after proving it's you: the account's password, or for an account without one, a sign-in from the last 10 minutes.
 * @subsystem accounts-auth
 */
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";
import { ProviderIcon, PROVIDER_NAME, type SignInProvider } from "@/components/auth/ProviderIcon";
import { confirmNotReadOnly } from "@/lib/readOnlyNotice";
import { useUnsavedChanges } from "@/lib/unsavedChanges";
import { PROFILE_SECTIONS } from "@/lib/profileLanding";
import { CheckCircle, Loader2 } from "lucide-react";
import { failureCopy, failureOf, TRY_AGAIN } from "@/lib/failure-copy";

const BASE_URL = import.meta.env.BASE_URL ?? "/";

interface Methods {
  hasPassword: boolean;
  identities: Array<{ id: number; provider: SignInProvider; email: string | null }>;
  unconfirmedProviders: SignInProvider[];
  hasConnectProof: boolean;
}

/** Both legs of connecting come back to Profile's Account section, where they started (Issue #1598). */
const ACCOUNT_RETURN = encodeURIComponent(`/profile#${PROFILE_SECTIONS.account}`);

/** What Connect or Confirm is waiting on: the password, or a fresh sign-in. */
type Proving = { provider: SignInProvider; step: "password" | "sign-in-again" } | null;

export function SignInMethods({ hasPassword, onChanged }: { hasPassword?: boolean; onChanged?: () => void }) {
  const { guard } = useUnsavedChanges();
  const [methods, setMethods] = useState<Methods | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [proving, setProving] = useState<Proving>(null);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [confirmDisconnect, setConfirmDisconnect] = useState<number | SignInProvider | null>(null);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch(`${BASE_URL}api/auth/sign-in-methods`, { credentials: "include" });
      if (!res.ok) { setLoadError(true); return; }
      setMethods((await res.json()) as Methods);
      setLoadError(false);
    } catch {
      setLoadError(true);
    }
  }, []);

  // Refetched when the account's password changes on this screen (setting the
  // first one makes Disconnect possible and changes what Connect asks for).
  useEffect(() => { void refresh(); }, [refresh, hasPassword]);

  const goLink = async (provider: SignInProvider) => {
    if (!(await confirmNotReadOnly())) return;
    // Going to the provider leaves the page, so unsaved changes on it are asked about first.
    guard(() => { window.location.href = `${BASE_URL}api/link/${provider}?returnTo=${ACCOUNT_RETURN}`; });
  };

  function startConnect(provider: SignInProvider) {
    setError("");
    setSuccess("");
    if (!methods) return;
    if (methods.hasConnectProof) { void goLink(provider); return; }
    setProving({ provider, step: methods.hasPassword ? "password" : "sign-in-again" });
  }

  async function submitPassword(e: React.FormEvent) {
    e.preventDefault();
    if (!proving) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`${BASE_URL}api/auth/connect-proof`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setError(failureCopy(failureOf(res.status, data), TRY_AGAIN)); return; }
      setPassword("");
      await goLink(proving.provider);
    } catch (err) {
      setError(failureCopy(err, TRY_AGAIN));
    } finally {
      setBusy(false);
    }
  }

  async function disconnect(target: number | SignInProvider) {
    setBusy(true);
    setError("");
    setSuccess("");
    try {
      const res = await fetch(`${BASE_URL}api/auth/unlink-provider`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(typeof target === "number" ? { identityId: target } : { provider: target }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setError(failureCopy(failureOf(res.status, data), { fallback: "That didn't disconnect. Try again." })); return; }
      setSuccess("Sign-in method disconnected.");
      setConfirmDisconnect(null);
      await refresh();
      onChanged?.();
    } catch (err) {
      setError(failureCopy(err, TRY_AGAIN));
    } finally {
      setBusy(false);
    }
  }

  if (loadError) return <p className="text-sm text-destructive mb-5">Couldn't load your sign-in methods. Reload the page to try again.</p>;
  if (!methods) return <p className="text-sm text-muted-foreground mb-5 flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Loading sign-in methods…</p>;

  const waysIn = (methods.hasPassword ? 1 : 0) + methods.identities.length + methods.unconfirmedProviders.length;
  const connectedProviders = methods.identities.map((i) => i.provider);
  // A provider-only account proves itself by signing in again with a method it already has.
  const reSignInWith: SignInProvider | undefined = methods.identities[0]?.provider ?? methods.unconfirmedProviders[0];

  const disconnectConfirm = (target: number | SignInProvider, label: string) =>
    confirmDisconnect === target && (
      <div className="border border-destructive/40 bg-destructive/5 rounded-sm p-4 space-y-3">
        <p className="text-sm text-foreground font-medium">Disconnect {label}?</p>
        <p className="text-xs text-muted-foreground">It will no longer sign you in. You can connect it again later.</p>
        <div className="flex gap-3">
          <PausedWhenReadOnly>
            <Button variant="outline" size="sm" onClick={() => void disconnect(target)} disabled={busy} className="gap-2 border-destructive/60 text-destructive hover:bg-destructive/10">
              {busy ? <><Loader2 className="w-4 h-4 animate-spin" /> Disconnecting…</> : "Yes, disconnect"}
            </Button>
          </PausedWhenReadOnly>
          <Button variant="outline" size="sm" onClick={() => setConfirmDisconnect(null)}>Cancel</Button>
        </div>
      </div>
    );

  const disconnectButton = (target: number | SignInProvider) =>
    waysIn > 1 ? (
      <PausedWhenReadOnly>
        <button
          onClick={() => { setConfirmDisconnect(target); setError(""); setSuccess(""); }}
          className="text-xs text-muted-foreground hover:text-destructive transition-colors underline shrink-0 ml-1"
          data-testid="sign-in-method-disconnect"
        >
          Disconnect
        </button>
      </PausedWhenReadOnly>
    ) : (
      <span className="text-xs text-amber-500/80 shrink-0 ml-1">Your only way in</span>
    );

  return (
    <div className="flex flex-col gap-3 mb-5" data-testid="sign-in-methods">
      {methods.identities.map((identity) => (
        <div key={identity.id} className="flex flex-col gap-3">
          <div className="flex items-center gap-3 px-4 py-3 rounded-sm border border-border bg-secondary/30" data-testid={`sign-in-identity-${identity.provider}`}>
            <ProviderIcon provider={identity.provider} className="w-5 h-5 shrink-0" />
            <div className="flex-1 min-w-0">
              <p className="font-bold text-sm text-foreground">{PROVIDER_NAME[identity.provider]}</p>
              <p className="text-xs text-muted-foreground break-all">{identity.email ? `Connected as ${identity.email}` : "Connected"}</p>
            </div>
            {disconnectButton(identity.id)}
          </div>
          {disconnectConfirm(identity.id, `${PROVIDER_NAME[identity.provider]}${identity.email ? ` (${identity.email})` : ""}`)}
        </div>
      ))}

      {methods.unconfirmedProviders.map((provider) => (
        <div key={`legacy-${provider}`} className="flex flex-col gap-3">
          <div className="flex items-center gap-3 px-4 py-3 rounded-sm border border-border bg-secondary/30" data-testid={`sign-in-unconfirmed-${provider}`}>
            <ProviderIcon provider={provider} className="w-5 h-5 shrink-0" />
            <div className="flex-1 min-w-0">
              <p className="font-bold text-sm text-foreground">{PROVIDER_NAME[provider]}</p>
              <p className="text-xs text-muted-foreground">Connected. Confirm it so it keeps working if its email changes.</p>
            </div>
            <PausedWhenReadOnly>
              <button onClick={() => startConnect(provider)} className="text-xs text-primary hover:underline shrink-0" data-testid={`sign-in-confirm-${provider}`}>Confirm</button>
            </PausedWhenReadOnly>
            {disconnectButton(provider)}
          </div>
          {disconnectConfirm(provider, PROVIDER_NAME[provider])}
        </div>
      ))}

      <div className="flex flex-wrap gap-3">
        {(["google", "apple"] as const).map((provider) => (
          <PausedWhenReadOnly key={provider}>
            <Button variant="outline" size="sm" className="gap-2" onClick={() => startConnect(provider)} data-testid={`sign-in-connect-${provider}`}>
              <ProviderIcon provider={provider} className="w-4 h-4" />
              {connectedProviders.includes(provider) ? `Connect another ${PROVIDER_NAME[provider]}` : `Connect ${PROVIDER_NAME[provider]}`}
            </Button>
          </PausedWhenReadOnly>
        ))}
      </div>

      {proving?.step === "password" && (
        <form onSubmit={submitPassword} className="border border-border rounded-sm p-4 space-y-3" data-testid="sign-in-connect-proof">
          <p className="text-sm text-foreground">To connect {PROVIDER_NAME[proving.provider]}, confirm it's you with your Overhype.me password.</p>
          <Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required aria-label="Password" />
          <div className="flex gap-3">
            <Button type="submit" variant="primary" size="sm" isLoading={busy}>Continue</Button>
            <Button type="button" variant="outline" size="sm" onClick={() => { setProving(null); setPassword(""); setError(""); }}>Cancel</Button>
          </div>
        </form>
      )}

      {proving?.step === "sign-in-again" && (
        <div className="border border-border rounded-sm p-4 space-y-3" data-testid="sign-in-connect-resign">
          <p className="text-sm text-foreground">
            To connect {PROVIDER_NAME[proving.provider]}, confirm it's you: sign in again{reSignInWith ? ` with ${PROVIDER_NAME[reSignInWith]}` : ""}, then press Connect within 10 minutes.
          </p>
          <div className="flex gap-3">
            {reSignInWith && (
              <Button variant="primary" size="sm" onClick={() => guard(() => { window.location.href = `${BASE_URL}api/login/${reSignInWith}?returnTo=${ACCOUNT_RETURN}`; })}>
                Sign in again
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={() => setProving(null)}>Cancel</Button>
          </div>
        </div>
      )}

      {error && <p className="text-xs text-destructive font-medium" role="alert">{error}</p>}
      {success && (
        <div className="flex items-center gap-3 bg-green-500/20 border border-green-500/40 rounded-sm p-3">
          <CheckCircle className="w-4 h-4 text-green-500 shrink-0" />
          <p className="text-sm text-foreground">{success}</p>
        </div>
      )}
    </div>
  );
}
