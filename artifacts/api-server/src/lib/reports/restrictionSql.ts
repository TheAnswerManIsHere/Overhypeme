/**
 * @purpose The restriction predicates as SQL, with no writers attached (launch Phase 9, increment 2): whether a row is restricted, its kind's own key column, and the public-fact term. A leaf module so the item status record (Phase 17, increment 2), which `restrictions.ts` calls, can read the same predicate without an import cycle. `restrictions.ts` re-exports every name.
 * @subsystem community
 */
import { and, eq, getTableName, sql, type SQL } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";
import { commentsTable, factsTable, overhypesTable, uploadImageMetadataTable, userAiImagesTable, type ReportTargetKind } from "@workspace/db/schema";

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

/**
 * Whether an unlifted restriction on (kind, key) is a decided removal rather
 * than a hold: its report was upheld, or it is a child-safety restriction. The
 * same test the item status record's `restrictionsSay` applies (lib/itemStatus.ts);
 * `__tests__/phase17.pulledFactAiImages.test.ts` holds the two together.
 */
export function removedByDecisionSql(kind: ReportTargetKind, key: SQL): SQL<boolean> {
  return sql<boolean>`EXISTS (
    SELECT 1 FROM content_restrictions cr LEFT JOIN content_reports rr ON rr.id = cr.report_id
    WHERE cr.target_kind = ${kind} AND cr.target_key = (${key})::text AND cr.lifted_at IS NULL AND ${DECIDED_REMOVAL}
  )`.mapWith(Boolean);
}

/**
 * The one statement of a decided removal, over an unlifted restriction `cr` left-joined to its report `rr`:
 * the report was upheld or confirmed for child safety, or the restriction is child safety's own.
 */
export const DECIDED_REMOVAL = sql`(rr.resolution IN ('upheld', 'child_safety') OR cr.cause = 'child_safety')`;

function qualified(table: PgTable, column: PgColumn): SQL {
  return sql`${sql.identifier(getTableName(table))}.${sql.identifier(column.name)}`;
}

/** Each target kind's own key column, qualified by its table's name. */
export const keyOf = {
  overhype: () => qualified(overhypesTable, overhypesTable.id),
  ai_image: () => qualified(userAiImagesTable, userAiImagesTable.id),
  photo: () => qualified(uploadImageMetadataTable, uploadImageMetadataTable.objectPath),
  fact: () => qualified(factsTable, factsTable.id),
  comment: () => qualified(commentsTable, commentsTable.id),
} as const satisfies Record<ReportTargetKind, () => SQL>;

/** Restricted, as a selected column or WHERE term over the kind's own table. */
export function rowRestricted(kind: ReportTargetKind): SQL<boolean> {
  return restrictedSql(kind, keyOf[kind]());
}

/** A decided removal holds the row (`removedByDecisionSql`), over the kind's own table. */
export function rowRemovedByDecision(kind: ReportTargetKind): SQL<boolean> {
  return removedByDecisionSql(kind, keyOf[kind]());
}

/** Not restricted, as a WHERE term over the kind's own table. */
export function rowNotRestricted(kind: ReportTargetKind): SQL<boolean> {
  return notRestrictedSql(kind, keyOf[kind]());
}

/**
 * A fact anyone may read: active and not restricted. Used wherever
 * `is_active` gates a public read; the restriction neither clears
 * `is_active` nor touches enrichment (plan, *Access under a restriction*).
 */
export function factPublic(): SQL {
  return and(eq(factsTable.isActive, true), rowNotRestricted("fact"))!;
}

/**
 * Why a fact is off the site, over the `facts` table (Phase 17 plan 1, Amendment 1): null while it is public
 * (`factPublic`); `removed` under a decided report; `held` under a report still being looked at; else
 * `pulled` (deactivated). The one reading an AI Image's page and its owner's Library share.
 */
export type FactOff = "pulled" | "held" | "removed";
export function factOffSql(): SQL<FactOff | null> {
  return sql<FactOff | null>`(CASE
    WHEN ${factPublic()} THEN NULL
    WHEN ${rowRemovedByDecision("fact")} THEN 'removed'
    WHEN ${rowRestricted("fact")} THEN 'held'
    ELSE 'pulled' END)`;
}

/** The same over an aliased `facts` table in raw SQL. */
export function factPublicRaw(alias: string): SQL {
  const a = sql.raw(alias);
  return sql`(${a}.is_active AND ${notRestrictedSql("fact", sql`${a}.id`)})`;
}
