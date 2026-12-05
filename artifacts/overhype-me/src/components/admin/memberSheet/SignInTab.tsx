/**
 * @purpose The member sheet's Sign-in tab (plan docs/plans/PLAN_ADMIN_USERS_SUPPORT.md, increments 1 and 3, "Sign-in tools"): whether they have a password and when they last signed in with it; their Google and Apple connections; whether their email is verified, with Mark as verified and a verification email (to a pending new address when there is one); a password-reset email; their live sign-ins with when, how and until when, never a credential, and Sign out everywhere; and the sign-in throttle for their address, with Clear. Each email is the member flow's own, queued to the account's address; the console never sees its link.
 * @subsystem accounts-auth
 */
import { useCallback, useState, type ReactNode } from "react";
import { KeyRound, LogOut, MailCheck, Send, ShieldOff } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Field, Fields, PagedList, runSave, SaveStatus, Section, TabRead, useTabRead, type SaveState, type TabProps } from "./sheetParts";
import { loadSignIn, memberAction, when, type MemberToolResult, type AdminMember, type MemberSession, type SignInIdentity } from "./memberSheetView";

const METHOD_WORDS: Record<string, string> = { password: "Password", google: "Google", apple: "Apple" };
const PROVIDER_WORDS: Record<string, string> = { google: "Google", apple: "Apple" };

/** One tool button with its own status line: it runs, then says what the server said. */
function Tool({ label, icon, testId, run, confirm, disabled, variant = "outline" }: {
  label: string;
  icon: ReactNode;
  testId: string;
  run: () => Promise<string>;
  confirm?: string;
  disabled?: boolean;
  variant?: "outline" | "danger";
}) {
  const [state, setState] = useState<SaveState>({ kind: "idle" });
  return (
    <div className="flex items-center gap-3 flex-wrap">
      <Button
        size="sm"
        variant="outline"
        className={variant === "danger" ? "text-destructive border-destructive/30 hover:bg-destructive/10" : undefined}
        onClick={() => { if (!confirm || window.confirm(confirm)) void runSave(setState, run, "That didn't work. Nothing was changed."); }}
        disabled={disabled || state.kind === "saving"}
        isLoading={state.kind === "saving"}
        data-testid={testId}
      >
        {icon} {label}
      </Button>
      <SaveStatus state={state} testId={`${testId}-status`} />
    </div>
  );
}

export function SignInTab({ member, onMember }: TabProps) {
  const read = useCallback((signal: AbortSignal) => loadSignIn(member.id, signal), [member.id]);
  const signIn = useTabRead(read, "Couldn't load sign-in.");

  /** Run a tool, take the member it answers with, and read the tab again. */
  const tool = (path: string) => async () => {
    const { message, user } = await memberAction<MemberToolResult>(member.id, path);
    onMember(user);
    signIn.reload();
    return message;
  };

  const verify = async () => {
    const body = await memberAction<{ user?: AdminMember }>(member.id, "verify-email");
    if (body.user) onMember(body.user);
    signIn.reload();
    return "Marked as verified.";
  };

  return (
    <div className="space-y-3">
      <Section title="How they sign in" testId="member-signin-methods">
        <Fields>
          <Field label="Password">{member.hasPassword ? "Set" : "None (signs in with Google or Apple, or hasn't set one)"}</Field>
          <Field label="Last password sign-in">
            <span data-testid="member-last-password-sign-in">{member.lastPasswordSignInAt ? when(member.lastPasswordSignInAt) : "Not recorded"}</span>
          </Field>
        </Fields>
        <TabRead state={signIn} loading="Loading their sign-in methods">
          {(s) => (
            <>
            {s.legacyProviders.map((p) => (
              <p key={p} className="text-xs" data-testid={`member-legacy-provider-${p}`}>
                <span className="font-semibold">{PROVIDER_WORDS[p] ?? p}</span>: connected from before connections were dated, so when it was connected and last used are not recorded.
              </p>
            ))}
            <PagedList<SignInIdentity>
              memberId={member.id}
              list="identities"
              first={s.identities}
              empty={s.legacyProviders.length > 0 ? "No dated connection." : "No Google or Apple sign-in connected."}
              testId="member-signin-identities"
              render={(i) => (
                <li key={i.id} className={`px-2 py-1.5 flex flex-wrap gap-x-3 ${i.disconnectedAt ? "text-muted-foreground" : ""}`}>
                  <span className="font-semibold">{PROVIDER_WORDS[i.provider] ?? i.provider}</span>
                  {i.email && <span className="font-mono">{i.email}</span>}
                  <span>connected {when(i.connectedAt)}</span>
                  {i.disconnectedAt ? <span>disconnected {when(i.disconnectedAt)}</span> : <span>last used {i.lastSignInAt ? when(i.lastSignInAt) : "not recorded"}</span>}
                </li>
              )}
            />
            </>
          )}
        </TabRead>
      </Section>

      <Section title="Email address" testId="member-signin-email">
        <Fields>
          <Field label="Email verified">{member.emailVerifiedAt ? when(member.emailVerifiedAt) : "Not yet"}</Field>
          {member.pendingEmail && <Field label="Change asked for">{member.pendingEmail}</Field>}
          <Field label="Verification link">
            <TabRead state={signIn} loading="Loading">
              {(s) => (s.outstanding.verification
                ? `Sent ${when(s.outstanding.verification.sentAt)}${s.outstanding.verification.toPending ? " to the new address" : ""}; not used yet`
                : "None outstanding")}
            </TabRead>
          </Field>
        </Fields>
        {!member.emailVerifiedAt && (
          <Tool label="Mark as verified" icon={<MailCheck className="w-4 h-4" />} testId="member-verify-email" run={verify} />
        )}
        {(member.pendingEmail || !member.emailVerifiedAt) && (
          <Tool
            label={member.pendingEmail ? "Send the change confirmation again" : "Send a verification email"}
            icon={<Send className="w-4 h-4" />}
            testId="member-send-verification"
            disabled={!member.email && !member.pendingEmail}
            run={tool("send-verification")}
          />
        )}
      </Section>

      <Section title="Password reset" testId="member-signin-reset">
        <p className="text-xs text-muted-foreground">
          Sends the reset email they would get from Forgot password, to {member.email ?? "their address"}. Its link works for an hour; you never see it.
        </p>
        <TabRead state={signIn} loading="Loading">
          {(s) => <p className="text-xs text-muted-foreground">{s.outstanding.reset ? `A reset link sent ${when(s.outstanding.reset.sentAt)} is not used yet.` : "No reset link outstanding."}</p>}
        </TabRead>
        <Tool
          label="Send a password-reset email"
          icon={<KeyRound className="w-4 h-4" />}
          testId="member-send-reset"
          disabled={!member.email || !!member.suspendedAt}
          run={tool("send-password-reset")}
        />
        {member.suspendedAt && <p className="text-xs text-muted-foreground">Not while they are suspended: recovery is closed then.</p>}
      </Section>

      <Section title="Signed in now" testId="member-signin-sessions">
        <TabRead state={signIn} loading="Loading where they are signed in">
          {(s) => (
            <PagedList<MemberSession>
              memberId={member.id}
              list="sessions"
              first={s.sessions}
              empty="Not signed in anywhere."
              testId="member-sessions"
              render={(x, i) => (
                <li key={i} className="px-2 py-1.5 flex flex-wrap gap-x-3">
                  <span className="font-semibold">{x.method ? METHOD_WORDS[x.method] ?? x.method : "Method not recorded"}</span>
                  <span>signed in {x.signedInAt ? when(x.signedInAt) : "(time not recorded)"}</span>
                  <span className="text-muted-foreground">ends {when(x.expiresAt)}</span>
                </li>
              )}
            />
          )}
        </TabRead>
        <Tool
          label="Sign out everywhere"
          icon={<LogOut className="w-4 h-4" />}
          testId="member-sign-out-everywhere"
          variant="danger"
          confirm="Sign them out on every device? They will need to sign in again."
          run={tool("sign-out-everywhere")}
        />
      </Section>

      <Section title="Sign-in throttle" testId="member-signin-throttle">
        <TabRead state={signIn} loading="Loading the sign-in throttle">
          {(s) => (
            <p className={`text-sm ${s.throttle?.throttled ? "text-amber-600 font-semibold" : "text-muted-foreground"}`} data-testid="member-throttle-state">
              {!s.throttle
                ? "No password sign-in attempts are being counted for their address."
                : s.throttle.throttled
                  ? `Throttled: ${s.throttle.attempts} attempts counted (the limit is ${s.throttle.limit}). Password sign-in is refused until ${when(s.throttle.resetsAt)}.`
                  : `${s.throttle.attempts} of ${s.throttle.limit} attempts counted, until ${when(s.throttle.resetsAt)}.`}
            </p>
          )}
        </TabRead>
        <Tool
          label="Clear the throttle"
          icon={<ShieldOff className="w-4 h-4" />}
          testId="member-clear-throttle"
          disabled={!member.email}
          run={tool("clear-sign-in-throttle")}
        />
        <p className="text-xs text-muted-foreground">Clears only the count for their address; limits on a network address stay.</p>
      </Section>
    </div>
  );
}
