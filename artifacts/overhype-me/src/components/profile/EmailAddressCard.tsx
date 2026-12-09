/**
 * @purpose The Account group's email card (plan PLAN_PROFILE_REDESIGN.md): the address on the account and whether it is verified, the pending-change and unverified notices with Resend, and the change-email field with its own Send link. A change needs the owner confirmed (Issue #1717; David, 2026-12-09): the card asks the server whether this session's sign-in still confirms one and sends at once when it does; otherwise a Sign in again dialog opens with the account's own sign-in methods (its password, Continue with Google or Apple in a popup), and the link is sent once the member has signed in again, only for the account that started it. The change still waits for the new address to be verified; the field keeps what was typed until a request for exactly that address is accepted.
 * @subsystem accounts-auth
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getGetMyProfileQueryKey, useUpdateMyProfile, type UserProfile } from "@workspace/api-client-react";
import { AlertTriangle, Eye, EyeOff, Mail, Send, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { pageNavigation } from "@/lib/navigation";
import { useUnsavedChanges } from "@/lib/unsavedChanges";
import { PausedWhenReadOnly } from "@/components/PausedWhenReadOnly";
import { isReadOnlyNow, noteReadOnlyRefusal } from "@/lib/readOnlyNotice";
import { resendVerification } from "@/lib/resendVerification";
import { useReportUnsaved } from "@/lib/unsavedChanges";
import { ProfileCard, SaveStatusLine, scrollToCard, saveFailureMessage, useSaveStatus } from "@/components/profile/ProfileGroup";
import { BusyLabel } from "@/components/ui/BusyLabel";

const BASE_URL = import.meta.env.BASE_URL ?? "/";

type Provider = "google" | "apple";
const PROVIDER_LABEL: Record<Provider, string> = { google: "Google", apple: "Apple" };

/**
 * The address waiting across a Google or Apple sign-in, with the account that
 * typed it, kept in this tab only. The sign-in signs in whichever account the
 * chosen identity belongs to, so the account is what lets the return send the
 * change only for the account that started it (PR #1758, round 1).
 */
const PENDING_KEY = "overhype.emailChange.pending";
/** The marker the sign-in comes back with, so the card finishes the change. */
const RETURN_PARAM = "emailChange";
const EMAIL_CARD_ANCHOR = "email-address";

/**
 * A confirmation that runs out this soon is treated as already gone, so the
 * request never races the server's 10-minute window.
 */
const CONFIRM_MARGIN_MS = 30_000;

interface ConfirmState {
  confirmedUntil: string | null;
  hasPassword: boolean;
  providers: string[];
}

/** Whether this session's sign-in still confirms a change, read from the server (`GET /users/me/email-change`). */
async function readConfirmState(): Promise<ConfirmState | null> {
  try {
    const res = await fetch(`${BASE_URL}api/users/me/email-change`, { credentials: "include" });
    if (!res.ok) return null;
    return (await res.json()) as ConfirmState;
  } catch {
    return null;
  }
}

function stillConfirmed(state: ConfirmState | null): boolean {
  if (!state?.confirmedUntil) return false;
  return new Date(state.confirmedUntil).getTime() - Date.now() > CONFIRM_MARGIN_MS;
}

function providersOf(list: readonly string[] | undefined): Provider[] {
  return (list ?? []).filter((p): p is Provider => p === "google" || p === "apple");
}

interface PendingChange {
  accountId: string;
  email: string;
}

/** Storage can be unavailable (private mode, blocked site data): the card then asks for the address again. */
function rememberPending(pending: PendingChange): void {
  try { window.sessionStorage.setItem(PENDING_KEY, JSON.stringify(pending)); } catch { /* typed again after the sign-in */ }
}

/**
 * The waiting change, removed as it is read. Anything that does not name both
 * an account and an address — the earlier address-only shape included — reads
 * as `"unbound"`, which never sends.
 */
function takePending(): PendingChange | "unbound" | null {
  let raw: string | null;
  try {
    raw = window.sessionStorage.getItem(PENDING_KEY);
    window.sessionStorage.removeItem(PENDING_KEY);
  } catch {
    return null;
  }
  if (raw === null) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PendingChange> | null;
    if (parsed && typeof parsed.accountId === "string" && parsed.accountId !== "" && typeof parsed.email === "string" && parsed.email !== "") {
      return { accountId: parsed.accountId, email: parsed.email };
    }
  } catch { /* not a record */ }
  return "unbound";
}

const OTHER_ACCOUNT_NOTE =
  "You came back signed in to a different account, so no email was changed. Sign in to the account you were changing, then try again.";

/**
 * A fresh provider sign-in comes back to this page, marked so the card
 * finishes the change. In a popup the sign-in's last page moves this page
 * there and closes itself (`finishJourney`, `routes/auth.ts`); without one the
 * whole page makes the trip.
 */
function providerReauthUrl(provider: Provider, popup: boolean): string {
  const returnTo = encodeURIComponent(`${window.location.pathname}?${RETURN_PARAM}=confirm`);
  return `${BASE_URL}api/login/${provider}?returnTo=${returnTo}${popup ? "&popup=1" : ""}`;
}

/** Q10: 1 — an account with no way to sign in again is told how to add one, with no dialog. */
const NO_METHOD_NOTE = "Add a password or connect Google or Apple below to change your email.";

function backFromSignIn(): boolean {
  return typeof window !== "undefined" && new URLSearchParams(window.location.search).get(RETURN_PARAM) === "confirm";
}

/** The refusal's code and the providers it names, read off the failed request. */
function refusalOf(err: unknown): { code?: string; providers?: string[]; hasPassword?: boolean } {
  const data = (err as { data?: { code?: unknown; providers?: unknown; hasPassword?: unknown } } | null)?.data;
  return {
    code: typeof data?.code === "string" ? data.code : undefined,
    providers: Array.isArray(data?.providers) ? data.providers.filter((p): p is string => typeof p === "string") : undefined,
    hasPassword: typeof data?.hasPassword === "boolean" ? data.hasPassword : undefined,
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
  /** Shown when this session's sign-in no longer confirms a change: how to confirm it. */
  const [confirm, setConfirm] = useState<{ providers: Provider[]; hasPassword: boolean } | null>(null);
  const { allowLeave } = useUnsavedChanges();
  const [status, setStatus] = useSaveStatus(8000);
  const [resendStatus, setResendStatus] = useState("");
  /** Stays until the member types again: the return found a different account. */
  const [returnNote, setReturnNote] = useState("");
  const saving = status.kind === "saving";
  const dirty = draft.trim() !== "";
  /** The Sign in again dialog: open while a change waits on a confirmation the account can give. */
  const dialogOpen = confirm !== null && (confirm.providers.length > 0 || confirm.hasPassword);
  useReportUnsaved("your new email address", dirty);

  async function resend() {
    setResendStatus("");
    setResendStatus((await resendVerification()).message);
  }

  /** Sends the change, with the password when one was typed in the confirm panel. */
  async function send(sent: string, withPassword: string | null) {
    const email = sent.trim();
    setStatus({ kind: "saving" });
    try {
      const result = await updateProfile.mutateAsync({ data: withPassword ? { email, password: withPassword } : { email } });
      await queryClient.invalidateQueries({ queryKey: getGetMyProfileQueryKey() });
      // Typing after Send was pressed is newer than this request, and stays.
      setDraft((d) => (d === sent ? "" : d));
      setPassword("");
      setConfirm(null);
      setStatus({
        kind: "saved",
        message: result.emailVerificationPending
          ? `We've sent a link to ${email}. Your email changes once you open it.`
          : "Saved.",
      });
    } catch (err: unknown) {
      const refusal = refusalOf(err);
      if (refusal.code === "REAUTH_REQUIRED") {
        // The server is the judge: whatever the card read, it asks again here.
        setConfirm({ providers: providersOf(refusal.providers ?? profile.linkedProviders), hasPassword: refusal.hasPassword ?? profile.hasPassword === true });
        setStatus({ kind: "idle" });
        return;
      }
      if (refusal.code === "REAUTH_FAILED") setPassword("");
      setStatus({ kind: "failed", message: saveFailureMessage(err) });
    }
  }

  async function save() {
    if (!dirty || saving) return;
    // Changing the email is paused while the site is read-only; the field keeps it.
    if (isReadOnlyNow()) { noteReadOnlyRefusal(); return; }
    setStatus({ kind: "saving" });
    const state = await readConfirmState();
    if (state && !stillConfirmed(state)) {
      // Not confirmed any more: ask how, and send nothing yet.
      setConfirm({ providers: providersOf(state.providers), hasPassword: state.hasPassword });
      setStatus({ kind: "idle" });
      return;
    }
    // Confirmed, or the read failed (the server still decides).
    await send(draft, null);
  }

  function confirmWithProvider(provider: Provider) {
    rememberPending({ accountId: profile.id, email: draft.trim() });
    allowLeave();
    // A popup keeps this page in place; a blocked one falls back to the trip.
    const popup = window.open(providerReauthUrl(provider, true), "overhype-reauth", "popup,width=480,height=640");
    if (!popup) pageNavigation.go(providerReauthUrl(provider, false));
  }

  function confirmWithPassword() {
    if (password === "" || saving) return;
    void send(draft, password);
  }

  // Back from the Google or Apple sign-in: clean the address, then finish the
  // change that was waiting, once.
  const finishedReturn = useRef(false);
  useEffect(() => {
    if (finishedReturn.current || !backFromSignIn()) return;
    finishedReturn.current = true;
    const params = new URLSearchParams(window.location.search);
    params.delete(RETURN_PARAM);
    const rest = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${rest ? `?${rest}` : ""}${window.location.hash}`);
    // The page came back at its top; show the card the change is finishing in.
    // Not cancelled on cleanup: this runs once (the ref), and a dev re-run
    // would otherwise cancel the only scroll.
    scrollToCard(EMAIL_CARD_ANCHOR);
    const pending = takePending();
    if (pending === null) return;
    if (pending === "unbound" || pending.accountId !== profile.id) {
      // Not the account that started the change: send nothing, keep nothing.
      setReturnNote(OTHER_ACCOUNT_NOTE);
      return;
    }
    setDraft(pending.email);
    void send(pending.email, null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on the return from the sign-in
  }, []);

  return (
    <ProfileCard title="Email address" icon={<Mail className="w-5 h-5 text-primary" />} testId="profile-email-address" anchorId={EMAIL_CARD_ANCHOR}>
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
              onChange={(e) => { setDraft(e.target.value); setConfirm(null); setReturnNote(""); }}
              onKeyDown={(e) => { if (e.key === "Enter") void save(); }}
              placeholder="New email address"
              className="w-full max-w-md bg-secondary border border-border rounded-sm px-3 py-2 text-foreground focus:border-primary transition-colors"
            />
          </PausedWhenReadOnly>
          <PausedWhenReadOnly>
            <Button onClick={() => { void save(); }} disabled={!dirty || saving || confirm !== null} variant="outline" className="gap-2 shrink-0" data-testid="profile-email-save">
              {saving ? <BusyLabel>Sending…</BusyLabel> : <><Send className="w-4 h-4" /> Send link</>}
            </Button>
          </PausedWhenReadOnly>
        </div>
        {confirm && confirm.providers.length === 0 && !confirm.hasPassword && (
          <p className="text-sm text-foreground flex items-start gap-2 mt-2" role="status" data-testid="profile-email-no-method">
            <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
            <span>{NO_METHOD_NOTE}</span>
          </p>
        )}
        <Dialog
          open={dialogOpen}
          onOpenChange={(open) => { if (!open && !saving) { setConfirm(null); setPassword(""); } }}
        >
          <DialogContent className="max-w-sm" data-testid="profile-email-confirm">
            <DialogTitle className="font-display uppercase tracking-tight flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-primary" /> Sign in again
            </DialogTitle>
            <DialogDescription className="text-sm">
              To change your email to <strong className="break-all text-foreground">{draft.trim()}</strong>, confirm it's you.
            </DialogDescription>
            <div className="space-y-3">
              {confirm?.providers.map((p) => (
                <Button key={p} variant="outline" className="w-full" onClick={() => confirmWithProvider(p)} data-testid={`profile-email-confirm-${p}`}>
                  Continue with {PROVIDER_LABEL[p]}
                </Button>
              ))}
              {confirm?.hasPassword && (
                <form
                  className="space-y-2"
                  onSubmit={(e) => { e.preventDefault(); confirmWithPassword(); }}
                >
                  <label htmlFor="profile-email-password" className="block text-xs font-bold text-muted-foreground uppercase tracking-wide">
                    {confirm.providers.length > 0 ? "Or your password" : "Your password"}
                  </label>
                  <div className="relative">
                    <input
                      id="profile-email-password"
                      type={showPassword ? "text" : "password"}
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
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
                  <Button type="submit" className="w-full" disabled={password === "" || saving} data-testid="profile-email-confirm-password">
                    {saving ? <BusyLabel>Signing in…</BusyLabel> : "Sign in and send the link"}
                  </Button>
                </form>
              )}
              {status.kind === "failed" && <p className="text-sm text-destructive font-medium" role="alert">{status.message}</p>}
            </div>
          </DialogContent>
        </Dialog>
        <p className="text-xs text-muted-foreground mt-1">We'll send a link to the new address and tell your current address. Your email changes once you open the link.</p>
        {returnNote && (
          <p className="text-sm text-foreground flex items-start gap-2 mt-2" role="status" data-testid="profile-email-other-account">
            <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
            <span>{returnNote}</span>
          </p>
        )}
        {!dialogOpen && <div className="mt-2"><SaveStatusLine status={status} testId="profile-email-status" /></div>}
      </div>
    </ProfileCard>
  );
}
