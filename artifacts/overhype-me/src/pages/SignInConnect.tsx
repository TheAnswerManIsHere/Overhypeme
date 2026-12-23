/**
 * @purpose The "Already have an account?" step (Issue #846, plan PLAN_LINKED_SIGN_IN.md): a Google or Apple sign-in that matched no account stops here instead of creating one. The person signs in to their account in this browser and confirms the connection (with their password when the account has one), or, only once the server confirms this browser holds a followed invite (#1816), creates a new account; without one the invite-only panel stands in for that choice. Reads the pending sign-in only through its HTTP-only cookie.
 * @subsystem accounts-auth
 */
import { useCallback, useEffect, useState } from "react";
import { Link } from "wouter";
import { Layout } from "@/components/layout/Layout";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { ProviderIcon, PROVIDER_NAME, type SignInProvider } from "@/components/auth/ProviderIcon";
import { ProviderButtonLabel, ProviderSignInNotice, useProviderSignIn } from "@/hooks/use-provider-sign-in";
import { AlertTriangle, Link2, LogIn, UserPlus } from "lucide-react";
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { pricingInsteadOf } from "@/lib/pricingRoute";
import { forgotPasswordHref, keepSignIn, noteTabSignIn, tabSignIn } from "@/lib/purchaseMemory";
import { InviteRequired, useInviteCheck } from "@/components/account/InviteGate";
import { failureCopy, failureOf, TRY_AGAIN } from "@/lib/failure-copy";

const BASE_URL = import.meta.env.BASE_URL ?? "/";

interface PendingIdentity {
  provider: SignInProvider;
  email: string | null;
  expiresAt: string;
  signedIn: { email: string | null; needsPassword: boolean } | null;
}

type Load = { state: "loading" } | { state: "expired" } | { state: "ready"; pending: PendingIdentity };

/**
 * The eligible-actor gate's codes for an account that cannot act yet. A refused
 * connect reloads the step, and the shell's set-up redirect (lib/setup-redirect.ts)
 * sends the account to its screen, which comes back here (Issue #846, plan:
 * "sends the member to the matching account-state screen").
 */
const ACCOUNT_STATE_CODES = new Set([
  "EMAIL_VERIFICATION_REQUIRED",
  "ONBOARDING_REQUIRED",
  "TERMS_ACCEPTANCE_REQUIRED",
  "UNDER_AGE",
  "DELETION_PENDING",
  "ACCOUNT_SUSPENDED",
]);

/** Reloads the step, so the shell routes an account that cannot act yet to its screen. */
function reloadStep(): void {
  window.location.assign(`${BASE_URL}sign-in/connect`);
}

const STEP_ERRORS: Record<string, string> = {
  not_recognised: "That sign-in doesn't match an Overhype.me account either. Try another way in.",
  unverified_provider_email: "That sign-in didn't confirm its email address. Use your password, or reset it from \"Forgot password\".",
  account_suspended: "That account is suspended.",
};

function stepErrorFromUrl(): string | null {
  const code = new URLSearchParams(window.location.search).get("error");
  return code ? (STEP_ERRORS[code] ?? "That sign-in didn't work. Please try again.") : null;
}

async function postJson(path: string, body: unknown = {}): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
  const res = await fetch(`${BASE_URL}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { ok: res.ok, status: res.status, data };
}

export default function SignInConnect() {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [error, setError] = useState<string | null>(() => stepErrorFromUrl());
  const [choosingSignIn, setChoosingSignIn] = useState(() => new URLSearchParams(window.location.search).has("error"));
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  // Creating a new account is offered only once the server confirms this browser
  // holds a working invite (#1816); signing in and connecting never waits on it.
  const invite = useInviteCheck(true);

  const refresh = useCallback(async () => {
    const res = await fetch(`${BASE_URL}api/auth/pending-identity`, { credentials: "include" });
    if (!res.ok) { setLoad({ state: "expired" }); return; }
    setLoad({ state: "ready", pending: (await res.json()) as PendingIdentity });
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  // Resetting the password from here keeps a purchase this sign-in is part of.
  const [forgotPassword] = useState(() => forgotPasswordHref("", keepSignIn(tabSignIn())));
  const providerSignIn = useProviderSignIn();
  const startProvider = (provider: SignInProvider, connect: boolean) => {
    // A full-page journey: the step's own sign-in comes back here (connect=1).
    const params = new URLSearchParams({ returnTo: tabSignIn() ?? "/" });
    if (connect) params.set("connect", "1");
    providerSignIn.start(provider, () => { window.location.href = `${BASE_URL}api/login/${provider}?${params}`; });
  };

  async function signInWithPassword(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { ok, status, data } = await postJson("api/auth/local-login", { email: email.trim(), password });
      if (!ok) { setError(failureCopy(failureOf(status, data), TRY_AGAIN)); return; }
      setPassword("");
      // A full load: an account that still needs set-up is sent to its screen,
      // which returns here; otherwise the step shows its confirmation.
      reloadStep();
    } catch (err) {
      setError(failureCopy(err, TRY_AGAIN));
    } finally {
      setBusy(false);
    }
  }

  async function createAccount() {
    setBusy(true);
    setError(null);
    try {
      const { ok, status, data } = await postJson("api/auth/pending-identity/create");
      if (ok && typeof data.redirect === "string") { window.location.href = data.redirect; return; }
      if (data.code === "PENDING_EXPIRED") { setLoad({ state: "expired" }); return; }
      setError(failureCopy(failureOf(status, data), TRY_AGAIN));
    } catch (err) {
      setError(failureCopy(err, TRY_AGAIN));
    } finally {
      setBusy(false);
    }
  }

  async function connect(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body = load.state === "ready" && load.pending.signedIn?.needsPassword ? { password: confirmPassword } : {};
      const { ok, status, data } = await postJson("api/auth/pending-identity/connect", body);
      // Back to where the sign-in began: the server returns the pending sign-in's safe destination.
      if (ok) { window.location.href = typeof data.returnTo === "string" ? data.returnTo : BASE_URL; return; }
      if (data.code === "PENDING_EXPIRED") { setLoad({ state: "expired" }); return; }
      if (typeof data.code === "string" && ACCOUNT_STATE_CODES.has(data.code)) { reloadStep(); return; }
      setError(failureCopy(failureOf(status, data), TRY_AGAIN));
    } catch (err) {
      setError(failureCopy(err, TRY_AGAIN));
    } finally {
      setBusy(false);
    }
  }

  /** "Not now": drops this browser's pending sign-in, creating and connecting nothing. From a purchase it leads back to Pricing. */
  async function notNow() {
    await postJson("api/auth/pending-identity/cancel").catch(() => undefined);
    const checkout = tabSignIn();
    noteTabSignIn(null);
    window.location.href = checkout ? pricingInsteadOf(checkout) : BASE_URL;
  }

  async function signOut() {
    await postJson("api/auth/logout").catch(() => undefined);
    await refresh();
  }

  return (
    <Layout>
      <div className="min-h-[80vh] flex items-center justify-center px-4 py-10">
        <div className="w-full max-w-md bg-card border-2 border-border rounded-sm p-8" data-testid="sign-in-connect">
          {load.state === "loading" && <p className="text-muted-foreground text-center"><BusyLabel>Loading…</BusyLabel></p>}

          {load.state === "expired" && (
            <div className="text-center space-y-5" data-testid="sign-in-connect-expired">
              <h1 className="font-display text-3xl uppercase tracking-wide text-foreground">That sign-in expired</h1>
              <p className="text-muted-foreground">It's been more than 10 minutes, or it was finished in another browser. Start again:</p>
              <div className="flex flex-col gap-3">
                {(["google", "apple"] as const).map((p) => (
                  <Button key={p} variant="outline" className="w-full gap-2" disabled={providerSignIn.opening !== null} onClick={() => startProvider(p, false)}>
                    <ProviderButtonLabel provider={p} opening={providerSignIn.opening}>
                      <ProviderIcon provider={p} /> CONTINUE WITH {PROVIDER_NAME[p].toUpperCase()}
                    </ProviderButtonLabel>
                  </Button>
                ))}
                <ProviderSignInNotice unfinished={providerSignIn.unfinished} />
              </div>
              <Link href="/login" className="text-sm text-muted-foreground underline hover:text-primary">Back to sign in</Link>
            </div>
          )}

          {load.state === "ready" && (() => {
            const { pending } = load;
            const name = PROVIDER_NAME[pending.provider];
            const who = pending.email ? <strong className="text-foreground break-all">{pending.email}</strong> : `your ${name} account`;

            if (pending.signedIn) {
              return (
                <form onSubmit={connect} className="space-y-5" data-testid="sign-in-connect-confirm">
                  <h1 className="font-display text-3xl uppercase tracking-wide text-foreground flex items-center gap-3">
                    <Link2 className="w-7 h-7 text-primary" /> Connect {name}?
                  </h1>
                  <p className="text-muted-foreground">
                    Connect {name} ({who}) to your Overhype.me account
                    {pending.signedIn.email ? <> (<strong className="text-foreground break-all">{pending.signedIn.email}</strong>)</> : null}?
                    {" "}Then either one signs you in.
                  </p>
                  {pending.signedIn.needsPassword && (
                    <div className="space-y-2">
                      <label htmlFor="connect-password" className="text-sm font-bold text-foreground">Your Overhype.me password</label>
                      <PasswordInput id="connect-password" autoComplete="current-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} required />
                      <p className="text-xs text-muted-foreground">To connect a sign-in method, confirm it's you.</p>
                    </div>
                  )}
                  {error && <ErrorLine message={error} />}
                  <PausedWhenReadOnly>
                    <Button type="submit" variant="primary" className="w-full" isLoading={busy} data-testid="sign-in-connect-confirm-button">CONNECT {name.toUpperCase()}</Button>
                  </PausedWhenReadOnly>
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    {pending.signedIn.needsPassword ? (
                      <Link href={forgotPassword} className="underline hover:text-primary">Forgot password?</Link>
                    ) : <span />}
                    <button type="button" className="underline hover:text-primary" onClick={() => void notNow()} data-testid="sign-in-connect-not-now">Not now</button>
                  </div>
                  <p className="text-xs text-muted-foreground text-center">
                    Not your account? <button type="button" className="underline hover:text-primary" onClick={() => void signOut()}>Sign out</button>
                  </p>
                </form>
              );
            }

            return (
              <div className="space-y-6">
                <div className="space-y-3">
                  <h1 className="font-display text-3xl uppercase tracking-wide text-foreground">Already have an account?</h1>
                  <p className="text-muted-foreground flex flex-wrap items-center gap-2">
                    <ProviderIcon provider={pending.provider} className="w-4 h-4" />
                    <span>You signed in with {name} as {who}. No Overhype.me account uses it yet.</span>
                  </p>
                  {!choosingSignIn ? (
                    <p className="text-muted-foreground" data-testid="sign-in-connect-explainer">
                      Already have an Overhype.me account? Choose <strong className="text-foreground">Sign in and connect it</strong> to add
                      this {name} account to it, so either one signs you in.
                      {invite.status === "held" && <>{" "}New to Overhype.me? Choose{" "}
                      <strong className="text-foreground">Create a new account</strong> to start a new account with this {name} account.</>}
                    </p>
                  ) : (
                    <p className="text-muted-foreground" data-testid="sign-in-connect-choose-explainer">
                      Sign in to your Overhype.me account the way you usually do: with your email and password, with another {name} account,
                      or with {PROVIDER_NAME[pending.provider === "google" ? "apple" : "google"]}. Once you're signed in, we'll connect
                      this {name} account to that same account.
                    </p>
                  )}
                </div>

                {error && <ErrorLine message={error} />}

                {!choosingSignIn ? (
                  <div className="flex flex-col gap-3">
                    <Button variant="primary" className="w-full gap-2" onClick={() => { setChoosingSignIn(true); setError(null); }} data-testid="sign-in-connect-existing">
                      <LogIn className="w-5 h-5" /> SIGN IN AND CONNECT IT
                    </Button>
                    {invite.status === "held" ? (
                      <PausedWhenReadOnly>
                        <Button variant="outline" className="w-full gap-2" onClick={() => void createAccount()} isLoading={busy} data-testid="sign-in-connect-create">
                          <UserPlus className="w-5 h-5" /> CREATE A NEW ACCOUNT
                        </Button>
                      </PausedWhenReadOnly>
                    ) : (
                      <InviteRequired status={invite.status} retry={invite.retry} />
                    )}
                  </div>
                ) : (
                  <div className="space-y-5" data-testid="sign-in-connect-choose">
                    <form onSubmit={signInWithPassword} className="space-y-3">
                      <Input type="email" autoComplete="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} required aria-label="Email" />
                      <PasswordInput autoComplete="current-password" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} required aria-label="Password" />
                      <Button type="submit" variant="primary" className="w-full" isLoading={busy}>SIGN IN</Button>
                      <p className="text-xs text-right">
                        <Link href={forgotPassword} className="text-muted-foreground underline hover:text-primary">Forgot password?</Link>
                      </p>
                    </form>
                    <div className="flex flex-col gap-3">
                      {(["google", "apple"] as const).map((p) => (
                        <Button key={p} variant="outline" className="w-full gap-2" disabled={providerSignIn.opening !== null} onClick={() => startProvider(p, true)}>
                          <ProviderButtonLabel provider={p} opening={providerSignIn.opening}>
                            <ProviderIcon provider={p} />
                            {p === pending.provider ? `SIGN IN WITH ANOTHER ${PROVIDER_NAME[p].toUpperCase()} ACCOUNT` : `SIGN IN WITH ${PROVIDER_NAME[p].toUpperCase()}`}
                          </ProviderButtonLabel>
                        </Button>
                      ))}
                      <ProviderSignInNotice unfinished={providerSignIn.unfinished} />
                    </div>
                    <button type="button" className="text-sm text-muted-foreground underline hover:text-primary" onClick={() => { setChoosingSignIn(false); setError(null); }}>
                      Back
                    </button>
                  </div>
                )}
              </div>
            );
          })()}
        </div>
      </div>
    </Layout>
  );
}

function ErrorLine({ message }: { message: string }) {
  return (
    <div className="flex items-start gap-3 bg-destructive/10 border border-destructive/40 rounded-sm p-3" role="alert">
      <AlertTriangle className="w-4 h-4 text-destructive shrink-0 mt-0.5" />
      <p className="text-sm text-foreground">{message}</p>
    </div>
  );
}
