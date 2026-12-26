import { ipFromRequest } from "../lib/transientRenderLog";
import { Router, type IRouter, type Request, type Response } from "express";
import { retireMemberListTokensOnAddressChange } from "../lib/emailChoices";
import { endWaitingEmailChange } from "../lib/emailChange";
import { endSignupLinks } from "../lib/signupLink";
import { z } from "zod";
import * as Sentry from "@sentry/node";
import { db, usersTable, sessionsTable } from "@workspace/db";
import { factsTable, commentsTable, adminConfigTable, featureFlagsTable, userGenerationCostsTable, membershipEntitlementsTable, entitlementSourceDisputesTable, membershipHistoryTable, asyncJobsTable, stripeWebhookAuditTable, factTaxonomyRunsTable } from "@workspace/db/schema";
import { eq, desc, count, ilike, sql, and, or, inArray, isNull, asc, gt, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { withoutLinkCredentials } from "../lib/adminEmailView";
import { destroyParkedSessions } from "../lib/auth";
import { requireRole } from "../middlewares/tierMiddleware";
import { backfillEmbeddings } from "../lib/embeddings";
import { ATTENTION_COUNT_COLUMNS, ATTENTION_PREDICATES, ATTENTION_REASONS, ATTENTION_REASONS_COLUMN, approvedFact, attentionReasonOf } from "../lib/factAttention";
import { enqueueJob, USE_CONFIGURED_MAX_ATTEMPTS } from "../lib/asyncJobs";
import { emailRetryReset } from "../lib/email";
import { laneHealth, queueHealth, queueHealthJobs, skipReasonOf } from "../lib/queueHealth";
import { isNcmecReservedConfigKey, NCMEC_RESERVED_KEY_REFUSAL } from "../lib/moderation/ncmecConfig";
import { READ_ONLY_CONFIG_KEY } from "../lib/readOnlyMode";
import { RENDER_APPROVAL_AUDIT_KEY } from "../lib/renderApprovalAudit";
import { storedFileDeletionHealth } from "../lib/storedFileDeletions";
import { copyWorkHealth } from "../lib/pictureCopies/work";
import { CODE_OWNED_AI_SETTING_REFUSAL, isCodeOwnedAiConfigKey, withoutCodeOwnedAiSettings } from "../lib/codeOwnedPrompts";
import { checkSharedRateLimit } from "../lib/sharedRateLimiter";
import { pageParams } from "../lib/pageParams";
import { bounded, intId, int, pageQuery, qBool, qInt, qSearch, text, textId, posInt, idParams, userIdParams, qPage } from "../lib/adminInputBounds";
import {
  checkPersonalName,
  FACT_TEXT_EDIT_CODES,
  humorNoteSaveSchema,
} from "@workspace/api-zod";
import { type AuthenticatedRequest } from "../middlewares/authMiddleware";
import { normalizeFactTemplateForStorage } from "../lib/normalizeFactTemplateForStorage";
import { approveComment, rejectComment, deleteComment, TRUST_THRESHOLD } from "../lib/comments/lifecycle";
import { recordAdminAction } from "../lib/adminActions";
import { publishFactChanges, discardFactChanges, deactivateFact, reactivateFact, deleteFact, factHasUnpublishedChanges, type AttachedContent, type FactLifecycleResult } from "../lib/factLifecycle";
import { FACT_HASHTAG_LIMIT, FACT_HISTORY_LIMIT, factHistory, factSheet, saveFactHashtags, saveFactHumorNote } from "../lib/factSheet";
import { factEnrichmentPayload } from "../lib/enrichmentJobs";
import { bulkRunStatus, estimateBulkAction, recentBulkRuns, startBulkAction } from "../lib/factBulk";
import { FACT_BULK_ACTIONS, FACT_BULK_MAX_FACTS, HUMOR_NOTE_MAX_CHARS, factBulkActionOf, type FactBulkAction } from "@workspace/api-zod";
import { getAllConfig, bustConfigCache, getPublicConfig } from "../lib/adminConfig";
import { CODE_SETTINGS } from "../lib/codeSettings";
import { SETTINGS_LEVERS, classifySettingKey, leverFor, validateLeverValue } from "../lib/settingsRegistry";

import { effectiveTierExpr } from "../lib/membershipState";
import { driftedMembershipUsers } from "../lib/membershipGraceSweep";
import { graceSweepHealth } from "../lib/membershipSchedules";
import { refreshSubscriptionSource } from "../lib/membershipRefresh";
import {
  hasQualifyingLifetimeSource,
  recomputeMembership,
  applyAdminGrant,
  writeAdminRevocation,
} from "../lib/membershipSources";
import { authorizeAdminGrant, authorizeAdminRevocation } from "../lib/entitlementVerification";
import {
  acquireAdminPopulationLock,
  assertAdminPopulationSurvives,
  assertNotSelfDemotion,
  respondToGuardError,
} from "../lib/adminLockoutGuard";
import { isReachableAdminSql, isRealAdminSql } from "../lib/adminIdentity";
import { effectiveMayTestPurchase } from "../lib/testPurchasePermission";
import { adminMemberColumns, adminMemberView, loadAdminMember } from "../lib/adminMemberView";
import { memberChanges, recordMemberAction } from "../lib/memberAudit";
import {
  getAllTierFeatureMatrix,
} from "../lib/featureAccess";
import { getSiteBaseUrl } from "../lib/siteUrl";
import { exportUserData, runRetentionWindowJobs } from "../lib/dataLifecycle";
import { validateVisualStrategyOverridePersistence } from "../lib/imagePrompt/promptBudget";
import { logger } from "../lib/logger";
import { HEAT_ADMIN_COLUMNS } from "../lib/heat";
import { friendPhotoCounts } from "../lib/memberPictures/friendPhoto";
import { vendorCleanupCounts } from "../lib/vendorCleanup";
import { stripeDriver } from "../lib/stripeDriver.js";
import { adminPurgeNow, pendingDeletion, purgeNowBody } from "../lib/accountDeletion";
import { listCreditPurchases } from "../lib/credits/purchases";
import { appEnvironment, isProductionEnv } from "../lib/env";

/**
 * The human-readable label an admin action is attributed by.
 *
 * First NON-BLANK candidate, not first non-null: the admin edit route accepts a
 * whitespace-only display name, and `??` would pick that over a perfectly good
 * email — which `authorizeAdminGrant` then trims to empty and rejects, turning
 * grant, revoke and Legendary user-creation into 500s. Returns "" when nothing
 * readable exists, which those constructors reject deliberately; the raw id is
 * never a fallback, since no internal id may reach an admin-visible surface.
 */
export function adminLabel(actor: { displayName?: string | null; email?: string | null }): string {
  return [actor.displayName, actor.email].find((v) => (v ?? "").trim() !== "")?.trim() ?? "";
}

const router: IRouter = Router();

/**
 * Shim for backwards-compatibility.
 * Delegates to requireRole("admin") — the single source of admin gating.
 */
export const requireAdmin = requireRole("admin");

router.get("/admin/stats", requireAdmin, bounded(), async (_req: Request, res: Response) => {
  const [[{ totalFacts }], [{ totalUsers }]] = await Promise.all([
    db.select({ totalFacts: count() }).from(factsTable).where(eq(factsTable.isActive, true)),
    db.select({ totalUsers: count() }).from(usersTable).where(eq(usersTable.isActive, true)),
  ]);
  res.json({ totalFacts, totalUsers });
});

/** Results per page of the member search; the page shows them with Show more. */
const MEMBER_SEARCH_PAGE = 25;

/** `ilike` text matching `q` anywhere, with LIKE's own wildcards taken literally. */
function containsPattern(q: string): string {
  return `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

// GET /admin/users?search=&offset=&limit= — the member search (plan
// PLAN_ADMIN_USERS_SUPPORT.md, increment 1). Nothing is listed until something
// is typed: a blank search answers no members. From the first character it
// matches the email (current or pending), the display, first or last name, the
// handle (with or without its @), the user id and the Stripe customer id.
// Every account is searched, a purge-reserved one included, and comes back
// tagged by its own fields. Newest first, `limit` at a time from `offset`.
router.get("/admin/users", requireAdmin, bounded({
  query: z.strictObject({ ...pageQuery(), search: qSearch.optional() }),
}), async (req: Request, res: Response) => {
  const { offset, limit } = pageParams(req.query, MEMBER_SEARCH_PAGE);
  const search = String(req.query["search"] ?? "").trim();
  if (!search) {
    res.json({ users: [], total: 0, offset, limit });
    return;
  }
  const like = containsPattern(search);
  const handleLike = containsPattern(search.replace(/^@/, ""));
  const where = or(
    ilike(usersTable.email, like),
    ilike(usersTable.pendingEmail, like),
    ilike(usersTable.displayName, like),
    ilike(usersTable.firstName, like),
    ilike(usersTable.lastName, like),
    ilike(usersTable.handle, handleLike),
    sql`${usersTable.id}::text ilike ${like}`,
    ilike(usersTable.stripeCustomerId, like),
  );

  // The effective tier, not the stored one (lib/adminMemberView.ts).
  const [users, [{ total }]] = await Promise.all([
    db
      .select(adminMemberColumns())
      .from(usersTable)
      .where(where)
      .orderBy(desc(usersTable.createdAt), asc(usersTable.id))
      .limit(limit)
      .offset(offset),
    db.select({ total: count() }).from(usersTable).where(where),
  ]);

  res.json({ users: users.map((u) => adminMemberView(u)), total, offset, limit });
});

// GET /admin/users/:id — one member, for the member modal opened by link
// (`/admin/users?member=<id>`) and refreshed after an action.
router.get("/admin/users/:id", requireAdmin, bounded({
  params: userIdParams,
}), async (req: Request, res: Response) => {
  const user = await loadAdminMember(String(req.params["id"] ?? ""));
  if (!user) { res.status(404).json({ error: "User not found" }); return; }
  res.json({ user });
});

router.patch("/admin/users/:id", requireAdmin, bounded({
  params: userIdParams,
  body: z.strictObject({
    isAdmin: z.boolean().optional(),
    adminNotifications: z.boolean().optional(),
    disputeNotifications: z.boolean().optional(),
    mayTestPurchase: z.boolean().optional(),
    // Ignored by the handler when sent (withdrawn edit); still accepted so a stale client is not refused.
    isActive: z.boolean().optional(),
    membershipTier: text(40).optional(),
    displayName: text(200).nullable().optional(),
    firstName: text(200).nullable().optional(),
    lastName: text(200).nullable().optional(),
    email: text(320).nullable().optional(),
    pronouns: text(200).optional(),
    monthlyGenerationLimitOverrideUsd: z.union([z.number().min(-1_000_000_000).max(1_000_000_000), text(40)]).nullable().optional(),
  }),
}), async (req: Request, res: Response) => {
  const id = String(req.params["id"] ?? "");
  const body = req.body as Record<string, unknown>;

  const updates: Record<string, unknown> = {};
  // isActive is no longer an admin edit (launch Phase 5, Increment 7a):
  // removal is suspension or deletion. Ignored if sent.
  if (typeof body["isAdmin"] === "boolean") updates.isAdmin = body["isAdmin"];
  if (typeof body["adminNotifications"] === "boolean") updates.adminNotifications = body["adminNotifications"];
  if (typeof body["disputeNotifications"] === "boolean") updates.disputeNotifications = body["disputeNotifications"];
  // "May make test purchases" (Issue #1604): an explicit choice only. Admin-only
  // by this route's requireAdmin; no member-facing route accepts it.
  if (typeof body["mayTestPurchase"] === "boolean") updates.mayTestPurchase = body["mayTestPurchase"];
  // nsfwModeEnabled is withdrawn (launch Phase 5, S13): ignored if sent.
  if (body["displayName"] !== undefined) {
    // The shared name rule applies to admin edits too (identity-flow Phase 2).
    if (body["displayName"]) {
      const checked = checkPersonalName(body["displayName"]);
      if (!checked.ok) {
        res.status(400).json({ error: checked.error });
        return;
      }
      updates.displayName = checked.value;
    } else {
      updates.displayName = null;
    }
  }
  // First and last name (plan PLAN_ADMIN_USERS_SUPPORT.md, increment 3): the
  // same name rule; blank clears it.
  for (const key of ["firstName", "lastName"] as const) {
    if (body[key] === undefined) continue;
    if (body[key] === null || body[key] === "") { updates[key] = null; continue; }
    const checked = checkPersonalName(body[key]);
    if (!checked.ok) {
      res.status(400).json({ error: `${key === "firstName" ? "First name" : "Last name"}: ${checked.error}` });
      return;
    }
    updates[key] = checked.value;
  }
  if (body["email"] !== undefined) updates.email = body["email"] ? String(body["email"]).trim().toLowerCase() : null;
  // `membershipTier` is deliberately NOT accepted here. It is derived from
  // entitlement sources, and accepting it would let an admin write a value the
  // next recompute silently reverts — the failure mode being that the change
  // appears to work and then does not. Comping a membership is
  // POST /admin/users/:id/grant-lifetime, which writes an entitlement.
  if (body["pronouns"] !== undefined) {
    const p = String(body["pronouns"]).trim();
    if (p.length > 0 && p.length <= 80) updates.pronouns = p;
  }
  if ("monthlyGenerationLimitOverrideUsd" in body) {
    if (body["monthlyGenerationLimitOverrideUsd"] === null || body["monthlyGenerationLimitOverrideUsd"] === "") {
      updates.monthlyGenerationLimitOverrideUsd = null;
    } else {
      const parsed = parseFloat(String(body["monthlyGenerationLimitOverrideUsd"]));
      if (!isNaN(parsed) && parsed >= 0) {
        updates.monthlyGenerationLimitOverrideUsd = String(parsed);
      }
    }
  }

  // ── Lockout guards ──────────────────────────────────────────────────────
  // One edit here can remove an admin's console access: clearing isAdmin, the
  // only grant since launch Phase 18 (Q38: 1). (Suspension and deletion, the
  // other two, have their own routes under the same guard.)
  const demoting = updates.isAdmin === false;

  // Self-demotion doesn't need the population lock or a DB read — `demoting`
  // comes straight from the request body, so it can't be stale.
  if (demoting) {
    try {
      // An admin may not remove their own admin flag. Checked before the
      // population count, so the error names the real reason.
      assertNotSelfDemotion(req.user?.id, id);
    } catch (err) {
      if (respondToGuardError(err, res)) return;
      throw err;
    }
  }

  if (Object.keys(updates).length === 0) {
    res.status(400).json({ error: "No valid fields to update" });
    return;
  }


  let updated;
  try {
    [updated] = await db.transaction(async (tx) => {
    // The lock FIRST — before reading anything the removal decision depends
    // on. Round 4 of PR #425's review found a removal check reading
    // the target's email/isAdmin before this transaction even opened: a
    // concurrent admin-mutating transaction could change that row between the
    // read and the lock, so the DECISION of whether to guard at all could be
    // made from data that was already stale by the time it was used — not
    // just the count afterward, which the lock already protected.
    await acquireAdminPopulationLock(tx);

    // The row as it stands, locked, for the audit record's before values
    // (PLAN_ADMIN_USERS_SUPPORT.md).
    const [current] = await tx
      .select()
      .from(usersTable)
      .where(eq(usersTable.id, id))
      .for("update");
    if (!current) return [undefined];
    const previousMayTestPurchase = effectiveMayTestPurchase(current);

    const previousEmail = updates.email !== undefined ? (current.email ?? null) : null;

    // The lock, the count, and the write are ONE transaction. Splitting them
    // leaves the race the guard exists to close: at READ COMMITTED two
    // transactions removing DIFFERENT admin rows both read a count of two and
    // both commit, because the rows they write don't overlap.
    if (demoting) {
      await assertAdminPopulationSurvives(tx, id);
    }

    const [row] = await tx
      .update(usersTable)
      .set(updates)
      .where(eq(usersTable.id, id))
      .returning();
    // Ceasing to be an administrator destroys any of their sessions parked in
    // a support viewing, in this transaction (PR #1671 round 1).
    if (row && demoting) await destroyParkedSessions(tx, id, "operator_not_admin");
    if (row && updates.mayTestPurchase !== undefined) {
      logger.info(
        { adminId: req.user?.id, userId: id, before: previousMayTestPurchase, after: effectiveMayTestPurchase(row) },
        "admin changed 'may make test purchases'",
      );
    }
    // The old address's unsubscribe links end with it (launch Phase 12).
    if (row && updates.email !== undefined) {
      await retireMemberListTokensOnAddressChange(tx, id, previousEmail, updates.email as string | null);
      // So do its sign-up links, which would sign in whoever holds it (Issue
      // #2104), and a waiting email change, whose link would undo this one (#2088).
      if (updates.email !== previousEmail) {
        await endSignupLinks(tx, id);
        await endWaitingEmailChange(tx, id);
      }
    }
    // Who changed what, with its values before and after, in this transaction
    // (PLAN_ADMIN_USERS_SUPPORT.md, "History recording"). A save that changed
    // nothing records nothing.
    const changes = memberChanges(current as Record<string, unknown>, updates);
    if (row && Object.keys(changes).length > 0) {
      await recordMemberAction(tx, { memberId: id, actorId: req.user?.id, action: "member_edit", detail: { changes } });
    }

    return [row];
    });
  } catch (err) {
    if (respondToGuardError(err, res)) return;
    throw err;
  }

  if (!updated) {
    res.status(404).json({ error: "User not found" });
    return;
  }

  res.json({ success: true, user: await loadAdminMember(id) });
});

router.get("/admin/administrators", requireAdmin, bounded(), async (_req: Request, res: Response) => {
  const admins = await db
    .select({
      id: usersTable.id,
      displayName: usersTable.displayName,
      email: usersTable.email,
      adminNotifications: usersTable.adminNotifications,
      disputeNotifications: usersTable.disputeNotifications,
      isActive: usersTable.isActive,
    })
    .from(usersTable)
    // All three grant mechanisms, not the stored column alone. This listing is
    // what an operator looks at to answer "how many admins do we have?" before
    // demoting someone, so showing them a subset of the real population is
    // exactly the wrong place to be approximate.
    .where(isRealAdminSql())
    .orderBy(usersTable.displayName);
  res.json({ administrators: admins });
});

router.delete("/admin/users/:id", requireAdmin, bounded({
  params: userIdParams,
  query: z.strictObject({ hard: qBool.optional() }),
}), async (req: Request, res: Response) => {
  const id = String(req.params["id"] ?? "");
  if (!id) { res.status(400).json({ error: "Invalid user id" }); return; }

  const hard = req.query["hard"] === "true";

  // ── Hard delete: the account deletion engine, purging now ───────────────
  // One engine owns every account deletion (launch Phase 5, plan S14): the
  // request is accepted under the admin population lock (never the last
  // administrator), the person's subscriptions are cancelled, and the purge
  // runs at once unless a billing dispute holds it. A failed stage is
  // recorded and the hourly worker resumes it.
  if (hard) {
    try {
      assertNotSelfDemotion(req.user?.id, id);
      // An admin's removal: a request the member already made becomes the
      // admin's, so their comments, submissions and reactions go too.
      const outcome = await adminPurgeNow(id, { takeOver: true, actorId: req.user?.id ?? null });
      if (outcome.status === "not_found") { res.status(404).json({ error: "User not found" }); return; }
      res.json(purgeNowBody(outcome.stage));
    } catch (err) {
      if (respondToGuardError(err, res)) return;
      logger.error({ err, userId: id }, "[hard-delete] engine stage failed; the worker retries it");
      const pending = await pendingDeletion(id).catch(() => null);
      res.status(500).json({ error: err instanceof Error ? err.message : "Deletion failed", stage: pending?.stage ?? "unknown" });
    }
    return;
  }

  // The soft delete is retired (launch Phase 5, Increment 7a): an account is
  // removed by suspension, or deleted through the engine above.
  res.status(400).json({ error: "Soft delete is retired: suspend the account, or delete it with ?hard=true." });
});

// GET /admin/users/:id/membership — full membership status for a user
router.get("/admin/users/:id/membership", requireAdmin, bounded({
  params: userIdParams,
}), async (req: Request, res: Response) => {
  const id = String(req.params["id"] ?? "");
  try {
    const [lifetimeRows, subRows, historyRows] = await Promise.all([
      // A lifetime PURCHASE and an admin GRANT are now different source types,
      // where the old schema conflated them: a comp was a lifetime row with a
      // synthesized payment-intent id and amount 0. This screen shows both, and
      // says which is which.
      db.select({
        id: membershipEntitlementsTable.id,
        userId: membershipEntitlementsTable.userId,
        sourceType: membershipEntitlementsTable.sourceType,
        stripePaymentIntentId: membershipEntitlementsTable.providerRef,
        amount: membershipEntitlementsTable.amount,
        currency: membershipEntitlementsTable.currency,
        status: membershipEntitlementsTable.lifecycleStatus,
        isMembershipProduct: membershipEntitlementsTable.isMembershipProduct,
        disputeLossRevokedAt: membershipEntitlementsTable.disputeLossRevokedAt,
        grantedByAdminId: membershipEntitlementsTable.grantedByAdminId,
        grantedByAdminLabel: membershipEntitlementsTable.grantedByAdminLabel,
        grantReason: membershipEntitlementsTable.grantReason,
        revokedByAdminLabel: membershipEntitlementsTable.revokedByAdminLabel,
        revokedReason: membershipEntitlementsTable.revokedReason,
        revokedAt: membershipEntitlementsTable.revokedAt,
        createdAt: membershipEntitlementsTable.createdAt,
      })
        .from(membershipEntitlementsTable)
        .where(and(
          eq(membershipEntitlementsTable.userId, id),
          or(
            eq(membershipEntitlementsTable.sourceType, "stripe_lifetime_payment"),
            eq(membershipEntitlementsTable.sourceType, "admin_grant"),
          ),
        ))
        .orderBy(desc(membershipEntitlementsTable.createdAt))
        .limit(5),
      db.select().from(membershipEntitlementsTable)
        .where(and(
          eq(membershipEntitlementsTable.userId, id),
          eq(membershipEntitlementsTable.sourceType, "stripe_subscription"),
        ))
        .orderBy(desc(membershipEntitlementsTable.createdAt))
        .limit(1),
      (() => {
        const adminUsers = alias(usersTable, "admin_users");
        return db.select({
          id: membershipHistoryTable.id,
          event: membershipHistoryTable.event,
          plan: membershipHistoryTable.plan,
          amount: membershipHistoryTable.amount,
          currency: membershipHistoryTable.currency,
          createdAt: membershipHistoryTable.createdAt,
          stripePaymentIntentId: membershipHistoryTable.stripePaymentIntentId,
          stripeInvoiceId: membershipHistoryTable.stripeInvoiceId,
          stripeDisputeId: membershipHistoryTable.stripeDisputeId,
          performedByAdminId: membershipHistoryTable.performedByAdminId,
          performedByAdminDisplayName: adminUsers.displayName,
          performedByAdminEmail: adminUsers.email,
        }).from(membershipHistoryTable)
          .leftJoin(adminUsers, eq(membershipHistoryTable.performedByAdminId, adminUsers.id))
          .where(eq(membershipHistoryTable.userId, id))
          .orderBy(desc(membershipHistoryTable.createdAt))
          .limit(30);
      })(),
    ]);

    // The shape this endpoint has always returned, rebuilt from the entitlement
    // source so the admin client contract is unchanged — same pattern as
    // GET /stripe/subscription.
    const subSource = subRows[0] ?? null;
    const appSub = subSource
      ? {
          id: subSource.id,
          userId: subSource.userId,
          stripeSubscriptionId: subSource.providerRef,
          plan: subSource.plan,
          status: subSource.lifecycleStatus,
          currentPeriodEnd: subSource.currentPeriodEnd,
          cancelAtPeriodEnd: subSource.cancelAtPeriodEnd ?? false,
          createdAt: subSource.createdAt,
          updatedAt: subSource.updatedAt,
        }
      : null;

    let stripeSub: Record<string, unknown> | null = null;
    if (appSub?.stripeSubscriptionId) {
      const result = await db.execute(
        // Since basil the period lives on the subscription item, so the mirror's
        // subscription-level columns are null for any newer subscription; read
        // the first item's period when they are (as stripeStorage.ts does).
        sql`SELECT s.id, s.status,
              COALESCE(s.current_period_start, (s._raw_data->'items'->'data'->0->>'current_period_start')::integer) AS current_period_start,
              COALESCE(s.current_period_end, (s._raw_data->'items'->'data'->0->>'current_period_end')::integer) AS current_period_end,
              s.cancel_at_period_end, s.canceled_at, s.created
            FROM stripe.subscriptions s WHERE s.id = ${appSub.stripeSubscriptionId} LIMIT 1`,
      );
      stripeSub = (result.rows[0] as Record<string, unknown>) ?? null;
    }

    const { getConfigStringRaw } = await import("../lib/adminConfig");
    const liveMode = (await getConfigStringRaw("stripe_live_mode", "false")) === "true";

    res.json({
      // Qualification, not existence: a refunded purchase keeps its row.
      isLifetime: await hasQualifyingLifetimeSource(id),
      // Separate from `isLifetime` on purpose. Revoking only ever acts on an
      // active admin grant, so the client needs to know about THAT source
      // specifically — a paid lifetime purchase also makes `isLifetime` true and
      // has nothing for revoke to act on.
      hasActiveAdminGrant: lifetimeRows.some(
        (row) => row.sourceType === "admin_grant" && row.status === "active",
      ),
      lifetimeEntitlement: lifetimeRows[0] ?? null,
      appSubscription: appSub,
      stripeSub,
      history: historyRows,
      liveMode,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to fetch membership data";
    res.status(500).json({ error: msg });
  }
});

// GET /admin/refunds-disputes — paginated list of refund/dispute events from membership_history
// Returns rows for events: refund, partial_refund, dispute_opened, dispute_won,
// dispute_lost, dispute_closed.
// Joined with the users table so the UI can display who was affected without a second round-trip.
/**
 * GET /admin/membership/grace-sweep — the sweep's status at BOTH altitudes.
 *
 * `health` is the aggregate: cadence, staleness, whether it is past its alert
 * threshold, and the last error. `drifted` is the per-item disposition: the
 * users whose stored tier currently disagrees with what the read path enforces,
 * i.e. exactly what a sweep that partially converged and then failed left
 * behind.
 *
 * Nothing here is an access bug. `effectiveTierExpr` demotes these users on
 * every request already; what this reports is a projection lag, which is
 * precisely why it needs a surface rather than an alarm.
 *
 * Rate-limited like its `queue-health` sibling above: `requireAdmin` bounds
 * *who* can call this, not how often — an authenticated or compromised admin
 * session could otherwise re-run `driftedMembershipUsers()`'s full active-user
 * scan on every request. Same family/shape as `admin.queue-health`.
 */
router.get("/admin/membership/grace-sweep", requireAdmin, bounded(), async (req: Request, res: Response) => {
  try {
    const rateLimit = await checkSharedRateLimit(
      { endpoint: "admin.membership.grace-sweep", ip: ipFromRequest(req), userId: req.user?.id ?? null },
      { limit: 60, windowMs: 60_000 },
    );
    if (!rateLimit.allowed) { res.status(429).json({ error: "Too many requests" }); return; }

    const [health, drifted] = await Promise.all([
      graceSweepHealth(),
      driftedMembershipUsers(),
    ]);
    // `driftedCount` is the UNCAPPED total, not the length of the sample. A cap
    // reported as the total is a silent truncation, and this surface exists to
    // tell an operator the real backlog.
    res.json({
      health,
      drifted: drifted.users,
      driftedCount: drifted.total,
      driftedTruncated: drifted.truncated,
    });
  } catch (err) {
    logger.error({ err }, "[admin] grace sweep status query failed");
    res.status(503).json({ error: "Could not read grace sweep status" });
  }
});

router.get("/admin/refunds-disputes", requireAdmin, bounded({
  query: z.strictObject({ page: qPage.optional(), limit: qInt(1, 100).optional(), search: qSearch.optional(), event: text(200).optional() }),
}), async (req: Request, res: Response) => {
  const REFUND_DISPUTE_EVENTS = [
    "refund",
    // A partial refund is a real refund event with its own durable history row
    // (it deliberately leaves the entitlement active). Omitting it here hid it
    // from the one surface dedicated to refunds while it sat in the database.
    "partial_refund",
    "dispute_opened",
    "dispute_won",
    "dispute_lost",
    "dispute_closed",
  ] as const;

  const page = Math.max(1, parseInt(String(req.query["page"] ?? "1"), 10));
  const limit = Math.min(100, Math.max(1, parseInt(String(req.query["limit"] ?? "50"), 10)));
  const offset = (page - 1) * limit;
  const search = String(req.query["search"] ?? "").trim();

  // Event filter: comma-separated list, falling back to all refund/dispute events.
  const rawEvent = String(req.query["event"] ?? "").trim();
  const requestedEvents = rawEvent
    ? rawEvent.split(",").map((e) => e.trim()).filter((e): e is typeof REFUND_DISPUTE_EVENTS[number] =>
        (REFUND_DISPUTE_EVENTS as readonly string[]).includes(e),
      )
    : [...REFUND_DISPUTE_EVENTS];
  const eventList = requestedEvents.length > 0 ? requestedEvents : [...REFUND_DISPUTE_EVENTS];

  const eventFilter = inArray(membershipHistoryTable.event, eventList);
  const searchFilter = search
    ? sql`(${usersTable.email} ilike ${`%${search}%`} OR ${usersTable.displayName} ilike ${`%${search}%`} OR ${usersTable.id}::text ilike ${`%${search}%`})`
    : undefined;
  const where = searchFilter ? and(eventFilter, searchFilter) : eventFilter;

  try {
    const { getConfigStringRaw } = await import("../lib/adminConfig");
    const liveMode = (await getConfigStringRaw("stripe_live_mode", "false")) === "true";

    const [rows, [{ total }]] = await Promise.all([
      db
        .select({
          id: membershipHistoryTable.id,
          createdAt: membershipHistoryTable.createdAt,
          event: membershipHistoryTable.event,
          plan: membershipHistoryTable.plan,
          amount: membershipHistoryTable.amount,
          currency: membershipHistoryTable.currency,
          stripePaymentIntentId: membershipHistoryTable.stripePaymentIntentId,
          stripeSubscriptionId: membershipHistoryTable.stripeSubscriptionId,
          stripeInvoiceId: membershipHistoryTable.stripeInvoiceId,
          stripeDisputeId: membershipHistoryTable.stripeDisputeId,
          userId: membershipHistoryTable.userId,
          userEmail: usersTable.email,
          userDisplayName: usersTable.displayName,
        })
        .from(membershipHistoryTable)
        .leftJoin(usersTable, eq(membershipHistoryTable.userId, usersTable.id))
        .where(where)
        .orderBy(desc(membershipHistoryTable.createdAt))
        .limit(limit)
        .offset(offset),
      db
        .select({ total: count() })
        .from(membershipHistoryTable)
        .leftJoin(usersTable, eq(membershipHistoryTable.userId, usersTable.id))
        .where(where),
    ]);

    res.json({ rows, total, page, limit, liveMode, eventTypes: REFUND_DISPUTE_EVENTS });
  } catch (err) {
    logger.error({ err }, "[admin] refunds-disputes error");
    const msg = err instanceof Error ? err.message : "Failed to load refunds and disputes";
    res.status(500).json({ error: msg });
  }
});

// GET /admin/credit-purchases — each paid purchase of credits (a pack, or a
// membership invoice that granted them) with the credits it granted, how many
// are unspent, and the suggested refund (launch Phase 7, plan §5, Q7: 1). Read
// only: the operator issues a refund in Stripe.
router.get("/admin/credit-purchases", requireAdmin, bounded({
  query: z.strictObject({ page: qPage.optional(), limit: qInt(1, 100).optional(), search: qSearch.optional() }),
}), async (req: Request, res: Response) => {
  const page = Math.max(1, parseInt(String(req.query["page"] ?? "1"), 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(String(req.query["limit"] ?? "25"), 10) || 25));
  const search = String(req.query["search"] ?? "").trim();
  try {
    const { rows, total } = await listCreditPurchases({ search, page, limit });
    res.setHeader("Cache-Control", "no-store");
    res.json({ rows, total, page, limit });
  } catch (err) {
    logger.error({ err }, "[admin] credit-purchases error");
    res.status(500).json({ error: "Failed to load Hypium purchases" });
  }
});

// POST /admin/users/:id/grant-lifetime — comp a membership
//
// W1b: an admin comp is an ENTITLEMENT with an actor, a label and a reason —
// never a payment. What this replaces inserted a `lifetime_entitlements` row
// with a synthesized payment-intent id (`admin_grant_<timestamp>_<random>`),
// `stripeCustomerId: "admin_grant"` and `amount: 0`, which is indistinguishable
// from a real purchase in any payment audit, and then set the tier by hand.
router.post("/admin/users/:id/grant-lifetime", requireAdmin, bounded({
  params: userIdParams,
  body: z.strictObject({ reason: text(5000).optional() }),
}), async (req: Request, res: Response) => {
  const id = String(req.params["id"] ?? "");
  try {
    const [userRows] = await Promise.all([
      db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.id, id)).limit(1),
    ]);
    if (!userRows[0]) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    const actor = req.user!;
    // The only constructor for a grant. It throws rather than returning a
    // partial record, so a blank actor or reason cannot reach the database and
    // be discovered at a constraint — or not at all, if a future writer bypasses
    // the constraint's shape.
    const grant = authorizeAdminGrant({
      userId: id,
      grantedByAdminId: actor.id,
      // Never the raw admin id: a raw internal id may not reach any
      // admin-visible surface, and `authorizeAdminGrant` rejects a blank label
      // rather than let the write proceed with nothing human-readable to show.
      grantedByAdminLabel: adminLabel(actor),
      grantReason: String((req.body as Record<string, unknown>)?.["reason"] ?? "").trim() ||
        "Comped by an administrator",
    });

    // The entitlement row, its history event and the derived-tier recompute,
    // in one transaction (lib/membershipSources.ts).
    const outcome = await applyAdminGrant(grant);

    if (!outcome.created) {
      // The partial unique index on active admin grants makes a duplicate
      // submission — or a retry after an uncertain response — a no-op rather
      // than a second qualifying row that would survive a later revoke.
      res.status(400).json({ error: "User already has an active admin grant" });
      return;
    }

    res.json({ success: true, user: await loadAdminMember(id) });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Grant failed";
    res.status(500).json({ error: msg });
  }
});

// POST /admin/users/:id/revoke-lifetime — revoke an admin grant
//
// W1b's revocation clause: the grant is marked revoked WITH provenance, never
// deleted. Deleting it — which is what this replaces — destroys the record that
// a human granted and a human took it away, and history is append-only.
router.post("/admin/users/:id/revoke-lifetime", requireAdmin, bounded({
  params: userIdParams,
  body: z.strictObject({ reason: text(5000).optional() }),
}), async (req: Request, res: Response) => {
  const id = String(req.params["id"] ?? "");
  try {
    const actor = req.user!;
    const revocation = authorizeAdminRevocation({
      revokedByAdminId: actor.id,
      // Never the raw admin id — same reasoning as the grant path above.
      revokedByAdminLabel: adminLabel(actor),
      revokedReason: String((req.body as Record<string, unknown>)?.["reason"] ?? "").trim() ||
        "Revoked by an administrator",
    });

    const outcome = await db.transaction(async (tx) => {
      const { revoked } = await writeAdminRevocation(tx, id, revocation);
      if (!revoked) return { revoked: false as const };

      await tx.insert(membershipHistoryTable).values({
        userId: id,
        event: "admin_revoke",
        performedByAdminId: actor.id,
      });
      await recomputeMembership(tx, id);
      return { revoked: true as const };
    });

    if (!outcome.revoked) {
      res.status(400).json({ error: "User does not have an active admin grant" });
      return;
    }

    res.json({ success: true, user: await loadAdminMember(id) });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Revoke failed";
    res.status(500).json({ error: msg });
  }
});

// POST /admin/users (Add User) is removed (David, 2026-12-05: "Users must
// sign up"; PLAN_ADMIN_USERS_SUPPORT.md increment 1). An account exists only
// because a person signed up; bringing someone in is the Invites page's job.

// Column projection for the facts list.
const FACT_LIST_COLUMNS = {
  id: factsTable.id,
  text: factsTable.text,
  canonicalText: factsTable.canonicalText,
  isActive: factsTable.isActive,
  upvotes: factsTable.upvotes,
  downvotes: factsTable.downvotes,
  score: factsTable.score,
  wilsonScore: factsTable.wilsonScore,
  commentCount: factsTable.commentCount,
  shareCount: factsTable.shareCount,
  submittedById: factsTable.submittedById,
  splitTokenIndex: factsTable.splitTokenIndex,
  createdAt: factsTable.createdAt,
  updatedAt: factsTable.updatedAt,
  // Read from the stored taxonomy itself: the projection column is no longer
  // written (2.1b) and is dropped in 2.1c.
  primaryArchetype: sql<string | null>`(${factsTable.enrichment} ->> 'primaryArchetype')`,
  enrichmentStatus: factsTable.enrichmentStatus,
  hasEmbedding: sql<boolean>`(${factsTable.embedding} IS NOT NULL)`,
  hasEnrichment: sql<boolean>`(${factsTable.enrichment} IS NOT NULL)`,
  hasUnpublishedChanges: factHasUnpublishedChanges,
  ...HEAT_ADMIN_COLUMNS,
} as const;

// The Facts list, newest first or hottest first (`sort=heat`, Issue #1616): approved facts only, live or deactivated
// (plan PLAN_FACT_LIFECYCLE_REBUILD.md, item 18; a staging fact is the
// moderation screen's), filtered by visibility, search and a needs-attention
// reason (2C). The response carries one count per reason, computed by the
// same predicates the filter uses (lib/factAttention.ts) over the same
// approved facts, and each row's own reasons. A search that is a whole
// number also matches that fact id.
router.get("/admin/facts", requireAdmin, bounded({
  query: z.strictObject({ page: qPage.optional(), limit: qInt(1, 100).optional(), search: qSearch.optional(), attention: text(60).optional(), sort: text(40).optional(), visibility: text(40).optional(), inactive: text(10).optional() }),
}), async (req: Request, res: Response) => {
  const page = Math.max(1, parseInt(String(req.query["page"] ?? "1"), 10));
  const limit = Math.min(100, Math.max(1, parseInt(String(req.query["limit"] ?? "50"), 10)));
  const offset = (page - 1) * limit;
  const filter = factListQuery(req.query);
  if ("error" in filter) { res.status(400).json({ error: filter.error }); return; }
  const { where, order } = filter;

  const [facts, [{ total }], [attentionCounts]] = await Promise.all([
    db.select({ ...FACT_LIST_COLUMNS, attention: ATTENTION_REASONS_COLUMN })
      .from(factsTable)
      .where(where)
      .orderBy(...order)
      .limit(limit)
      .offset(offset),
    db.select({ total: count() }).from(factsTable).where(where),
    db.select(ATTENTION_COUNT_COLUMNS).from(factsTable).where(approvedFact),
  ]);

  res.json({ facts, total, page, limit, attentionCounts });
});

/** The orders the admin Facts list offers, newest first the default. Every order ends on the id, so two equal keys never swap between a page and the ids. */
const FACT_LIST_ORDERS: Record<string, SQL[]> = {
  newest: [desc(factsTable.createdAt), desc(factsTable.id)],
  heat: [desc(HEAT_ADMIN_COLUMNS.heat), desc(factsTable.createdAt), desc(factsTable.id)],
};

/**
 * The list's filters and order (GET /admin/facts and /admin/facts/ids read the
 * same ones, so the sheet's next and previous step through the list as it is
 * shown), or an error for a bad reason or sort. A reason names exactly its
 * facts, live or deactivated: visibility defaults to both under it, so the
 * list's total equals the reason's count.
 */
function factListQuery(query: Request["query"]): { where: SQL | undefined; order: SQL[] } | { error: string } {
  const search = String(query["search"] ?? "").trim();
  const attention = attentionReasonOf(query["attention"]);
  if (query["attention"] !== undefined && !attention) return { error: `attention must be one of: ${ATTENTION_REASONS.join(", ")}` };
  const sort = String(query["sort"] ?? "newest");
  const order = Object.hasOwn(FACT_LIST_ORDERS, sort) ? FACT_LIST_ORDERS[sort]! : null;
  if (!order) return { error: `sort must be one of: ${Object.keys(FACT_LIST_ORDERS).join(", ")}` };
  const visibility = String(query["visibility"] ?? (attention || query["inactive"] === "true" ? "both" : "active"));
  const like = `%${search}%`;
  const visibilityFilter = visibility === "both" ? undefined : eq(factsTable.isActive, visibility !== "inactive");
  const searchId = /^\d{1,9}$/.test(search) ? Number(search) : null;
  const searchFilter = search
    ? (searchId != null ? or(ilike(factsTable.text, like), eq(factsTable.id, searchId)) : ilike(factsTable.text, like))
    : undefined;
  const attentionFilter = attention ? ATTENTION_PREDICATES[attention] : undefined;
  return { where: and(...[approvedFact, visibilityFilter, searchFilter, attentionFilter].filter(Boolean)), order };
}

/** The most ids GET /admin/facts/ids returns: past it, "select all" and step-through stop at this many. */
const FACT_IDS_CAP = 5000;

// GET /admin/facts/ids — every fact id the list's filters match, in the list's
// order (newest or hottest first): "select all matching" and the fact sheet's next and
// previous step through these (plan 3D). Declared before /admin/facts/:id.
router.get("/admin/facts/ids", requireAdmin, bounded({
  query: z.strictObject({ search: qSearch.optional(), attention: text(60).optional(), sort: text(40).optional(), visibility: text(40).optional(), inactive: text(10).optional() }),
}), async (req: Request, res: Response) => {
  const filter = factListQuery(req.query);
  if ("error" in filter) { res.status(400).json({ error: filter.error }); return; }
  const rows = await db.select({ id: factsTable.id }).from(factsTable).where(filter.where)
    .orderBy(...filter.order).limit(FACT_IDS_CAP + 1);
  res.json({ ids: rows.slice(0, FACT_IDS_CAP).map((r) => r.id), truncated: rows.length > FACT_IDS_CAP });
});

/** The bulk estimate and start bodies: bounds only; the handler's own checks and messages stay (bulkBody). */
const BULK_BODY = z.strictObject({
  action: text(40).optional(),
  factIds: z.array(posInt).max(FACT_BULK_MAX_FACTS).optional(),
  acceptedUsd: z.number().min(-1_000_000).max(1_000_000).optional(),
});

/** A bulk request's action, fact ids and the cost it accepts (NaN when not sent), or an error. */
function bulkBody(body: unknown): { action: FactBulkAction; factIds: number[]; acceptedUsd: number } | { error: string } {
  const b = (body ?? {}) as { action?: unknown; factIds?: unknown; acceptedUsd?: unknown };
  const action = factBulkActionOf(b.action);
  if (!action) return { error: `action must be one of: ${FACT_BULK_ACTIONS.join(", ")}` };
  if (!Array.isArray(b.factIds) || b.factIds.length === 0 || !b.factIds.every((id) => Number.isInteger(id) && (id as number) > 0)) {
    return { error: "factIds must be a non-empty list of fact ids" };
  }
  if (b.factIds.length > FACT_BULK_MAX_FACTS) return { error: `A bulk run names at most ${FACT_BULK_MAX_FACTS} facts.` };
  return { action, factIds: b.factIds as number[], acceptedUsd: Number(b.acceptedUsd) };
}

// POST /admin/facts/bulk/estimate — what a bulk action would do over the
// selection and the most it could cost, stated before it starts (plan 3D).
// Reads only.
router.post("/admin/facts/bulk/estimate", requireAdmin, bounded({
  body: BULK_BODY,
}), async (req: Request, res: Response) => {
  const body = bulkBody(req.body);
  if ("error" in body) { res.status(400).json({ error: body.error }); return; }
  res.json(await estimateBulkAction(body.action, body.factIds));
});

// POST /admin/facts/bulk — start a bulk run (plan 3D): one tracked job per
// fact. `acceptedUsd` is the cost the admin was shown; the run is refused when
// the cost worked out now is higher. Each fact's record is written by its job.
router.post("/admin/facts/bulk", requireAdmin, bounded({
  body: BULK_BODY,
}), async (req: AuthenticatedRequest, res: Response) => {
  const body = bulkBody(req.body);
  if ("error" in body) { res.status(400).json({ error: body.error }); return; }
  if (!Number.isFinite(body.acceptedUsd) || body.acceptedUsd < 0) { res.status(400).json({ error: "acceptedUsd must be the cost you were shown" }); return; }
  const result = await startBulkAction(body.action, body.factIds, body.acceptedUsd, req.user.id);
  switch (result.kind) {
    case "too_many": res.status(400).json({ error: `A bulk run names 1 to ${FACT_BULK_MAX_FACTS} facts.` }); return;
    case "cost_changed":
      res.status(409).json({ error: "The cost went up since it was shown. Check the new figure and start again.", code: "COST_CHANGED", estimate: result.estimate });
      return;
    case "nothing_new":
      // Every fact is still in an earlier run: no run is made, and none is named.
      res.status(200).json({ batchId: null, queued: 0, alreadyQueued: result.alreadyQueued, estimate: result.estimate });
      return;
    case "started":
      res.status(202).json({ batchId: result.batchId, queued: result.queued, alreadyQueued: result.alreadyQueued, estimate: result.estimate });
  }
});

// GET /admin/facts/bulk — the latest run of each bulk action from the last week.
router.get("/admin/facts/bulk", requireAdmin, bounded(), async (_req: Request, res: Response) => {
  res.json({ runs: await recentBulkRuns() });
});

// GET /admin/facts/bulk/:batchId — one run as it stands: queued, running, done,
// failed and skipped counts, each fact's state, and a redraw's pictures.
router.get("/admin/facts/bulk/:batchId", requireAdmin, bounded({
  params: z.strictObject({ batchId: text(64) }),
}), async (req: Request, res: Response) => {
  const batchId = String(req.params["batchId"] ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(batchId)) { res.status(400).json({ error: "Invalid run id" }); return; }
  const run = await bulkRunStatus(batchId);
  if (!run) { res.status(404).json({ error: "No such run (a finished run is kept for a while, then cleared)." }); return; }
  res.json(run);
});

// POST /admin/facts/:id/publish, /discard, /deactivate, /reactivate — an
// approved fact's lifecycle actions on the fact sheet (plan 3B; oracle items
// 12, 14 and 21). Each is one transaction and recorded (lib/factLifecycle.ts).
// The DELETE route that only deactivated is gone: deactivation is
// /deactivate, and DELETE becomes the guarded permanent delete (3.2c).
function sendLifecycle<T>(res: Response, result: FactLifecycleResult<T>): void {
  switch (result.kind) {
    case "done": res.json(result.value); return;
    case "not_found": res.status(404).json({ error: "Fact not found" }); return;
    case "no_changes": res.status(409).json({ error: "This fact has no unpublished changes.", code: "NO_CHANGES" }); return;
    case "already": res.status(409).json({ error: result.isActive ? "This fact is already live." : "This fact is already deactivated.", code: "ALREADY", isActive: result.isActive }); return;
    case "go_live": res.status(409).json({ error: result.error, code: "GO_LIVE", check: result.check }); return;
    case "still_live": res.status(409).json({ error: "Deactivate the fact before deleting it.", code: "STILL_LIVE" }); return;
    case "attached": res.status(409).json({ error: attachedSentence(result.attached), code: "MEMBER_CONTENT_ATTACHED", attached: result.attached }); return;
  }
}

function lifecycleRoute(name: string, act: (factId: number, adminId: string) => Promise<FactLifecycleResult<unknown>>) {
  return async (req: Request, res: Response) => {
    const id = Number(req.params["id"]);
    if (!Number.isInteger(id) || id <= 0) { res.status(400).json({ error: "Invalid fact id" }); return; }
    try {
      sendLifecycle(res, await act(id, req.user!.id));
    } catch (e) {
      logger.error({ err: e, factId: id }, `[admin/facts/:id ${name}] failed`);
      res.status(500).json({ error: "Something went wrong. Nothing was changed." });
    }
  };
}

router.post("/admin/facts/:id/publish", requireAdmin, bounded({
  params: idParams,
}), lifecycleRoute("publish", publishFactChanges));
router.post("/admin/facts/:id/discard", requireAdmin, bounded({
  params: idParams,
}), lifecycleRoute("discard", discardFactChanges));
router.post("/admin/facts/:id/deactivate", requireAdmin, bounded({
  params: idParams,
}), lifecycleRoute("deactivate", deactivateFact));
router.post("/admin/facts/:id/reactivate", requireAdmin, bounded({
  params: idParams,
}), lifecycleRoute("reactivate", reactivateFact));

/** The delete refusal in words: "Members have 2 Overhypes and 1 comment on this fact, so it can't be deleted. Deactivating keeps it off the site." */
function attachedSentence(a: AttachedContent): string {
  const parts = [
    a.overhypes ? `${a.overhypes} Overhype${a.overhypes === 1 ? "" : "s"}` : null,
    a.aiPictures ? `${a.aiPictures} AI picture${a.aiPictures === 1 ? "" : "s"}` : null,
    a.comments ? `${a.comments} comment${a.comments === 1 ? "" : "s"}` : null,
  ].filter((p): p is string => p != null);
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0];
  return `Members have ${list} on this fact, so it can't be deleted. Deactivating keeps it off the site.`;
}

// DELETE /admin/facts/:id — the guarded permanent delete (plan 3B, oracle
// item 21): a deactivated fact only, refused while any member's Overhype, AI
// picture or comment is attached, the check and the delete one protected
// operation (lib/factLifecycle.ts, deleteFact).
router.delete("/admin/facts/:id", requireAdmin, bounded({
  params: idParams,
}), lifecycleRoute("delete", deleteFact));

// PATCH /admin/facts/:id (the old side editor's counters, wording, active
// toggle and submitter) and GET /admin/facts/:id/text-edit-history are
// removed (plan item 23; increment 3.2c): no screen has called either since
// 3.1, and with them goes every admin write to a fact's counters or wording,
// which are read-only (plan 3B).

// GET /admin/facts/:id — admin detail shape for the Facts editor. Intentionally
// trimmed: includes the editable scalars + the enrichment blob and
// enrichmentStatus, but omits the embedding vector and the large generation
// blob (legacyAiImages) the editor never touches. `:id` must be a positive
// integer (a non-numeric segment is a 400, never a silent match against a
// static subpath like /import).
router.get("/admin/facts/:id", requireAdmin, bounded({
  params: idParams,
}), async (req: Request, res: Response) => {
  const id = Number(req.params["id"]);
  if (!Number.isInteger(id) || id <= 0) { res.status(400).json({ error: "Invalid fact id" }); return; }

  const [row] = await db
    .select({
      id: factsTable.id,
      text: factsTable.text,
      canonicalText: factsTable.canonicalText,
      isActive: factsTable.isActive,
      upvotes: factsTable.upvotes,
      downvotes: factsTable.downvotes,
      score: factsTable.score,
      wilsonScore: factsTable.wilsonScore,
      commentCount: factsTable.commentCount,
      shareCount: factsTable.shareCount,
      submittedById: factsTable.submittedById,
      splitTokenIndex: factsTable.splitTokenIndex,
      createdAt: factsTable.createdAt,
      updatedAt: factsTable.updatedAt,
      enrichment: factsTable.enrichment,
      enrichmentStatus: factsTable.enrichmentStatus,
      hasEmbedding: sql<boolean>`(${factsTable.embedding} IS NOT NULL)`,
    })
    .from(factsTable)
    .where(eq(factsTable.id, id))
    .limit(1);
  if (!row) { res.status(404).json({ error: "Fact not found" }); return; }

  res.json(row);
});

// GET /admin/facts/:id/sheet — one approved fact as the fact sheet shows it
// (plan PLAN_FACT_LIFECYCLE_REBUILD.md, items 19–20; lib/factSheet.ts). A
// staging fact is a 404 here: it is the moderation screen's.
router.get("/admin/facts/:id/sheet", requireAdmin, bounded({
  params: idParams,
}), async (req: Request, res: Response) => {
  const id = Number(req.params["id"]);
  if (!Number.isInteger(id) || id <= 0) { res.status(400).json({ error: "Invalid fact id" }); return; }
  const sheet = await factSheet(id);
  if (!sheet) { res.status(404).json({ error: "Fact not found" }); return; }
  res.json(sheet);
});

// GET /admin/facts/:id/history — every admin action on the fact, newest first,
// with who and when (plan 3C, oracle item 22). A 404 for a fact the Facts page
// does not list, as the sheet is.
router.get("/admin/facts/:id/history", requireAdmin, bounded({
  params: idParams,
}), async (req: Request, res: Response) => {
  const id = Number(req.params["id"]);
  if (!Number.isInteger(id) || id <= 0) { res.status(400).json({ error: "Invalid fact id" }); return; }
  const history = await factHistory(id);
  if (!history) { res.status(404).json({ error: "Fact not found" }); return; }
  res.json({ history, limit: FACT_HISTORY_LIMIT });
});

const FactHashtagsBody = z.object({ hashtags: z.array(z.string()).max(FACT_HASHTAG_LIMIT) }).strict();

// PUT /admin/facts/:id/hashtags — replace an approved fact's hashtags, saved at
// once and recorded (plan item 20). Sanitized as at approval; never empty.
router.put("/admin/facts/:id/hashtags", requireAdmin, bounded({
  params: idParams,
  body: z.strictObject({ hashtags: z.array(text(200)).max(FACT_HASHTAG_LIMIT).optional() }),
}), async (req: Request, res: Response) => {
  const id = Number(req.params["id"]);
  if (!Number.isInteger(id) || id <= 0) { res.status(400).json({ error: "Invalid fact id" }); return; }
  const parsed = FactHashtagsBody.safeParse(req.body ?? {});
  if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid hashtags" }); return; }
  const saved = await saveFactHashtags(id, parsed.data.hashtags, req.user?.id);
  if (saved.kind === "not_found") { res.status(404).json({ error: "Fact not found" }); return; }
  if (saved.kind === "refused") { res.status(400).json({ error: saved.error }); return; }
  res.json({ hashtags: saved.value });
});

// PUT /admin/facts/:id/humor-note — correct an approved fact's Humor Note,
// saved at once and recorded (plan item 20). It asks for no gag ideas and
// changes no gag; the review-scoped save on the Gags step does that.
router.put("/admin/facts/:id/humor-note", requireAdmin, bounded({
  params: idParams,
  body: z.strictObject({ text: text(HUMOR_NOTE_MAX_CHARS * 2).optional() }),
}), async (req: Request, res: Response) => {
  const id = Number(req.params["id"]);
  if (!Number.isInteger(id) || id <= 0) { res.status(400).json({ error: "Invalid fact id" }); return; }
  const parsed = humorNoteSaveSchema.safeParse(req.body ?? {});
  if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid humor note" }); return; }
  const saved = await saveFactHumorNote(id, parsed.data.text, req.user?.id);
  if (saved.kind !== "saved") { res.status(404).json({ error: "Fact not found" }); return; }
  res.json({ humorNote: saved.value });
});

// GET /admin/facts/:id/taxonomy-runs — the fact's taxonomy run history, newest
// first (plan item 16): every classifier call, failures included, and the
// legacy versions 0159 converted. Read-only.
router.get("/admin/facts/:id/taxonomy-runs", requireAdmin, bounded({
  params: idParams,
}), async (req: Request, res: Response) => {
  const id = Number(req.params["id"]);
  if (!Number.isInteger(id) || id <= 0) { res.status(400).json({ error: "Invalid fact id" }); return; }
  const [fact] = await db.select({ id: factsTable.id }).from(factsTable).where(eq(factsTable.id, id)).limit(1);
  if (!fact) { res.status(404).json({ error: "Fact not found" }); return; }

  const runs = await db
    .select({
      id: factTaxonomyRunsTable.id,
      outcome: factTaxonomyRunsTable.outcome,
      origin: factTaxonomyRunsTable.origin,
      output: factTaxonomyRunsTable.output,
      error: factTaxonomyRunsTable.error,
      requestedByName: sql<string | null>`coalesce(${usersTable.displayName}, ${usersTable.firstName}, ${usersTable.email})`,
      createdAt: factTaxonomyRunsTable.createdAt,
    })
    .from(factTaxonomyRunsTable)
    .leftJoin(usersTable, eq(usersTable.id, factTaxonomyRunsTable.requestedBy))
    .where(eq(factTaxonomyRunsTable.factId, id))
    .orderBy(desc(factTaxonomyRunsTable.createdAt), desc(factTaxonomyRunsTable.id));
  res.json({ runs });
});

// POST /admin/facts/:id/enrich — "Re-run": a fresh taxonomy run for the fact.
// Marks enrichmentStatus "pending" and enqueues the enrichment job, carrying who
// asked so the run's history row records it (plan item 16). The paid-call
// confirmation is the client's; this endpoint just enqueues.
router.post("/admin/facts/:id/enrich", requireAdmin, bounded({
  params: idParams,
}), async (req: Request, res: Response) => {
  const id = Number(req.params["id"]);
  if (!Number.isInteger(id) || id <= 0) { res.status(400).json({ error: "Invalid fact id" }); return; }

  const [fact] = await db.select({ id: factsTable.id }).from(factsTable).where(eq(factsTable.id, id)).limit(1);
  if (!fact) { res.status(404).json({ error: "Fact not found" }); return; }

  await db.update(factsTable).set({ enrichmentStatus: "pending" }).where(eq(factsTable.id, id));
  await enqueueJob({
    queue: "enrichment",
    payload: factEnrichmentPayload(id, "rerun", req.user?.id ?? null),
    dedupeKey: `enrichment:fact:${id}`,
  });
  await recordAdminAction({ factId: id }, req.user?.id, "classification_rerun", {});

  res.json({ success: true, enrichmentStatus: "pending" });
});

// GET /admin/comments/pending — comments awaiting first moderation
router.get("/admin/comments/pending", requireAdmin, bounded(), async (_req: Request, res: Response) => {
  const rows = await db
    .select({
      id: commentsTable.id,
      factId: commentsTable.factId,
      text: commentsTable.text,
      authorId: commentsTable.authorId,
      createdAt: commentsTable.createdAt,
      holdReason: commentsTable.holdReason,
      aiSuggestion: commentsTable.aiSuggestion,
      aiReason: commentsTable.aiReason,
    })
    .from(commentsTable)
    .where(eq(commentsTable.status, "pending"))
    .orderBy(desc(commentsTable.createdAt))
    .limit(100);

  const authorIds = [...new Set(rows.filter((r) => r.authorId).map((r) => r.authorId!))];
  const authorMap = new Map<string, { displayName: string | null; email: string | null }>();
  if (authorIds.length) {
    const users = await db
      .select({ id: usersTable.id, displayName: usersTable.displayName, email: usersTable.email })
      .from(usersTable)
      .where(inArray(usersTable.id, authorIds));
    for (const u of users) authorMap.set(u.id, u);
  }

  res.json({
    comments: rows.map((c) => ({
      ...c,
      createdAt: c.createdAt.toISOString(),
      authorDisplayName: c.authorId ? (authorMap.get(c.authorId)?.displayName ?? null) : null,
      authorEmail: c.authorId ? (authorMap.get(c.authorId)?.email ?? null) : null,
    })),
    total: rows.length,
    // How many approvals make a member trusted, so the page never restates it.
    trustThreshold: TRUST_THRESHOLD,
  });
});

// GET /admin/comments/pending/count — badge count for nav
router.get("/admin/comments/pending/count", requireAdmin, bounded(), async (_req: Request, res: Response) => {
  const [{ total }] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(commentsTable)
    .where(eq(commentsTable.status, "pending"));
  res.json({ total });
});

// POST /admin/comments/:id/approve — approve a waiting comment; it counts toward its author's trust
router.post("/admin/comments/:id/approve", requireAdmin, bounded({
  params: idParams,
}), async (req: Request, res: Response) => {
  const id = parseInt(String(req.params.id ?? "0"), 10);
  if (!id) { res.status(400).json({ error: "Invalid id" }); return; }
  const result = await approveComment(id, (req as AuthenticatedRequest).user.id);
  if (!result.ok) { res.status(404).json({ error: "Comment not found" }); return; }
  res.json({ success: true });
});

// POST /admin/comments/:id/reject — hide a comment, with an optional note to its author
router.post("/admin/comments/:id/reject", requireAdmin, bounded({
  params: idParams,
  body: z.strictObject({ note: text(5000).nullable().optional() }),
}), async (req: Request, res: Response) => {
  const id = parseInt(String(req.params.id ?? "0"), 10);
  if (!id) { res.status(400).json({ error: "Invalid id" }); return; }
  const body = req.body as Record<string, unknown>;
  const note = body["note"] && typeof body["note"] === "string" ? body["note"].trim() || null : null;
  const result = await rejectComment(id, note);
  if (!result.ok) { res.status(404).json({ error: "Comment not found" }); return; }
  res.json({ success: true });
});

// DELETE /admin/comments/:id — permanently delete a comment and its reactions
router.delete("/admin/comments/:id", requireAdmin, bounded({
  params: idParams,
}), async (req: Request, res: Response) => {
  const id = parseInt(String(req.params.id ?? "0"), 10);
  if (!id) { res.status(400).json({ error: "Invalid id" }); return; }
  const result = await deleteComment(id, { admin: true });
  if (!result.ok) { res.status(404).json({ error: "Comment not found" }); return; }
  res.json({ success: true });
});

// POST /admin/users/:id/verify-email — manually mark a user's email as verified
router.post("/admin/users/:id/verify-email", requireAdmin, bounded({
  params: userIdParams,
}), async (req: Request, res: Response) => {
  const id = String(req.params["id"] ?? "");
  if (!id) { res.status(400).json({ error: "Invalid user id" }); return; }

  // Marks an unverified address verified, with its record, in one
  // transaction; an address already verified keeps its date and records
  // nothing.
  const found = await db.transaction(async (tx) => {
    const [row] = await tx
      .select({ email: usersTable.email, emailVerifiedAt: usersTable.emailVerifiedAt })
      .from(usersTable)
      .where(and(eq(usersTable.id, id), eq(usersTable.isActive, true)))
      .for("update");
    if (!row) return false;
    if (!row.emailVerifiedAt) {
      await tx.update(usersTable).set({ emailVerifiedAt: new Date() }).where(eq(usersTable.id, id));
      await recordMemberAction(tx, { memberId: id, actorId: req.user?.id, action: "member_email_verified", detail: { email: row.email } });
    }
    return true;
  });

  if (!found) { res.status(404).json({ error: "User not found" }); return; }

  res.json({ success: true, user: await loadAdminMember(id) });
});

// GET /api/admin/users/:id/spend — monthly spend history for any user (computed at request time)
router.get("/admin/users/:id/spend", requireAdmin, bounded({
  params: userIdParams,
}), async (req: Request, res: Response) => {
  const id = String(req.params["id"] ?? "");
  if (!id) { res.status(400).json({ error: "Invalid user id" }); return; }

  const rows = await db
    .select({
      year: sql<number>`EXTRACT(YEAR FROM ${userGenerationCostsTable.createdAt} AT TIME ZONE 'UTC')::int`,
      month: sql<number>`EXTRACT(MONTH FROM ${userGenerationCostsTable.createdAt} AT TIME ZONE 'UTC')::int`,
      totalUsd: sql<string>`COALESCE(SUM(${userGenerationCostsTable.computedCostUsd}), 0)::text`,
    })
    .from(userGenerationCostsTable)
    .where(eq(userGenerationCostsTable.userId, id))
    .groupBy(
      sql`EXTRACT(YEAR FROM ${userGenerationCostsTable.createdAt} AT TIME ZONE 'UTC')`,
      sql`EXTRACT(MONTH FROM ${userGenerationCostsTable.createdAt} AT TIME ZONE 'UTC')`,
    )
    .orderBy(
      desc(sql`EXTRACT(YEAR FROM ${userGenerationCostsTable.createdAt} AT TIME ZONE 'UTC')`),
      desc(sql`EXTRACT(MONTH FROM ${userGenerationCostsTable.createdAt} AT TIME ZONE 'UTC')`),
    );

  const now = new Date();
  const currentYear = now.getUTCFullYear();
  const currentMonth = now.getUTCMonth() + 1;

  const history = rows.map((r) => ({
    year: r.year,
    month: r.month,
    totalUsd: parseFloat(r.totalUsd),
    isCurrent: r.year === currentYear && r.month === currentMonth,
  }));

  const lifetimeTotal = rows.reduce((sum, r) => sum + parseFloat(r.totalUsd), 0);

  const current = history.find((h) => h.isCurrent) ?? {
    year: currentYear,
    month: currentMonth,
    totalUsd: 0,
    isCurrent: true,
  };

  res.json({ current, history, lifetimeTotal });
});

// The static ADMIN_API_KEY that once also opened the routes below is gone
// (#455; David, 2026-11-21: admin actions need a signed-in admin). Every one
// of them takes an admin session, like the rest of this router.

// POST /admin/users/set-password is retired (David, 2026-12-05, Q4: 1,
// PLAN_ADMIN_USERS_SUPPORT.md): no admin surface chooses a member's password.
// A member who cannot sign in is sent a reset email.

router.post("/admin/users/enable-notifications", requireAdmin, bounded(), async (_req: Request, res: Response) => {
  // The canonical reachable-admin predicate, not the raw is_admin column —
  // an env- or bootstrap-only admin was silently skipped by this bulk
  // opt-in. Round 2 of PR #425's review caught this.
  const updated = await db
    .update(usersTable)
    .set({ adminNotifications: true })
    .where(isReachableAdminSql())
    .returning({ id: usersTable.id, email: usersTable.email, adminNotifications: usersTable.adminNotifications });
  res.json({ success: true, updated });
});

router.post("/admin/facts/backfill-embeddings", requireAdmin, bounded(), async (_req: Request, res: Response) => {
  try {
    const result = await backfillEmbeddings();
    res.json({ success: true, ...result });
  } catch (err) {
    logger.error({ err }, "[admin] Backfill embeddings error");
    res.status(500).json({ error: "Backfill failed", details: String(err) });
  }
});

// ─── Config ───────────────────────────────────────────────────────────────────

router.get("/config/public", async (_req: Request, res: Response) => {
  try {
    const config = await getPublicConfig();
    res.json(config);
  } catch (err) {
    res.status(500).json({ error: "Failed to load public config" });
  }
});

/**
 * The incident levers Billing shows and writes (the Stripe check's brake and
 * Stripe live mode), from the code registry (lib/settingsRegistry.ts), each
 * with its bounds in code and its stored value (or the value its reader falls
 * back to when the row is absent). Everything else either lives in code or is
 * running state with its own screen; there is no settings page (Issue #1707).
 */
router.get("/admin/config", requireAdmin, bounded(), async (_req: Request, res: Response) => {
  try {
    const stored = new Map((await getAllConfig()).map((r) => [r.key, r]));
    res.json(
      SETTINGS_LEVERS.map((lever) => {
        const row = stored.get(lever.key);
        return {
          key: lever.key,
          value: row?.value ?? lever.fallback,
          valueLabel: null,
          dataType: lever.dataType,
          label: lever.label,
          description: lever.description,
          minValue: lever.min ?? null,
          maxValue: lever.max ?? null,
          isPublic: false,
          updatedAt: row?.updatedAt ?? null,
          updatedById: row?.updatedById ?? null,
        };
      }),
    );
  } catch (err) {
    res.status(500).json({ error: "Failed to load config" });
  }
});

/**
 * Verify the account behind the TARGET mode's credential before the stored mode
 * is written. Returns a refusal to send, or null to proceed.
 *
 * Verify-before-write is the only permitted shape here, and the alternative is
 * not merely less tidy — it is unsafe. The update below is
 * `.set(patch).where(eq(adminConfigTable.key, key))`: keyed on the config key
 * alone, with no row version and no expected prior value. So a
 * write-then-roll-back on refusal has no compare-and-swap to roll back against:
 * with two admins toggling, request A writes an invalid target, request B
 * writes a valid one and succeeds, then A's verification fails and A restores
 * the value it remembered — silently undoing B's successful change. The guard
 * would have manufactured the mode inconsistency it exists to prevent. And in
 * the window between write and rollback the stored mode names an unverified
 * target, so payment requests reading it are refused.
 *
 * Nothing is committed that has to be taken back: the stored mode changes only
 * if the target mode's account verifies.
 *
 * This is a UX gate, not the safety mechanism — safety lives at the client
 * construction boundary, which refuses whatever this route does. What it buys
 * is an operator who is told the toggle failed, and why, instead of one who
 * sees a successful toggle and payments that quietly stop working.
 */
async function refuseUnverifiedStripeModeToggle(
  targetLiveMode: boolean,
): Promise<{ status: number; error: string } | null> {
  const { getStripeSecretKey } = await import("../lib/stripeClient");
  const { verifyStripeAccount } = await import("../lib/stripeAccountGuard");
  const { isDefiniteVerificationFailure } = await import("../lib/stripeVerificationErrors");

  let targetSecretKey: string;
  try {
    targetSecretKey = await getStripeSecretKey(targetLiveMode);
  } catch (err) {
    // The target mode has no credentials. Refuse rather than switch payments
    // into a mode that cannot work; the message already names the variable.
    return { status: 400, error: err instanceof Error ? err.message : String(err) };
  }

  try {
    await verifyStripeAccount({ liveMode: targetLiveMode, secretKey: targetSecretKey, force: true });
    return null;
  } catch (err) {
    // This is an admin-only route, so the operator gets the diagnostic message
    // — which names both account ids and the variable to correct, and is the
    // whole value of the refusal. It is not the string end users ever see.
    logger.error({ err, targetLiveMode }, "[admin] refused stripe_live_mode toggle — target account not verified");
    return {
      status: isDefiniteVerificationFailure(err) ? 409 : 503,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

router.patch("/admin/config/:key", requireAdmin, bounded({
  params: z.strictObject({ key: textId }),
  body: z.strictObject({
    value: z.union([text(200), z.number().min(-1e12).max(1e12), z.boolean()]).optional(),
    valueLabel: text(200).nullable().optional(),
  }),
}), async (req: Request, res: Response) => {
  const key = String(req.params["key"]);
  if (key.length > 100) {
    res.status(400).json({ error: "Config key not found" });
    return;
  }

  // Refused BEFORE the body is inspected: a reserved key is off-limits to this
  // route regardless of what the request is trying to do with it, and a
  // 400 "value is required" for a key that could never have been written here
  // would tell the caller the wrong thing about why.
  //
  // The NCMEC filing switches are owned by the safety admin surface, which
  // validates the resulting configuration before applying it.
  if (isNcmecReservedConfigKey(key)) {
    res.status(403).json({ error: NCMEC_RESERVED_KEY_REFUSAL });
    return;
  }
  // Read-only mode is set only on the Operations page, whose save keeps its
  // safety rules (lib/readOnlyMode.ts); a write here would bypass them.
  if (key === READ_ONLY_CONFIG_KEY) {
    res.status(403).json({ error: "Read-only mode is set on the Operations page." });
    return;
  }
  // The render-approval boundary is set once by a release, never edited
  // (lib/renderApprovalAudit.ts).
  if (key === RENDER_APPROVAL_AUDIT_KEY) {
    res.status(403).json({ error: "This value is set by the server and is not edited." });
    return;
  }
  // AI settings (the six system prompts and the engine choices) are set in
  // code (codeOwnedPrompts.ts; decisions.md 2026-11-14).
  if (isCodeOwnedAiConfigKey(key)) {
    res.status(403).json({ error: CODE_OWNED_AI_SETTING_REFUSAL });
    return;
  }

  // Only an incident lever is written here (launch Phase 13, increment 6).
  const lever = leverFor(key);
  if (!lever) {
    const kind = classifySettingKey(key);
    if (kind === "moved" || kind === "retired") {
      res.status(403).json({ error: "This setting lives in code now and changes with a release, not here." });
    } else if (kind === "running_state") {
      res.status(403).json({ error: "This switch is set on its own screen, not here." });
    } else {
      res.status(404).json({ error: "Config key not found" });
    }
    return;
  }

  const checked = validateLeverValue(lever, (req.body as { value?: unknown } | undefined)?.value);
  if (!checked.ok) {
    res.status(400).json({ error: checked.error });
    return;
  }
  const newValue = checked.value;

  // The Stripe mode toggle verifies BEFORE it writes — see
  // refuseUnverifiedStripeModeToggle above, and the post-write invalidate +
  // resync for this same key further down this handler.
  if (key === "stripe_live_mode") {
    const refusal = await refuseUnverifiedStripeModeToggle(newValue === "true");
    if (refusal) {
      res.status(refusal.status).json({ error: refusal.error });
      return;
    }
  }

  // An upsert, so a lever whose row was never seeded is still settable.
  const now = new Date();
  const updatedById = req.user?.id ?? null;
  const [updated] = await db
    .insert(adminConfigTable)
    .values({
      key,
      value: newValue,
      dataType: lever.dataType,
      label: lever.label,
      description: lever.description,
      minValue: lever.min ?? null,
      maxValue: lever.max ?? null,
      isPublic: false,
      updatedAt: now,
      updatedById,
    })
    .onConflictDoUpdate({ target: adminConfigTable.key, set: { value: newValue, updatedAt: now, updatedById } })
    .returning();

  bustConfigCache();

  // When stripe_live_mode changes, invalidate the cached Stripe instance and
  // kick off a FULL resync so every mode-scoped resource (products, prices,
  // plans, customers, subscriptions, invoices, charges) lands
  // for the new mode without waiting for webhook traffic. Shares the same
  // in-process lock as the manual scoped sync, so a concurrent admin click on
  // "Sync Stripe data" will see alreadyRunning and short-circuit with 409.
  if (key === "stripe_live_mode") {
    const { invalidateStripeSync, getStripeSync } = await import("../lib/stripeClient");
    const { runFullSync } = await import("../lib/stripeSyncRunner");
    const { startStripeInitializationForActiveMode } = await import("../lib/stripeInit");
    invalidateStripeSync();
    // The newly active mode is a different Stripe account, and this process may
    // never have registered its managed webhook or run its schema migrations —
    // without this, its events never arrive until a restart. Started, not
    // awaited: the response must not wait on Stripe, and a failure arms the
    // retry loop rather than surfacing here.
    startStripeInitializationForActiveMode();
    try {
      const sync = await getStripeSync();
      runFullSync(sync);
    } catch (err) {
      logger.error({ err }, "[admin] Stripe full sync error after mode toggle");
    }
    // A membership recorded under the other mode grants nothing (#454), but the
    // stored tier only moves when a user is recomputed. Awaited, so a failure
    // reaches the operator; saving the mode again retries it.
    try {
      const { recomputeMembershipsForModeChange } = await import("../lib/membershipSources");
      const result = await recomputeMembershipsForModeChange();
      logger.info(result, "[admin] memberships recomputed after Stripe mode change");
    } catch (err) {
      logger.error({ err }, "[admin] membership recompute failed after Stripe mode change");
      res.status(500).json({
        error: "The Stripe mode was switched, but memberships could not all be recalculated. Save the mode again to retry.",
      });
      return;
    }
  }

  res.json(updated);
});

// ─── Admin Stripe Endpoints ───────────────────────────────────────────────────

router.get("/admin/stripe/summary", requireAdmin, bounded(), async (_req: Request, res: Response) => {
  try {
    // Active legendary subscribers = users with legendary tier and an active subscription
    // Registered members = users with registered tier (no payment)
    // ONE statement with conditional aggregation, not two in a Promise.all.
    // `now()` is the TRANSACTION timestamp, so two implicit transactions get two
    // different instants, and a user crossing their grace horizon between them
    // is counted twice or not at all. Sharing the expression makes the counts
    // agree on the RULE; only one statement makes them agree on the INSTANT.
    const [tierCounts] = await db
      .select({
        legendary: sql<number>`count(*) FILTER (WHERE ${effectiveTierExpr()} = 'legendary')::int`,
        registered: sql<number>`count(*) FILTER (WHERE ${effectiveTierExpr()} = 'registered')::int`,
      })
      .from(usersTable)
      .where(eq(usersTable.isActive, true));

    // Boolean-only presence checks for the Stripe env vars. We never echo the
    // values themselves — only whether each one is configured.
    const stripeEnv = stripeDriver().credentialPresence();
    const webhookSecretConfigured =
      stripeEnv.webhookSecretTest || stripeEnv.webhookSecretLive;

    const webhookUrl = `${getSiteBaseUrl()}/api/stripe/webhook`;

    // The account guard's live state, so the operator can see payments as
    // unavailable-pending-verification rather than having to infer it from a
    // failing checkout. A state the server can be in that an operator would act
    // on is shown, not logged.
    //
    // It is reported PER MODE (verification state is per mode, never one global
    // flag) and PER INSTANCE. The instance label is not decoration: `.replit:29`
    // is `deploymentTarget = "autoscale"` with the server in every instance, so
    // this value is process-local and this response comes from whichever
    // instance the router picked. An unlabelled value would let one healthy
    // instance report recovery for a fleet that has not recovered. A fleet-wide
    // aggregate needs shared state, which this increment may not add — it is a
    // named gap, not an implied capability.
    const { getVerificationStatus, readStripeLiveModeStrict } = await import("../lib/stripeAccountGuard");
    const { ensureVerificationArmedFor, getStripeSetupStatus } = await import("../lib/stripeInit");
    const { WORKER_INSTANCE_ID } = await import("../lib/workerHeartbeats");

    const [duplicateSuppressedRows, recentFailures, verificationLiveMode] = await Promise.all([
      db.select({ cnt: sql<number>`count(*)::int` }).from(stripeWebhookAuditTable).where(eq(stripeWebhookAuditTable.state, "ignored_duplicate")),
      db.select().from(stripeWebhookAuditTable)
        .where(eq(stripeWebhookAuditTable.state, "failed"))
        .orderBy(desc(stripeWebhookAuditTable.createdAt))
        .limit(20),
      // Nothing above depends on this, so it rides along rather than adding a
      // third serial round-trip to an endpoint the Billing page polls. An
      // unreadable mode is itself an indefinite answer: getVerificationStatus
      // renders null as pending with that reason rather than guessing a mode.
      readStripeLiveModeStrict().catch(() => null),
    ]);

    // Reading the status is not enough on its own. If another autoscale
    // instance committed a mode toggle, this process has never verified the
    // newly active mode and — on a normally successful boot — has nothing
    // scheduled to. Without this the panel would poll a permanently
    // transitional state, reporting active verification with nothing in
    // flight. Idempotent and a no-op once any outcome is recorded.
    ensureVerificationArmedFor(verificationLiveMode);

    const guardStatus = getVerificationStatus(verificationLiveMode, WORKER_INSTANCE_ID);
    // `verified` alone overclaims: checkout opens on verification, but Stripe's
    // events reach this instance only once setup has registered the webhook. So
    // a verified mode carries its setup state, and a setup that keeps failing
    // shows on the panel rather than only in the log.
    const verification =
      guardStatus.state === "verified" && verificationLiveMode !== null
        ? { ...guardStatus, setup: getStripeSetupStatus(verificationLiveMode) }
        : guardStatus;

    res.json({
      activeSubscribers: tierCounts?.legendary ?? 0,
      registeredMembers: tierCounts?.registered ?? 0,
      webhookSecretConfigured,
      webhookUrl,
      stripeEnv,
      // Which Stripe driver this process runs (#566). The Billing page shows a
      // persistent notice for "fake", so fixture data is never mistaken for a
      // real test-mode account. Reported by the server, never inferred.
      stripeDriver: stripeDriver().kind,
      verification,
      webhookAudit: {
        duplicateSuppressedCount: duplicateSuppressedRows[0]?.cnt ?? 0,
        recentFailures,
      },
    });
  } catch (err) {
    logger.error({ err }, "[admin] stripe/summary error");
    res.status(500).json({ error: "Failed to load stripe summary" });
  }
});

// POST /admin/stripe/full-sync — trigger a full backfill of every tracked
// resource (products, prices, plans, customers, subscriptions, invoices,
// charges; payment methods are left to webhooks, Issue #1923). Shares the same in-process lock as the scoped
// sync — a concurrent scoped run returns 409 alreadyRunning.
//
// This is the same backfill that runs automatically after a live/test mode
// toggle, exposed here so admins can run it on demand without toggling modes.
router.post("/admin/stripe/full-sync", requireAdmin, bounded(), async (_req: Request, res: Response) => {
  try {
    const { getStripeSync } = await import("../lib/stripeClient");
    const { runFullSync } = await import("../lib/stripeSyncRunner");
    const sync = await getStripeSync();
    const result = runFullSync(sync);
    if (result.alreadyRunning) {
      res.status(409).json({
        success: false,
        alreadyRunning: true,
        message: "Sync already in progress — current run will finish shortly.",
      });
      return;
    }
    res.json({
      success: true,
      message: "Full sync started — all resources will be refreshed.",
    });
  } catch (err) {
    logger.error({ err }, "[admin] POST /admin/stripe/full-sync error");
    res.status(500).json({ error: "Failed to start full sync" });
  }
});

// POST /admin/stripe/sync — trigger a scoped resync of products/prices/plans.
//
// Scoped intentionally: customers/subscriptions/invoices/etc. are kept fresh
// by webhooks already, so the admin button only refreshes what it actually
// affects (the Plans block + checkout price IDs).
//
// Returns immediately after kicking off the background sync. The UI polls
// /admin/stripe/sync/status to render real-time progress per resource.
//
// If a sync is already running, this returns HTTP 409 + alreadyRunning:true
// rather than starting a duplicate concurrent sync.
router.post("/admin/stripe/sync", requireAdmin, bounded(), async (_req: Request, res: Response) => {
  try {
    const { getStripeSync } = await import("../lib/stripeClient");
    const { runScopedSync } = await import("../lib/stripeSyncRunner");
    const sync = await getStripeSync();
    const result = runScopedSync(sync);
    if (result.alreadyRunning) {
      res.status(409).json({
        success: false,
        alreadyRunning: true,
        message: "Sync already in progress — current run will finish shortly.",
      });
      return;
    }
    res.json({
      success: true,
      message: "Stripe sync started — watch progress below.",
    });
  } catch (err) {
    logger.error({ err }, "[admin] POST /admin/stripe/sync error");
    res.status(500).json({ error: "Failed to start sync" });
  }
});

// POST /admin/stripe/sync/_test/simulate — test-only hook used by the UI test
// for the per-resource progress panel. Drives the same `runScopedSync`
// machinery the real button uses, but with a stub driver that writes status
// rows directly so we can deterministically exercise success and failure paths
// without depending on what's in the test Stripe account at the moment.
//
// Disabled in production (returns 404) and gated behind requireAdmin like the
// real sync routes.
router.post("/admin/stripe/sync/_test/simulate", requireAdmin, bounded({
  body: z.strictObject({ failResource: text(40).optional(), delayMs: z.number().min(-1_000_000).max(600_000).optional() }),
}), async (req: Request, res: Response) => {
  if (isProductionEnv()) {
    res.status(404).end();
    return;
  }
  try {
    const body = (req.body ?? {}) as { failResource?: string; delayMs?: number };
    const failResource = body.failResource;
    const delayMs = typeof body.delayMs === "number" && body.delayMs >= 0 ? body.delayMs : 250;
    const allowed = ["products", "prices", "plans"] as const;
    type Res = (typeof allowed)[number];
    if (failResource !== undefined && !allowed.includes(failResource as Res)) {
      res.status(400).json({ error: "failResource must be one of products|prices|plans" });
      return;
    }

    const { getStripeSync } = await import("../lib/stripeClient");
    const { runScopedSync } = await import("../lib/stripeSyncRunner");
    const sync = await getStripeSync();
    const accountId = await sync.getAccountId();

    const makeStub = (resource: Res, shouldFail: boolean) => async (): Promise<{ synced: number }> => {
      await db.execute(sql`
        INSERT INTO stripe._sync_status (resource, account_id, status)
        VALUES (${resource}, ${accountId}, 'running')
        ON CONFLICT (resource, account_id) DO UPDATE
          SET status = 'running', error_message = NULL, updated_at = now()
      `);
      await new Promise(resolve => setTimeout(resolve, delayMs));
      if (shouldFail) {
        await db.execute(sql`
          UPDATE stripe._sync_status
          SET status = 'error', error_message = ${"Simulated failure for testing"}, updated_at = now()
          WHERE resource = ${resource} AND account_id = ${accountId}
        `);
        throw new Error("Simulated failure for testing");
      }
      await db.execute(sql`
        UPDATE stripe._sync_status
        SET status = 'complete', error_message = NULL, last_synced_at = now(), updated_at = now()
        WHERE resource = ${resource} AND account_id = ${accountId}
      `);
      return { synced: 0 };
    };

    // Reset existing _sync_status rows for these three resources so the UI
    // observes a true pending → running → complete transition. Without this,
    // a previous successful run leaves rows as "complete" and the UI would
    // show "N synced · X ago" for resources that haven't started yet in the
    // simulated run, defeating intermediate-state assertions.
    await db.execute(sql`
      DELETE FROM stripe._sync_status
      WHERE account_id = ${accountId}
        AND resource IN ('products', 'prices', 'plans')
    `);

    // SyncRunnerDriver requires every resource method, but `runScopedSync`
    // only invokes products/prices/plans. The customer-graph methods are
    // unreachable from this path; we stub them with a no-op resolving to 0
    // so the type is satisfied without changing simulate behaviour.
    const unreachable = async (): Promise<{ synced: number }> => ({ synced: 0 });
    const stub = {
      getAccountId: async () => accountId,
      syncProducts: makeStub("products", failResource === "products"),
      syncPrices: makeStub("prices", failResource === "prices"),
      syncPlans: makeStub("plans", failResource === "plans"),
      syncCustomers: unreachable,
      syncSubscriptions: unreachable,
      syncInvoices: unreachable,
      syncCharges: unreachable,
    };

    const result = runScopedSync(stub);
    if (result.alreadyRunning) {
      res.status(409).json({ alreadyRunning: true, message: "Sync already in progress" });
      return;
    }
    res.json({ success: true, failResource: failResource ?? null, delayMs });
  } catch (err) {
    logger.error({ err }, "[admin] POST /admin/stripe/sync/_test/simulate error");
    res.status(500).json({ error: "Failed to simulate sync" });
  }
});

// GET /admin/stripe/sync/status — read per-resource sync state for the UI poller.
router.get("/admin/stripe/sync/status", requireAdmin, bounded(), async (_req: Request, res: Response) => {
  try {
    const { getStripeSync } = await import("../lib/stripeClient");
    const { stripeMigrationsSettled } = await import("../lib/stripeInit");
    const { readSyncStatus } = await import("../lib/stripeSyncRunner");
    const sync = await getStripeSync();
    // The page asks once, on load. On a new database that can land while the
    // tables this reads are still being prepared (Issue #2166).
    await stripeMigrationsSettled();
    const accountId = await sync.getAccountId();
    const status = await readSyncStatus(accountId);
    res.json(status);
  } catch (err) {
    logger.error({ err }, "[admin] GET /admin/stripe/sync/status error");
    res.status(500).json({ error: "Failed to read sync status" });
  }
});

// ─── Missed Stripe events: list and replay (Issue #1244) ─────────────────────
//
// The list is the payment alert's own comparison, read uncached, so it shows
// exactly the events the alert counts and never one already replayed. Replay
// reads the event from Stripe with the verified client and processes it as a
// delivery would (lib/stripeEventReplay.ts). Only an id comes from the client.

router.get("/admin/stripe/missed-events", requireAdmin, bounded(), async (_req: Request, res: Response) => {
  try {
    const { compareStripeEvents } = await import("../lib/operationalHealth");
    const { readStripeLiveModeStrict } = await import("../lib/stripeModeRead");
    // The mode the list is for, so the panel can name it (Issue #1275).
    const [comparison, live] = await Promise.all([compareStripeEvents(), readStripeLiveModeStrict()]);
    const mode = live ? "live" : "test";
    if (comparison.status !== "ok") {
      res.json({ status: "unjudgeable", reason: comparison.reason, mode });
      return;
    }
    res.json({
      status: "ok",
      mode,
      unprocessed: comparison.unprocessed,
      events: comparison.missing.map((e) => ({ id: e.id, type: e.type, created: e.created.toISOString(), deliveryCheck: e.deliveryCheck })),
    });
  } catch (err) {
    logger.error({ err }, "[admin] missed Stripe events list failed");
    res.status(500).json({ error: "The missed Stripe events could not be read" });
  }
});

const REPLAY_STATUS: Record<string, number> = {
  malformed_id: 400,
  not_found: 404,
  wrong_mode: 409,
  mode_changed: 409,
  unsupported_type: 422,
  audit_unavailable: 503,
};

router.post("/admin/stripe/missed-events/:eventId/replay", requireAdmin, bounded({
  params: z.strictObject({ eventId: textId }),
}), async (req: Request, res: Response) => {
  try {
    const { replayStripeEvent } = await import("../lib/stripeEventReplay");
    const result = await replayStripeEvent(String(req.params.eventId ?? ""), req.user!.id);
    const status = result.outcome === "refused" ? (REPLAY_STATUS[result.reason] ?? 400) : result.outcome === "failed" ? 502 : 200;
    res.status(status).json(result);
  } catch (err) {
    logger.error({ err }, "[admin] missed Stripe event replay failed");
    res.status(500).json({ error: "The replay could not be started" });
  }
});

// ─── The automatic check against Stripe (launch Phase 10, increment 4) ──────
//
// The check runs itself daily (lib/stripeCheck/run.ts). These two routes let
// an admin read its newest run and open items, and start a run now; neither
// is needed in normal operation. A run started here is the same job, queued
// once however often the button is pressed, and refused for a few minutes
// after a run finishes so the page cannot be used to hammer Stripe's API.

/** How soon after a run finishes another may be started by hand. */
const STRIPE_CHECK_MANUAL_GAP_MS = 5 * 60_000;

router.get("/admin/stripe/check", requireAdmin, bounded(), async (_req: Request, res: Response) => {
  try {
    const { readStripeCheckView } = await import("../lib/stripeCheck/panel");
    res.json(await readStripeCheckView());
  } catch (err) {
    logger.error({ err }, "[admin] Stripe check read failed");
    res.status(500).json({ error: "The check against Stripe could not be read" });
  }
});

router.post("/admin/stripe/check/run", requireAdmin, bounded(), async (req: Request, res: Response) => {
  try {
    const { readStripeCheckView } = await import("../lib/stripeCheck/panel");
    const { enqueueStripeCheck } = await import("../lib/stripeCheck/run");
    const view = await readStripeCheckView();
    if (!view.declared) { res.status(409).json({ error: "No Stripe account is declared for this mode, so the check cannot run.", code: "account_undeclared" }); return; }
    if (view.running) { res.json({ started: false, alreadyRunning: true, jobId: view.running.jobId }); return; }
    const last = view.lastRun ? new Date(view.lastRun.finishedAt).getTime() : 0;
    const wait = last + STRIPE_CHECK_MANUAL_GAP_MS - Date.now();
    if (wait > 0) {
      res.status(429).json({ error: `A check finished moments ago. Another can start in ${Math.ceil(wait / 60_000)} minute(s).`, code: "too_soon", retryAfterMs: wait });
      return;
    }
    const { jobId, alreadyRunning } = await enqueueStripeCheck({ kind: "admin", adminId: req.user!.id });
    res.status(alreadyRunning ? 200 : 202).json({ started: !alreadyRunning, alreadyRunning, jobId });
  } catch (err) {
    logger.error({ err }, "[admin] Stripe check start failed");
    res.status(500).json({ error: "The check against Stripe could not be started" });
  }
});

/**
 * The offers screen (Phase 17, Plan 2, increment 2a, B3): the Stripe accounts
 * this environment can compare, and one account's catalogue compared with the
 * launch definition. Read-only: nothing here writes to Stripe, the mirror or
 * the app's mode. Live is listed only by the published app.
 */
router.get("/admin/stripe/catalogue", requireAdmin, bounded(), async (_req: Request, res: Response) => {
  try {
    const { catalogueTargets } = await import("../lib/stripeCatalogue");
    const { LAUNCH_OFFERS } = await import("../lib/stripeCatalogue/definition");
    res.json({ targets: await catalogueTargets(), offers: LAUNCH_OFFERS });
  } catch (err) {
    logger.error({ err }, "[admin] catalogue targets read failed");
    res.status(500).json({ error: "The Stripe accounts could not be listed" });
  }
});

router.get("/admin/stripe/catalogue/compare", requireAdmin, bounded({
  query: z.strictObject({ target: z.enum(["test", "live"]) }),
}), async (req: Request, res: Response) => {
  try {
    const { catalogueTargets, compareTarget } = await import("../lib/stripeCatalogue");
    const target = req.query.target as "test" | "live";
    const info = (await catalogueTargets()).find((t) => t.target === target);
    if (!info) { res.status(404).json({ error: "This environment cannot reach that Stripe account.", code: "target_unavailable" }); return; }
    res.json({ target: info, comparison: await compareTarget(target) });
  } catch (err) {
    logger.error({ err }, "[admin] catalogue comparison failed");
    res.status(500).json({ error: "The comparison could not be made" });
  }
});

/**
 * Apply (Phase 17, Plan 2, B5): make one account's catalogue match the
 * approved offers. The admin types the account's name exactly as the screen
 * shows it (`confirm`), checked here, so a press can never reach an account
 * the admin did not name. The request carries no price, amount or product:
 * what to sell is the definition in code. Audited in `admin_actions`.
 * Applying to live is on David's irreversible list, asked of him each time
 * before anyone presses it; live is reachable only from the published app.
 */
router.post("/admin/stripe/catalogue/apply", requireAdmin, bounded({
  body: z.strictObject({ target: z.enum(["test", "live"]), confirm: z.string().max(100) }),
}), async (req: Request, res: Response) => {
  try {
    const { catalogueTargets } = await import("../lib/stripeCatalogue");
    const { applyCatalogue } = await import("../lib/stripeCatalogue/apply");
    const { target, confirm } = req.body as { target: "test" | "live"; confirm: string };
    const info = (await catalogueTargets()).find((t) => t.target === target);
    if (!info) { res.status(404).json({ error: "This environment cannot reach that Stripe account.", code: "target_unavailable" }); return; }
    if (confirm.trim() !== info.label) {
      res.status(400).json({ error: `Type "${info.label}" exactly to apply to that account.`, code: "confirmation_mismatch" });
      return;
    }
    const result = await applyCatalogue(target === "live", req.user!.id);
    if (result.status === "busy") { res.status(409).json({ error: "An apply to this account is already running. Wait for it, then compare again.", code: "apply_running" }); return; }
    res.json({ target: info, result });
  } catch (err) {
    logger.error({ err }, "[admin] catalogue apply failed");
    res.status(500).json({ error: "The apply could not be run. Compare again to see what, if anything, changed." });
  }
});

/**
 * Payment history (Issue #1275): every check, replay and repair from Stripe,
 * newest first, a page at a time; `before` is the previous page's
 * `nextBefore`. These actions belong to no fact, so this is the only screen
 * that reads them.
 */
router.get("/admin/stripe/history", requireAdmin, bounded({
  query: z.strictObject({ before: qInt(0, Number.MAX_SAFE_INTEGER).optional(), limit: qInt(1, 1000).optional() }),
}), async (req: Request, res: Response) => {
  const raw = (k: string): number | null => {
    const v = req.query[k];
    if (typeof v !== "string" || !/^\d{1,15}$/.test(v)) return null;
    return Number(v);
  };
  try {
    const { readPaymentHistory } = await import("../lib/stripeCheck/history");
    res.json(await readPaymentHistory({ before: raw("before"), limit: raw("limit") ?? undefined }));
  } catch (err) {
    logger.error({ err }, "[admin] payment history read failed");
    res.status(500).json({ error: "The payment history could not be read" });
  }
});

/**
 * Repair from Stripe, on one remaining row of the panel (launch Phase 10,
 * increment 4b): the item is named by its worklist id only; the server reads
 * its object and kind from the worklist and re-reads the object from Stripe.
 * No brake applies: this is the admin applying what the brake held. Bounded
 * per admin, so the panel cannot be made into a Stripe-API hammer.
 */
const STRIPE_REPAIR_PER_MINUTE = 20;
const stripeItemActionsByAdmin = new Map<string, number[]>();
/**
 * One per-admin budget for every action on a check item that asks Stripe
 * (Repair from Stripe, End this record): false, and nothing else is done,
 * once the admin has used it up this minute.
 */
function takeStripeItemSlot(adminId: string): boolean {
  const now = Date.now();
  const recent = (stripeItemActionsByAdmin.get(adminId) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= STRIPE_REPAIR_PER_MINUTE) return false;
  recent.push(now);
  stripeItemActionsByAdmin.set(adminId, recent);
  return true;
}
router.post("/admin/stripe/check/items/:itemId/repair", requireAdmin, bounded({
  params: z.strictObject({ itemId: intId }),
}), async (req: Request, res: Response) => {
  const itemId = Number(req.params["itemId"]);
  if (!Number.isSafeInteger(itemId) || itemId <= 0) { res.status(400).json({ error: "That is not an item of the check." }); return; }
  const adminId = req.user!.id;
  if (!takeStripeItemSlot(adminId)) {
    res.status(429).json({ error: "Too many repairs in a minute. Wait a moment and try again.", code: "too_many" });
    return;
  }
  try {
    const { repairItemAsAdmin } = await import("../lib/stripeCheck/run");
    const result = await repairItemAsAdmin(itemId, adminId);
    if (!result) { res.status(404).json({ error: "That item is not open any more. Reload the page.", code: "not_open" }); return; }
    res.json(result);
  } catch (err) {
    logger.error({ err, itemId }, "[admin] Stripe repair failed");
    res.status(500).json({ error: "The repair could not be run" });
  }
});

/**
 * End this record (Issue #1820): settles an item saying Stripe does not have
 * a membership subscription or lifetime payment our record names. The item
 * is named by its worklist id only; the server binds it to exactly one record
 * and asks Stripe for that object again before anything changes
 * (lib/stripeCheck/endRecord.ts). Shares the repair's per-admin budget.
 */
router.post("/admin/stripe/check/items/:itemId/end-record", requireAdmin, bounded({
  params: z.strictObject({ itemId: intId }),
  body: z.strictObject({ reason: text(2000) }),
}), async (req: Request, res: Response) => {
  const itemId = Number(req.params["itemId"]);
  if (!Number.isSafeInteger(itemId) || itemId <= 0) { res.status(400).json({ error: "That is not an item of the check." }); return; }
  const reason = String((req.body as Record<string, unknown>)?.["reason"] ?? "").trim();
  if (!reason) { res.status(400).json({ error: "Give a reason for ending this record.", code: "reason_required" }); return; }
  const actor = req.user!;
  const label = adminLabel(actor);
  if (!label) { res.status(400).json({ error: "Your admin account has no name or email to record the ending under." }); return; }
  if (!takeStripeItemSlot(actor.id)) {
    res.status(429).json({ error: "Too many in a minute. Wait a moment and try again.", code: "too_many" });
    return;
  }
  try {
    const { endRecordAsAdmin } = await import("../lib/stripeCheck/endRecord");
    const result = await endRecordAsAdmin(itemId, { adminId: actor.id, adminLabel: label }, reason);
    if (!result) { res.status(404).json({ error: "That item is not open any more. Reload the page.", code: "not_open" }); return; }
    res.json(result);
  } catch (err) {
    logger.error({ err, itemId }, "[admin] ending a membership record failed");
    res.status(500).json({ error: "The record could not be ended" });
  }
});

router.post("/admin/stripe/test-event", requireAdmin, bounded({
  body: z.strictObject({ userId: textId.optional() }),
}), async (req: Request, res: Response) => {
  try {
    // The gate and the client come from ONE operation, deliberately.
    //
    // This used to check the mode through getConfigStringRaw — the lenient,
    // config-cached read — while the client it later built resolved the mode
    // through the guard's strict row read. On an autoscale instance that did not
    // handle a toggle those two disagree for the config cache's TTL, so this
    // route could pass its "test mode only" gate and then create a real customer
    // on the LIVE account. That divergence is a consequence of this increment:
    // before it, both reads went through the same cached path and always agreed.
    //
    // So the mode this refuses on is the mode the client was actually verified
    // for. There is no second read to disagree with.
    const { getVerifiedStripeClient } = await import("../lib/stripeClient");
    const { client: stripe, liveMode } = await getVerifiedStripeClient();

    if (liveMode) {
      res.status(403).json({ error: "Test events are only available in test mode" });
      return;
    }

    const { userId } = req.body as { userId?: string };
    if (!userId) {
      res.status(400).json({ error: "userId is required" });
      return;
    }

    const [targetUser] = await db.select({ id: usersTable.id, stripeCustomerId: usersTable.stripeCustomerId, email: usersTable.email })
      .from(usersTable)
      .where(and(eq(usersTable.id, userId), eq(usersTable.isActive, true)))
      .limit(1);

    if (!targetUser) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    const { stripeStorage } = await import("../lib/stripeStorage");

    let customerId = targetUser.stripeCustomerId;
    if (!customerId) {
      // The same client the gate above refused on — not a fresh construction,
      // which could resolve a different mode than the one just authorized.
      const customer = await stripe.customers.create({
        email: targetUser.email ?? undefined,
        metadata: { userId },
      });
      await stripeStorage.updateUserStripeCustomerId(userId, customer.id);
      customerId = customer.id;
    }

    // Build a minimal checkout.session.completed event with an embedded subscription object
    // (not a string ID) so the handler can process it without additional Stripe API calls.
    const { WebhookHandlers } = await import("../lib/webhookHandlers");

    const fakeSubId = `sub_test_${Date.now()}`;
    const embeddedSub = {
      id: fakeSubId,
      object: "subscription",
      customer: customerId,
      status: "active",
      cancel_at_period_end: false,
      current_period_end: Math.floor(Date.now() / 1000) + 30 * 24 * 60 * 60,
      items: {
        object: "list",
        data: [
          {
            id: `si_test_${Date.now()}`,
            object: "subscription_item",
            price: {
              id: `price_test_${Date.now()}`,
              object: "price",
              type: "recurring",
              recurring: { interval: "month", interval_count: 1, usage_type: "licensed", aggregate_usage: null },
              product: {
                id: "prod_test",
                object: "product",
                active: true,
                metadata: {},
              },
            },
          },
        ],
        has_more: false,
        total_count: 1,
        url: "/v1/subscription_items",
      },
    };

    const fakeEvent = {
      id: `evt_test_${Date.now()}`,
      object: "event",
      type: "checkout.session.completed",
      api_version: "2022-11-15",
      created: Math.floor(Date.now() / 1000),
      livemode: false,
      pending_webhooks: 0,
      request: { id: null, idempotency_key: null },
      data: {
        object: {
          id: `cs_test_${Date.now()}`,
          object: "checkout.session",
          customer: customerId,
          mode: "subscription",
          payment_status: "paid",
          status: "complete",
          subscription: embeddedSub,
          payment_intent: null,
          amount_total: 499,
          currency: "usd",
          metadata: {},
        },
      },
    };

    // processEventDirectly routes through the same domain switch as real webhooks,
    // with only Stripe sync + signature verification skipped (test mode only).
    await WebhookHandlers.processEventDirectly(fakeEvent as unknown as import("stripe").Stripe.Event);

    res.json({ success: true, message: `Test webhook processed — user ${userId} upgraded to legendary via checkout.session.completed domain handler` });
  } catch (err) {
    logger.error({ err }, "[admin] stripe/test-event error");
    const msg = err instanceof Error ? err.message : String(err);
    res.status(500).json({ error: "Test event failed", details: msg });
  }
});

// ── Feature Flag Admin Endpoints ──────────────────────────────────────────────

router.get("/admin/feature-flags", requireAdmin, bounded(), async (_req: Request, res: Response) => {
  const matrix = await getAllTierFeatureMatrix();
  res.json(matrix);
});

// The grid lives in code (lib/featureAccess.ts, ENTITLEMENT_GRID; launch
// Phase 13, increment 6): nothing writes it at runtime, so a write is refused.
// The refused old grid edit: its three keys stay accepted so a stale client still gets the 403.
router.patch("/admin/feature-flags", requireAdmin, bounded({
  body: z.strictObject({ tier: text(40).optional(), featureKey: text(100).optional(), enabled: z.boolean().optional() }),
}), (_req: Request, res: Response) => {
  res.status(403).json({ error: "Who gets which feature is set in code now and changes with a release, not here." });
});

router.post("/admin/_debug/sentry", requireAdmin, bounded(), (req: Request, res: Response) => {
  const userId = req.user?.id ?? "unknown";
  Sentry.getIsolationScope().setTag("debug", "sentry-test");
  Sentry.getIsolationScope().setUser({ id: userId });
  throw new Error(`Sentry test error triggered by admin user ${userId}`);
});

// Reports whether the backend Sentry SDK is configured, and with which
// environment / release. Used by the admin "Sentry diagnostics" card.
// The DSN value itself is never returned — only a boolean — so this is
// safe to expose behind requireAdmin.
router.get("/admin/sentry-status", requireAdmin, bounded(), (_req: Request, res: Response) => {
  const dsnConfigured = Boolean(process.env.SENTRY_DSN_BACKEND);
  const environment = appEnvironment();
  const release =
    process.env.REPLIT_DEPLOYMENT_ID ??
    process.env.REPLIT_GIT_COMMIT_SHA?.slice(0, 7) ??
    (process.env.OVERHYPE_SOURCE_COMMIT?.slice(0, 7) || "dev");
  res.json({ dsnConfigured, environment, release });
});

// GET /admin/email-queue — paginated list of email outbox rows, filterable by status
// Admin email queue is a typed projection of the shared async_jobs table
// filtered to queue = "email". The status vocabulary is the generic one
// (pending / processing / done / failed) — the legacy email-only values
// (sending / delivered / abandoned) were normalized in migration 0063.
// ─── Queue health (Phase 1 of the async-queue hardening plan) ───────────────
//
// Read-only. Derives everything by query from async_jobs + worker_lane_heartbeats
// and stores nothing, so async_jobs stays the single source of truth for job
// state. /admin/email-queue below is left exactly as it is — it remains the
// email-specific working view.

/**
 * GET /admin/queue-health — the AGGREGATE altitude.
 *
 * Per queue: the four raw tallies plus the two derived ones (`skipped`,
 * `abandonedNoRetry`) that `status` alone cannot express, oldest-pending age,
 * and 24h throughput. Per lane: live instance count, last-scheduled and
 * last-completed ages, in-flight count, and whether it is stalled fleet-wide.
 *
 * **Phase 1 carries no alert fields at all** — not even an empty array.
 * `job_alerts` does not exist until Phase 2's migration, so including the field
 * here would be either unbuildable or a lie: an empty `activeAlerts: []` reads
 * as "no alerts" on the very page whose job is to reveal problems, when the
 * truth is "alerting does not exist yet". Phase 2 adds it alongside the table.
 */
router.get("/admin/queue-health", requireAdmin, bounded(), async (req: Request, res: Response) => {
  try {
    // The page polls this every 5s (see the UAT doc); 60/60s per (ip, admin
    // user) comfortably covers one client's steady polling plus several open
    // tabs.
    const rateLimit = await checkSharedRateLimit(
      { endpoint: "admin.queue-health", ip: ipFromRequest(req), userId: req.user?.id ?? null },
      { limit: 60, windowMs: 60_000 },
    );
    if (!rateLimit.allowed) { res.status(429).json({ error: "Too many requests" }); return; }

    const [queues, lanes, storedFileDeletions, friendPhotos, engineCleanup, pictureCopies] = await Promise.all([queueHealth(db), laneHealth(db), storedFileDeletionHealth(db), friendPhotoCounts(), vendorCleanupCounts(db), copyWorkHealth()]);
    const now = Date.now();
    res.json({
      ts: new Date(now).toISOString(),
      queues,
      // Friend's photos (plan PLAN_OVERHYPE_WHO.md, C3): still open, closed and
      // awaiting cleanup, and failing it, so a cleanup that stalls is seen.
      friendPhotos,
      // Picture files still to delete (lib/storedFileDeletions.ts): the
      // durable cleanup list's outstanding count, so nothing waits unseen.
      storedFileDeletions,
      // Screen-size copies (Issue #2017): copy work waiting and failing, and
      // attempts still to reconcile, so a copy that keeps falling back is seen.
      pictureCopies,
      // Engine cleanup of members' photos (plan PLAN_FRIEND_PHOTO_PROTECTIONS.md,
      // intent 8; lib/vendorCleanup.ts): copies and requests in use, waiting,
      // failing and cleaned, so a cleanup that stalls is seen.
      engineCleanup,
      lanes: lanes.map((l) => ({
        ...l,
        lastScheduledAt: l.lastScheduledAt?.toISOString() ?? null,
        lastTickCompletedAt: l.lastTickCompletedAt?.toISOString() ?? null,
        lastScheduledAgeSeconds: l.lastScheduledAt
          ? Math.max(0, Math.round((now - l.lastScheduledAt.getTime()) / 1000))
          : null,
      })),
    });
  } catch (err) {
    logger.error({ err }, "[admin] queue-health error");
    const msg = err instanceof Error ? err.message : "Failed to load queue health";
    res.status(500).json({ error: msg });
  }
});

/**
 * GET /admin/queue-health/jobs — the PER-ITEM altitude.
 *
 * Bounded and paginated on purpose: the aggregate endpoint above is polled
 * continuously and must never be able to carry a 50,000-row backlog, so per-item
 * detail lives behind its own `limit` (capped at 100).
 *
 * Returns **all four** raw statuses, never just failures — a per-item view
 * limited to failures would leave `pending` and `processing` items with no
 * per-item state at all, which is the two-altitude contract violation this
 * endpoint exists to prevent. Each row also carries the derived `displayStatus`
 * and a **sanitized** `skipReason` from a closed set, so "skipped" and
 * "never retried" are reachable by the page rather than being collapsed into a
 * generic success and a generic failure.
 */
router.get("/admin/queue-health/jobs", requireAdmin, bounded({
  query: z.strictObject({ queue: text(100).optional(), status: text(40).optional(), page: qPage.optional(), limit: qInt(1, 100).optional() }),
}), async (req: Request, res: Response) => {
  try {
    // Only fetched on-demand (a queue row expanding), but shares the endpoint's
    // rate-limit family so a runaway client can't dump the table via repeated
    // paginated requests either.
    const rateLimit = await checkSharedRateLimit(
      { endpoint: "admin.queue-health.jobs", ip: ipFromRequest(req), userId: req.user?.id ?? null },
      { limit: 60, windowMs: 60_000 },
    );
    if (!rateLimit.allowed) { res.status(429).json({ error: "Too many requests" }); return; }

    const page = await queueHealthJobs(
      {
        queue: String(req.query["queue"] ?? "").trim() || undefined,
        status: String(req.query["status"] ?? "").trim() || undefined,
        page: parseInt(String(req.query["page"] ?? "1"), 10),
        limit: parseInt(String(req.query["limit"] ?? "50"), 10),
      },
      db,
    );
    res.json(page);
  } catch (err) {
    logger.error({ err }, "[admin] queue-health/jobs error");
    const msg = err instanceof Error ? err.message : "Failed to load queue jobs";
    res.status(500).json({ error: msg });
  }
});

router.get("/admin/email-queue", requireAdmin, bounded({
  query: z.strictObject({ page: qPage.optional(), limit: qInt(1, 1000).optional(), status: text(40).optional() }),
}), async (req: Request, res: Response) => {
  const VALID_STATUSES = ["pending", "recovering", "processing", "done", "failed"] as const;
  type JobStatus = typeof VALID_STATUSES[number];

  const page = Math.max(1, parseInt(String(req.query["page"] ?? "1"), 10));
  const limit = Math.min(100, Math.max(1, parseInt(String(req.query["limit"] ?? "50"), 10)));
  const offset = (page - 1) * limit;

  const rawStatus = String(req.query["status"] ?? "").trim();
  const queueFilter = eq(asyncJobsTable.queue, "email");
  const statusFilter = rawStatus && (VALID_STATUSES as readonly string[]).includes(rawStatus)
    ? and(queueFilter, eq(asyncJobsTable.status, rawStatus as JobStatus))
    : queueFilter;

  try {
    const [rows, [{ total }]] = await Promise.all([
      db
        .select({
          id: asyncJobsTable.id,
          payload: asyncJobsTable.payload,
          status: asyncJobsTable.status,
          attempts: asyncJobsTable.attempts,
          maxAttempts: asyncJobsTable.maxAttempts,
          lastError: asyncJobsTable.lastError,
          nextAttemptAt: asyncJobsTable.nextAttemptAt,
          createdAt: asyncJobsTable.createdAt,
          updatedAt: asyncJobsTable.updatedAt,
          result: asyncJobsTable.result,
        })
        .from(asyncJobsTable)
        .where(statusFilter)
        .orderBy(desc(asyncJobsTable.createdAt))
        .limit(limit)
        .offset(offset),
      db.select({ total: count() }).from(asyncJobsTable).where(statusFilter),
    ]);

    // Flatten the payload back into the per-row shape the admin UI expects.
    const flattened = rows.map((r) => {
      const p = (r.payload ?? {}) as { to?: string; subject?: string; text?: string; html?: string | null; kind?: string | null };
      return {
        id: r.id,
        to: p.to ?? "",
        subject: p.subject ?? "",
        // Never a credential a link carries (PR #1671 round 1): the stored message keeps them for delivery.
        text: withoutLinkCredentials(p.text ?? ""),
        html: withoutLinkCredentials(p.html ?? null),
        kind: p.kind ?? null,
        status: r.status,
        attempts: r.attempts,
        maxAttempts: r.maxAttempts,
        lastError: r.lastError,
        nextAttemptAt: r.nextAttemptAt,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
        // A finished row that sent nothing on purpose (Issue #1212): never "Delivered".
        skipReason: skipReasonOf(r),
      };
    });

    res.json({ rows: flattened, total, page, limit, validStatuses: VALID_STATUSES, retentionDays: CODE_SETTINGS.emailOutboxRetentionDays });
  } catch (err) {
    logger.error({ err }, "[admin] email-queue error");
    const msg = err instanceof Error ? err.message : "Failed to load email queue";
    res.status(500).json({ error: msg });
  }
});

// DELETE /admin/email-queue?status=done|failed|pending — bulk-delete email-queue rows with the given status
router.delete("/admin/email-queue", requireAdmin, bounded({
  query: z.strictObject({ status: text(40).optional() }),
}), async (req: Request, res: Response) => {
  const CLEARABLE_STATUSES = ["done", "failed", "pending"] as const;
  type ClearableStatus = typeof CLEARABLE_STATUSES[number];

  const rawStatus = String(req.query["status"] ?? "").trim();
  if (!rawStatus || !(CLEARABLE_STATUSES as readonly string[]).includes(rawStatus)) {
    res.status(400).json({
      error: `status query param must be one of: ${CLEARABLE_STATUSES.join(", ")}`,
    });
    return;
  }

  const status = rawStatus as ClearableStatus;

  try {
    const deleted = await db
      .delete(asyncJobsTable)
      .where(and(eq(asyncJobsTable.queue, "email"), eq(asyncJobsTable.status, status)))
      .returning({ id: asyncJobsTable.id });

    res.json({ success: true, deleted: deleted.length });
  } catch (err) {
    logger.error({ err }, "[admin] email-queue delete error");
    const msg = err instanceof Error ? err.message : "Delete failed";
    res.status(500).json({ error: msg });
  }
});

// POST /admin/email-queue/:id/retry — reset a failed row for one more send (into recovery, Issue #1000)
router.post("/admin/email-queue/:id/retry", requireAdmin, bounded({
  params: idParams,
}), async (req: Request, res: Response) => {
  const id = parseInt(String(req.params["id"] ?? ""), 10);
  if (isNaN(id)) {
    res.status(400).json({ error: "Invalid email outbox id" });
    return;
  }

  try {
    // Atomic conditional update: only resets the row if it is still failed.
    // This prevents a race where two concurrent admin retries both pass a
    // read-then-check and then both reset the same row to pending.
    //
    // maxAttempts is reset to the sentinel here too. Since PR288's finalize
    // change, a row that exhausted or terminally failed carries the ceiling
    // RESOLVED at that moment, persisted as a positive per-row value — correct
    // for a dead row, but wrong for one an admin is deliberately reopening: a
    // manual retry should follow whatever the queue's LIVE config says right
    // now (which may have been raised or lowered since this row first failed),
    // not the historical value frozen at the original failure.
    const [updated] = await db
      .update(asyncJobsTable)
      .set({
        attempts: 0,
        maxAttempts: USE_CONFIGURED_MAX_ATTEMPTS,
        nextAttemptAt: new Date(),
        updatedAt: new Date(),
        // A person retrying a failed email means "send it", including one held
        // back because it may already have gone out (Issue #1000, Q14: 2). The
        // reset also puts the row in recovery, so only a worker that sends
        // under the no-duplicate key may take it.
        ...emailRetryReset(),
      })
      .where(and(
        eq(asyncJobsTable.id, id),
        eq(asyncJobsTable.queue, "email"),
        eq(asyncJobsTable.status, "failed"),
      ))
      .returning();

    if (!updated) {
      const [current] = await db
        .select({ id: asyncJobsTable.id, status: asyncJobsTable.status })
        .from(asyncJobsTable)
        .where(and(eq(asyncJobsTable.id, id), eq(asyncJobsTable.queue, "email")))
        .limit(1);

      if (!current) {
        res.status(404).json({ error: "Email outbox row not found" });
        return;
      }
      res.status(400).json({
        error: `Cannot retry a row with status "${current.status}" — only failed rows can be retried`,
      });
      return;
    }

    // The row is not echoed: its payload holds the message, links and all (PR #1671 round 1).
    res.json({ success: true, id: updated.id, status: updated.status });
  } catch (err) {
    logger.error({ err }, "[admin] email-queue retry error");
    const msg = err instanceof Error ? err.message : "Retry failed";
    res.status(500).json({ error: msg });
  }
});


router.get("/admin/users/:id/data-export", requireAdmin, bounded({
  params: userIdParams,
}), async (req: Request, res: Response) => {
  const id = String(req.params["id"] ?? "");
  const payload = await exportUserData(id);
  res.json({ success: true, ...payload });
});

router.post("/admin/retention/run", requireAdmin, bounded(), async (_req: Request, res: Response) => {
  const result = await runRetentionWindowJobs();
  res.json({ success: true, result });
});

export default router;
