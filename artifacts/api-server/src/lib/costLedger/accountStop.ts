/**
 * @purpose One account's daily AI spending against its figures: the $5 ring, the stop on its new AI work at $10 or its override, and the one question every place that starts paid AI work asks, whether it may
 * @subsystem cost-ledger
 *
 * Plan docs/plans/PLAN_AI_SPEND_ALERT.md (Issue #2071). The stop is a
 * disaster backstop for one runaway account, never a cost-per-Hypium limit:
 * it looks at one UTC day, never touches a balance, and lifts by itself.
 *
 * Asked at the provider seam (`fetch.ts`), so every path is covered, and at
 * the admission of a picture, a "Max it" and an upload, so nothing is taken
 * from a member first. The site's pause is asked first and its words win.
 *
 * A figure that cannot be worked out never refuses anyone (David, 2026-12-21):
 * it is logged and the work goes ahead. The site pause still holds then.
 */
import { and, eq, gte, sql, type SQL } from "drizzle-orm";
import { db } from "@workspace/db";
import { aiAccountCostsTable, usersTable, type AiSpendAlertKind } from "@workspace/db/schema";
import { isRealAdminRow } from "../adminIdentity";
import { logger } from "../logger";
import { reportOperationalAlert } from "../operationalAlerts";
import { currentCostContext } from "./context";
import { AiPausedError, assertAiNotPaused, claimSpendAlert, currentPauseRefusal, notePauseMet, runSpendCheck, type AiRefusalReason } from "./pause";
import { DAY_MS, utcDay } from "./record";
import { accountUncoveredOn, uncoveredCost } from "./uncovered";

/** A day's uncovered spending by one account that rings the phone. Fixed. */
export const ACCOUNT_WARNING_USD = 5;
/** A day's uncovered spending past which an account's new AI work stops, unless its member sheet sets another. */
export const DEFAULT_ACCOUNT_STOP_USD = 10;

/** The figure an account stops at: its own when one is set (0 is no AI work at all), else the usual. */
export function accountStopUsd(override: string | number | null | undefined): number {
  const own = override == null || override === "" ? NaN : Number(override);
  return Number.isFinite(own) && own >= 0 ? own : DEFAULT_ACCOUNT_STOP_USD;
}

/** Report one account's crossing once a day. One Sentry issue per account, day and kind, so none hides another. Never throws. */
async function ringOnce(kind: Extract<AiSpendAlertKind, "account_warning" | "account_stop">, day: string, userId: string, spentUsd: number, stopUsd: number): Promise<boolean> {
  try {
    if (!(await claimSpendAlert(day, kind, userId))) return false;
    const spent = Math.round(spentUsd * 100) / 100;
    logger.warn({ kind, day, userId, spentUsd: spent, stopUsd }, "[accountStop] an account reached a daily AI figure");
    reportOperationalAlert(kind === "account_stop" ? "ai_spend_account_stop" : "ai_spend_account_warning",
      { day, accountId: userId, spentUsd: spent, stopUsd }, [userId, day]);
    return true;
  } catch (err) {
    logger.error({ err, kind, day, userId }, "[accountStop] a spending alert could not be recorded");
    return false;
  }
}

const accountColumns = {
  id: usersTable.id,
  email: usersTable.email,
  emailVerifiedAt: usersTable.emailVerifiedAt,
  isAdmin: usersTable.isAdmin,
  override: usersTable.monthlyGenerationLimitOverrideUsd,
};

/** Why this account may start no new AI work today, or null when it may. A figure that cannot be read refuses nobody. */
async function accountRefusal(userId: string, now: Date): Promise<AiRefusalReason | null> {
  try {
    const [user] = await db.select(accountColumns).from(usersTable).where(eq(usersTable.id, userId)).limit(1);
    if (!user || isRealAdminRow(user)) return null;
    const stopUsd = accountStopUsd(user.override);
    if (stopUsd === 0) return "account_off"; // David's standing choice: no daily alert
    const day = utcDay(now);
    const spentUsd = await accountUncoveredOn(userId, day);
    if (spentUsd < stopUsd) return null;
    // Rung by whichever comes first, this refusal or the minute check. Not
    // awaited: whether it can be recorded changes nothing about the refusal.
    void ringOnce("account_stop", day, userId, spentUsd, stopUsd);
    return "account";
  } catch (err) {
    logger.error({ err, userId }, "[accountStop] an account's daily AI spending could not be worked out; its AI work goes ahead");
    return null;
  }
}

/** Why no new paid AI work may start for this account (the current work's, unless named), or null. The site's pause comes first. */
export async function aiRefusal(userId: string | undefined = currentCostContext().accountId, now = new Date()): Promise<AiRefusalReason | null> {
  return (await currentPauseRefusal()) ?? (userId ? accountRefusal(userId, now) : null);
}

/** Refuse a new paid submission while the site's AI is paused, or this account's is stopped. Collecting a request already sent never calls it. */
export async function assertAiAllowed(userId: string | undefined = currentCostContext().accountId): Promise<void> {
  await assertAiNotPaused();
  const reason = userId ? await accountRefusal(userId, new Date()) : null;
  if (!reason) return;
  notePauseMet(reason);
  throw new AiPausedError(reason);
}

export interface AccountSpend {
  userId: string;
  email: string | null;
  spentUsd: number;
  stopUsd: number;
  stopped: boolean;
}

/** Accounts whose uncovered spending on `day` reached $5 or their own stop; an admin's own is never among them. */
async function accountsAtAFigure(day: string): Promise<AccountSpend[]> {
  const spent: SQL<string> = sql`sum(${aiAccountCostsTable.costUsd})`;
  const rows = await db.select({ ...accountColumns, spent })
    .from(aiAccountCostsTable)
    .innerJoin(usersTable, eq(usersTable.id, aiAccountCostsTable.userId))
    .where(and(eq(aiAccountCostsTable.day, day), uncoveredCost()))
    .groupBy(usersTable.id)
    .having(gte(spent, sql`least(${ACCOUNT_WARNING_USD}::numeric, coalesce(${usersTable.monthlyGenerationLimitOverrideUsd}, ${DEFAULT_ACCOUNT_STOP_USD}))`));
  return rows.filter((r) => !isRealAdminRow(r)).map((r) => {
    const spentUsd = Number(r.spent);
    const stopUsd = accountStopUsd(r.override);
    return { userId: r.id, email: r.email, spentUsd, stopUsd, stopped: spentUsd >= stopUsd };
  });
}

/** Today's accounts at $5 or more, the most spent first, for the Costs page. */
export async function accountsToday(now = new Date()): Promise<AccountSpend[]> {
  return (await accountsAtAFigure(utcDay(now))).filter((a) => a.spentUsd >= ACCOUNT_WARNING_USD).sort((a, b) => b.spentUsd - a.spentUsd);
}

/**
 * The minute check. The $5 ring looks at the day before too, as the site's
 * does: a late cost or a returned picture can cross it after midnight. The
 * stop rings for today only: a cost found later never implies a refusal that
 * did not happen.
 */
export async function runAccountSpendCheck(now = new Date()): Promise<void> {
  const today = utcDay(now);
  for (const day of [utcDay(new Date(now.getTime() - DAY_MS)), today]) {
    for (const a of await accountsAtAFigure(day)) {
      if (a.spentUsd >= ACCOUNT_WARNING_USD) await ringOnce("account_warning", day, a.userId, a.spentUsd, a.stopUsd);
      if (day === today && a.stopped && a.stopUsd > 0) await ringOnce("account_stop", day, a.userId, a.spentUsd, a.stopUsd);
    }
  }
}

/** The minute check: the site's warning and pause, and every account's figures, each whatever became of the others. */
export async function runDailySpendChecks(now = new Date()): Promise<void> {
  const results = await Promise.allSettled([runSpendCheck(now), runAccountSpendCheck(now)]);
  const failed = results.find((r) => r.status === "rejected");
  if (failed) throw failed.reason;
}
