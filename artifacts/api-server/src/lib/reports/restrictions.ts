/**
 * @purpose Whether an item is restricted, derived from its restriction records and passed explicitly into every access decision (launch Phase 9, increment 2). A restriction is one row per (target, cause); an item is restricted while any of its rows is unlifted; lifting one row never touches another.
 * @subsystem community
 *
 * Plan docs/plans/PLAN_PHASE9_COMMUNITY_TAKEDOWN.md, *Source-of-Truth Analysis*
 * and *Access under a restriction*. Restriction is deliberately NOT folded into
 * `liveContent`, which also means "not owner-deleted" and drives Recently
 * deleted, owner deletion and takedown eligibility: a restricted item stays
 * deletable by its owner, and lifting the last restriction serves it again
 * only if every other condition already allows it.
 *
 * Writers: `placeRestriction` and `liftRestriction` take a transaction. A
 * comment's restriction moves `facts.comment_count`, so it is written only
 * through the comment lifecycle (`setCommentRestriction`), which locks the
 * comment first; the high-level `restrict`/`lift` in `reports/actions.ts`
 * route comments there.
 */
import { and, eq, getTableName, isNull, sql, type SQL } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";
import { db } from "@workspace/db";
import {
  commentsTable,
  contentRestrictionsTable,
  factsTable,
  memesTable,
  uploadImageMetadataTable,
  userAiImagesTable,
  type ReportTargetKind,
  type RestrictionCause,
} from "@workspace/db/schema";
import { hasStatusRecord, settleItemStatus, withItemStatus } from "../itemStatus";

export type Executor = Pick<typeof db, "select" | "insert" | "update" | "delete" | "execute">;

/**
 * The SQL expression for an unlifted restriction on (kind, key). `key` must
 * be qualified by its table's name (see `keyOf`): inside the subquery an
 * unqualified `id` would bind to `content_restrictions.id`.
 */
export function restrictedSql(kind: ReportTargetKind, key: SQL): SQL<boolean> {
  return sql<boolean>`EXISTS (
    SELECT 1 FROM content_restrictions cr
    WHERE cr.target_kind = ${kind} AND cr.target_key = (${key})::text AND cr.lifted_at IS NULL
  )`.mapWith(Boolean);
}

export function notRestrictedSql(kind: ReportTargetKind, key: SQL): SQL<boolean> {
  return sql<boolean>`NOT ${restrictedSql(kind, key)}`.mapWith(Boolean);
}

function qualified(table: PgTable, column: PgColumn): SQL {
  return sql`${sql.identifier(getTableName(table))}.${sql.identifier(column.name)}`;
}

/** Each target kind's own key column, qualified by its table's name. */
export const keyOf = {
  meme: () => qualified(memesTable, memesTable.id),
  overhype: () => qualified(userAiImagesTable, userAiImagesTable.id),
  photo: () => qualified(uploadImageMetadataTable, uploadImageMetadataTable.objectPath),
  fact: () => qualified(factsTable, factsTable.id),
  comment: () => qualified(commentsTable, commentsTable.id),
} as const satisfies Record<ReportTargetKind, () => SQL>;

/** Restricted, as a selected column or WHERE term over the kind's own table. */
export function rowRestricted(kind: ReportTargetKind): SQL<boolean> {
  return restrictedSql(kind, keyOf[kind]());
}

/** Not restricted, as a WHERE term over the kind's own table. */
export function rowNotRestricted(kind: ReportTargetKind): SQL<boolean> {
  return notRestrictedSql(kind, keyOf[kind]());
}

/** Whether one item is restricted now. */
export async function isRestricted(kind: ReportTargetKind, key: string | number, executor: Executor = db): Promise<boolean> {
  const rows = await executor
    .select({ id: contentRestrictionsTable.id })
    .from(contentRestrictionsTable)
    .where(and(
      eq(contentRestrictionsTable.targetKind, kind),
      eq(contentRestrictionsTable.targetKey, String(key)),
      isNull(contentRestrictionsTable.liftedAt),
    ))
    .limit(1);
  return rows.length > 0;
}

export interface RestrictionInput {
  kind: ReportTargetKind;
  key: string | number;
  cause: RestrictionCause;
  reportId?: number | null;
  placedBy?: string | null;
}

/**
 * Place a restriction; a repeat of an unlifted (target, cause, report) is a
 * no-op. Returns the row's id, new or existing. Never for a comment outside
 * the comment lifecycle (the count would drift).
 */
export async function placeRestriction(tx: Executor, input: RestrictionInput): Promise<number> {
  const key = String(input.key);
  // The item's status record (Phase 17, increment 2): whether it was public is captured before the hold.
  if (hasStatusRecord(input.kind)) {
    const kind = input.kind;
    return withItemStatus(tx, kind, key, () => insertRestriction(tx, input, key));
  }
  return insertRestriction(tx, input, key);
}

async function insertRestriction(tx: Executor, input: RestrictionInput, key: string): Promise<number> {
  const inserted = await tx
    .insert(contentRestrictionsTable)
    .values({ targetKind: input.kind, targetKey: key, cause: input.cause, reportId: input.reportId ?? null, placedBy: input.placedBy ?? null })
    .onConflictDoNothing()
    .returning({ id: contentRestrictionsTable.id });
  if (inserted[0]) return inserted[0].id;
  const [existing] = await tx
    .select({ id: contentRestrictionsTable.id })
    .from(contentRestrictionsTable)
    .where(and(
      eq(contentRestrictionsTable.targetKind, input.kind),
      eq(contentRestrictionsTable.targetKey, key),
      eq(contentRestrictionsTable.cause, input.cause),
      input.reportId == null ? isNull(contentRestrictionsTable.reportId) : eq(contentRestrictionsTable.reportId, input.reportId),
      isNull(contentRestrictionsTable.liftedAt),
    ))
    .limit(1);
  return existing!.id;
}

/**
 * Lift the restrictions a predicate names — by id, or every unlifted one a
 * report placed — and never `child_safety` ones, which only child safety's
 * own disposition governs. Returns how many were lifted.
 */
export async function liftRestrictions(
  tx: Executor,
  which: { id: number } | { reportId: number },
  by: { liftedBy: string | null; reason: string },
): Promise<number> {
  const target = "id" in which ? eq(contentRestrictionsTable.id, which.id) : eq(contentRestrictionsTable.reportId, which.reportId);
  const lifted = await tx
    .update(contentRestrictionsTable)
    .set({ liftedAt: new Date(), liftedBy: by.liftedBy, liftReason: by.reason })
    .where(and(target, isNull(contentRestrictionsTable.liftedAt), sql`${contentRestrictionsTable.cause} <> 'child_safety'`))
    .returning({ id: contentRestrictionsTable.id, kind: contentRestrictionsTable.targetKind, key: contentRestrictionsTable.targetKey });
  await settleLifted(tx, lifted);
  return lifted.length;
}

/** Settle the status record of every item whose restriction was just lifted: it clears only if nothing else still hides the item. */
export async function settleLifted(tx: Executor, lifted: readonly { kind: string; key: string }[]): Promise<void> {
  const seen = new Set<string>();
  for (const { kind, key } of lifted) {
    if (!hasStatusRecord(kind) || seen.has(`${kind}:${key}`)) continue;
    seen.add(`${kind}:${key}`);
    await settleItemStatus(tx, kind, key);
  }
}

/** Whether child safety has accepted a hand-off about this item; its disposition then governs every copy. */
export async function childSafetyGoverns(kind: ReportTargetKind, key: string | number, executor: Executor = db): Promise<boolean> {
  const rows = await executor
    .select({ id: contentRestrictionsTable.id })
    .from(contentRestrictionsTable)
    .where(and(
      eq(contentRestrictionsTable.targetKind, kind),
      eq(contentRestrictionsTable.targetKey, String(key)),
      eq(contentRestrictionsTable.cause, "child_safety"),
      isNull(contentRestrictionsTable.liftedAt),
    ))
    .limit(1);
  return rows.length > 0;
}

/**
 * A fact anyone may read: active and not restricted. Used wherever
 * `is_active` gates a public read; the restriction neither clears
 * `is_active` nor touches enrichment (plan, *Access under a restriction*).
 */
export function factPublic(): SQL {
  return and(eq(factsTable.isActive, true), rowNotRestricted("fact"))!;
}

/** The same over an aliased `facts` table in raw SQL. */
export function factPublicRaw(alias: string): SQL {
  const a = sql.raw(alias);
  return sql`(${a}.is_active AND ${notRestrictedSql("fact", sql`${a}.id`)})`;
}

/** The refusal when a member's profile photo is hidden while a report is reviewed. */
export const PROFILE_PHOTO_HIDDEN = { error: "profile_photo_hidden", message: "Your profile photo is hidden while we review a report about it." } as const;

/** The refusal when a meme's picture was hidden while the meme was being made (#1635). */
export const SOURCE_HIDDEN = { error: "source_hidden", message: "This picture is hidden while we review a report about it." } as const;

/**
 * Serialise, within `tx`, the decisions and intakes that change which report
 * an item's urgent restriction belongs to (Codex, PR #1517 round 3).
 */
export async function lockReportTarget(tx: Executor, kind: ReportTargetKind, key: string): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`report-target:${kind}:${key}`}))`);
}
