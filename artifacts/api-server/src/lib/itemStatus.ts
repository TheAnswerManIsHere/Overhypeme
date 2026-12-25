/**
 * @purpose Why a public item's address stopped working (Phase 17, increment 2; David's Q18–Q20, Q60: 1): the item status record, written by the code that hides, deletes, removes or restores a fact, Overhype or AI Image, and read by the item's own page route to word its answer. It decides nothing — the access rule still refuses the address — and it answers only for an item that was publicly available immediately before it was first hidden, so a private, never-approved or born-restricted item answers exactly as one that never existed.
 * @subsystem moderation
 */
import { and, eq, inArray, isNotNull, ne, sql } from "drizzle-orm";
import { db } from "@workspace/db";
import {
  itemStatusRecordsTable, overhypesTable, userAiImagesTable, factsTable,
  type ItemStatusClassification, type ItemStatusKind, type ItemStatusReason,
} from "@workspace/db/schema";
import { liveContent } from "./contentVisibility";
import { recordActivity, type ActivityKind } from "./activityRecord";
import { factPublic, rowRestricted } from "./reports/restrictionSql";

/** Anything that can run the record's reads and writes: `db` or a transaction. */
export type StatusExecutor = Pick<typeof db, "select" | "insert" | "update" | "delete" | "execute">;

export type ItemKind = ItemStatusKind;

const STATUS_KINDS: readonly string[] = ["fact", "overhype", "ai_image"];

/** Whether a report target kind has status records (photos and comments have no public page). */
export function hasStatusRecord(kind: string): kind is ItemKind {
  return STATUS_KINDS.includes(kind);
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
  /** Held by moderation (an Overhype's status other than live). */
  held: boolean;
  /** The fact is inactive (the fact itself, or an AI Image's fact). */
  factInactive: boolean;
  /** An unlifted restriction holds the item itself. */
  restricted: boolean;
  /** An AI Image's fact, when that fact is active but held by a restriction: the AI Image is under review with it. */
  factHeldId?: number;
  /** An AI Image's fact, whose restrictions it inherits while the fact is off. */
  factId?: number;
  /** Who its Activity entries go to: a fact's submitter, an Overhype's or an AI Image's maker. */
  ownerId: string | null;
}

async function itemNow(ex: StatusExecutor, kind: ItemKind, key: string): Promise<ItemNow | null> {
  const id = Number(key);
  if (!Number.isSafeInteger(id)) return null;
  if (kind === "fact") {
    const [f] = await ex.select({ isActive: factsTable.isActive, restricted: rowRestricted("fact"), ownerId: factsTable.submittedById })
      .from(factsTable).where(eq(factsTable.id, id)).limit(1);
    if (!f) return null;
    return { address: String(id), publicNow: f.isActive && !f.restricted, deleted: false, ownerLeaving: false, held: false, factInactive: !f.isActive, restricted: f.restricted, ownerId: f.ownerId };
  }
  if (kind === "overhype") {
    const m = overhypesTable;
    const [row] = await ex.select({
      slug: m.permalinkSlug, isPublic: m.isPublic, status: m.status, deleted: sql<boolean>`(${m.deletedAt} IS NOT NULL)`.mapWith(Boolean),
      live: liveContent(m), restricted: rowRestricted("overhype"), ownerId: m.createdById,
    }).from(m).where(eq(m.id, id)).limit(1);
    if (!row) return null;
    return {
      address: row.slug, publicNow: row.isPublic && row.live && row.status === "live" && !row.restricted,
      deleted: row.deleted, ownerLeaving: !row.live && !row.deleted, held: row.status !== "live", factInactive: false, restricted: row.restricted, ownerId: row.ownerId,
    };
  }
  const a = userAiImagesTable;
  const [row] = await ex.select({
    slug: a.permalinkSlug, isPublic: a.isPublic, deleted: sql<boolean>`(${a.deletedAt} IS NOT NULL)`.mapWith(Boolean),
    live: liveContent(a), restricted: rowRestricted("ai_image"),
    factPublic: sql<boolean>`(${factPublic()})`.mapWith(Boolean), factId: a.factId, factActive: factsTable.isActive, ownerId: a.userId,
  }).from(a).innerJoin(factsTable, eq(factsTable.id, a.factId)).where(eq(a.id, id)).limit(1);
  if (!row) return null;
  return {
    address: row.slug, publicNow: row.isPublic && row.live && row.factPublic && !row.restricted,
    deleted: row.deleted, ownerLeaving: !row.live && !row.deleted, held: false, factInactive: !row.factPublic, restricted: row.restricted, ownerId: row.ownerId,
    ...(row.factActive && !row.factPublic ? { factHeldId: row.factId } : {}),
    factId: row.factId,
  };
}

interface RestrictionsSay {
  removed: boolean;
  reason: ItemStatusReason | null;
  /** The report category the owner's Activity entry names: the upheld report's when removed, else the earliest hold's. */
  category: string | null;
  /** A child-safety matter holds the item (its cause, a report about a minor, or child safety's disposition): its owner is never told. */
  childSafety: boolean;
}

/** What the item's unlifted restrictions say: a decided removal (with its public reason), a hold under review, or nothing. */
async function restrictionsSay(ex: StatusExecutor, kind: ItemKind, key: string): Promise<RestrictionsSay | null> {
  const { rows } = await ex.execute<{ cause: string; resolution: string | null; category: string | null }>(sql`
    SELECT x.cause, r.resolution, r.category
    FROM content_restrictions x LEFT JOIN content_reports r ON r.id = x.report_id
    WHERE x.target_kind = ${kind} AND x.target_key = ${key} AND x.lifted_at IS NULL
    ORDER BY x.id`);
  if (rows.length === 0) return null;
  const disposed = rows.some((r) => r.cause === "child_safety" || r.resolution === "child_safety");
  const childSafety = disposed || rows.some((r) => r.category === "minor");
  const upheld = rows.filter((r) => r.resolution === "upheld");
  if (upheld.length > 0) {
    return { removed: true, reason: upheld.some((r) => r.category === "copyright") ? "copyright" : "guidelines", category: upheld[0]!.category, childSafety };
  }
  if (disposed) return { removed: true, reason: null, category: null, childSafety };
  return { removed: false, reason: null, category: rows.find((r) => r.category)?.category ?? null, childSafety };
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
    const [existing] = await ex.delete(t).where(mine).returning();
    // Visible again under the complete access rule: its owner is told, when they were told it went (increment 6).
    if (existing && existing.classification !== "maker_deleted") await tellOwner(ex, kind, k, now, existing.recordedAt, { back: true });
    return;
  }
  const [existing] = await ex.select().from(t).where(mine).limit(1);
  const deletedBy = opts.deletedBy ?? (now.deleted ? existing?.deletedBy ?? null : null);
  // Only an item a restriction holds needs its restrictions read; an AI Image whose fact is off, its fact's too.
  const restrictions = now.restricted ? await restrictionsSay(ex, kind, k) : null;
  const factSays = kind === "ai_image" && now.factInactive && now.factId !== undefined ? await restrictionsSay(ex, "fact", String(now.factId)) : null;
  let classification: ItemStatusClassification;
  let reason: ItemStatusReason | null = null;
  if (restrictions?.removed) {
    classification = "removed";
    reason = restrictions.reason;
  } else if (deletedBy === "takedown") classification = "removed";
  else if (restrictions || now.held) classification = "under_review";
  else if (now.factInactive) {
    // Its fact pulled: removed. Its fact held by a report: under review with it, until that is decided. Never
    // the fact's complaint as the picture's reason.
    const factHold = now.factHeldId === undefined ? null : factSays;
    classification = factHold && !factHold.removed ? "under_review" : "removed";
  }
  else if (deletedBy === "maker" || now.ownerLeaving) classification = "maker_deleted";
  else {
    await ex.delete(t).where(mine);
    return;
  }
  // Its owner's Activity entry (increment 6): its fact taken off the site, or a moderation outcome — never the
  // maker's own delete, and never while a child-safety matter holds the item or an AI Image's fact, whatever
  // else hides it: nobody is told about one, the owners of a fact's AI Images included (David, Q95: 1).
  const byFact = kind === "ai_image" && !now.restricted && !now.held && deletedBy !== "takedown" && now.factInactive;
  const told: Gone | null = restrictions?.childSafety || factSays?.childSafety || classification === "maker_deleted" ? null
    : byFact ? { off: "fact" }
    : { off: classification, category: restrictions?.category ?? null };
  if (existing) {
    await ex.update(t).set({ classification, reason, deletedBy, address: now.address, updatedAt: new Date() }).where(mine);
    // Already unavailable: a removal decided now is news, and so is any decision about a picture its owner kept
    // when its fact went off — judged by what this stretch told them, never by the record's classification.
    if (told && told.off !== "fact") {
      const removedNow = told.off === "removed" && existing.classification !== "removed";
      if (removedNow || (await stretchSaid(ex, now.ownerId, stretchOf(kind, k, existing.recordedAt))).has("fact_off")) {
        await tellOwner(ex, kind, k, now, existing.recordedAt, told);
      }
    }
  } else if (opts.wasPublic) {
    const [row] = await ex.insert(t).values({ itemKind: kind, itemKey: k, address: now.address, classification, reason, deletedBy, wasPublic: true })
      .onConflictDoUpdate({ target: [t.itemKind, t.itemKey], set: { classification, reason, deletedBy, address: now.address, updatedAt: new Date() } })
      .returning({ recordedAt: t.recordedAt });
    if (told && row) await tellOwner(ex, kind, k, now, row.recordedAt, told);
  }
}

/** Why an item just stopped being public, as its owner's Activity entry says it. */
type Gone = { off: "fact" } | { off: "under_review" | "removed"; category: string | null };

/** One stretch of being unavailable: from when the item was first hidden to when it is public again. */
function stretchOf(kind: ItemKind, key: string, recordedAt: Date): string {
  return `status:${kind}:${key}:${recordedAt.getTime()}`;
}

/** What this stretch has told the owner so far: the suffixes of its entries in their Activity. */
async function stretchSaid(ex: StatusExecutor, ownerId: string | null, stretch: string): Promise<Set<string>> {
  if (!ownerId) return new Set();
  const keys = ["hidden", "removed", "fact_off"].map((s) => `${stretch}:${s}`);
  const { rows } = await ex.execute<{ event_key: string }>(sql`
    SELECT event_key FROM activity_feed WHERE user_id = ${ownerId} AND event_key IN (${sql.join(keys.map((x) => sql`${x}`), sql`, `)})`);
  return new Set(rows.map((r) => r.event_key.slice(stretch.length + 1)));
}

/** The page a fact, Overhype or AI Image opens at: a fact by its id, the others by their slug. The one place these paths are spelt. */
export function itemHref(kind: ItemKind, address: string): string {
  return kind === "fact" ? `/facts/${address}` : kind === "overhype" ? `/o/${address}` : `/i/${address}`;
}

/**
 * The owner's Activity entry for one change of a public item's availability (Phase 17 plan 1, increment 6;
 * Amendment 1, D), in the transition's own transaction. Its occurrence is the status record: one record spans
 * one stretch of being unavailable, from when the item was first hidden (`recordedAt`) to when the complete
 * access rule shows it again, so overlapping restrictions tell once, and a second hiding tells again. Coming
 * back is told only when going was: its entry follows the one this stretch wrote.
 */
async function tellOwner(ex: StatusExecutor, kind: ItemKind, key: string, item: ItemNow, recordedAt: Date, what: Gone | { back: true }): Promise<void> {
  const ownerId = item.ownerId;
  if (!ownerId || !item.address) return;
  const stretch = stretchOf(kind, key, recordedAt);
  let entry: { kind: ActivityKind; suffix: string };
  if ("back" in what) {
    const said = await stretchSaid(ex, ownerId, stretch);
    if (said.has("hidden") || said.has("removed")) entry = { kind: "content_restored", suffix: "restored" };
    else if (said.has("fact_off")) entry = { kind: "ai_image_fact_back", suffix: "fact_back" };
    else return;
  } else if (what.off === "fact") entry = { kind: "ai_image_fact_off", suffix: "fact_off" };
  else entry = what.off === "removed" ? { kind: "content_removed", suffix: "removed" } : { kind: "content_hidden", suffix: "hidden" };
  const category = "category" in what ? what.category : null;
  await recordActivity(ex, {
    userId: ownerId, kind: entry.kind, key: `${stretch}:${entry.suffix}`,
    data: { itemKind: kind, itemId: Number(key), href: itemHref(kind, item.address), ...(category ? { category } : {}) },
  });
}

/** Run a write that may hide or restore an item, with its status record captured before and settled after. */
export async function withItemStatus<T>(
  ex: StatusExecutor, kind: ItemKind, key: string | number, write: () => Promise<T>,
  opts: Omit<SettleOptions, "wasPublic"> & {
    /** Whether the write changed the item. A write that changed nothing leaves its record exactly as it was. */
    changed?: (out: T) => boolean;
  } = {},
): Promise<T> {
  const wasPublic = await publiclyAvailable(ex, kind, key);
  const out = await write();
  if (opts.changed && !opts.changed(out)) return out;
  await settleItemStatus(ex, kind, key, { deletedBy: opts.deletedBy, wasPublic });
  return out;
}

/** An AI Image's id on a fact, for every member picture with a public address; the fact's own status writers carry them. */
async function factAiImages(ex: StatusExecutor, factId: number): Promise<number[]> {
  // A report can name a key that is no fact id; it has no AI Images.
  if (!Number.isSafeInteger(factId)) return [];
  const a = userAiImagesTable;
  const rows = await ex.select({ id: a.id }).from(a).where(and(eq(a.factId, factId), isNotNull(a.permalinkSlug)));
  return rows.map((r) => r.id);
}

/**
 * Run a write that changes a fact's availability, with the fact's status record and those of its AI Images,
 * whose availability follows the fact's (Phase 17, increment 2): each one's public availability is captured
 * before the write and each is settled after it.
 */
export async function withFactStatus<T>(ex: StatusExecutor, factId: number, write: () => Promise<T>): Promise<T> {
  const aiImages = await factAiImages(ex, factId);
  const before = new Map<number, boolean>();
  for (const id of aiImages) before.set(id, await publiclyAvailable(ex, "ai_image", id));
  const out = await withItemStatus(ex, "fact", factId, write);
  for (const id of aiImages) await settleItemStatus(ex, "ai_image", id, { wasPublic: before.get(id) });
  return out;
}

/** Settle a fact's status record and its AI Images' after a write that may have made it available again. */
export async function settleFactStatus(ex: StatusExecutor, factId: number): Promise<void> {
  await settleItemStatus(ex, "fact", factId);
  for (const id of await factAiImages(ex, factId)) await settleItemStatus(ex, "ai_image", id);
}

/**
 * The items are being purged (the restore window ran out, "Delete now", or the account's purge): a record
 * that is not a removal goes with them (Q60: 1), after which the address gets the neutral answer. A
 * removal's record is kept.
 */
export async function dropOnPurge(ex: StatusExecutor, kind: "overhype" | "ai_image", keys: readonly (string | number)[]): Promise<void> {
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
