/**
 * @purpose The one Sign in again dialog (Issue #1717, reused for connecting by Issue #2050): opens over the page when an action needs the owner confirmed, offers the account's own ways to prove it (Continue with Google or Apple in a popup, its password), and leaves what happens after the sign-in to the card that opened it. Also the popup's address and its blocked-popup fallback.
 * @subsystem accounts-auth
 */
import { useState, type ReactNode } from "react";
import { Eye, EyeOff, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { BusyLabel } from "@/components/ui/BusyLabel";
import { pageNavigation } from "@/lib/navigation";
import { ProviderButtonLabel, ProviderSignInNotice, type ProviderSignIn } from "@/hooks/use-provider-sign-in";

const BASE_URL = import.meta.env.BASE_URL ?? "/";

export type ReSignInProvider = "google" | "apple";
const PROVIDER_LABEL: Record<ReSignInProvider, string> = { google: "Google", apple: "Apple" };

/**
 * A fresh Google or Apple sign-in that comes back to `returnTo` (a same-origin
 * path). In a popup the sign-in's last page moves this page there and closes
 * itself (`finishJourney`, `routes/auth.ts`); a blocked popup falls back to the
 * whole page making the trip.
 */
export function reSignInWithProvider(provider: ReSignInProvider, returnTo: string): void {
  const reSignInUrl = (popup: boolean) => `${BASE_URL}api/login/${provider}?returnTo=${encodeURIComponent(returnTo)}${popup ? "&popup=1" : ""}`;
  const popup = window.open(reSignInUrl(true), "overhype-reauth", "popup,width=480,height=640");
  if (!popup) pageNavigation.go(reSignInUrl(false));
}

export interface SignInAgainDialogProps {
  open: boolean;
  /** Closing is refused while `busy`. */
  onClose: () => void;
  description: ReactNode;
  providers: readonly ReSignInProvider[];
  onProvider: (provider: ReSignInProvider) => void;
  /** The opener's one hold on provider sign-ins, which `onProvider` starts through (Issue #2116). */
  providerSignIn: Pick<ProviderSignIn, "opening" | "unfinished">;
  /** Present when the password proves it; absent hides the field. The opener holds the typed value. */
  password?: {
    value: string;
    onChange: (value: string) => void;
    submitLabel: string;
    onSubmit: () => void;
    /** "create": an account with no way to sign in again makes its first password here (Issue #2050, Q1: 2). */
    mode?: "confirm" | "create";
  } | null;
  busy: boolean;
  error?: string;
  /** Prefix of every test id: `<prefix>`, `<prefix>-google`, `<prefix>-password`, `<prefix>-submit`. */
  testId: string;
  /** Test id of the password field and of its button, where a card kept older ones. */
  passwordTestId?: string;
  submitTestId?: string;
}

export function SignInAgainDialog({ open, onClose, description, providers, onProvider, providerSignIn, password, busy, error, testId, passwordTestId, submitTestId }: SignInAgainDialogProps) {
  const [show, setShow] = useState(false);
  const close = () => { if (!busy) onClose(); };
  const value = password?.value ?? "";
  const fieldId = `${testId}-password-field`;

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) close(); }}>
      <DialogContent className="max-w-sm" data-testid={testId}>
        <DialogTitle className="font-display uppercase tracking-tight flex items-center gap-2">
          <ShieldCheck className="w-5 h-5 text-primary" /> Sign in again
        </DialogTitle>
        <DialogDescription className="text-sm">{description}</DialogDescription>
        <div className="space-y-3">
          {providers.map((p) => (
            <Button key={p} variant="outline" className="w-full" onClick={() => onProvider(p)} disabled={providerSignIn.opening !== null} data-testid={`${testId}-${p}`}>
              <ProviderButtonLabel provider={p} opening={providerSignIn.opening}>Continue with {PROVIDER_LABEL[p]}</ProviderButtonLabel>
            </Button>
          ))}
          {providers.length > 0 && <ProviderSignInNotice unfinished={providerSignIn.unfinished} signedIn />}
          {password && (
            <form
              className="space-y-2"
              onSubmit={(e) => { e.preventDefault(); if (value !== "" && !busy) password.onSubmit(); }}
            >
              <label htmlFor={fieldId} className="block text-xs font-bold text-muted-foreground uppercase tracking-wide">
                {password.mode === "create" ? "Create a password" : providers.length > 0 ? "Or your password" : "Your password"}
              </label>
              <div className="relative">
                <input
                  id={fieldId}
                  type={show ? "text" : "password"}
                  autoComplete={password.mode === "create" ? "new-password" : "current-password"}
                  minLength={password.mode === "create" ? 8 : undefined}
                  value={value}
                  onChange={(e) => password.onChange(e.target.value)}
                  className="w-full bg-secondary border border-border rounded-sm px-3 py-2 pr-10 text-foreground focus:border-primary transition-colors"
                  data-testid={passwordTestId ?? `${testId}-password`}
                />
                <button
                  type="button"
                  onClick={() => setShow((v) => !v)}
                  aria-label={show ? "Hide password" : "Show password"}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  {show ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              {password.mode === "create" && <p className="text-xs text-muted-foreground">At least 8 characters. You can sign in with it from now on.</p>}
              <Button type="submit" className="w-full" disabled={value === "" || busy} data-testid={submitTestId ?? `${testId}-submit`}>
                {busy ? <BusyLabel>Signing in…</BusyLabel> : password.submitLabel}
              </Button>
            </form>
          )}
          {error && <p className="text-sm text-destructive font-medium" role="alert">{error}</p>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
