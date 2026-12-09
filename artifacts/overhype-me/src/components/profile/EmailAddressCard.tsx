/**
 * @purpose The Account group's email card (plan PLAN_PROFILE_REDESIGN.md): the address on the account and whether it is verified, the pending-change and unverified notices with Resend, and the change-email field with its own Send link. A change needs the owner confirmed (Issue #1717): the card asks the server whether this session's sign-in still confirms one, sends at once when it does, and otherwise asks, right in the card, for a fresh Google or Apple sign-in (the account's own), its password, or a code emailed to its current address — never sending the member off to sign out — finishing the change on its own after the sign-in brings the member back, and only for the account that started it (a different account coming back sends nothing and says so). The change still waits for the new address to be verified; the field keeps what was typed until a request for exactly that address is accepted.
 * @subsystem accounts-auth
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getGetMyProfileQueryKey, useUpdateMyProfile, type UserProfile } from "@workspace/api-client-react";
import { AlertTriangle, Eye, EyeOff, Mail, Send, ShieldCheck } from "lucide-react";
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

/**
 * The address waiting across a Google or Apple sign-in, with the account that
 * typed it, kept in this tab only. The sign-in signs in whichever account the
 * chosen identity belongs to, so the account is what lets the return send the
 * change only for the account that started it (PR #1758, round 1).
 */
const PENDING_KEY = "overhype.emailChange.pending";
/** The marker the sign-in comes back with, so the card finishes the change. */
const RETURN_PARAM = "emailChange";

/**
 * A confirmation that runs out this soon is treated as already gone, so the
 * request never races the server's 10-minute window.
 */
const CONFIRM_MARGIN_MS = 30_000;

interface ConfirmState {
  confirmedUntil: string | null;
  hasPassword: boolean;
  providers: string[];
  /** The account's address, masked, when a code can be emailed to it. */
  codeTo?: string | null;
}

async function postJson(path: string, body: unknown): Promise<{ ok: boolean; data: { error?: string; sentTo?: string } }> {
  try {
    const res = await fetch(`${BASE_URL}api/${path}`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body ?? {}),
    });
    return { ok: res.ok, data: (await res.json().catch(() => ({}))) as { error?: string; sentTo?: string } };
  } catch {
    return { ok: false, data: { error: "Network error. Try again." } };
  }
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

/** A fresh provider sign-in comes back to this page, marked so the card finishes the change. */
function providerReauthUrl(provider: Provider): string {
  return `${BASE_URL}api/login/${provider}?returnTo=${encodeURIComponent(`${window.location.pathname}?${RETURN_PARAM}=confirm`)}`;
}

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
  const [confirm, setConfirm] = useState<{ providers: Provider[]; hasPassword: boolean; codeTo: string | null } | null>(null);
  /** The emailed code: where it went once sent, what was typed, and the panel's own message. */
  const [codeSentTo, setCodeSentTo] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [codeError, setCodeError] = useState("");
  const [codeBusy, setCodeBusy] = useState(false);
  const { allowLeave } = useUnsavedChanges();
  const [status, setStatus] = useSaveStatus(8000);
  const [resendStatus, setResendStatus] = useState("");
  /** Stays until the member types again: the return found a different account. */
  const [returnNote, setReturnNote] = useState("");
  const saving = status.kind === "saving";
  const dirty = draft.trim() !== "";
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
      closeConfirm();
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
        const state = await readConfirmState();
        openConfirm({
          providers: providersOf(state?.providers ?? refusal.providers ?? profile.linkedProviders),
          hasPassword: state?.hasPassword ?? refusal.hasPassword ?? profile.hasPassword === true,
          codeTo: state?.codeTo ?? null,
        });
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
      openConfirm({ providers: providersOf(state.providers), hasPassword: state.hasPassword, codeTo: state.codeTo ?? null });
      setStatus({ kind: "idle" });
      return;
    }
    // Confirmed, or the read failed (the server still decides).
    await send(draft, null);
  }

  function openConfirm(next: { providers: Provider[]; hasPassword: boolean; codeTo: string | null }) {
    setConfirm(next);
    setCodeSentTo(null);
    setCode("");
    setCodeError("");
  }

  function closeConfirm() {
    setConfirm(null);
    setCodeSentTo(null);
    setCode("");
    setCodeError("");
  }

  async function sendCode() {
    if (codeBusy) return;
    setCodeBusy(true);
    setCodeError("");
    const { ok, data } = await postJson("users/me/email-change/code", {});
    setCodeBusy(false);
    if (ok && data.sentTo) { setCodeSentTo(data.sentTo); setCode(""); return; }
    setCodeError(data.error ?? "We couldn't send the code. Try again.");
  }

  async function confirmWithCode() {
    if (code.trim() === "" || codeBusy || saving) return;
    setCodeBusy(true);
    setCodeError("");
    const { ok, data } = await postJson("users/me/email-change/code/verify", { code: code.trim() });
    setCodeBusy(false);
    if (!ok) { setCodeError(data.error ?? "That code isn't right."); return; }
    await send(draft, null);
  }

  function confirmWithProvider(provider: Provider) {
    rememberPending({ accountId: profile.id, email: draft.trim() });
    allowLeave();
    pageNavigation.go(providerReauthUrl(provider));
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
              onChange={(e) => { setDraft(e.target.value); closeConfirm(); setReturnNote(""); }}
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
        {confirm && (
          <div className="space-y-3 border border-border rounded-sm p-4 mt-3 max-w-md" data-testid="profile-email-confirm">
            <p className="text-sm text-foreground flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 text-primary shrink-0 mt-0.5" />
              <span>
                <span className="font-bold">Confirm it's you to change your email.</span>{" "}
                {confirm.providers.length > 0
                  ? "Sign in again and we'll send the link as soon as you're back."
                  : confirm.hasPassword
                    ? "Enter your password to send the link."
                    : confirm.codeTo
                      ? "We'll email you a code to enter here."
                      : "We can't confirm it's you from here. Contact support to change your email."}
              </span>
            </p>
            {confirm.providers.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {confirm.providers.map((p) => (
                  <Button key={p} variant="outline" size="sm" onClick={() => confirmWithProvider(p)} data-testid={`profile-email-confirm-${p}`}>
                    Continue with {PROVIDER_LABEL[p]}
                  </Button>
                ))}
              </div>
            )}
            {confirm.codeTo && (
              <div data-testid="profile-email-code">
                {codeSentTo === null ? (
                  <Button variant="outline" size="sm" onClick={() => { void sendCode(); }} disabled={codeBusy} data-testid="profile-email-code-send">
                    {codeBusy ? <BusyLabel>Sending…</BusyLabel> : (confirm.providers.length > 0 || confirm.hasPassword ? `Or email a code to ${confirm.codeTo}` : `Email a code to ${confirm.codeTo}`)}
                  </Button>
                ) : (
                  <div>
                    <label htmlFor="profile-email-code-input" className="block text-xs font-bold text-muted-foreground uppercase tracking-wide mb-1">
                      Code sent to {codeSentTo}
                    </label>
                    <div className="flex flex-col sm:flex-row gap-2 sm:items-start">
                      <input
                        id="profile-email-code-input"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        maxLength={6}
                        value={code}
                        onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                        onKeyDown={(e) => { if (e.key === "Enter") void confirmWithCode(); }}
                        className="w-full bg-secondary border border-border rounded-sm px-3 py-2 text-foreground tracking-widest focus:border-primary transition-colors"
                        data-testid="profile-email-code-input"
                      />
                      <Button variant="outline" size="sm" onClick={() => { void confirmWithCode(); }} disabled={code.length !== 6 || codeBusy || saving} className="shrink-0" data-testid="profile-email-code-confirm">
                        Confirm and send
                      </Button>
                    </div>
                    <button type="button" onClick={() => { void sendCode(); }} className="text-xs text-muted-foreground underline mt-1" disabled={codeBusy}>
                      Send a new code
                    </button>
                  </div>
                )}
                {codeError && <p className="text-sm text-destructive font-medium mt-1" role="alert">{codeError}</p>}
              </div>
            )}
            {confirm.hasPassword && (
              <div>
                <label htmlFor="profile-email-password" className="block text-xs font-bold text-muted-foreground uppercase tracking-wide mb-1">
                  {confirm.providers.length > 0 ? "Or your password" : "Your password"}
                </label>
                <div className="flex flex-col sm:flex-row gap-2 sm:items-start">
                  <div className="relative w-full">
                    <input
                      id="profile-email-password"
                      type={showPassword ? "text" : "password"}
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      onKeyDown={(e) => { if (e.key === "Enter") confirmWithPassword(); }}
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
                  <Button variant="outline" size="sm" onClick={confirmWithPassword} disabled={password === "" || saving} className="shrink-0" data-testid="profile-email-confirm-password">
                    Confirm and send
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}
        <p className="text-xs text-muted-foreground mt-1">We'll send a link to the new address and tell your current address. Your email changes once you open the link.</p>
        {returnNote && (
          <p className="text-sm text-foreground flex items-start gap-2 mt-2" role="status" data-testid="profile-email-other-account">
            <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
            <span>{returnNote}</span>
          </p>
        )}
        <div className="mt-2"><SaveStatusLine status={status} testId="profile-email-status" /></div>
      </div>
    </ProfileCard>
  );
}
