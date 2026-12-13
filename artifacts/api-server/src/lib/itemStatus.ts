/**
 * @purpose Why a public item's address stopped working (Phase 17, increment 2; David's Q18–Q20, Q60: 1): the item status record, written by the code that hides, deletes, removes or restores a fact, meme or Overhype, and read by the item's own page route to word its answer. It decides nothing — the access rule still refuses the address — and it answers only for an item that was publicly available immediately before it was first hidden, so a private, never-approved or born-restricted item answers exactly as one that never existed.
 * @subsystem moderation
 */
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { db } from "@workspace/db";
import {
  itemStatusRecordsTable, memesTable, userAiImagesTable, factsTable,
  type ItemStatusClassification, type ItemStatusKind, type ItemStatusReason,
} from "@workspace/db/schema";
import { liveContent } from "./contentVisibility";

/** Anything that can run the record's reads and writes: `db` or a transaction. */
export type StatusExecutor = Pick<typeof db, "select" | "insert" | "update" | "delete" | "execute">;

export type ItemKind = ItemStatusKind;

const STATUS_KINDS: readonly string[] = ["fact", "meme", "overhype"];

/** Whether a report target kind has status records (photos and comments have no public page). */
export function hasStatusRecord(kind: string): kind is ItemKind {
  return STATUS_KINDS.includes(kind);
}

/**
 * An unlifted restriction on the row, as raw SQL over its table's id (this module cannot import the restriction
 * module, which calls it). The id is spelled with its table's name: a single-table select renders columns
 * unqualified, which inside this subquery would bind to the restriction's own id.
 */
function restrictedSql(kind: ItemKind, table: "facts" | "memes" | "user_ai_images") {
  return sql<boolean>`EXISTS (SELECT 1 FROM content_restrictions x WHERE x.target_kind = ${kind} AND x.target_key = (${sql.identifier(table)}.id)::text AND x.lifted_at IS NULL)`.mapWith(Boolean);
}

/** The item as the status decision reads it: its public address and every reason it may be unavailable. */
interface ItemNow {
  address: string | null;
  /** Available to a stranger now, by the complete access rule. */
  publicNow: boolean;
  /** Deleted (by its maker or a takedown) and not yet purged. */
  deleted: boolean;
  /** Its maker's account is being deleted. */
  ownerLeaving: boolean;
  /** Held by moderation (a meme's status other than live). */
  held: boolean;
  /** The fact is inactive (the fact itself, or an Overhype's fact). */
  factInactive: boolean;
}

async function itemNow(ex: StatusExecutor, kind: ItemKind, key: string): Promise<ItemNow | null> {
  const id = Number(key);
  if (!Number.isSafeInteger(id)) return null;
  if (kind === "fact") {
    const [f] = await ex.select({ isActive: factsTable.isActive, restricted: restrictedSql("fact", "facts") })
      .from(factsTable).where(eq(factsTable.id, id)).limit(1);
    if (!f) return null;
    return { address: String(id), publicNow: f.isActive && !f.restricted, deleted: false, ownerLeaving: false, held: false, factInactive: !f.isActive };
  }
  if (kind === "meme") {
    const m = memesTable;
    const [row] = await ex.select({
      slug: m.permalinkSlug, isPublic: m.isPublic, status: m.status, deleted: sql<boolean>`(${m.deletedAt} IS NOT NULL)`.mapWith(Boolean),
      live: liveContent(m), restricted: restrictedSql("meme", "memes"),
    }).from(m).where(eq(m.id, id)).limit(1);
    if (!row) return null;
    return {
      address: row.slug, publicNow: row.isPublic && row.live && row.status === "live" && !row.restricted,
      deleted: row.deleted, ownerLeaving: !row.live && !row.deleted, held: row.status !== "live", factInactive: false,
    };
  }
  const a = userAiImagesTable;
  const [row] = await ex.select({
    slug: a.permalinkSlug, isPublic: a.isPublic, deleted: sql<boolean>`(${a.deletedAt} IS NOT NULL)`.mapWith(Boolean),
    live: liveContent(a), restricted: restrictedSql("overhype", "user_ai_images"),
    factPublic: sql<boolean>`(${factsTable.isActive} AND NOT ${restrictedSql("fact", "facts")})`.mapWith(Boolean),
  }).from(a).innerJoin(factsTable, eq(factsTable.id, a.factId)).where(eq(a.id, id)).limit(1);
  if (!row) return null;
  return {
    address: row.slug, publicNow: row.isPublic && row.live && row.factPublic && !row.restricted,
    deleted: row.deleted, ownerLeaving: !row.live && !row.deleted, held: false, factInactive: !row.factPublic,
  };
}

/** What the item's unlifted restrictions say: a decided removal (with its public reason), a hold under review, or nothing. */
async function restrictionsSay(ex: StatusExecutor, kind: ItemKind, key: string): Promise<{ removed: boolean; reason: ItemStatusReason | null } | null> {
  const { rows } = await ex.execute<{ cause: string; resolution: string | null; category: string | null }>(sql`
    SELECT x.cause, r.resolution, r.category
    FROM content_restrictions x LEFT JOIN content_reports r ON r.id = x.report_id
    WHERE x.target_kind = ${kind} AND x.target_key = ${key} AND x.lifted_at IS NULL`);
  if (rows.length === 0) return null;
  const upheld = rows.filter((r) => r.resolution === "upheld");
  if (upheld.length > 0) return { removed: true, reason: upheld.some((r) => r.category === "copyright") ? "copyright" : "guidelines" };
  if (rows.some((r) => r.cause === "child_safety" || r.resolution === "child_safety")) return { removed: true, reason: null };
  return { removed: false, reason: null };
}

/** Whether a stranger may see the item now; what a writer captures before the write that may hide it. */
export async function publiclyAvailable(ex: StatusExecutor, kind: ItemKind, key: string | number): Promise<boolean> {
  return (await itemNow(ex, kind, String(key)))?.publicNow === true;
}

export interface SettleOptions {
  /** The item was publicly available immediately before this write (captured by the writer). Without it, no new record is written. */
  wasPublic?: boolean;
  /** This write deleted the item, and who did: its maker, or an admin's takedown. */
  deletedBy?: "maker" | "takedown";
}

/**
 * Bring the item's status record in line with the item, after a write that may have changed whether it is
 * available. Available again by the complete access rule: the record goes. Still or newly unavailable: the
 * record says why — a decided removal, else a takedown, else a hold under review, else its fact gone, else
 * its maker's delete — keeping the public evidence captured when it was first hidden. Hidden only by its own
 * privacy: the record goes, and private keeps its existing answer. No record exists for an item that was not
 * publicly available immediately before it was first hidden.
 */
export async function settleItemStatus(ex: StatusExecutor, kind: ItemKind, key: string | number, opts: SettleOptions = {}): Promise<void> {
  const k = String(key);
  const now = await itemNow(ex, kind, k);
  if (!now || !now.address) return;
  const t = itemStatusRecordsTable;
  const mine = and(eq(t.itemKind, kind), eq(t.itemKey, k));
  if (now.publicNow) {
    await ex.delete(t).where(mine);
    return;
  }
  const [existing] = await ex.select().from(t).where(mine).limit(1);
  const deletedBy = opts.deletedBy ?? (now.deleted ? existing?.deletedBy ?? null : null);
  const restrictions = await restrictionsSay(ex, kind, k);
  let classification: ItemStatusClassification;
  let reason: ItemStatusReason | null = null;
  if (restrictions?.removed) {
    classification = "removed";
    reason = restrictions.reason;
  } else if (deletedBy === "takedown") classification = "removed";
  else if (restrictions || now.held) classification = "under_review";
  else if (now.factInactive) classification = "removed";
  else if (deletedBy === "maker" || now.ownerLeaving) classification = "maker_deleted";
  else {
    await ex.delete(t).where(mine);
    return;
  }
  if (existing) {
    await ex.update(t).set({ classification, reason, deletedBy, address: now.address, updatedAt: new Date() }).where(mine);
  } else if (opts.wasPublic) {
    await ex.insert(t).values({ itemKind: kind, itemKey: k, address: now.address, classification, reason, deletedBy, wasPublic: true })
      .onConflictDoUpdate({ target: [t.itemKind, t.itemKey], set: { classification, reason, deletedBy, address: now.address, updatedAt: new Date() } });
  }
}

/** Run a write that may hide or restore an item, with its status record captured before and settled after. */
export async function withItemStatus<T>(ex: StatusExecutor, kind: ItemKind, key: string | number, write: () => Promise<T>, opts: Omit<SettleOptions, "wasPublic"> = {}): Promise<T> {
  const wasPublic = await publiclyAvailable(ex, kind, key);
  const out = await write();
  await settleItemStatus(ex, kind, key, { ...opts, wasPublic });
  return out;
}

/**
 * The items are being purged (the restore window ran out, "Delete now", or the account's purge): a record
 * that is not a removal goes with them (Q60: 1), after which the address gets the neutral answer. A
 * removal's record is kept.
 */
export async function dropOnPurge(ex: StatusExecutor, kind: "meme" | "overhype", keys: readonly (string | number)[]): Promise<void> {
  if (keys.length === 0) return;
  const t = itemStatusRecordsTable;
  await ex.delete(t).where(and(eq(t.itemKind, kind), inArray(t.itemKey, keys.map(String)), ne(t.classification, "removed")));
}

/** The machine codes an item's page tells apart (the client words them; Phase 17, increment 1's construct). */
export const ITEM_STATUS_CODE: Record<ItemStatusClassification, string> = {
  maker_deleted: "ITEM_DELETED",
  under_review: "ITEM_UNDER_REVIEW",
  removed: "ITEM_REMOVED",
};

/** Why the address stopped working, for an item that was publicly available; null to answer as today. */
export async function statusAnswer(kind: ItemKind, address: string): Promise<{ code: string; reason: ItemStatusReason | null } | null> {
  const t = itemStatusRecordsTable;
  const [row] = await db.select({ classification: t.classification, reason: t.reason, wasPublic: t.wasPublic })
    .from(t).where(and(eq(t.itemKind, kind), eq(t.address, address))).limit(1);
  if (!row || !row.wasPublic) return null;
  return { code: ITEM_STATUS_CODE[row.classification], reason: row.classification === "removed" ? row.reason : null };
}
