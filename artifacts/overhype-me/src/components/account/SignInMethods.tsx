/**
 * @purpose Profile's Google and Apple sign-in methods (Issue #846, plan PLAN_LINKED_SIGN_IN.md): each connected account with its email and Disconnect, "Confirm" for a link made before identities were recorded, and Connect (or Connect another) whatever email the provider holds, after proving it's you: the account's password, or for an account without one, a sign-in from the last 10 minutes. Without that proof Connect opens the Sign in again dialog (Issue #2050, the one Issue #1717 built), and after a Google or Apple sign-in there it carries on connecting by itself, only for the account that started it.
 * @subsystem accounts-auth
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { SignInAgainDialog, reSignInWithProvider } from "@/components/account/SignInAgainDialog";
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";
import { ProviderIcon, PROVIDER_NAME, type SignInProvider } from "@/components/auth/ProviderIcon";
import { confirmNotReadOnly } from "@/lib/readOnlyNotice";
import { useUnsavedChanges } from "@/lib/unsavedChanges";
import { PROFILE_SECTIONS } from "@/lib/profileLanding";
import { CheckCircle, Loader2 } from "lucide-react";
import { failureCopy, failureOf, TRY_AGAIN } from "@/lib/failure-copy";
import { ProviderButtonLabel, ProviderSignInNotice, useProviderSignIn } from "@/hooks/use-provider-sign-in";

const BASE_URL = import.meta.env.BASE_URL ?? "/";

interface Methods {
  hasPassword: boolean;
  identities: Array<{ id: number; provider: SignInProvider; email: string | null }>;
  unconfirmedProviders: SignInProvider[];
  hasConnectProof: boolean;
}

/** Both legs of connecting come back to Profile's Account section, where they started (Issue #1598). */
const ACCOUNT_RETURN = encodeURIComponent(`/profile#${PROFILE_SECTIONS.account}`);

/** The provider Connect or Confirm is waiting to connect while the owner proves it's them. */
type Proving = { provider: SignInProvider } | null;

/**
 * The connection waiting across a Google or Apple sign-in in the dialog, with
 * the account that started it, in this tab only: the sign-in signs in
 * whichever account the chosen identity belongs to, so the return connects
 * only for the account that started it (the email card's rule, PR #1758).
 */
const PENDING_KEY = "overhype.connect.pending";
/** The marker the sign-in comes back with, so the card carries on connecting. */
const RETURN_PARAM = "connect";

const OTHER_ACCOUNT_NOTE =
  "You came back signed in to a different account, so nothing was connected. Sign in to the account you were connecting, then try again.";
const NOT_CONFIRMED_NOTE = "That sign-in didn't confirm it's you, so nothing was connected. Try again.";

function rememberPending(accountId: string, provider: SignInProvider): void {
  try { window.sessionStorage.setItem(PENDING_KEY, JSON.stringify({ accountId, provider })); } catch { /* pressed again after the sign-in */ }
}

/** The waiting connection, removed as it is read; anything not naming an account and a provider never connects. */
function takePending(): { accountId: string; provider: SignInProvider } | "unbound" | null {
  let raw: string | null;
  try {
    raw = window.sessionStorage.getItem(PENDING_KEY);
    window.sessionStorage.removeItem(PENDING_KEY);
  } catch {
    return null;
  }
  if (raw === null) return null;
  try {
    const parsed = JSON.parse(raw) as { accountId?: unknown; provider?: unknown } | null;
    if (parsed && typeof parsed.accountId === "string" && parsed.accountId !== "" && (parsed.provider === "google" || parsed.provider === "apple")) {
      return { accountId: parsed.accountId, provider: parsed.provider };
    }
  } catch { /* not a record */ }
  return "unbound";
}

function backFromSignIn(): boolean {
  return typeof window !== "undefined" && new URLSearchParams(window.location.search).get(RETURN_PARAM) === "resume";
}

/** Removes the return marker, keeping the rest of the address. */
function clearReturnMarker(): void {
  const params = new URLSearchParams(window.location.search);
  params.delete(RETURN_PARAM);
  const rest = params.toString();
  window.history.replaceState(null, "", `${window.location.pathname}${rest ? `?${rest}` : ""}${window.location.hash}`);
}

export function SignInMethods({ accountId, hasPassword, onChanged }: { accountId?: string; hasPassword?: boolean; onChanged?: () => void }) {
  const { guard, allowLeave } = useUnsavedChanges();
  const providerSignIn = useProviderSignIn({ signedIn: true });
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
    guard(() => providerSignIn.start(provider, () => { window.location.href = `${BASE_URL}api/link/${provider}?returnTo=${ACCOUNT_RETURN}`; }));
  };

  function startConnect(provider: SignInProvider) {
    setError("");
    setSuccess("");
    if (!methods) return;
    if (methods.hasConnectProof) { void goLink(provider); return; }
    setProving({ provider });
  }

  /** A Google or Apple sign-in in a popup; the page comes back marked, and carries on connecting. */
  function proveWithProvider(via: SignInProvider) {
    if (!proving || !accountId) return;
    const connecting = proving.provider;
    guard(() => providerSignIn.start(via, () => {
      rememberPending(accountId, connecting);
      allowLeave();
      reSignInWithProvider(via, `${window.location.pathname}?${RETURN_PARAM}=resume#${PROFILE_SECTIONS.account}`);
    }, true));
  }

  // Back from the dialog's Google or Apple sign-in: once the methods are read,
  // connect what was waiting, for the account that started it only.
  const resumed = useRef(false);
  useEffect(() => {
    if (resumed.current || !methods || !backFromSignIn()) return;
    resumed.current = true;
    clearReturnMarker();
    const pending = takePending();
    if (pending === null) return;
    if (pending === "unbound" || !accountId || pending.accountId !== accountId) { setError(OTHER_ACCOUNT_NOTE); return; }
    if (!methods.hasConnectProof) { setError(NOT_CONFIRMED_NOTE); return; }
    void goLink(pending.provider);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the return's methods arrive
  }, [methods]);

  /**
   * An account with no password and no Google or Apple has no way to sign in
   * again, so it makes its first password here (Issue #2050; David, Q1: 2),
   * which then proves it's you exactly as any password does: who may connect
   * is unchanged (hasConnectProof, routes/auth.ts).
   */
  async function createPasswordThenConnect() {
    if (!proving) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`${BASE_URL}api/auth/set-password`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ newPassword: password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setError(failureCopy(failureOf(res.status, data), TRY_AGAIN)); return; }
      onChanged?.();
    } catch (err) {
      setError(failureCopy(err, TRY_AGAIN));
      return;
    } finally {
      setBusy(false);
    }
    await submitPassword();
  }

  async function submitPassword() {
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
  // An account without a password proves itself by signing in again with a provider it already has
  // (an account with one proves it with the password: hasConnectProof, routes/auth.ts).
  const reSignInWith: SignInProvider[] = [...new Set([...methods.identities.map((i) => i.provider), ...methods.unconfirmedProviders])];
  const noWayToProve = !methods.hasPassword && reSignInWith.length === 0;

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
              <button onClick={() => startConnect(provider)} disabled={providerSignIn.opening !== null} className="text-xs text-primary hover:underline shrink-0 disabled:opacity-50" data-testid={`sign-in-confirm-${provider}`}>
                <ProviderButtonLabel provider={provider} opening={providerSignIn.opening}>Confirm</ProviderButtonLabel>
              </button>
            </PausedWhenReadOnly>
            {disconnectButton(provider)}
          </div>
          {disconnectConfirm(provider, PROVIDER_NAME[provider])}
        </div>
      ))}

      <div className="flex flex-wrap gap-3">
        {(["google", "apple"] as const).map((provider) => (
          <PausedWhenReadOnly key={provider}>
            <Button variant="outline" size="sm" className="gap-2" onClick={() => startConnect(provider)} disabled={providerSignIn.opening !== null} data-testid={`sign-in-connect-${provider}`}>
              <ProviderIcon provider={provider} className="w-4 h-4" />
              <ProviderButtonLabel provider={provider} opening={providerSignIn.opening}>
                {connectedProviders.includes(provider) ? `Connect another ${PROVIDER_NAME[provider]}` : `Connect ${PROVIDER_NAME[provider]}`}
              </ProviderButtonLabel>
            </Button>
          </PausedWhenReadOnly>
        ))}
      </div>

      {proving && (
        <SignInAgainDialog
          open
          onClose={() => { setProving(null); setPassword(""); setError(""); }}
          providers={methods.hasPassword ? [] : reSignInWith}
          onProvider={proveWithProvider}
          providerSignIn={providerSignIn}
          description={noWayToProve
            ? `To connect ${PROVIDER_NAME[proving.provider]}, first create a password for this account. That password confirms it's you.`
            : `To connect ${PROVIDER_NAME[proving.provider]}, confirm it's you.`}
          password={methods.hasPassword
            ? { value: password, onChange: setPassword, submitLabel: `Sign in and connect ${PROVIDER_NAME[proving.provider]}`, onSubmit: () => { void submitPassword(); } }
            : noWayToProve
              ? { value: password, onChange: setPassword, mode: "create", submitLabel: `Create password and connect ${PROVIDER_NAME[proving.provider]}`, onSubmit: () => { void createPasswordThenConnect(); } }
              : null}
          busy={busy}
          error={error}
          testId="sign-in-connect-proof"
        />
      )}

      {!proving && <ProviderSignInNotice unfinished={providerSignIn.unfinished} signedIn />}
      {error && !proving && <p className="text-xs text-destructive font-medium" role="alert">{error}</p>}
      {success && (
        <div className="flex items-center gap-3 bg-green-500/20 border border-green-500/40 rounded-sm p-3">
          <CheckCircle className="w-4 h-4 text-green-500 shrink-0" />
          <p className="text-sm text-foreground">{success}</p>
        </div>
      )}
    </div>
  );
}
