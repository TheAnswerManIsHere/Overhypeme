/**
 * @purpose exportUserData returns one user (the admin console's projection, no password hash), their sessions' expiries, search history and membership history; runRetentionWindowJobs deletes expired email-verification and password-reset tokens, search history over 90 days old, what pictures cost after 13 months, Stripe webhook audit rows and processed-event ids after 90 days, Someone Else permission events (and the attempt's own copy of the tick) after 3 years, and expires Seed invites and clears their addresses after their window, and is run hourly while the process is up (index.ts) and daily by the maintenance call (lib/maintenance.ts).
 * @subsystem accounts-auth
 */
import { db, usersTable, sessionsTable, emailVerificationTokensTable, passwordResetTokensTable } from "@workspace/db";
import { DAY_MS, utcDay } from "./costLedger/record";
import { aiAccountCostsTable, aiDeletedAccountReturnsTable, aiSpendAlertsTable, searchHistoryTable, membershipHistoryTable, userGenerationCostsTable, stripeWebhookAuditTable, stripeProcessedEventsTable, handleHistoryTable, someonePermissionEventsTable, imagePromptAttemptsTable, healthTransitionsTable } from "@workspace/db/schema";
import { and, eq, isNotNull, lt, ne } from "drizzle-orm";
import { adminMemberView } from "./adminMemberView";
import { healthRetentionCutoff } from "./healthTransitions";

/**
 * The admin data export of one member. The member goes out through the
 * console's one projection (lib/adminMemberView.ts) and a session as its
 * expiry only, never its id or its blob (PLAN_ADMIN_USERS_SUPPORT.md, "The
 * response boundary").
 */
export async function exportUserData(userId: string) {
  const [row] = await db.select().from(usersTable).where(eq(usersTable.id, userId)).limit(1);
  const user = row ? adminMemberView(row) : undefined;
  const [sessions, searchHistory, memberships] = await Promise.all([
    db.select({ expire: sessionsTable.expire }).from(sessionsTable).where(eq(sessionsTable.userId, userId)),
    db.select().from(searchHistoryTable).where(eq(searchHistoryTable.userId, userId)),
    db.select().from(membershipHistoryTable).where(eq(membershipHistoryTable.userId, userId)),
  ]);
  return { user, sessions, searchHistory, memberships };
}

export interface RetentionWindowResult {
  oldStripeCheckItemsDeleted: number;
  expiredEmailTokensDeleted: number;
  expiredPasswordTokensDeleted: number;
  oldSearchHistoryDeleted: number;
  oldGenerationCostsDeleted: number;
  oldWebhookAuditDeleted: number;
  oldProcessedEventsDeleted: number;
  oldPermissionEventsDeleted: number;
  oldAttemptConsentsCleared: number;
  /** handle_history rows past their hold, except admin reassignments (0203). */
  releasedHandlesDeleted: number;
  /** Seed invites past their time, marked expired (0209). */
  invitesExpired: number;
  /** Seed invite addresses cleared: 30 days after expiry or revocation, or once the joined account is gone (0209). */
  inviteAddressesCleared: number;
  /** Account AI costs, spending alerts and deleted accounts' daily subtotals past their 35 days (0245). */
  oldAccountSpendingDeleted: number;
  /** Health-transition rows older than 30 days (0228; launch Phase 18, increment 2). */
  oldHealthTransitionsDeleted: number;
}

/**
 * The search-history window, in days. The retention schedule
 * (`@workspace/db/retention-schedule`) states it, and a test holds the two equal.
 */
export const SEARCH_HISTORY_RETENTION_DAYS = 90;

/**
 * What a member's pictures cost, in months (David, Q15, 2026-11-18). Stated in the retention schedule too, and a
 * test holds the two equal.
 */
export const GENERATION_COST_RETENTION_MONTHS = 13;

/**
 * Which account caused which AI cost, and which spending alerts rang, in days
 * (Issue #2071): only a day's figure and the day before's are ever read, so
 * this is long enough to look back over a month's incidents and no more.
 * Stated in the retention schedule too, and a test holds the two equal.
 */
export const ACCOUNT_SPENDING_RETENTION_DAYS = 35;

/**
 * Stripe webhook deliveries' audit rows (David, Q15) and the processed-event
 * ids that stop a redelivery being applied twice (David, Q18), in days, both
 * 2026-11-18. Stripe stops redelivering an event within days, so 90 still
 * covers every duplicate. Stated in the retention schedule too.
 */
export const WEBHOOK_AUDIT_RETENTION_DAYS = 90;

/**
 * The same UTC clock time on the same day `months` calendar months before
 * `now`, or on that month's last day when the day does not exist there (31
 * March less 13 months is 28 or 29 February, never 3 March). `setUTCMonth`
 * alone rolls forward into the next month, which would delete a row before its
 * window is up (PR #1048 round 2).
 */
/**
 * A Someone Else permission event, in months from the day it was made (David,
 * Q47: 1, 2026-12-03): the event is deleted then, and the attempt's own copy
 * of the tick cleared, so no live stored copy outlives it. Stated in the
 * retention schedule too, and a test holds the two equal.
 */
export const SOMEONE_PERMISSION_RETENTION_MONTHS = 36;

export function monthsBefore(now: Date, months: number): Date {
  const total = now.getUTCFullYear() * 12 + now.getUTCMonth() - months;
  const year = Math.floor(total / 12);
  const month = total - year * 12;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(
    year, month, Math.min(now.getUTCDate(), lastDay),
    now.getUTCHours(), now.getUTCMinutes(), now.getUTCSeconds(), now.getUTCMilliseconds(),
  ));
}

export async function runRetentionWindowJobs(now = new Date()): Promise<RetentionWindowResult> {
  // It also deleted from `organization_invites` until launch Phase 14: no
  // migration ever created that table, so that first statement threw and the
  // whole job had never deleted anything.
  const tokenCutoff = now;
  const searchCutoff = new Date(now.getTime() - SEARCH_HISTORY_RETENTION_DAYS * 24 * 60 * 60 * 1000);

  const expiredEmailTokens = await db.delete(emailVerificationTokensTable).where(lt(emailVerificationTokensTable.expiresAt, tokenCutoff)).returning({ id: emailVerificationTokensTable.id });
  const expiredPasswordTokens = await db.delete(passwordResetTokensTable).where(lt(passwordResetTokensTable.expiresAt, tokenCutoff)).returning({ id: passwordResetTokensTable.id });
  const oldSearchHistory = await db.delete(searchHistoryTable).where(lt(searchHistoryTable.createdAt, searchCutoff)).returning({ id: searchHistoryTable.id });
  const costCutoff = monthsBefore(now, GENERATION_COST_RETENTION_MONTHS);
  const oldCosts = await db.delete(userGenerationCostsTable).where(lt(userGenerationCostsTable.createdAt, costCutoff)).returning({ id: userGenerationCostsTable.id });
  const auditCutoff = new Date(now.getTime() - WEBHOOK_AUDIT_RETENTION_DAYS * 24 * 60 * 60 * 1000);
  const oldAudit = await db.delete(stripeWebhookAuditTable).where(lt(stripeWebhookAuditTable.createdAt, auditCutoff)).returning({ id: stripeWebhookAuditTable.id });
  const oldEvents = await db.delete(stripeProcessedEventsTable).where(lt(stripeProcessedEventsTable.processedAt, auditCutoff)).returning({ id: stripeProcessedEventsTable.eventId });
  // The Someone Else tick: the event, and the attempt's own copy (which lets a
  // replay answer and a render draw), both gone at 3 years (Q47: 1).
  const permissionCutoff = monthsBefore(now, SOMEONE_PERMISSION_RETENTION_MONTHS);
  const oldPermissions = await db.delete(someonePermissionEventsTable).where(lt(someonePermissionEventsTable.createdAt, permissionCutoff)).returning({ id: someonePermissionEventsTable.id });
  const oldConsents = await db.update(imagePromptAttemptsTable).set({ memberConsent: null })
    .where(and(isNotNull(imagePromptAttemptsTable.memberConsent), lt(imagePromptAttemptsTable.createdAt, permissionCutoff)))
    .returning({ id: imagePromptAttemptsTable.id });
  // A handle a member let go of, once its 30-day hold is over (0203): it no
  // longer redirects or counts against a change, so the row says nothing. An
  // admin's reassignment row is its audit record and is kept.
  const releasedHandles = await db.delete(handleHistoryTable)
    .where(and(lt(handleHistoryTable.heldUntil, now), ne(handleHistoryTable.kind, "admin")))
    .returning({ id: handleHistoryTable.id });

  // The health-transition record, 30 days (launch Phase 18, increment 2).
  const oldHealth = await db.delete(healthTransitionsTable).where(lt(healthTransitionsTable.recordedAt, healthRetentionCutoff(now))).returning({ id: healthTransitionsTable.id });

  // Account spending, by its own UTC day (Issue #2071).
  const spendingCutoff = utcDay(new Date(now.getTime() - ACCOUNT_SPENDING_RETENTION_DAYS * DAY_MS));
  const oldAccountCosts = await db.delete(aiAccountCostsTable).where(lt(aiAccountCostsTable.day, spendingCutoff)).returning({ id: aiAccountCostsTable.id });
  const oldSpendAlerts = await db.delete(aiSpendAlertsTable).where(lt(aiSpendAlertsTable.day, spendingCutoff)).returning({ id: aiSpendAlertsTable.id });
  const oldReturns = await db.delete(aiDeletedAccountReturnsTable).where(lt(aiDeletedAccountReturnsTable.day, spendingCutoff)).returning({ day: aiDeletedAccountReturnsTable.day });

  // Resolved payment-check items, 90 days after resolution (launch Phase 10, increment 4).
  const { purgeResolvedStripeCheckItems } = await import("./stripeCheck/state");
  const oldStripeCheckItems = await purgeResolvedStripeCheckItems(now);

  // Seed invites (launch Phase 13, increment 4): expire those past their
  // time, and clear an address once its window is over (lib/seedInvites.ts).
  const { runSeedInviteRetention } = await import("./seedInvites");
  const invites = await runSeedInviteRetention(now);

  return {
    oldStripeCheckItemsDeleted: oldStripeCheckItems,
    expiredEmailTokensDeleted: expiredEmailTokens.length,
    expiredPasswordTokensDeleted: expiredPasswordTokens.length,
    oldSearchHistoryDeleted: oldSearchHistory.length,
    oldGenerationCostsDeleted: oldCosts.length,
    oldWebhookAuditDeleted: oldAudit.length,
    oldProcessedEventsDeleted: oldEvents.length,
    oldPermissionEventsDeleted: oldPermissions.length,
    oldAttemptConsentsCleared: oldConsents.length,
    releasedHandlesDeleted: releasedHandles.length,
    invitesExpired: invites.invitesExpired,
    inviteAddressesCleared: invites.inviteAddressesCleared,
    oldAccountSpendingDeleted: oldAccountCosts.length + oldSpendAlerts.length + oldReturns.length,
    oldHealthTransitionsDeleted: oldHealth.length,
  };
}
