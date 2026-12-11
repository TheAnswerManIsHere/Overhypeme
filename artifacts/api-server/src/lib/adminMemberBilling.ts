/**
 * @purpose What a member's Billing tab shows (plan PLAN_ADMIN_USERS_SUPPORT.md, increment 2): every membership source with its status, period, grace, dispute and admin-grant details and whether it gives access today under the membership policy itself; their credit purchases with refunds and disputes; the items the check against Stripe holds about them; and their payment history, paged. Reads only; nothing here derives a second tier or balance.
 * @subsystem payments
 */
import { count, desc, eq, inArray, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db, usersTable } from "@workspace/db";
import {
  entitlementSourceDisputesTable,
  membershipEntitlementsTable,
  membershipHistoryTable,
  stripeCheckItemsTable,
} from "@workspace/db/schema";
import { qualifySource } from "./membershipState";
import { hasQualifyingLifetimeSource } from "./membershipSources";
import { listCreditPurchasesAt, type CreditPurchaseRow } from "./credits/purchases";
import { getConfigStringRaw } from "./adminConfig";

/** One page of a member's credit purchases or check items; the tab reaches the rest with Show more. */
export const MEMBER_BILLING_LIST_PAGE = 25;
export const MEMBER_PAYMENT_HISTORY_PAGE = 25;

interface MemberSourceDispute {
  stripeDisputeId: string;
  status: string;
  isTerminal: boolean;
  firstSeenAt: Date;
  resolvedAt: Date | null;
}

export interface MemberBillingSource {
  id: number;
  sourceType: string;
  /** The Stripe object behind it (a subscription or a payment), null for an admin grant. */
  providerRef: string | null;
  plan: string | null;
  lifecycleStatus: string;
  isMembershipProduct: boolean | null;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean | null;
  graceStartedAt: Date | null;
  graceExpiresAt: Date | null;
  disputeLossRevokedAt: Date | null;
  /** An admin ended this record because Stripe no longer has its object (Issue #1820). */
  adminEndedAt: Date | null;
  adminEndedByAdminLabel: string | null;
  adminEndedReason: string | null;
  livemode: boolean | null;
  amount: number | null;
  currency: string | null;
  grantedByAdminLabel: string | null;
  grantReason: string | null;
  revokedByAdminLabel: string | null;
  revokedReason: string | null;
  revokedAt: Date | null;
  createdAt: Date;
  /** Whether it gives Legendary today, and if not, the policy's reason. */
  givesAccess: boolean;
  notGivingReason: string | null;
  disputes: MemberSourceDispute[];
}

export interface MemberBilling {
  liveMode: boolean;
  stripeCustomerId: string | null;
  isLifetime: boolean;
  /** An admin grant is active: the only thing Revoke can act on. */
  hasActiveAdminGrant: boolean;
  sources: MemberBillingSource[];
  /** The first page of each list, with its total; later pages come from readMemberPurchases and readMemberCheckItems. */
  purchases: Page<CreditPurchaseRow>;
  checkItems: Page<MemberCheckItem>;
}

export interface Page<T> {
  rows: T[];
  total: number;
  offset: number;
  limit: number;
}

export interface MemberCheckItem {
  id: number;
  objectId: string;
  kind: string;
  action: string;
  sentence: string;
  status: "open" | "resolved";
  livemode: boolean;
  firstSeenAt: Date;
  lastVerifiedAt: Date;
  resolvedAt: Date | null;
  /** Shows End this record (Issue #1820): a display hint; the server re-verifies at submit. */
  endable: boolean;
}

/** A page of the member's credit purchases, newest first. */
export async function readMemberPurchases(userId: string, offset: number, limit = MEMBER_BILLING_LIST_PAGE): Promise<Page<CreditPurchaseRow>> {
  const { rows, total } = await listCreditPurchasesAt(userId, offset, limit);
  return { rows, total, offset, limit };
}

/** A page of what the check against Stripe holds about the member: open items first, then the newest. */
export async function readMemberCheckItems(userId: string, offset: number, limit = MEMBER_BILLING_LIST_PAGE): Promise<Page<MemberCheckItem>> {
  const where = eq(stripeCheckItemsTable.userId, userId);
  const [rows, [totalRow]] = await Promise.all([
    db.select({
      id: stripeCheckItemsTable.id, accountId: stripeCheckItemsTable.accountId, userId: stripeCheckItemsTable.userId,
      objectId: stripeCheckItemsTable.objectId, kind: stripeCheckItemsTable.kind, action: stripeCheckItemsTable.action,
      sentence: stripeCheckItemsTable.sentence, status: stripeCheckItemsTable.status, livemode: stripeCheckItemsTable.livemode,
      firstSeenAt: stripeCheckItemsTable.firstSeenAt, lastVerifiedAt: stripeCheckItemsTable.lastVerifiedAt, resolvedAt: stripeCheckItemsTable.resolvedAt,
    }).from(stripeCheckItemsTable).where(where)
      // Open first, then newest; the id breaks a tie, so every page is the same however often it is read.
      .orderBy(sql`CASE WHEN ${stripeCheckItemsTable.status} = 'open' THEN 0 ELSE 1 END`, desc(stripeCheckItemsTable.lastVerifiedAt), desc(stripeCheckItemsTable.id))
      .limit(limit)
      .offset(offset),
    db.select({ total: count() }).from(stripeCheckItemsTable).where(where),
  ]);
  // Imported at call time: the ending module reaches the check's run, which this read-only module need not load.
  const { endableItemIds } = await import("./stripeCheck/endRecord");
  const endable = await endableItemIds(rows);
  const items = rows.map(({ accountId: _a, userId: _u, ...r }) => ({ ...r, endable: endable.has(r.id) }));
  return { rows: items as MemberCheckItem[], total: totalRow?.total ?? 0, offset, limit };
}

/** The member's Billing tab, or undefined when there is no such member. */
export async function readMemberBilling(userId: string, asOf = new Date()): Promise<MemberBilling | undefined> {
  const [[member], sources, purchases, checkItems, isLifetime, liveMode] = await Promise.all([
    db.select({ id: usersTable.id, stripeCustomerId: usersTable.stripeCustomerId }).from(usersTable).where(eq(usersTable.id, userId)).limit(1),
    db.select().from(membershipEntitlementsTable).where(eq(membershipEntitlementsTable.userId, userId)).orderBy(desc(membershipEntitlementsTable.createdAt), desc(membershipEntitlementsTable.id)),
    readMemberPurchases(userId, 0),
    readMemberCheckItems(userId, 0),
    hasQualifyingLifetimeSource(userId),
    getConfigStringRaw("stripe_live_mode", "false").then((v) => v === "true"),
  ]);
  if (!member) return undefined;
  const ids = sources.map((s) => s.id);
  const disputes = ids.length
    ? await db.select().from(entitlementSourceDisputesTable).where(inArray(entitlementSourceDisputesTable.sourceId, ids)).orderBy(desc(entitlementSourceDisputesTable.firstSeenAt))
    : [];
  return {
    liveMode,
    stripeCustomerId: member.stripeCustomerId,
    isLifetime,
    hasActiveAdminGrant: sources.some((s) => s.sourceType === "admin_grant" && s.lifecycleStatus === "active"),
    sources: sources.map((s) => {
      const own = disputes.filter((d) => d.sourceId === s.id);
      const q = qualifySource({
        id: s.id, sourceType: s.sourceType, providerRef: s.providerRef, isMembershipProduct: s.isMembershipProduct,
        lifecycleStatus: s.lifecycleStatus, graceExpiresAt: s.graceExpiresAt, disputeLossRevokedAt: s.disputeLossRevokedAt,
        adminEndedAt: s.adminEndedAt, hasOpenDispute: own.some((d) => !d.isTerminal),
      }, asOf);
      // The membership derivation reads only sources of the active Stripe mode (or none: an admin grant):
      // lib/membershipSources.ts, loadSourceSnapshots. A source of the other mode gives nothing, however it stands.
      const inMode = s.livemode === null || s.livemode === liveMode;
      return {
        id: s.id, sourceType: s.sourceType, providerRef: s.providerRef, plan: s.plan, lifecycleStatus: s.lifecycleStatus,
        isMembershipProduct: s.isMembershipProduct, currentPeriodEnd: s.currentPeriodEnd, cancelAtPeriodEnd: s.cancelAtPeriodEnd,
        graceStartedAt: s.graceStartedAt, graceExpiresAt: s.graceExpiresAt, disputeLossRevokedAt: s.disputeLossRevokedAt,
        adminEndedAt: s.adminEndedAt, adminEndedByAdminLabel: s.adminEndedByAdminLabel, adminEndedReason: s.adminEndedReason,
        livemode: s.livemode, amount: s.amount, currency: s.currency,
        grantedByAdminLabel: s.grantedByAdminLabel, grantReason: s.grantReason,
        revokedByAdminLabel: s.revokedByAdminLabel, revokedReason: s.revokedReason, revokedAt: s.revokedAt,
        createdAt: s.createdAt,
        givesAccess: inMode && q.qualifies,
        notGivingReason: !inMode ? "other_mode" : q.qualifies ? null : q.reason ?? null,
        disputes: own.map((d) => ({ stripeDisputeId: d.stripeDisputeId, status: d.status, isTerminal: d.isTerminal, firstSeenAt: d.firstSeenAt, resolvedAt: d.resolvedAt })),
      };
    }),
    purchases,
    checkItems,
  };
}

/** A page of the member's payment history, newest first, each event with the admin who performed it, if one did. */
export async function readMemberPaymentHistory(userId: string, offset: number, limit = MEMBER_PAYMENT_HISTORY_PAGE) {
  const admins = alias(usersTable, "history_admins");
  const where = eq(membershipHistoryTable.userId, userId);
  const [rows, [totalRow]] = await Promise.all([
    db.select({
      id: membershipHistoryTable.id,
      event: membershipHistoryTable.event,
      plan: membershipHistoryTable.plan,
      amount: membershipHistoryTable.amount,
      currency: membershipHistoryTable.currency,
      createdAt: membershipHistoryTable.createdAt,
      stripePaymentIntentId: membershipHistoryTable.stripePaymentIntentId,
      stripeSubscriptionId: membershipHistoryTable.stripeSubscriptionId,
      stripeInvoiceId: membershipHistoryTable.stripeInvoiceId,
      stripeDisputeId: membershipHistoryTable.stripeDisputeId,
      performedByAdminLabel: sql<string | null>`COALESCE(${admins.displayName}, ${admins.email})`,
    }).from(membershipHistoryTable)
      .leftJoin(admins, eq(admins.id, membershipHistoryTable.performedByAdminId))
      .where(where)
      .orderBy(desc(membershipHistoryTable.createdAt), desc(membershipHistoryTable.id))
      .limit(limit)
      .offset(offset),
    db.select({ total: count() }).from(membershipHistoryTable).where(where),
  ]);
  return { rows, total: totalRow?.total ?? 0, offset, limit };
}
