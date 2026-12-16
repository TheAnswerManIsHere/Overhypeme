/**
 * @purpose The admin Billing page's Payment history: every replay of a missed Stripe event, every check against Stripe, every repair from Stripe and every apply of the approved offers (Phase 17, Plan 2, B5), newest first, a page at a time, read from `admin_actions` with each finished action as one record.
 * @subsystem payments
 *
 * Issue #1275 (plan `docs/plans/PLAN_PHASE10_MEMBERSHIP_MONEY.md`, section E:
 * "admin History renders a replay's and a repair's event or object id and
 * outcome in words"; David's Q7: 1, 2026-12-04). These actions belong to no
 * fact, so a fact's History never reads them, and the check panel shows only
 * the newest run; this is where an admin reads what the check, a replay or a
 * Repair from Stripe did after the fact.
 *
 * A replay and a repair each write an attempt row and then an outcome row. An
 * attempt is left out when its own outcome follows it — the next row of the
 * same action, key and actor after it, with no other attempt of that key in
 * between — so a finished action reads as one record. An attempt with no
 * outcome (the process stopped between the two writes) stays, and says only
 * that it started. Both modes are listed; each record names its own.
 *
 * Who acted is read from what each record stores, never from `actor_id`
 * alone: that column is nulled when an admin's account is deleted, so a null
 * there does not mean the automatic check (round 1 of PR #1606). See `byOf`.
 *
 * Read cost: newest first by primary key with a limit, so the scan stops at
 * the page; `admin_actions` has no index on `action`, and the outcome lookups
 * read forward from each attempt's id. Fine at pre-launch volume; an index is
 * the remedy if the table grows (a migration, so its own change).
 */
import { sql } from "drizzle-orm";
import { db } from "@workspace/db";
import type { AdminAction } from "@workspace/api-zod";

export const PAYMENT_HISTORY_ACTIONS = ["stripe_event_replayed", "stripe_check_run", "stripe_check_repair", "stripe_catalogue_applied"] as const satisfies readonly AdminAction[];
export const PAYMENT_HISTORY_PAGE = 50;
const PAGE_MAX = 200;

/** Who acted: the automatic check, an admin, or — for an older replay whose admin's account is gone — not recorded. */
export type PaymentActor = "automatic" | "admin" | "unknown";

/**
 * Who acted, as SQL over an `admin_actions` row aliased `t`, from positive
 * evidence only:
 *  - `detail.by`, which every replay and repair has stored since PR #1606;
 *  - a check run's `detail.actor` ("schedule", or the admin's id), stored since it was written;
 *  - an older repair's `detail.jobId`: the automatic check repairs only inside its job,
 *    and Repair from Stripe has no job, so a job id means automatic and none means an admin;
 *  - an older replay names an admin only by `actor_id`, so one with none is not recorded:
 *    the automatic check, or an admin whose account has since been deleted.
 */
export const byOf = (t: string) => sql.raw(`(CASE
  WHEN ${t}.detail->>'by' IN ('automatic', 'admin') THEN ${t}.detail->>'by'
  WHEN ${t}.action = 'stripe_check_run' THEN CASE WHEN ${t}.detail->>'actor' = 'schedule' THEN 'automatic' ELSE 'admin' END
  WHEN ${t}.action = 'stripe_check_repair' THEN CASE WHEN ${t}.detail->>'jobId' IS NOT NULL THEN 'automatic' ELSE 'admin' END
  WHEN ${t}.actor_id IS NOT NULL THEN 'admin'
  ELSE 'unknown' END)`);

export interface PaymentHistoryEntry {
  id: number;
  action: (typeof PAYMENT_HISTORY_ACTIONS)[number];
  /** Who acted (see `byOf`). */
  by: PaymentActor;
  /** The admin's id; null when automatic, or when the admin's account is gone. */
  actorId: string | null;
  /** The admin's name; null when automatic, or when the admin's account is gone. */
  actorName: string | null;
  detail: Record<string, unknown>;
  createdAt: string;
}

export interface PaymentHistoryPage {
  entries: PaymentHistoryEntry[];
  /** Pass as `before` for the next, older page; null when there is none. */
  nextBefore: number | null;
}

/** The same action, on the same event or object, by the same actor. */
const sameKey = (x: string) => sql.raw(`
  ${x}.action = a.action
  AND ${x}.actor_id IS NOT DISTINCT FROM a.actor_id
  AND (${x}.detail->>'eventId') IS NOT DISTINCT FROM (a.detail->>'eventId')
  AND (${x}.detail->>'objectId') IS NOT DISTINCT FROM (a.detail->>'objectId')
  AND (${x}.detail->>'kind') IS NOT DISTINCT FROM (a.detail->>'kind')`);

export async function readPaymentHistory(opts: { before?: number | null; limit?: number } = {}): Promise<PaymentHistoryPage> {
  const limit = Math.min(Math.max(1, Math.trunc(opts.limit ?? PAYMENT_HISTORY_PAGE)), PAGE_MAX);
  const before = opts.before != null && Number.isSafeInteger(opts.before) && opts.before > 0 ? opts.before : null;
  const actions = sql.join(PAYMENT_HISTORY_ACTIONS.map((a) => sql`${a}`), sql`, `);
  const result = await db.execute(sql`
    SELECT a.id, a.action, ${byOf("a")} AS "by", a.actor_id AS "actorId",
           coalesce(u.display_name, u.first_name, u.email) AS "actorName",
           a.detail, a.created_at AS "createdAt"
    FROM admin_actions a
    LEFT JOIN users u ON u.id = a.actor_id
    WHERE a.action IN (${actions})
      ${before !== null ? sql`AND a.id < ${before}` : sql``}
      AND NOT (
        coalesce(a.detail->>'phase', '') = 'attempt'
        AND EXISTS (
          SELECT 1 FROM admin_actions o
          WHERE o.id > a.id AND coalesce(o.detail->>'phase', '') = 'outcome' AND ${sameKey("o")}
            AND NOT EXISTS (
              SELECT 1 FROM admin_actions a2
              WHERE a2.id > a.id AND a2.id < o.id AND coalesce(a2.detail->>'phase', '') = 'attempt' AND ${sameKey("a2")}
            )
        )
      )
    ORDER BY a.id DESC
    LIMIT ${limit + 1}
  `);
  const rows = result.rows as Array<{ id: number; action: PaymentHistoryEntry["action"]; by: PaymentActor; actorId: string | null; actorName: string | null; detail: Record<string, unknown> | null; createdAt: Date | string }>;
  const page = rows.slice(0, limit);
  return {
    entries: page.map((r) => ({
      id: Number(r.id),
      action: r.action,
      by: r.by,
      actorId: r.actorId,
      actorName: r.actorName,
      detail: r.detail ?? {},
      createdAt: (r.createdAt instanceof Date ? r.createdAt : new Date(r.createdAt)).toISOString(),
    })),
    nextBefore: rows.length > limit ? Number(page[page.length - 1]!.id) : null,
  };
}
