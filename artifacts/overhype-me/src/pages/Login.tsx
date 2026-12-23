/**
 * @purpose Sign-in page, one page with two sides (Issue #1541): `/login` opens on Sign in and `/signup` on Create account, with a Sign in | Create account switch always at the top of the card; email/password login or registration (no pronoun question of its own: a choice the browser already holds is sent, and onboarding asks — identity-flow Phase 2), with no creation controls (form or Google/Apple) on the Create account side until the server confirms a followed invite, the invite-only panel standing in for them (#1816), Google and Apple sign-in, a new account sent straight to the "Check your email" screen, and the reset-success and OAuth error notices; a local sign-in returns to the safe from path.
 * @subsystem accounts-auth
 */
import { useVoiceLine } from "@/lib/voiceLines";
import { NAME_CUT_HINT, NameFieldHint, useNameField } from "@/hooks/use-name-field";
import { useState, useEffect } from "react";
import { Link, useLocation } from "wouter";
import { useAuth } from "@workspace/replit-auth-web";
import { LegalNotice } from "@/components/legal/LegalLinks";
import { Layout } from "@/components/layout/Layout";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { LogIn, UserPlus, ArrowLeft, Eye, EyeOff } from "lucide-react";
import { isMobileDevice } from "@/lib/utils";
import { getSafeReturnTo, SIGN_IN_PATH, SIGN_UP_PATH } from "@/lib/safe-return-to";
import { usePersonName } from "@/hooks/use-person-name";
import { track } from "@/lib/analytics";
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";
import { isReadOnlyNow } from "@/lib/readOnlyNotice";
import { lastSignInMethod, type LastSignInMethod } from "@/lib/lastSignIn";
import { ProviderIcon, type SignInProvider } from "@/components/auth/ProviderIcon";
import { ProviderButtonLabel, ProviderSignInNotice, useProviderSignIn } from "@/hooks/use-provider-sign-in";
import { rovingKeys, rovingTabIndex } from "@/lib/rovingFocus";
import { INVITE_REQUIRED_CODE } from "@/lib/inviteOnly";
import { InviteRequired, useInviteRegistration } from "@/components/account/InviteGate";
import { PERSONAL_NAME_MAX_GRAPHEMES, countGraphemes, truncateGraphemes } from "@workspace/api-zod";
import { signupReasonFor } from "@/lib/makeSignup";
import { failureCopy, failureOf, TRY_AGAIN } from "@/lib/failure-copy";
import { checkoutDestination, pricingInsteadOf } from "@/lib/pricingRoute";
import { noteSignInLeadsTo } from "@/lib/writing";
import { forgotPasswordHref, keepSignIn, noteTabSignIn, tabSignIn } from "@/lib/purchaseMemory";

/** Marks the method this device last signed in with (Issue #846; device-only, David 2026-11-01). */
function LastUsedBadge({ method, last, onPrimary = false }: { method: LastSignInMethod; last: LastSignInMethod | null; onPrimary?: boolean }) {
  if (method !== last) return null;
  const tone = onPrimary ? "text-primary-foreground border-primary-foreground/60" : "text-primary border-primary/50";
  return (
    <span className={`ml-2 text-[10px] font-bold uppercase tracking-wider border rounded-sm px-1.5 py-0.5 ${tone}`} data-testid={`last-used-${method}`}>
      Last used
    </span>
  );
}

/**
 * What a suspended account is offered where it is told it is suspended (#1099;
 * Phase 16 plan, design E): the contact page, the same link the suspended
 * screen carries. Suspension ends every session, so the sign-in page is where
 * a suspended member actually hears it.
 */
const SuspendedSupportLink = () => <AccountSupportLink lead="Think this is a mistake?" label="Contact support" testId="login-suspended-support" />;

/** The support link a refusal on this page carries (a suspension, or joining without an invite). */
function AccountSupportLink({ lead, label, testId }: { lead?: string; label: string; testId: string }) {
  return (
    <p className="mt-1 font-normal">
      {lead && `${lead} `}<Link href="/support?category=account" className="underline hover:text-primary" data-testid={testId}>{label}</Link>.
    </p>
  );
}

function getResetSuccess(): boolean {
  const params = new URLSearchParams(window.location.search);
  return params.get("reset") === "success";
}

function getAuthError(): string | null {
  const err = new URLSearchParams(window.location.search).get("error");
  if (err === "session_expired") {
    return "Your sign-in session expired before it could complete. Please try again.";
  }
  if (err === "auth_failed") {
    return "Sign in failed. Please try again, or use email and password instead.";
  }
  if (err === "account_suspended") {
    return "This account is suspended.";
  }
  if (err === "read_only_signup") {
    return "New accounts are paused for a short while. If you already have an account, sign in with it; otherwise please try again shortly.";
  }
  if (err === "account_deactivated") {
    return "This account is closed, so it can't sign in. If you think that's a mistake, contact support.";
  }
  if (err === "provider_unavailable") {
    return "That sign-in method isn't available right now. Sign in with your email and password, or try again later.";
  }
  if (err === "signed_out") {
    return "You're signed out. Sign in, then connect it from your account.";
  }
  if (err === "unverified_provider_email") {
    return "That sign-in didn't confirm your email address, and an account already uses it. Sign in with your password, or reset it from \"Forgot password\".";
  }
  return null;
}

// Sanitized at the source: `from` is attacker-controllable (it comes straight
// off our own query string), and every consumer below either navigates to it or
// hands it to the server as `returnTo`. A value that isn't a same-origin path
// is treated exactly as if no `from` was supplied.
function getFromParam(): string | null {
  const params = new URLSearchParams(window.location.search);
  // A Google or Apple sign-in that failed comes back with its error alone; one that was part of a
  // purchase is still on its way to that checkout, which this tab remembers.
  return getSafeReturnTo(params.get("from")) ?? (params.has("error") ? tabSignIn() : null);
}

function getBackDestination(): { path: string; label: string } {
  const from = getFromParam();
  if (!from) return { path: "/", label: "BACK TO FACTS" };
  // Checkout would only ask for a sign-in again: backing out of a purchase leads to Pricing.
  const checkout = checkoutDestination(from);
  if (checkout) return { path: pricingInsteadOf(checkout), label: "GO BACK" };
  if (from.startsWith("/facts/")) return { path: from, label: "BACK TO FACT" };
  if (from === "/profile") return { path: "/profile", label: "BACK TO PROFILE" };
  return { path: from, label: "GO BACK" };
}

/**
 * The Sign in | Create account switch (Issue #1541, Q7: 1). Both sides are
 * always in view; each is an address, so selecting one replaces the address
 * and the side follows the route.
 */
function SideSwitch({ mode, onSelect }: { mode: "login" | "register"; onSelect: (side: "login" | "register") => void }) {
  const tab = (side: "login" | "register", label: string, testId: string) => {
    const selected = mode === side;
    return (
      <button
        type="button"
        role="tab"
        aria-selected={selected}
        tabIndex={rovingTabIndex(selected)}
        data-testid={testId}
        onClick={() => { if (!selected) onSelect(side); }}
        className={`flex-1 rounded-lg px-3 py-2 font-display text-sm font-bold uppercase tracking-wider transition-colors ${
          selected ? "bg-primary text-primary-foreground shadow" : "text-muted-foreground hover:text-foreground"
        }`}
      >
        {label}
      </button>
    );
  };
  return (
    <div role="tablist" onKeyDown={rovingKeys} aria-label="Sign in or create an account" className="mb-6 flex gap-1 rounded-xl border border-border bg-secondary/40 p-1">
      {tab("login", "Sign in", "auth-side-signin")}
      {tab("register", "Create account", "auth-side-signup")}
    </div>
  );
}

export default function Login() {
  const [location, setLocation] = useLocation();
  const { refreshUser } = useAuth();
  const backDest = getBackDestination();
  // Something written signed out follows its writer only through a sign-in that leads back to it.
  useEffect(() => { noteSignInLeadsTo(getFromParam()); }, []);
  // The side follows the address (Issue #1541): one mounted page across both
  // routes, so a switch keeps what was typed and the header's Sign in, Back
  // and Forward all move the side through the same route.
  const mode: "login" | "register" = location === SIGN_UP_PATH ? "register" : "login";
  // Read once: this device's last successful sign-in method (Issue #846).
  const [lastUsed] = useState(() => lastSignInMethod());
  // Email fills in from the invite unless the person typed one; only what the
  // person typed is held, so leaving the side (which drops the invite's answer)
  // drops an invite-supplied address with it.
  const [typedEmail, setEmail] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  // Sign-up asks no pronoun question of its own (identity-flow Phase 2,
  // following #801's single onboarding question): a choice this browser
  // already holds is sent along, and onboarding confirms it or asks.
  const identity = usePersonName();
  const suppliedPronouns = identity.pronounsSupplied ? identity.pronouns : "";
  const [showPassword, setShowPassword] = useState(false);

  // Creation controls wait for the server to say this browser holds a working
  // invite (#1816); the same read brings who the invite was sent to (#1600).
  const invite = useInviteRegistration(mode === "register");
  const invitee = invite.status === "held" ? invite.invitee : null;
  const email = typedEmail ?? invitee?.email ?? "";

  // First and Last come from a named invite, else from the name this browser
  // was personalized with (first word, then the rest), until the person types in them.
  const named = invitee?.firstName && invitee.lastName ? invitee : null;
  const savedParts = identity.name.trim().split(/\s+/).filter(Boolean);
  const [ownFirstName, setOwnFirstName] = useState<string | null>(null);
  const [ownLastName, setOwnLastName] = useState<string | null>(null);
  const firstName = ownFirstName ?? named?.firstName ?? savedParts[0] ?? "";
  const lastName = ownLastName ?? named?.lastName ?? savedParts.slice(1).join(" ");

  // Display Name is "First Last" and follows those two fields until the person
  // edits it; from then on it is theirs, cleared included. A name past the
  // limit is cut there, saying so; First and Last are never shortened.
  const [ownDisplayName, setOwnDisplayName] = useState<string | null>(null);
  const derivedDisplayName = `${firstName.trim()} ${lastName.trim()}`.trim();
  const derivedCut = countGraphemes(derivedDisplayName) > PERSONAL_NAME_MAX_GRAPHEMES;
  const displayName = ownDisplayName ?? truncateGraphemes(derivedDisplayName, PERSONAL_NAME_MAX_GRAPHEMES).trimEnd();

  // Any change of side — the switch, the header's Sign in, Back or Forward —
  // clears the last side's error.
  useEffect(() => {
    setError("");
    setErrorCode(null);
  }, [mode]);

  const [error, setError] = useState("");
  // The refusal's code, kept so a suspended account's refusal can carry the support link.
  const [errorCode, setErrorCode] = useState<string | null>(null);
  // Every name field follows the shared name rule (identity-flow Phase 2).
  const displayNameField = useNameField(displayName, setOwnDisplayName);
  const displayNameHint = ownDisplayName === null && derivedCut ? NAME_CUT_HINT : displayNameField.hint;
  const firstNameField = useNameField(firstName, setOwnFirstName);
  const lastNameField = useNameField(lastName, setOwnLastName);
  const [loading, setLoading] = useState(false);
  // Q41: Sign in and Create account each rotate four lines; one pick per visit to the page.
  const signInLine = useVoiceLine("signIn");
  const createAccountLine = useVoiceLine("createAccount");
  // A make button's reason always shows; above the invite-only panel the rotating line, which promises an
  // account the visitor cannot create, does not (Phase 17, increment 2).
  const rotatingLine = mode === "login" ? signInLine : invite.status === "held" ? createAccountLine : null;
  const subtitle = signupReasonFor(getFromParam(), mode === "login" ? "login" : "signup") ?? rotatingLine;
  const resetSuccess = getResetSuccess();
  const authError = getAuthError();
  const authErrorSuspended = new URLSearchParams(window.location.search).get("error") === "account_suspended";

  const selectSide = (side: "login" | "register") => {
    setLocation(`${side === "register" ? SIGN_UP_PATH : SIGN_IN_PATH}${window.location.search}`, { replace: true });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    // Creating an account is paused while the site is read-only; signing in is not (#1109).
    if (mode !== "login" && isReadOnlyNow()) return;
    setError("");
    setErrorCode(null);
    setLoading(true);

    try {
      const endpoint =
        mode === "login" ? "/api/auth/local-login" : "/api/auth/register";
      const body: Record<string, string> = { email, password };
      if (mode === "register") {
        if (!firstName.trim()) {
          setError("First Name is required.");
          setLoading(false);
          return;
        }
        if (!lastName.trim()) {
          setError("Last Name is required.");
          setLoading(false);
          return;
        }
        body.displayName = displayName;
        if (suppliedPronouns) body.pronouns = suppliedPronouns;
        body.firstName = firstName.trim();
        body.lastName  = lastName.trim();
        // The page they came from (Issue #1203, Q6): stored with the account so
        // the confirmation link, opened anywhere, returns them here after set-up.
        const from = getFromParam();
        if (from) body.returnTo = from;
      }

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(body),
      });

      const data = await res.json();

      if (!res.ok) {
        setError(failureCopy(failureOf(res.status, data), TRY_AGAIN));
        setErrorCode(typeof data.code === "string" ? data.code : null);
        return;
      }

      if (mode === "register" && email) {
        track("sign_up", { method: "password" });
        // The new account is signed in and unverified, and "Check your email"
        // is that state's one screen: go straight there, carrying where the
        // person was headed. This page used to show a check-your-email panel
        // of its own first, which the shell then replaced with the real one.
        // The shell's copy of the account is re-read before the move, so the
        // screen sees it signed in; if that read fails, a full load reads it.
        const checkEmail = `/check-email?returnTo=${encodeURIComponent(getFromParam() ?? "/")}`;
        if (await refreshUser()) setLocation(checkEmail);
        else window.location.href = checkEmail;
        return;
      }

      // A browser holding a Google or Apple sign-in waiting to be connected
      // resumes that step: the password-reset detour ends here (Issue #846).
      const pending = await fetch("/api/auth/pending-identity", { credentials: "include" }).catch(() => null);
      if (pending?.ok) { noteTabSignIn(getFromParam()); window.location.href = "/sign-in/connect"; return; }
      window.location.href = getFromParam() ?? "/";
    } catch (err) {
      setError(failureCopy(err, TRY_AGAIN));
    } finally {
      setLoading(false);
    }
  };

  const providerSignIn = useProviderSignIn();
  const handleProviderLogin = (provider: SignInProvider) => {
    // Before the window opens, which starts with a copy of what this tab remembers.
    noteTabSignIn(getFromParam());
    const url = `/api/login/${provider}?returnTo=${encodeURIComponent(getFromParam() ?? "/")}`;
    if (isMobileDevice()) {
      providerSignIn.start(provider, () => { window.location.href = url; });
    } else {
      providerSignIn.start(provider, () => {
        window.open(
          `${url}&popup=1`,
          "_blank",
          "width=600,height=700,menubar=no,toolbar=no",
        );
      }, true);
    }
  };

  return (
    <Layout>
    <div className="min-h-[80vh] flex items-center justify-center px-4">
      <div className="w-full max-w-md">
        <div className="bg-card border border-primary/25 rounded-2xl p-8 shadow-[0_0_40px_rgba(249,115,22,0.12),inset_0_1px_0_rgba(255,255,255,0.06)]">
          <SideSwitch mode={mode} onSelect={selectSide} />

          {authError && (
            <div className="mb-6 bg-destructive/10 text-red-400 border border-destructive/20 rounded-sm px-4 py-3 text-sm font-medium">
              {authError}
              {authErrorSuspended && <SuspendedSupportLink />}
            </div>
          )}

          {resetSuccess && (
            <div className="mb-6 bg-green-500/10 text-green-700 dark:text-green-400 border border-green-500/20 rounded-sm px-4 py-3 text-sm font-medium">
              Your password has been reset successfully. Please sign in with your new password.
            </div>
          )}

          <div className="text-center mb-8">
            <h1 className="font-display text-3xl font-bold text-foreground tracking-wider">
              {mode === "login" ? "SIGN IN" : "CREATE ACCOUNT"}
            </h1>
            {subtitle && <p className="text-muted-foreground mt-2">{subtitle}</p>}
          </div>

          {mode === "register" && invite.status !== "held" ? (
            <InviteRequired status={invite.status} retry={invite.retry} signIn={{ label: "SIGN IN INSTEAD", onClick: () => selectSide("login") }} />
          ) : (<>
          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === "register" && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-sm font-display font-bold text-muted-foreground mb-1 uppercase tracking-wider">
                      First Name <span className="text-destructive">*</span>
                    </label>
                    <Input
                      type="text"
                      {...firstNameField.inputProps}
                      placeholder="First"
                      required
                      autoComplete="given-name"
                    />
                    <NameFieldHint hint={firstNameField.hint} />
                  </div>
                  <div>
                    <label className="block text-sm font-display font-bold text-muted-foreground mb-1 uppercase tracking-wider">
                      Last Name <span className="text-destructive">*</span>
                    </label>
                    <Input
                      type="text"
                      {...lastNameField.inputProps}
                      placeholder="Last"
                      required
                      autoComplete="family-name"
                    />
                    <NameFieldHint hint={lastNameField.hint} />
                  </div>
                </div>

                <div>
                  <label className="block text-sm font-display font-bold text-muted-foreground mb-1 uppercase tracking-wider">
                    Display Name <span className="text-destructive">*</span>
                  </label>
                  <Input
                    type="text"
                    {...displayNameField.inputProps}
                    placeholder="How facts will address you (e.g. David Franklin)"
                    required
                    autoComplete="name"
                  />
                  <NameFieldHint hint={displayNameHint} />
                  <p className="text-xs text-muted-foreground mt-1" data-testid="display-name-public">Shown publicly with your facts and comments, and used in your personalized facts.</p>
                </div>
              </>
            )}

            <div>
              <label className="block text-sm font-display font-bold text-muted-foreground mb-1 uppercase tracking-wider">
                Email <span className="text-destructive">*</span>
              </label>
              <Input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="your@email.com"
                required
                autoComplete="email"
              />
              {mode === "register" && (
                <p className="text-xs text-muted-foreground mt-1">You'll receive a verification link at this address.</p>
              )}
            </div>

            <div>
              <label className="block text-sm font-display font-bold text-muted-foreground mb-1 uppercase tracking-wider">
                Password{mode === "register" && <span className="text-destructive ml-1">*</span>}
              </label>
              <div className="relative">
                <Input
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={
                    mode === "register" ? "Min 8 characters" : "Enter your password"
                  }
                  required
                  minLength={mode === "register" ? 8 : 1}
                  autoComplete={mode === "register" ? "new-password" : "current-password"}
                  className="pr-10"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 flex h-6 w-6 items-center justify-center rounded-sm text-muted-foreground hover:text-foreground transition-colors"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              {mode === "login" && (
                <div className="text-right mt-1">
                  <button
                    type="button"
                    onClick={() => setLocation(forgotPasswordHref(email, keepSignIn(getFromParam())))}
                    className="text-xs text-muted-foreground hover:text-primary"
                  >
                    Forgot password?
                  </button>
                </div>
              )}
            </div>

            {error && (
              <div className="bg-destructive/10 text-red-400 border border-destructive/20 rounded-sm px-4 py-3 text-sm font-medium">
                {error}
                {errorCode === "ACCOUNT_SUSPENDED" && <SuspendedSupportLink />}
                {errorCode === INVITE_REQUIRED_CODE && <AccountSupportLink label="Ask us on the support page" testId="login-invite-support" />}
              </div>
            )}

            <PausedWhenReadOnly className="w-full" active={mode !== "login"}>
            <Button
              type="submit"
              variant="primary"
              size="lg"
              className="w-full gap-2"
              isLoading={loading}
            >
              {mode === "login" ? (
                <>
                  <LogIn className="w-5 h-5" /> SIGN IN
                  <LastUsedBadge method="password" last={lastUsed} onPrimary />
                </>
              ) : (
                <>
                  <UserPlus className="w-5 h-5" /> CREATE ACCOUNT
                </>
              )}
            </Button>
            </PausedWhenReadOnly>
            {mode === "register" && <LegalNotice />}
          </form>

          <div className="relative my-6">
            <div className="absolute inset-0 flex items-center">
              <div className="w-full border-t border-border" />
            </div>
            <div className="relative flex justify-center text-sm">
              <span className="bg-card px-4 text-muted-foreground font-display uppercase tracking-wider">
                or
              </span>
            </div>
          </div>

          <div className="flex flex-col gap-3">
            <Button
              variant="outline"
              size="md"
              className="w-full gap-2"
              disabled={providerSignIn.opening !== null}
              onClick={() => handleProviderLogin("google")}
            >
              <ProviderButtonLabel provider="google" opening={providerSignIn.opening}>
                <ProviderIcon provider="google" />
                CONTINUE WITH GOOGLE
                <LastUsedBadge method="google" last={lastUsed} />
              </ProviderButtonLabel>
            </Button>

            <Button
              variant="outline"
              size="md"
              className="w-full gap-2"
              disabled={providerSignIn.opening !== null}
              onClick={() => handleProviderLogin("apple")}
            >
              <ProviderButtonLabel provider="apple" opening={providerSignIn.opening}>
                <ProviderIcon provider="apple" />
                CONTINUE WITH APPLE
                <LastUsedBadge method="apple" last={lastUsed} />
              </ProviderButtonLabel>
            </Button>
            <ProviderSignInNotice unfinished={providerSignIn.unfinished} />
          </div>
          </>)}

          <Button
            variant="ghost"
            size="sm"
            className="w-full mt-4 gap-2"
            onClick={() => setLocation(backDest.path)}
          >
            <ArrowLeft className="w-4 h-4" /> {backDest.label}
          </Button>
        </div>
      </div>
    </div>
    </Layout>
  );
}
