/**
 * @purpose The member sheet: one member in a large tabbed modal (full screen on a phone), the Users page's support desk (plan docs/plans/PLAN_ADMIN_USERS_SUPPORT.md, increment 1). Six tabs carry what the page could do before, each in its logical home: Overview (who, and every problem flag linking to its tab), Billing, Credits, Account, Sign-in, and Content and safety. A switch saves the moment it moves and returns to the stored position if the server refuses; a typed form's Save is enabled only while it differs from what was last loaded or saved and is valid; leaving a tab or the sheet with a typed change unsaved asks first.
 * @subsystem accounts-auth
 *
 * Built to the FactSheet pattern (components/admin/factSheet/FactSheet.tsx):
 * the same overlay, header tabs and leave question. Escape, unlike the fact
 * sheet's window listener, goes through FocusedDialog's onEscape, because the
 * member sheet opens a window over itself (the delete dialog) and only the
 * window in front may answer the key.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { AlertTriangle, Ban, CheckCircle2, CreditCard, Infinity as InfinityIcon, Loader2, MailCheck, Save, Shield, Trash2, X } from "lucide-react";
import { joinWithAnd } from "@workspace/api-zod";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { FocusedDialog } from "@/components/FocusedDialog";
import { PronounEditor } from "@/components/ui/PronounEditor";
import { SpendInline } from "@/components/ui/SpendHistory";
import { SubscriptionInfo } from "@/components/SubscriptionInfo";
import { StripeLink } from "@/components/StripeLink";
import { UserCredits } from "@/components/admin/UserCredits";
import { NameFieldHint, useNameField } from "@/hooks/use-name-field";
import { suspensionResultMessage, type SuspensionNotice } from "@/lib/suspension-notice";
import { formatShortDate } from "@/lib/formatDate";
import { MemberDeleteDialog } from "./MemberDeleteDialog";
import { SomeoneElseAbuse } from "./SomeoneElseAbuse";
import {
  MEMBER_SHEET_TABS,
  loadMember,
  memberAction,
  memberFlags,
  memberName,
  patchMember,
  when,
  type AdminMember,
  type MemberFlag,
  type MemberSheetTab,
  type MembershipData,
} from "./memberSheetView";

type SaveState = { kind: "idle" } | { kind: "saving" } | { kind: "saved"; message?: string } | { kind: "error"; message: string };

/**
 * One save: Saving…, then Saved (or the message `fn` returns), or the
 * server's refusal in words. Answers whether it saved.
 */
async function runSave(set: (s: SaveState) => void, fn: () => Promise<string | void>, fallback: string): Promise<boolean> {
  set({ kind: "saving" });
  try {
    const message = await fn();
    set(message ? { kind: "saved", message } : { kind: "saved" });
    return true;
  } catch (err) {
    set({ kind: "error", message: err instanceof Error ? err.message : fallback });
    return false;
  }
}

/** Saving / saved / the server's refusal, beside a control or a form. */
function SaveStatus({ state, testId }: { state: SaveState; testId?: string }) {
  if (state.kind === "saving") return <span data-testid={testId} className="text-xs text-muted-foreground inline-flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin" /> Saving…</span>;
  if (state.kind === "saved") return <span data-testid={testId} className="text-xs text-green-600 dark:text-green-400 inline-flex items-center gap-1"><CheckCircle2 className="w-3 h-3" /> {state.message ?? "Saved"}</span>;
  if (state.kind === "error") return <span data-testid={testId} className="text-xs text-destructive inline-flex items-start gap-1" role="alert"><AlertTriangle className="w-3 h-3 mt-0.5 shrink-0" /> {state.message}</span>;
  return null;
}

/** A titled block of a tab. */
function Section({ title, children, testId, aside }: { title: string; children: ReactNode; testId?: string; aside?: ReactNode }) {
  return (
    <section className="rounded-sm border border-border bg-muted/20 p-3 space-y-3" data-testid={testId}>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

function Field({ label, children, mono = false }: { label: string; children: ReactNode; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">{label}</dt>
      <dd className={`text-sm text-foreground break-words ${mono ? "font-mono" : ""}`}>{children}</dd>
    </div>
  );
}

function Fields({ children }: { children: ReactNode }) {
  return <dl className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-3">{children}</dl>;
}

/**
 * A switch that saves the moment it moves (plan, "Saving"): it shows the new
 * position while saving, then Saved, or the server's refusal in words and the
 * stored position again.
 */
function InstantSwitch({
  id, label, note, checked, save, testId,
}: {
  id: string;
  label: ReactNode;
  note?: ReactNode;
  checked: boolean;
  save: (next: boolean) => Promise<void>;
  testId: string;
}) {
  const [shown, setShown] = useState<boolean | null>(null);
  const [state, setState] = useState<SaveState>({ kind: "idle" });
  const change = async (next: boolean) => {
    setShown(next);
    await runSave(setState, () => save(next), "Couldn't save. Nothing was changed.");
    setShown(null);
  };
  return (
    <div>
      <div className="flex items-center justify-between gap-4">
        <div>
          <p className="font-bold text-sm text-foreground" id={`${id}-label`}>{label}</p>
          {note && <p className="text-xs text-muted-foreground">{note}</p>}
        </div>
        <Switch
          checked={shown ?? checked}
          onCheckedChange={(v) => { void change(v); }}
          aria-labelledby={`${id}-label`}
          disabled={state.kind === "saving"}
          data-testid={testId}
        />
      </div>
      <div className="mt-1 min-h-4"><SaveStatus state={state} testId={`${testId}-status`} /></div>
    </div>
  );
}

/** What a tab needs from the sheet. */
interface TabProps {
  member: AdminMember;
  /** The member as the server now stores it, after a change. */
  onMember: (m: AdminMember) => void;
  /** A typed form in the tab has (or no longer has) an unsaved change; `name` says which, for the leave question. */
  onDirty: (name: string, dirty: boolean) => void;
}

// ── Overview ─────────────────────────────────────────────────────────────────

function OverviewTab({ member, flags, onJump }: { member: AdminMember; flags: MemberFlag[]; onJump: (tab: MemberSheetTab) => void }) {
  const [balance, setBalance] = useState<number | null | "error">(null);
  useEffect(() => {
    const ctrl = new AbortController();
    fetch(`/api/admin/users/${encodeURIComponent(member.id)}/credits`, { credentials: "include", signal: ctrl.signal })
      .then(async (r) => { if (!r.ok) throw new Error(); setBalance(((await r.json()) as { balance: number }).balance); })
      .catch(() => { if (!ctrl.signal.aborted) setBalance("error"); });
    return () => ctrl.abort();
  }, [member.id]);
  return (
    <div className="space-y-3">
      <SomeoneElseAbuse memberId={member.id} compact onOpen={() => onJump("content")} />
      <Section title="Needs attention" testId="member-flags">
        {flags.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing needs attention.</p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {flags.map((f) => (
              <li key={f.id}>
                <button
                  type="button"
                  onClick={() => onJump(f.tab)}
                  data-testid={`member-flag-${f.id}`}
                  className={`px-2 py-1 text-xs font-semibold rounded-sm border ${f.tone === "danger" ? "border-destructive/40 bg-destructive/10 text-destructive" : "border-amber-500/40 bg-amber-500/10 text-amber-600"} hover:underline`}
                >
                  {f.label} → {MEMBER_SHEET_TABS.find((t) => t.id === f.tab)?.label}
                </button>
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section title="Who">
        <div className="flex items-center gap-3">
          {member.profileImageUrl ? (
            <img src={member.profileImageUrl} alt="" className="w-12 h-12 rounded-full object-cover shrink-0" />
          ) : (
            <div className="w-12 h-12 rounded-full bg-muted flex items-center justify-center text-sm font-bold text-muted-foreground shrink-0">
              {(member.displayName?.[0] ?? member.email?.[0] ?? "?").toUpperCase()}
            </div>
          )}
          <Fields>
            <Field label="Name">{member.displayName ?? "—"}</Field>
            <Field label="Email">{member.email ?? "—"}</Field>
            <Field label="Handle" mono>{member.handle ? `@${member.handle}` : "—"}</Field>
          </Fields>
        </div>
        <Fields>
          <Field label="Joined">{when(member.createdAt)}</Field>
          <Field label="Tier">{member.membershipTier.replace(/^./, (c) => c.toUpperCase())}</Field>
          <Field label="Credits">
            <span data-testid="member-overview-credits">{balance === null ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-label="Loading the credit balance" /> : balance === "error" ? "Couldn't load" : balance}</span>
          </Field>
          <Field label="Member id" mono><span className="select-all text-xs">{member.id}</span></Field>
          {member.isAdmin && <Field label="Role"><span className="inline-flex items-center gap-1"><Shield className="w-3.5 h-3.5 text-primary" /> Administrator</span></Field>}
        </Fields>
      </Section>
    </div>
  );
}

// ── Billing ──────────────────────────────────────────────────────────────────

function BillingTab({ member, onMember, onDirty }: TabProps) {
  const [data, setData] = useState<MembershipData | null>(null);
  const [loadError, setLoadError] = useState("");
  const [lifetime, setLifetime] = useState<SaveState>({ kind: "idle" });
  const seq = useRef(0);
  const load = useCallback(() => {
    const mine = ++seq.current;
    setLoadError("");
    fetch(`/api/admin/users/${encodeURIComponent(member.id)}/membership`, { credentials: "include" })
      .then(async (r) => {
        if (!r.ok) throw new Error("Couldn't load billing.");
        const body = (await r.json()) as MembershipData;
        if (mine === seq.current) setData(body);
      })
      .catch((err: unknown) => { if (mine === seq.current) setLoadError(err instanceof Error ? err.message : "Couldn't load billing."); });
  }, [member.id]);
  useEffect(() => { setData(null); load(); }, [load]);

  async function lifetimeAction(kind: "grant" | "revoke") {
    const done = await runSave(setLifetime, async () => {
      const body = await memberAction<{ user?: AdminMember }>(member.id, `${kind}-lifetime`);
      if (body.user) onMember(body.user);
      return kind === "grant" ? "Legendary for Life granted." : "Legendary for Life revoked.";
    }, `${kind === "grant" ? "Grant" : "Revoke"} failed`);
    if (done) load();
  }

  // The monthly AI limit override: a typed form, saved by its own button.
  const stored = member.monthlyGenerationLimitOverrideUsd ?? "";
  const [limit, setLimit] = useState(stored);
  const [limitState, setLimitState] = useState<SaveState>({ kind: "idle" });
  useEffect(() => { setLimit(stored); }, [stored]);
  const limitNumber = limit.trim() === "" ? null : Number(limit);
  const limitValid = limitNumber === null || (Number.isFinite(limitNumber) && limitNumber >= 0);
  const limitDirty = (limit.trim() === "" ? "" : String(Number(limit))) !== (stored === "" ? "" : String(Number(stored)));
  useEffect(() => { onDirty("the monthly AI limit", limitDirty); return () => onDirty("the monthly AI limit", false); }, [limitDirty, onDirty]);
  async function saveLimit() {
    await runSave(setLimitState, async () => { onMember(await patchMember(member.id, { monthlyGenerationLimitOverrideUsd: limitNumber })); }, "Couldn't save.");
  }

  // Stripe sends seconds since the epoch; our own rows send ISO dates.
  const fmt = (d: string | number | null | undefined) => d == null ? null : formatShortDate(typeof d === "number" ? new Date(d * 1000).toISOString() : d);

  return (
    <div className="space-y-3">
      <Section title="Membership" testId="member-billing-membership" aside={<CreditCard className="w-3.5 h-3.5 text-primary" />}>
        {loadError ? (
          <p className="text-sm text-destructive flex items-center gap-2" role="alert">
            {loadError} <Button size="sm" variant="outline" onClick={load}>Retry</Button>
          </p>
        ) : !data ? (
          <p className="text-sm text-muted-foreground flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Loading billing…</p>
        ) : (
          <>
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2">
                <InfinityIcon className={`w-4 h-4 mt-0.5 ${data.isLifetime ? "text-amber-400" : "text-muted-foreground"}`} />
                <div className="text-xs">
                  <p className="font-semibold text-foreground">Legendary for Life</p>
                  {data.lifetimeEntitlement ? (
                    <>
                      <p className="text-muted-foreground">
                        {data.lifetimeEntitlement.status === "revoked" ? "Revoked grant" : data.lifetimeEntitlement.status === "refunded" ? "Refunded" : "Granted"}{" "}
                        {fmt(data.lifetimeEntitlement.createdAt)}
                        {data.lifetimeEntitlement.sourceType === "admin_grant" && ` (admin${data.lifetimeEntitlement.grantedByAdminLabel ? `: ${data.lifetimeEntitlement.grantedByAdminLabel}` : ""})`}
                      </p>
                      {data.lifetimeEntitlement.sourceType === "admin_grant" && data.lifetimeEntitlement.grantReason && (
                        <p className="text-muted-foreground italic">“{data.lifetimeEntitlement.grantReason}”</p>
                      )}
                      {data.lifetimeEntitlement.status === "revoked" && (
                        <p className="text-destructive">
                          Revoked{data.lifetimeEntitlement.revokedAt ? ` ${fmt(data.lifetimeEntitlement.revokedAt)}` : ""}
                          {data.lifetimeEntitlement.revokedByAdminLabel ? ` by ${data.lifetimeEntitlement.revokedByAdminLabel}` : ""}
                          {data.lifetimeEntitlement.revokedReason ? ` — ${data.lifetimeEntitlement.revokedReason}` : ""}
                        </p>
                      )}
                      {data.lifetimeEntitlement.sourceType !== "admin_grant" && data.lifetimeEntitlement.stripePaymentIntentId && (
                        <StripeLink entity="payment_intents" id={data.lifetimeEntitlement.stripePaymentIntentId} liveMode={data.liveMode} label={data.lifetimeEntitlement.stripePaymentIntentId} className="flex items-center gap-1 text-xs text-muted-foreground font-mono hover:text-primary hover:underline" />
                      )}
                    </>
                  ) : (
                    <p className="text-muted-foreground">Not granted</p>
                  )}
                </div>
              </div>
              {/* Revoke acts only on an active admin grant; a paid lifetime purchase gets neither button (un-selling it is a refund). */}
              {data.hasActiveAdminGrant ? (
                <Button size="sm" variant="outline" className="text-destructive border-destructive/40" onClick={() => void lifetimeAction("revoke")} isLoading={lifetime.kind === "saving"} data-testid="member-lifetime-revoke">Revoke</Button>
              ) : data.isLifetime ? null : (
                <Button size="sm" variant="outline" className="text-amber-500 border-amber-500/40" onClick={() => void lifetimeAction("grant")} isLoading={lifetime.kind === "saving"} data-testid="member-lifetime-grant">Grant</Button>
              )}
            </div>
            <SaveStatus state={lifetime} />
            <div className="border-t border-border pt-3 space-y-1.5">
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">Subscription</p>
              {data.appSubscription ? (
                <>
                  <SubscriptionInfo
                    key={member.id}
                    variant="compact"
                    liveMode={data.liveMode}
                    data={{
                      isLifetime: data.isLifetime,
                      cancelAtPeriodEnd: data.appSubscription.cancelAtPeriodEnd,
                      periodEnd: fmt(data.stripeSub?.current_period_end ?? null) ?? fmt(data.appSubscription.currentPeriodEnd),
                      status: data.appSubscription.status,
                      plan: data.appSubscription.plan,
                      history: data.history,
                    }}
                  />
                  <StripeLink entity="subscriptions" id={data.appSubscription.stripeSubscriptionId} liveMode={data.liveMode} label={data.appSubscription.stripeSubscriptionId} className="flex items-center gap-1.5 text-xs text-muted-foreground font-mono hover:text-primary hover:underline" />
                </>
              ) : (
                <>
                  <p className="text-xs text-muted-foreground italic">No active subscription</p>
                  {data.history.length > 0 && (
                    <SubscriptionInfo key={member.id} variant="compact" liveMode={data.liveMode} data={{ isLifetime: data.isLifetime, cancelAtPeriodEnd: false, periodEnd: null, status: null, plan: null, history: data.history }} />
                  )}
                </>
              )}
              {data.history.length === 0 && <p className="text-xs text-muted-foreground italic">No payment history</p>}
            </div>
          </>
        )}
      </Section>

      <Section title="Stripe">
        <Fields>
          <Field label="Customer">
            {member.stripeCustomerId ? (
              data ? <StripeLink entity="customers" id={member.stripeCustomerId} liveMode={data.liveMode} label={member.stripeCustomerId} className="text-sm font-mono text-primary hover:underline break-all" />
                : <span className="font-mono text-sm">{member.stripeCustomerId}</span>
            ) : "None yet"}
          </Field>
        </Fields>
        <InstantSwitch
          id="admin-user-may-test-purchase"
          label={<>May make test purchases{member.mayTestPurchaseIsDefault && <span className="ml-1 text-xs font-normal text-muted-foreground">(admin default)</span>}</>}
          note="Lets this account buy with Stripe's test card while payments are in test mode. Has no effect in live mode."
          checked={member.mayTestPurchase}
          save={async (next) => { onMember(await patchMember(member.id, { mayTestPurchase: next })); }}
          testId="admin-user-may-test-purchase"
        />
      </Section>

      <Section title="AI spend">
        <SpendInline userId={member.id} isAdmin />
        <div>
          <label htmlFor="member-limit" className="block text-xs font-bold uppercase tracking-wider text-muted-foreground mb-1">Monthly AI limit override (USD)</label>
          <div className="flex gap-2">
            <Input id="member-limit" type="number" min="0" step="0.01" value={limit} onChange={(e) => { setLimit(e.target.value); setLimitState({ kind: "idle" }); }} placeholder="Blank uses the global default" className="flex-1" data-testid="member-limit-input" />
            <Button onClick={() => void saveLimit()} disabled={!limitDirty || !limitValid || limitState.kind === "saving"} isLoading={limitState.kind === "saving"} data-testid="member-limit-save">
              <Save className="w-4 h-4" /> Save
            </Button>
          </div>
          <p className="text-xs text-muted-foreground mt-1">
            {!limitValid ? <span className="text-destructive">Enter an amount of zero or more, or leave it blank.</span>
              : stored ? <span className="text-yellow-500 font-medium">Override active: ${Number(stored).toFixed(2)} a month.</span>
              : "Blank inherits the global Legendary budget (admin config)."}
          </p>
          <SaveStatus state={limitState} />
        </div>
      </Section>
    </div>
  );
}

// ── Credits ──────────────────────────────────────────────────────────────────

function CreditsTab({ member, onDirty }: TabProps) {
  const onCreditsDirty = useCallback((dirty: boolean) => onDirty("the credit adjustment", dirty), [onDirty]);
  useEffect(() => () => onDirty("the credit adjustment", false), [onDirty]);
  return (
    <Section title="Credits">
      <UserCredits key={`${member.id}:${member.emailVerifiedAt ?? ""}`} userId={member.id} onDirtyChange={onCreditsDirty} />
    </Section>
  );
}

// ── Account ──────────────────────────────────────────────────────────────────

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * The name, email and pronouns form. The sheet keys it by the stored values,
 * so a newer stored member (a save, or another tab's change) starts it afresh;
 * its save status lives in the tab, so Saved outlives that fresh start. Undo
 * starts it afresh the same way (onUndo), so a nested editor's own state (the
 * custom pronoun fields) is discarded with the draft rather than kept.
 */
function AccountDetails({ member, onMember, onDirty, state, setState, onUndo }: TabProps & { state: SaveState; setState: (s: SaveState) => void; onUndo: () => void }) {
  const stored = { displayName: member.displayName ?? "", email: member.email ?? "", pronouns: member.pronouns ?? "" };
  const [draft, setDraft] = useState(stored);
  const nameField = useNameField(draft.displayName, (v) => { setDraft((d) => ({ ...d, displayName: v })); setState({ kind: "idle" }); });
  const dirty = draft.displayName.trim() !== stored.displayName || draft.email.trim() !== stored.email || draft.pronouns !== stored.pronouns;
  const emailValid = draft.email.trim() === "" || EMAIL_SHAPE.test(draft.email.trim());
  const valid = emailValid && !nameField.tooLong;
  useEffect(() => { onDirty("the account details", dirty); return () => onDirty("the account details", false); }, [dirty, onDirty]);

  async function save() {
    await runSave(setState, async () => {
      onMember(await patchMember(member.id, {
        displayName: draft.displayName.trim() || null,
        email: draft.email.trim() || null,
        // Never a default: an account with no pronouns keeps none until it chooses.
        ...(draft.pronouns ? { pronouns: draft.pronouns } : {}),
      }));
    }, "Save failed");
  }

  return (
    <Section title="Details" testId="member-account-details">
      <div>
        <label htmlFor="member-display-name" className="block text-xs font-bold uppercase tracking-wider text-muted-foreground mb-1">Display name</label>
        <Input id="member-display-name" {...nameField.inputProps} placeholder="Name inserted into personalized facts" />
        <NameFieldHint hint={nameField.hint} />
      </div>
      <div>
        <label htmlFor="member-email" className="block text-xs font-bold uppercase tracking-wider text-muted-foreground mb-1">Email</label>
        <Input id="member-email" type="email" value={draft.email} onChange={(e) => { setDraft((d) => ({ ...d, email: e.target.value })); setState({ kind: "idle" }); }} placeholder="user@example.com" aria-invalid={!emailValid} />
        {!emailValid && <p className="text-xs text-destructive mt-1">That isn't an email address.</p>}
      </div>
      <div>
        <p className="block text-xs font-bold uppercase tracking-wider text-muted-foreground mb-1">Pronouns</p>
        <PronounEditor value={draft.pronouns} onChange={(val) => { setDraft((d) => ({ ...d, pronouns: val || "" })); setState({ kind: "idle" }); }} />
      </div>
      <div className="flex items-center gap-3 flex-wrap">
        <Button onClick={() => void save()} disabled={!dirty || !valid || state.kind === "saving"} isLoading={state.kind === "saving"} data-testid="admin-user-save">
          <Save className="w-4 h-4" /> Save changes
        </Button>
        {dirty && (
          <Button variant="outline" onClick={() => { setState({ kind: "idle" }); onUndo(); }} disabled={state.kind === "saving"}>Undo changes</Button>
        )}
        <SaveStatus state={state} testId="admin-user-save-status" />
      </div>
    </Section>
  );
}

function AccountTab({ member, onMember, onDirty, viewerId }: TabProps & { viewerId: string | null }) {
  const [detailsState, setDetailsState] = useState<SaveState>({ kind: "idle" });
  const [undos, setUndos] = useState(0);

  // The date-of-birth correction: its own typed form.
  const [dob, setDob] = useState("");
  const [dobState, setDobState] = useState<SaveState>({ kind: "idle" });
  useEffect(() => { onDirty("the date of birth", dob !== ""); return () => onDirty("the date of birth", false); }, [dob, onDirty]);
  async function correctDob() {
    await runSave(setDobState, async () => {
      await memberAction(member.id, "correct-date-of-birth", { dateOfBirth: dob });
      onMember(await loadMember(member.id));
      setDob("");
      return member.onboardingCompletedAt ? "Date of birth corrected." : "Date of birth corrected. They can sign in and finish set-up now; it shows this date.";
    }, "Correction failed");
  }

  const [handleState, setHandleState] = useState<SaveState>({ kind: "idle" });
  async function reassignHandle() {
    if (!member.handle) return;
    if (!window.confirm(`Replace @${member.handle} with a system-assigned handle? The old one stops working and nobody can take it for 30 days.`)) return;
    await runSave(setHandleState, async () => {
      const body = await memberAction<{ to?: string }>(member.id, "handle/reassign");
      if (!body.to) throw new Error("Reassigning the handle failed");
      onMember({ ...member, handle: body.to });
      return `Handle replaced: now @${body.to}.`;
    }, "Reassigning the handle failed");
  }

  return (
    <div className="space-y-3">
      <AccountDetails key={`${undos}\u0000${member.displayName ?? ""}\u0000${member.email ?? ""}\u0000${member.pronouns ?? ""}`} member={member} onMember={onMember} onDirty={onDirty} state={detailsState} setState={setDetailsState} onUndo={() => setUndos((n) => n + 1)} />

      <Section title="Access">
        <InstantSwitch
          id="member-admin-access"
          label="Admin access"
          note={member.id === viewerId ? "This is you. You can't remove your own access." : "Can open this console and act on every member."}
          checked={member.isAdmin}
          save={async (next) => { onMember(await patchMember(member.id, { isAdmin: next })); }}
          testId="member-admin-access"
        />
      </Section>

      <Section title="Handle" testId="admin-user-handle">
        {member.handle ? (
          <div className="flex items-center justify-between gap-2 text-sm flex-wrap">
            <span>Handle: <a href={`/@${member.handle}`} target="_blank" rel="noreferrer" className="font-mono underline">@{member.handle}</a></span>
            <Button variant="outline" size="sm" onClick={() => void reassignHandle()} isLoading={handleState.kind === "saving"} data-testid="admin-user-handle-reassign">Reassign handle</Button>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No handle yet (set-up not finished).</p>
        )}
        <SaveStatus state={handleState} />
      </Section>

      <Section title="Set-up and age" testId="admin-dob">
        <Fields>
          <Field label="Set-up">{member.onboardingCompletedAt ? `Finished ${when(member.onboardingCompletedAt)}` : "Not finished"}</Field>
          <Field label="Date of birth">
            {member.ageRefusedAt
              ? `Gave a date under 18 at set-up on ${formatShortDate(member.ageRefusedAt)}; it was not stored, and the account is shown the adults-only screen.`
              : member.dateOfBirth ?? "None stored yet."}
          </Field>
        </Fields>
        <div className="space-y-1">
          <label htmlFor="admin-dob-input" className="block text-sm font-medium">New date of birth</label>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="w-full sm:w-56">
              <Input id="admin-dob-input" type="date" aria-label="Corrected date of birth" value={dob} onChange={(e) => { setDob(e.target.value); setDobState({ kind: "idle" }); }} />
            </div>
            <Button variant="outline" className="shrink-0 whitespace-nowrap" onClick={() => void correctDob()} isLoading={dobState.kind === "saving"} disabled={!dob || dobState.kind === "saving"}>Correct date of birth</Button>
          </div>
        </div>
        <SaveStatus state={dobState} />
      </Section>
    </div>
  );
}

// ── Sign-in ──────────────────────────────────────────────────────────────────

function SignInTab({ member, onMember }: TabProps) {
  const [state, setState] = useState<SaveState>({ kind: "idle" });
  async function verify() {
    await runSave(setState, async () => {
      const body = await memberAction<{ user?: AdminMember }>(member.id, "verify-email");
      if (body.user) onMember(body.user);
      return "Marked as verified.";
    }, "Verification failed");
  }
  return (
    <div className="space-y-3">
      <Section title="Sign-in">
        <Fields>
          <Field label="Password">{member.hasPassword ? "Set" : "None (signs in with Google or Apple, or hasn't set one)"}</Field>
          <Field label="Email verified">{member.emailVerifiedAt ? when(member.emailVerifiedAt) : "Not yet"}</Field>
        </Fields>
        {!member.emailVerifiedAt && (
          <Button variant="outline" onClick={() => void verify()} isLoading={state.kind === "saving"} data-testid="member-verify-email">
            <MailCheck className="w-4 h-4" /> Mark as verified
          </Button>
        )}
        <SaveStatus state={state} />
      </Section>
    </div>
  );
}

// ── Content and safety ───────────────────────────────────────────────────────

function ContentTab({ member, onMember, onDirty, onDeleted }: TabProps & { onDeleted: () => void }) {
  const [draft, setDraft] = useState<{ reason: string; memberNote: string } | null>(null);
  const [state, setState] = useState<SaveState>({ kind: "idle" });
  const [deleting, setDeleting] = useState(false);
  useEffect(() => {
    onDirty("the suspension", draft != null && (draft.reason.trim() !== "" || draft.memberNote.trim() !== ""));
    return () => onDirty("the suspension", false);
  }, [draft, onDirty]);

  async function setSuspension(suspend: boolean) {
    const reason = (draft?.reason ?? "").trim();
    const memberNote = (draft?.memberNote ?? "").trim();
    await runSave(setState, async () => {
      const data = await memberAction<{ notice?: SuspensionNotice; alreadySuspended?: boolean; wasSuspended?: boolean }>(member.id, suspend ? "suspend" : "unsuspend", suspend ? { reason, memberNote } : {});
      onMember(await loadMember(member.id));
      setDraft(null);
      return suspensionResultMessage(suspend ? "suspend" : "unsuspend", data);
    }, "Request failed");
  }

  return (
    <div className="space-y-3">
      <Section title="Someone Else" testId="member-someone-else">
        <SomeoneElseAbuse memberId={member.id} />
      </Section>
      <Section title="Suspension" testId="member-suspension">
        {member.suspendedAt ? (
          <>
            <p className="text-sm text-destructive flex items-start gap-2">
              <Ban className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                <span className="font-medium">Suspended {formatShortDate(member.suspendedAt)}.</span>{" "}
                <span className="text-muted-foreground">Reason (admins only): {member.suspendedReason ?? "none recorded"}</span>
              </span>
            </p>
            <Button variant="outline" onClick={() => void setSuspension(false)} isLoading={state.kind === "saving"}>
              <Ban className="w-4 h-4" /> Unsuspend
            </Button>
          </>
        ) : draft ? (
          <div className="flex flex-col gap-2">
            <label htmlFor="suspend-reason" className="text-xs text-muted-foreground">
              Why? Only admins see this. They are signed out everywhere and are told the account is suspended, never this reason.
            </label>
            <Input id="suspend-reason" value={draft.reason} maxLength={500 /* SUSPENSION_REASON_MAX in the API's lib/accountSuspension.ts */} onChange={(e) => setDraft({ ...draft, reason: e.target.value })} placeholder="e.g. spam comments" />
            <label htmlFor="suspend-member-note" className="text-xs text-muted-foreground">
              Note to the member (optional) — this goes in the email they receive. Don&apos;t repeat anything you wouldn&apos;t say to them.
            </label>
            <Textarea id="suspend-member-note" value={draft.memberNote} maxLength={1000 /* SUSPENSION_MEMBER_NOTE_MAX in the API's lib/email.ts */} onChange={(e) => setDraft({ ...draft, memberNote: e.target.value })} rows={3} />
            <div className="flex gap-2">
              <Button onClick={() => void setSuspension(true)} isLoading={state.kind === "saving"} disabled={!draft.reason.trim()} className="flex-1 bg-destructive hover:bg-destructive/90 text-destructive-foreground border-destructive">
                <Ban className="w-4 h-4" /> Suspend
              </Button>
              <Button variant="outline" onClick={() => setDraft(null)} className="flex-1" disabled={state.kind === "saving"}>Cancel</Button>
            </div>
          </div>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">Not suspended.</p>
            <Button variant="outline" onClick={() => { setDraft({ reason: "", memberNote: "" }); setState({ kind: "idle" }); }}>
              <Ban className="w-4 h-4" /> Suspend
            </Button>
          </>
        )}
        <SaveStatus state={state} />
      </Section>

      <Section title="Deletion" testId="member-deletion">
        {member.deletionPending ? (
          <p className="text-sm text-destructive">A deletion is in progress. Its stage, and Keep or Purge now, are on the Account deletions tab.</p>
        ) : (
          <p className="text-sm text-muted-foreground">No deletion requested.</p>
        )}
        <Button variant="outline" onClick={() => setDeleting(true)} className="text-destructive border-destructive/30 hover:bg-destructive/10 hover:border-destructive/60" data-testid="member-delete">
          <Trash2 className="w-4 h-4" /> Delete member
        </Button>
      </Section>

      {deleting && <MemberDeleteDialog member={member} onCancel={() => setDeleting(false)} onDeleted={() => { setDeleting(false); onDeleted(); }} />}
    </div>
  );
}

// ── The sheet ────────────────────────────────────────────────────────────────

export function MemberSheet({
  memberId,
  initialMember,
  initialTab = "overview",
  viewerId,
  onClose,
  onChanged,
  onTabChange,
}: {
  memberId: string;
  /** The member as a search result already holds it: shown at once while the sheet reads it afresh. */
  initialMember?: AdminMember;
  initialTab?: MemberSheetTab;
  /** The signed-in admin's id, to say when a control would act on themselves. */
  viewerId: string | null;
  onClose: () => void;
  /** The member as now stored (a list row shows it), or null once deleted. */
  onChanged: (id: string, member: AdminMember | null) => void;
  onTabChange?: (tab: MemberSheetTab) => void;
}) {
  const [member, setMember] = useState<AdminMember | null>(initialMember?.id === memberId ? initialMember : null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<MemberSheetTab>(initialTab);
  const [unsaved, setUnsaved] = useState<string[]>([]);
  const [pendingLeave, setPendingLeave] = useState<(() => void) | null>(null);

  const seq = useRef(0);
  const load = useCallback(() => {
    const mine = ++seq.current;
    setError("");
    loadMember(memberId)
      .then((m) => { if (mine === seq.current) setMember(m); })
      .catch((err: unknown) => { if (mine === seq.current) setError(err instanceof Error ? err.message : "Could not load the member."); });
  }, [memberId]);
  // A result row is shown at once; the read replaces it with the member as
  // stored now. The page keys the sheet by member, so a new member is a new sheet.
  useEffect(() => { load(); }, [load]);

  const onMember = useCallback((m: AdminMember) => {
    // A result for another member (a slow answer after a switch) never lands here.
    if (m.id !== memberId) return;
    // A saved change is newer than any read still in flight: supersede it, so a
    // slow opening read can't put the old member back beside "Saved".
    seq.current++;
    setMember(m);
    onChanged(m.id, m);
  }, [memberId, onChanged]);

  const onDirty = useCallback((name: string, dirty: boolean) => {
    setUnsaved((prev) => {
      const has = prev.includes(name);
      if (dirty === has) return prev;
      return dirty ? [...prev, name] : prev.filter((n) => n !== name);
    });
  }, []);

  const guard = useCallback((leave: () => void) => {
    if (unsaved.length > 0) setPendingLeave(() => leave);
    else leave();
  }, [unsaved.length]);
  const close = useCallback(() => guard(onClose), [guard, onClose]);
  const goTo = useCallback((next: MemberSheetTab) => {
    if (next === tab) return;
    guard(() => { setTab(next); onTabChange?.(next); });
  }, [guard, onTabChange, tab]);

  // Escape goes through the shared dialog stack, so only the window in front answers it: while the
  // delete dialog is open over the sheet, Escape is that dialog's (and does nothing mid-deletion).
  const onEscape = useCallback(() => {
    if (pendingLeave) setPendingLeave(null); // Escape on the question keeps editing
    else close();
  }, [close, pendingLeave]);

  const flags = member ? memberFlags(member) : [];
  const tabProps = member ? { member, onMember, onDirty } : null;

  return (
    <div data-modal-overlay className="fixed inset-0 z-50 bg-black/60 flex items-stretch sm:items-start justify-center sm:p-4 sm:pt-[5vh]" onClick={close}>
      <FocusedDialog
        aria-label={member ? `Member ${memberName(member)}` : "Member"}
        data-testid="member-sheet"
        onEscape={onEscape}
        className="bg-card sm:border-2 border-border sm:rounded-sm w-full h-full sm:h-auto sm:max-w-4xl sm:max-h-[90vh] shadow-2xl flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="border-b border-border px-4 sm:px-6 pt-4 pb-3 shrink-0 space-y-2">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              {member?.profileImageUrl ? (
                <img src={member.profileImageUrl} alt="" className="w-9 h-9 rounded-full object-cover shrink-0" />
              ) : (
                <div className="w-9 h-9 rounded-full bg-muted flex items-center justify-center text-sm font-bold text-muted-foreground shrink-0">
                  {(member?.displayName?.[0] ?? member?.email?.[0] ?? "?").toUpperCase()}
                </div>
              )}
              <div className="min-w-0">
                <h2 className="font-display font-bold uppercase tracking-wide text-foreground truncate" data-testid="member-sheet-name">{member ? memberName(member) : "Member"}</h2>
                {member && <p className="text-xs text-muted-foreground truncate">{member.email ?? member.id}{member.handle ? ` · @${member.handle}` : ""}</p>}
              </div>
              {flags.filter((f) => f.tone === "danger").map((f) => (
                <span key={f.id} className="px-2 py-0.5 text-xs font-bold rounded-sm border border-destructive/40 bg-destructive/10 text-destructive shrink-0">{f.label}</span>
              ))}
            </div>
            <button onClick={close} className="flex items-center justify-center w-11 h-11 -mr-2 -mt-2 text-muted-foreground hover:text-foreground rounded-sm shrink-0" aria-label="Close the member">
              <X className="w-5 h-5" />
            </button>
          </div>
          <div role="tablist" aria-label="Member" className="flex flex-wrap gap-x-1 -mb-3">
            {MEMBER_SHEET_TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                data-testid={`member-tab-${t.id}`}
                onClick={() => goTo(t.id)}
                className={`px-3 py-2 text-xs font-bold uppercase tracking-wide whitespace-nowrap border-b-2 transition-colors ${tab === t.id ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground"}`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </header>

        {pendingLeave && (
          <div className="border-b border-amber-500/40 bg-amber-500/10 px-4 sm:px-6 py-3 shrink-0 space-y-2" role="alertdialog" aria-label="Unsaved changes" data-testid="member-leave-confirm">
            <p className="text-sm text-foreground">
              <AlertTriangle className="w-4 h-4 inline -mt-0.5 mr-1 text-amber-600" />
              {joinWithAnd(unsaved).replace(/^./, (c) => c.toUpperCase())} {unsaved.length > 1 ? "have" : "has"} changes that aren&apos;t saved. Leave without saving them?
            </p>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={() => setPendingLeave(null)} data-testid="member-leave-cancel">Keep editing</Button>
              <Button
                size="sm"
                variant="outline"
                className="text-destructive border-destructive/30 hover:bg-destructive/10"
                onClick={() => { const leave = pendingLeave; setPendingLeave(null); setUnsaved([]); leave(); }}
                data-testid="member-leave-confirm-button"
              >
                Leave without saving
              </Button>
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4" role="tabpanel" data-testid={`member-panel-${tab}`}>
          {error ? (
            <p className="text-sm text-destructive flex items-center gap-2" role="alert">
              <AlertTriangle className="w-4 h-4" /> {error} <Button size="sm" variant="outline" onClick={load}>Retry</Button>
            </p>
          ) : !member || !tabProps ? (
            <p className="text-sm text-muted-foreground flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Loading the member…</p>
          ) : tab === "overview" ? (
            <OverviewTab member={member} flags={flags} onJump={goTo} />
          ) : tab === "billing" ? (
            <BillingTab {...tabProps} />
          ) : tab === "credits" ? (
            <CreditsTab {...tabProps} />
          ) : tab === "account" ? (
            <AccountTab {...tabProps} viewerId={viewerId} />
          ) : tab === "signin" ? (
            <SignInTab {...tabProps} />
          ) : (
            <ContentTab {...tabProps} onDeleted={() => { onChanged(memberId, null); onClose(); }} />
          )}
        </div>
      </FocusedDialog>
    </div>
  );
}
