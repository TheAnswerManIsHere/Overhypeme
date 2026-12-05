/**
 * @purpose What the member sheet reads and writes (plan docs/plans/PLAN_ADMIN_USERS_SUPPORT.md, increment 1): the console's view of a member, as the API's adminMemberView sends it, the membership read, the tabs and their order, and the problem flags the Overview raises, each naming the tab that owns it.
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

export interface AppSubscription {
  id: number;
  stripeSubscriptionId: string;
  plan: string;
  status: string;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  createdAt: string;
}

export interface HistoryRecord {
  id: number;
  event: string;
  plan: string | null;
  amount: number | null;
  currency: string | null;
  createdAt: string;
  stripePaymentIntentId?: string | null;
  stripeInvoiceId?: string | null;
  stripeDisputeId?: string | null;
}

export interface MembershipData {
  isLifetime: boolean;
  lifetimeEntitlement: {
    id: number;
    sourceType: "stripe_lifetime_payment" | "admin_grant";
    status: string;
    stripePaymentIntentId: string | null;
    amount: number | null;
    createdAt: string;
    grantedByAdminId: string | null;
    grantedByAdminLabel: string | null;
    grantReason: string | null;
    revokedByAdminLabel: string | null;
    revokedReason: string | null;
    revokedAt: string | null;
  } | null;
  /** An admin grant is active: the only thing Revoke can act on (a paid lifetime purchase is not one). */
  hasActiveAdminGrant: boolean;
  appSubscription: AppSubscription | null;
  stripeSub: { id: string; status: string; current_period_end: number | null; cancel_at_period_end: boolean } | null;
  history: HistoryRecord[];
  liveMode: boolean;
}

/** A problem the Overview raises, and the tab that deals with it. */
export interface MemberFlag {
  id: string;
  label: string;
  tab: MemberSheetTab;
  tone: "danger" | "warning";
}

/** The flags today's data supports; later increments add billing, sign-in and email ones. */
export function memberFlags(m: AdminMember): MemberFlag[] {
  const flags: MemberFlag[] = [];
  if (m.suspendedAt) flags.push({ id: "suspended", label: "Suspended", tab: "content", tone: "danger" });
  if (m.deletionPending) flags.push({ id: "deletion", label: "Deletion pending", tab: "content", tone: "danger" });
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
