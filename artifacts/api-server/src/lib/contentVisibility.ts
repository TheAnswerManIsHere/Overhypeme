/**
 * @purpose The one rule for whether a member's content is live (launch Phase 5, plan S2): an Overhype, an uploaded photo or a generated image is live when its owner has not deleted it. Every reader, the byte paths included, asks this module rather than spelling the test itself, so the second reason a thing is not live (its owner's account is being deleted, Increment 5) is added in one place.
 * @subsystem security
 */
import { and, getTableName, gt, isNotNull, lt, sql, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import type { db } from "@workspace/db";
import { overhypesTable, uploadImageMetadataTable, userAiImagesTable, usersTable } from "@workspace/db/schema";

import { CODE_SETTINGS } from "./codeSettings";
import { effectiveTierExpr } from "./membershipState";

/** The three tables that hold a member's own content. */
export type ContentTable = typeof overhypesTable | typeof uploadImageMetadataTable | typeof userAiImagesTable;

/**
 * A column spelled with its table's name. A single-table select renders its
 * columns unqualified, and inside a correlated subquery an unqualified name
 * binds to the subquery's own table when that table has the same column — so
 * every outer reference in a subquery here is spelled this way.
 */
function outer(table: ContentTable, column: PgColumn): SQL {
  return sql`${sql.identifier(getTableName(table))}.${sql.identifier(column.name)}`;
}

/** The column naming a content row's owner. */
function ownerColumn(table: ContentTable): PgColumn {
  return "createdById" in table ? table.createdById : table.userId;
}

/**
 * True for an account with an active deletion request: asked, not cancelled,
 * not yet purged (launch Phase 5, Increment 5; plan S2). Usable on its own
 * for the readers of an account rather than its content.
 */
export function ownerLeaving(owner: SQL | PgColumn): SQL<boolean> {
  return sql<boolean>`EXISTS (
    SELECT 1 FROM account_deletion_requests adr
    WHERE adr.user_id = ${owner} AND adr.cancelled_at IS NULL AND adr.stage <> 'done'
  )`.mapWith(Boolean);
}

/**
 * Whether an account has a shown public page (launch Phase 6, increment 5):
 * it has a handle, is active, is not suspended and is not being deleted. A
 * purged account has no row. As SQL over `users`, beside `ownerLeaving`, the
 * reason it composes; the creator page, its card, a name's link and an old
 * handle's redirect all ask this one test.
 */
export function publicPageShown(): SQL<boolean> {
  return sql<boolean>`(${usersTable.handle} IS NOT NULL AND ${usersTable.isActive} AND ${usersTable.suspendedAt} IS NULL AND NOT ${ownerLeaving(usersTable.id)})`.mapWith(Boolean);
}

/**
 * A user row's handle when its page is shown, else null: a column for the
 * selects that already read the user beside a name, so a name links only to
 * a page that answers.
 */
export function publicHandleOf(): SQL<string | null> {
  return sql<string | null>`CASE WHEN ${publicPageShown()} THEN ${usersTable.handle} END`;
}

/**
 * Whether a user row carries the Legendary mark beside its name and picture
 * (Phase 17, increment 5): its effective membership (a lapsed one is not
 * Legendary, as everywhere the tier is read: `effectiveTierExpr`), never the
 * admin role. The one thing a public payload says about a member's billing,
 * as SQL over `users` for the selects that already read the user beside a name.
 */
export function legendaryMarkOf(): SQL<boolean> {
  return sql<boolean>`(${effectiveTierExpr()} = 'legendary')`.mapWith(Boolean);
}

/**
 * The live test for one content table, as a boolean SQL expression over its
 * columns: usable in a WHERE, and as a selected column (`isLive`) where a
 * route must tell "removed" from "never existed".
 *
 * A row is live when its owner has not deleted it (`deleted_at` null) and its
 * owner's account is not being deleted (plan S2). The second reason is a join,
 * not a copied column, so cancelling a deletion makes everything the owner did
 * not delete by hand live again in one update to the request row.
 */
export function liveContent(table: ContentTable): SQL<boolean> {
  return sql<boolean>`(${outer(table, table.deletedAt)} IS NULL AND NOT ${ownerLeaving(outer(table, ownerColumn(table)))})`.mapWith(Boolean);
}

/**
 * A generated image is the account's own only when no fact's gallery serves
 * it. The image pipeline files every fact background it makes under the
 * account that asked for it (`mirrorToLegacyStorage`), and that background
 * belongs to every member of the fact: My content never lists, deletes or
 * purges it as one person's (PR #811's build report).
 */
export function aiImageIsOwnersOwn(table: typeof userAiImagesTable = userAiImagesTable): SQL<boolean> {
  // The gallery is `{ gender: [path, ...] }`; lax JSON path skips any other shape.
  return sql<boolean>`NOT EXISTS (
    SELECT 1 FROM facts f
    WHERE f.id = ${outer(table, table.factId)}
      AND jsonb_path_exists(f.legacy_ai_images, '$.*[*] ? (@ == $p)', jsonb_build_object('p', ${outer(table, table.storagePath)}))
  )`.mapWith(Boolean);
}

/** How long deleted content stays restorable, in days (in code since launch Phase 13, increment 6). */
export async function restoreWindowDays(): Promise<number> {
  return CODE_SETTINGS.contentRestoreWindowDays;
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Takes an owner's content lock for the rest of the transaction. The content
 * purger and the account purge both take it, so destroying one row of trash
 * and purging the whole account never interleave (plan S14). Per-owner locks
 * are `hashtext` keys, not registry numbers (`lib/advisoryLockKeys.ts`).
 */
export async function lockOwnerContent(tx: Tx, ownerId: string | null): Promise<void> {
  if (ownerId) await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`content-owner:${ownerId}`}))`);
}

/** The signed-in account's own row (`users.id`) is being deleted: for readers of an account rather than its content. */
export function userLeaving(): SQL<boolean> {
  return ownerLeaving(sql`${sql.identifier("users")}.${sql.identifier("id")}`);
}

/**
 * True while the row's owner is not being deleted. The content purger skips a
 * row whose owner is leaving: from the acceptance on, the account purge and
 * its dispute hold decide what happens to it (plan S14).
 */
export function ownerStaying(table: ContentTable): SQL<boolean> {
  return sql<boolean>`NOT ${ownerLeaving(outer(table, ownerColumn(table)))}`.mapWith(Boolean);
}

/** A row its owner deleted that is still inside its restore window. */
export function restorable(table: ContentTable, now = new Date()): SQL | undefined {
  return and(isNotNull(table.deletedAt), gt(table.purgeAfter, now));
}

/** A deleted row whose restore window has passed: the content purger's to remove. Never a pre-window tombstone (`purge_after` null). */
export function purgeDue(table: ContentTable, now = new Date()): SQL | undefined {
  return and(isNotNull(table.deletedAt), isNotNull(table.purgeAfter), lt(table.purgeAfter, now));
}

/** How a request may be served a content row's bytes. */
export type ByteAccess = "serve" | "serve-uncached" | "refuse";

/**
 * Who is served the bytes of a content row (plan S17): a live row as usual;
 * a row that is not live to its owner only, never into a shared cache, so
 * Recently deleted can show what they would restore; to anyone else, refused
 * like a missing object. `null` (no content row names the bytes) is not this
 * rule's to refuse.
 */
export function byteAccess(row: { isLive: boolean; ownerId: string | null; restricted: boolean } | null, viewerId: string | undefined): ByteAccess {
  // Restricted by a report (launch Phase 9, increment 2): refused to every
  // viewer, its owner included, like a missing object.
  if (row?.restricted) return "refuse";
  if (!row || row.isLive) return "serve";
  return row.ownerId && row.ownerId === viewerId ? "serve-uncached" : "refuse";
}

/** What a restore sets: live again, and no longer due for the purge. */
export const RESTORED = { deletedAt: null, purgeAfter: null } as const;

/** The two columns a delete sets: when it happened, and when the purge may destroy it. */
export async function deletionStamp(now = new Date()): Promise<{ deletedAt: Date; purgeAfter: Date }> {
  const days = await restoreWindowDays();
  return { deletedAt: now, purgeAfter: new Date(now.getTime() + days * 86_400_000) };
}
