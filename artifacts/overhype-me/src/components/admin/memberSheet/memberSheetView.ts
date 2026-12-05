/**
 * @purpose What the member sheet reads and writes (plan docs/plans/PLAN_ADMIN_USERS_SUPPORT.md, increments 1 and 2): the console's view of a member, as the API's adminMemberView sends it, the Billing tab's read and its paged payment history, the re-check against Stripe and its status, the tabs and their order, and the problem flags the Overview raises, each naming the tab that owns it.
 * @subsystem accounts-auth
 */

/** A member as the console receives it: never a password hash, the set-up draft or a session. */
export interface AdminMember {
  id: string;
  email: string | null;
  pendingEmail?: string | null;
  displayName: string | null;
  firstName?: string | null;
  lastName?: string | null;
  profileImageUrl: string | null;
  isAdmin: boolean;
  isActive: boolean;
  suspendedAt: string | null;
  suspendedReason: string | null;
  /** The public handle, `/@handle`; null before set-up. */
  handle: string | null;
  membershipTier: "unregistered" | "registered" | "legendary";
  pronouns: string | null;
  stripeCustomerId: string | null;
  emailVerifiedAt: string | null;
  onboardingCompletedAt: string | null;
  /** `YYYY-MM-DD`, or null before set-up (and after an under-18 answer, which is not stored). */
  dateOfBirth: string | null;
  /** When the account answered set-up with a date under 18. */
  ageRefusedAt: string | null;
  monthlyGenerationLimitOverrideUsd: string | null;
  /** "May make test purchases" as it applies: an admin's choice, or the admin default. */
  mayTestPurchase: boolean;
  /** True while no admin has chosen, so the value above is the admin default. */
  mayTestPurchaseIsDefault: boolean;
  /** Whether the member can sign in with a password. */
  hasPassword?: boolean;
  /** A deletion is pending (asked for, held or purging); search results carry it. */
  deletionPending?: boolean;
  /** A membership is in its grace period after a failed payment. */
  inGrace?: boolean;
  /** A dispute is open on a membership payment or a credit purchase. */
  disputeOpen?: boolean;
  /** The check against Stripe holds an open item about this member. */
  stripeCheckOpen?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface MemberSearchPage {
  users: AdminMember[];
  total: number;
  offset: number;
  limit: number;
}

export const MEMBER_SEARCH_PAGE = 25;

export const MEMBER_SHEET_TABS = [
  { id: "overview", label: "Overview" },
  { id: "billing", label: "Billing" },
  { id: "credits", label: "Credits" },
  { id: "account", label: "Account" },
  { id: "signin", label: "Sign-in" },
  { id: "content", label: "Content and safety" },
] as const;
export type MemberSheetTab = (typeof MEMBER_SHEET_TABS)[number]["id"];

export function isMemberSheetTab(v: string | null | undefined): v is MemberSheetTab {
  return MEMBER_SHEET_TABS.some((t) => t.id === v);
}

export interface MemberSourceDispute {
  stripeDisputeId: string;
  status: string;
  isTerminal: boolean;
  firstSeenAt: string;
  resolvedAt: string | null;
}

/** One membership source: a subscription, a lifetime purchase or an admin grant. */
export interface MemberBillingSource {
  id: number;
  sourceType: "stripe_subscription" | "stripe_lifetime_payment" | "admin_grant" | string;
  providerRef: string | null;
  plan: string | null;
  lifecycleStatus: string;
  isMembershipProduct: boolean | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean | null;
  graceStartedAt: string | null;
  graceExpiresAt: string | null;
  disputeLossRevokedAt: string | null;
  livemode: boolean | null;
  amount: number | null;
  currency: string | null;
  grantedByAdminLabel: string | null;
  grantReason: string | null;
  revokedByAdminLabel: string | null;
  revokedReason: string | null;
  revokedAt: string | null;
  createdAt: string;
  givesAccess: boolean;
  /** The membership policy's reason it does not, when it does not. */
  notGivingReason: string | null;
  disputes: MemberSourceDispute[];
}

export interface MemberCreditPurchase {
  id: number;
  createdAt: string;
  kind: "pack" | "membership" | string;
  stripePaymentIntentId: string;
  stripeInvoiceId: string | null;
  amountCents: number;
  currency: string;
  livemode: boolean;
  creditsGranted: number;
  creditsUnspent: number;
  refundedCents: number;
  disputedCents: number;
  disputeOpen: boolean;
  suggestedRefundCents: number;
}

export interface MemberCheckItem {
  id: number;
  objectId: string;
  kind: string;
  action: string;
  sentence: string;
  status: "open" | "resolved";
  livemode: boolean;
  firstSeenAt: string;
  lastVerifiedAt: string;
  resolvedAt: string | null;
}

/** The Billing tab's read (GET /admin/users/:id/billing). */
export interface MemberBilling {
  liveMode: boolean;
  stripeCustomerId: string | null;
  isLifetime: boolean;
  /** An admin grant is active: the only thing Revoke can act on (a paid lifetime purchase is not one). */
  hasActiveAdminGrant: boolean;
  sources: MemberBillingSource[];
  /** The first page of each list, with its total; Show more reads the rest. */
  purchases: Page<MemberCreditPurchase>;
  checkItems: Page<MemberCheckItem>;
}

/** One page of a list the server pages, with the whole list's total. */
export interface Page<T> {
  rows: T[];
  total: number;
  offset: number;
  limit: number;
}

export interface PaymentEvent {
  id: number;
  event: string;
  plan: string | null;
  amount: number | null;
  currency: string | null;
  createdAt: string;
  stripePaymentIntentId: string | null;
  stripeSubscriptionId: string | null;
  stripeInvoiceId: string | null;
  stripeDisputeId: string | null;
  performedByAdminLabel: string | null;
}

export interface PaymentHistoryPage {
  rows: PaymentEvent[];
  total: number;
  offset: number;
  limit: number;
}

/** What a member's re-check against Stripe found and did. */
export interface MemberStripeCheckSummary {
  complete: boolean;
  incomplete: string[];
  noCustomer: boolean;
  examined: number;
  repaired: Array<{ sentence: string; removed: boolean }>;
  notRepaired: Array<{ sentence: string; outcome: "failed" | "refused"; reason: string }>;
  held: string[];
  remaining: string[];
  foreign: string[];
  resolved: number;
  mode: "live" | "test";
}

/** The member's newest re-check: none yet, queued, reading, done with its result, or failed and why. */
export type MemberStripeCheckStatus =
  | { state: "none" }
  | { state: "queued" | "reading"; jobId: number; startedAt: string }
  | { state: "done"; jobId: number; startedAt: string; finishedAt: string; summary: MemberStripeCheckSummary }
  | { state: "failed"; jobId: number; startedAt: string; finishedAt: string; error: string };

/** A problem the Overview raises, and the tab that deals with it. */
export interface MemberFlag {
  id: string;
  label: string;
  tab: MemberSheetTab;
  tone: "danger" | "warning";
}

/** The flags today's data supports; later increments add sign-in and email ones. */
export function memberFlags(m: AdminMember): MemberFlag[] {
  const flags: MemberFlag[] = [];
  if (m.suspendedAt) flags.push({ id: "suspended", label: "Suspended", tab: "content", tone: "danger" });
  if (m.deletionPending) flags.push({ id: "deletion", label: "Deletion pending", tab: "content", tone: "danger" });
  if (m.disputeOpen) flags.push({ id: "dispute", label: "Open dispute", tab: "billing", tone: "danger" });
  if (m.inGrace) flags.push({ id: "grace", label: "Payment in grace", tab: "billing", tone: "warning" });
  if (m.stripeCheckOpen) flags.push({ id: "stripe-check", label: "Differs from Stripe", tab: "billing", tone: "warning" });
  if (m.ageRefusedAt) flags.push({ id: "age", label: "Gave an under-18 date", tab: "account", tone: "warning" });
  if (!m.emailVerifiedAt) flags.push({ id: "unverified", label: "Email unverified", tab: "signin", tone: "warning" });
  if (!m.onboardingCompletedAt) flags.push({ id: "setup", label: "Set-up unfinished", tab: "account", tone: "warning" });
  return flags;
}

export function memberName(m: Pick<AdminMember, "displayName" | "email" | "id">): string {
  return m.displayName ?? m.email ?? `${m.id.slice(0, 12)}…`;
}

export function when(iso: string | null | undefined): string {
  return iso ? new Date(iso).toLocaleString() : "—";
}

async function errorOf(res: Response, fallback: string): Promise<string> {
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  return body.error ?? fallback;
}

export async function searchMembers(search: string, offset: number, signal?: AbortSignal): Promise<MemberSearchPage> {
  const params = new URLSearchParams({ search, offset: String(offset), limit: String(MEMBER_SEARCH_PAGE) });
  const res = await fetch(`/api/admin/users?${params}`, { credentials: "include", signal });
  if (!res.ok) throw new Error(await errorOf(res, "Search failed."));
  return (await res.json()) as MemberSearchPage;
}

export async function loadMember(id: string, signal?: AbortSignal): Promise<AdminMember> {
  const res = await fetch(`/api/admin/users/${encodeURIComponent(id)}`, { credentials: "include", signal });
  if (res.status === 404) throw new Error("No member has this id. They may have been deleted.");
  if (!res.ok) throw new Error(await errorOf(res, "Could not load the member."));
  return ((await res.json()) as { user: AdminMember }).user;
}

/** One change to a member's record; answers with the member as stored, or throws the server's refusal in words. */
export async function patchMember(id: string, body: Record<string, unknown>): Promise<AdminMember> {
  const res = await fetch(`/api/admin/users/${encodeURIComponent(id)}`, {
    method: "PATCH",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as { user?: AdminMember; error?: string };
  if (!res.ok || !data.user) throw new Error(data.error ?? "Couldn't save. Nothing was changed.");
  return data.user;
}

/** A POST to one of the member's action routes; throws the server's refusal in words. */
export async function memberAction<T = Record<string, unknown>>(id: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/admin/users/${encodeURIComponent(id)}/${path}`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? "That didn't work. Nothing was changed.");
  return data;
}

/** A JSON read of one of the member's routes; throws the server's refusal in words. */
async function readJson<T>(id: string, path: string, fallback: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(`/api/admin/users/${encodeURIComponent(id)}/${path}`, { credentials: "include", signal });
  if (!res.ok) throw new Error(await errorOf(res, fallback));
  return (await res.json()) as T;
}

export const loadBilling = (id: string, signal?: AbortSignal) => readJson<MemberBilling>(id, "billing", "Couldn't load billing.", signal);

export const loadPaymentHistory = (id: string, offset: number, signal?: AbortSignal) =>
  readJson<PaymentHistoryPage>(id, `billing/history?offset=${offset}`, "Couldn't load the payment history.", signal);

export const loadPurchasesPage = (id: string, offset: number, signal?: AbortSignal) =>
  readJson<Page<MemberCreditPurchase>>(id, `billing/purchases?offset=${offset}`, "Couldn't load more credit purchases.", signal);

export const loadCheckItemsPage = (id: string, offset: number, signal?: AbortSignal) =>
  readJson<Page<MemberCheckItem>>(id, `billing/check-items?offset=${offset}`, "Couldn't load more of what the check found.", signal);

export const loadStripeCheck = (id: string, signal?: AbortSignal) =>
  readJson<MemberStripeCheckStatus>(id, "stripe-recheck", "Couldn't read the re-check.", signal);

/** Start re-checking the member against Stripe; answers with where it now stands. */
export async function startStripeCheck(id: string): Promise<MemberStripeCheckStatus> {
  return (await memberAction<{ status: MemberStripeCheckStatus }>(id, "stripe-recheck")).status;
}
