/**
 * @purpose My content's data layer (launch Phase 5, plan S2/S18): one page at a time of a member's live photos, generated images and Overhypes, their Recently deleted list, and the delete and restore of a photo or a generated image. Deleting stamps `deleted_at` and `purge_after`; nothing in storage changes until the content purger (`jobs/contentPurger.ts`) runs after the restore window.
 * @subsystem studio
 */
import { maxedSql } from "./enlargements/files";
import { publishedLargerOverhypeSql } from "./enlargements/overhypes";
import { settleItemStatus, withItemStatus } from "./itemStatus";
import { factOffSql, notRestrictedSql, rowNotRestricted, rowRestricted, type FactOff } from "./reports/restrictions";
import { SUBJECT_CHECK_COLUMNS, storedSubjectOf, type StoredSubjectCheck } from "./photoSubjectCheck";
import { db } from "@workspace/db";
import { overhypeMadeWithAi } from "./madeWithAi";
import { factsTable, overhypesTable, uploadImageMetadataTable, userAiImagesTable } from "@workspace/db/schema";
import type { ReactionCounts } from "@workspace/db/schema";
import { and, desc, eq, isNull, lt, ne, sql, type SQL } from "drizzle-orm";
import { MEMBER_PICTURE_IMAGE_TYPE } from "./memberPictures/settlement";
import { COUNT, allTermsMatch, factWords, matchCount, queryTerms } from "./textMatch";
import { RESTORED, aiImageIsOwnersOwn, deletionStamp, liveContent, restorable } from "./contentVisibility";
import { measureStoredUpload } from "./photoSize";
import { overhypeDisplayUrl } from "./pictureCopies/overhypeFile";
import { isPhotoSizeKnown } from "@workspace/api-zod";

/** A page and where the next one starts; `nextCursor` is null on the last page. */
export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

/** An id cursor: the last id served, for lists ordered newest id first. */
export function parseIdCursor(cursor: string | undefined): number | null {
  if (!cursor) return null;
  const id = Number.parseInt(cursor, 10);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

/** The page of `rows` (fetched with one extra) and the id cursor of the next, if any. */
function idPage<T extends { id: number }>(rows: T[], limit: number): Page<T> {
  const items = rows.slice(0, limit);
  return { items, nextCursor: rows.length > limit ? String(items[items.length - 1]!.id) : null };
}

/**
 * A photo is never listed when a moderation scan matched it, live or deleted,
 * nor when it is a friend's photo, used for one AI Image only and never part of
 * the member's library (plan PLAN_OVERHYPE_WHO.md).
 */
const uploadNotQuarantined = and(isNull(uploadImageMetadataTable.arachnidMatchType), isNull(uploadImageMetadataTable.purpose))!;

// ── What an owner's filter matches ─────────────────────────────────
//
// The one matching rule (`./textMatch`, plan PLAN_SEARCH_AND_FILTER.md §3),
// over the fields each of the owner's own lists declares. These are the
// owner's own lists, so an Overhype's caption and an AI Image's subject name are
// matched (David, Q8 part 2); public surfaces never match either.

/**
 * An Overhype in its owner's lists: its saved caption, name included. An Overhype with
 * no saved caption matches the caption its page falls back to: its fact's
 * words, and the owner's name where the fact has a name placeholder.
 */
function ownOverhypeFields(p: string): SQL[] {
  const m = overhypesTable;
  return withheldWhenRestricted("overhype", [
    sql`${m.renderedFactText} ILIKE ${p}`,
    sql`(${m.renderedFactText} IS NULL AND EXISTS (
      SELECT 1 FROM facts mf WHERE mf.id = ${m.factId} AND (
        ${factWords(sql`mf.text`)} ILIKE ${p}
        OR (mf.text ~* '\\{NAME(_POSSESSIVE)?\\}' AND EXISTS (SELECT 1 FROM users mu WHERE mu.id = ${m.createdById} AND mu.display_name ILIKE ${p}))
      )))`,
  ]);
}

/**
 * An AI Image in its owner's lists: its fact's words, and the name of whoever
 * it shows — the attempt's subject snapshot, or for an older picture its
 * frozen prompt identity (as `lib/aiImages.ts` reads who it shows).
 */
function ownAiImageFields(p: string): SQL[] {
  const a = userAiImagesTable;
  return withheldWhenRestricted("ai_image", [
    // A fact restricted by a report keeps its words withheld from its AI Images' owners too (Amendment 1, B).
    sql`EXISTS (SELECT 1 FROM facts ohf WHERE ohf.id = ${a.factId} AND ${notRestrictedSql("fact", sql`ohf.id`)} AND ${factWords(sql`ohf.text`)} ILIKE ${p})`,
    sql`EXISTS (SELECT 1 FROM image_prompt_attempts oha WHERE oha.id = ${a.attemptId} AND (
      CASE WHEN trim(coalesce(oha.member_subject->>'name', '')) <> '' THEN oha.member_subject->>'name'
           ELSE oha.render_controls->'promptIdentity'->>'name' END) ILIKE ${p})`,
  ]);
}

/**
 * An item hidden while a report is reviewed is listed as a placeholder that
 * shows none of its words, so none of them can match (plan §3: a filter never
 * matches on text the surface withholds). It stays in the unfiltered list.
 */
function withheldWhenRestricted(kind: "overhype" | "ai_image", fields: SQL[]): SQL[] {
  const shown = rowNotRestricted(kind);
  return fields.map((f) => sql`(${shown} AND ${f})`);
}

// ── Photos ─────────────────────────────────────────────────────────

export interface UploadRow {
  objectPath: string;
  width: number;
  height: number;
  isLowRes: boolean;
  fileSizeBytes: number;
  createdAt: string;
  transform: string | null;
  sourceObjectPath: string | null;
  factId: number | null;
  transformParamsHash: string | null;
  isProfile: boolean;
  /** Hidden while a report is reviewed (launch Phase 9, increment 2; Q8: 1): listed, marked, not openable. */
  restricted: boolean;
  /** The photo's stored subject check (plan PLAN_PHASE7_OVERHYPES.md §1): read only, never asked here. */
  subjectCheck: StoredSubjectCheck;
}

/** The uploads cursor: the last row's sort key (profile first, then newest, then path). */
function encodeUploadCursor(isProfile: boolean, createdAt: string, objectPath: string): string {
  return Buffer.from(JSON.stringify([isProfile, createdAt, objectPath])).toString("base64url");
}

function decodeUploadCursor(cursor: string | undefined): [boolean, string, string] | null {
  if (!cursor) return null;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (
      Array.isArray(parsed) && parsed.length === 3 &&
      typeof parsed[0] === "boolean" && typeof parsed[1] === "string" && typeof parsed[2] === "string" &&
      !Number.isNaN(Date.parse(parsed[1]))
    ) {
      return parsed as [boolean, string, string];
    }
  } catch { /* an unreadable cursor reads as the first page */ }
  return null;
}

/**
 * A page of the member's live photos (never a retired styling's record,
 * `transform` set), optionally one fact's. The profile photo comes
 * first, then newest first. Also the live count, for the picker's total.
 */
export async function listUploadsPage(
  userId: string,
  opts: { factId: number | null; cursor?: string; limit: number },
): Promise<Page<UploadRow> & { total: number }> {
  const t = uploadImageMetadataTable;
  const scope = and(
    eq(t.userId, userId),
    liveContent(t),
    uploadNotQuarantined,
    isNull(t.transform),
    opts.factId !== null ? eq(t.factId, opts.factId) : undefined,
  );
  const after = decodeUploadCursor(opts.cursor);
  const [rows, [{ total }]] = await Promise.all([
    db
      .select({
        objectPath: t.objectPath,
        width: t.width,
        height: t.height,
        isLowRes: t.isLowRes,
        fileSizeBytes: t.fileSizeBytes,
        // Full precision, so the cursor never skips or repeats a row.
        createdAtKey: sql<string>`${t.createdAt}::text`,
        transform: t.transform,
        sourceObjectPath: t.sourceObjectPath,
        factId: t.factId,
        transformParamsHash: t.transformParamsHash,
        isProfile: t.isProfile,
        // Hidden while a report is reviewed (Q8: 1): listed, marked, not openable.
        restricted: rowRestricted("photo"),
        ...SUBJECT_CHECK_COLUMNS,
      })
      .from(t)
      .where(and(
        scope,
        after
          ? sql`(${t.isProfile}, ${t.createdAt}, ${t.objectPath}) < (${after[0]}, ${after[1]}::timestamptz, ${after[2]})`
          : undefined,
      ))
      .orderBy(desc(t.isProfile), desc(t.createdAt), desc(t.objectPath))
      .limit(opts.limit + 1),
    db.select({ total: sql<number>`count(*)::int` }).from(t).where(scope),
  ]);
  const page = rows.slice(0, opts.limit);
  const last = page[page.length - 1];
  // A photo recorded as 0 × 0 (an older profile photo) is measured for this
  // page so the AI Image picker can tell whether it meets the minimum. Nothing
  // is written: support staff may read this list with look-only access (plan
  // PLAN_MIN_PHOTO_SIZE.md, C9). One still unreadable stays 0 × 0, unknown.
  const measured = await Promise.all(page.map((r) => (isPhotoSizeKnown(r.width, r.height) ? null : measureStoredUpload(r.objectPath))));
  return {
    items: page.map(({ createdAtKey, subjectCheckState, subjectCheckRequestedAt, analysisVersion, analysis, ...r }, i) => ({
      ...r,
      ...(measured[i] ? { width: measured[i]!.width, height: measured[i]!.height } : {}),
      createdAt: new Date(createdAtKey).toISOString(),
      subjectCheck: storedSubjectOf({ subjectCheckState, subjectCheckRequestedAt, analysisVersion, analysis }),
    })),
    nextCursor: rows.length > opts.limit && last ? encodeUploadCursor(last.isProfile, last.createdAtKey, last.objectPath) : null,
    total,
  };
}

export type ContentChangeResult = "ok" | "not_found" | "profile_photo";

/**
 * Deletes one of the member's photos: it leaves the picker, the builder and
 * the storage byte path at once and waits in Recently deleted for the restore
 * window. Its derivatives (the retired styling's copies of it) go with it and
 * come back with it. The current profile photo is refused: it is on show as
 * the member's face, and a profile with a deleted photo would show nothing.
 * Overhypes made from the photo are untouched (plan S14, S16).
 */
export async function deleteUpload(userId: string, objectPath: string): Promise<ContentChangeResult> {
  const t = uploadImageMetadataTable;
  const [row] = await db
    .select({ isProfile: t.isProfile })
    .from(t)
    .where(and(eq(t.objectPath, objectPath), eq(t.userId, userId), liveContent(t), uploadNotQuarantined))
    .limit(1);
  if (!row) return "not_found";
  if (row.isProfile) return "profile_photo";
  const stamp = await deletionStamp();
  await db
    .update(t)
    .set(stamp)
    .where(and(
      eq(t.userId, userId),
      liveContent(t),
      sql`(${t.objectPath} = ${objectPath} OR ${t.sourceObjectPath} = ${objectPath})`,
    ));
  return "ok";
}

/** Restores a deleted photo, and the derivatives deleted with it, inside the window. */
export async function restoreUpload(userId: string, objectPath: string): Promise<ContentChangeResult> {
  const t = uploadImageMetadataTable;
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(t)
      .set(RESTORED)
      .where(and(
        eq(t.objectPath, objectPath),
        eq(t.userId, userId),
        restorable(t),
      ))
      .returning({ objectPath: t.objectPath });
    if (!row) return "not_found";
    // Its derivatives, deleted with it, come back with it.
    await tx
      .update(t)
      .set(RESTORED)
      .where(and(eq(t.userId, userId), eq(t.sourceObjectPath, objectPath), restorable(t)));
    return "ok";
  });
}

// ── AI Images ──────────────────────────────────────────────────────

export interface AiImageRow {
  id: number;
  factId: number;
  gender: string;
  storagePath: string;
  imageType: string;
  createdAt: string;
  /** An AI Image's own page slug (`/i/:slug`); null for every other image type. */
  permalinkSlug: string | null;
  /** Hidden while a report is reviewed (Q8: 1): listed, marked, not openable. */
  restricted: boolean;
  /** Who can see an AI Image: its tile's lock and its menu's switch (Phase 17, increment 4). */
  isPublic: boolean;
  /** An AI Image's stored counts; the route sends them as the owner's counts-only row. */
  reactionCounts: ReactionCounts;
  /** Why its fact is off the site (Phase 17 plan 1, Amendment 1), or null while the fact is public. */
  factOff: FactOff | null;
  /** "Max it" made a larger version (Phase 17 plan 3, M7): the tile's label, its full-screen view and download. */
  maxed: boolean;
}

/**
 * What every member action here works on: an AI Image. An older AI picture kept
 * because an Overhype is made from it (migration 0248) is that Overhype's, not a thing
 * its owner lists, deletes, restores or purges (plan PLAN_WALK_REMOVALS.md).
 */
const isAiImage = eq(userAiImagesTable.imageType, MEMBER_PICTURE_IMAGE_TYPE);

/**
 * A page of the member's own live AI Images (newest
 * first), optionally one fact's. A fact background the pipeline filed under
 * them is everyone's, so it is not listed (`aiImageIsOwnersOwn`).
 */
export async function listAiImagesPage(
  userId: string,
  opts: { factId: number | null; cursor?: string; limit: number; q?: string },
): Promise<Page<AiImageRow> & { matches: number | null }> {
  const t = userAiImagesTable;
  const afterId = parseIdCursor(opts.cursor);
  const terms = queryTerms(opts.q);
  const filter = terms.length ? allTermsMatch(terms, ownAiImageFields) : undefined;
  const scope = and(
    eq(t.userId, userId),
    isAiImage,
    liveContent(t),
    aiImageIsOwnersOwn(t),
    opts.factId !== null ? eq(t.factId, opts.factId) : undefined,
    filter,
  );
  const [rows, matches] = await Promise.all([
    db
      .select({
        id: t.id, factId: t.factId, gender: t.gender, storagePath: t.storagePath,
        imageType: t.imageType, createdAt: t.createdAt, permalinkSlug: t.permalinkSlug,
        restricted: rowRestricted("ai_image"), isPublic: t.isPublic, reactionCounts: t.reactionCounts,
        // Why its fact is off the site, when it is: the tile then offers nothing that shows it to anyone else.
        factOff: factOffSql(),
        maxed: maxedSql,
      })
      .from(t)
      .innerJoin(factsTable, eq(factsTable.id, t.factId))
      .where(and(scope, afterId !== null ? lt(t.id, afterId) : undefined))
      .orderBy(desc(t.id))
      .limit(opts.limit + 1),
    matchCount(filter, opts.cursor, () => db.select(COUNT).from(t).where(scope)),
  ]);
  const page = idPage(rows, opts.limit);
  return { ...page, items: page.items.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })), matches };
}

/** Deletes one of the member's own AI Images. */
export async function deleteAiImage(userId: string, id: number): Promise<ContentChangeResult> {
  const t = userAiImagesTable;
  const stamp = await deletionStamp();
  // The maker's delete records why an AI Image's address stopped working, when it was public (Phase 17, increment 2).
  const [row] = await db.transaction((tx) => withItemStatus(tx, "ai_image", id, () => tx
    .update(t)
    .set(stamp)
    .where(and(eq(t.id, id), eq(t.userId, userId), isAiImage, liveContent(t), aiImageIsOwnersOwn(t)))
    .returning({ id: t.id }), { deletedBy: "maker", changed: (rows) => rows.length > 0 }));
  return row ? "ok" : "not_found";
}

/** Restores a deleted AI Image inside the window. */
export async function restoreAiImage(userId: string, id: number): Promise<ContentChangeResult> {
  const t = userAiImagesTable;
  const [row] = await db.transaction(async (tx) => {
    const rows = await tx
      .update(t)
      .set(RESTORED)
      .where(and(eq(t.id, id), eq(t.userId, userId), isAiImage, restorable(t)))
      .returning({ id: t.id });
    if (rows[0]) await settleItemStatus(tx, "ai_image", id);
    return rows;
  });
  return row ? "ok" : "not_found";
}

// ── Overhypes ──────────────────────────────────────────────────────────

/** A page of the member's live Overhypes, newest first. Quarantined Overhypes are never listed. */
export async function listOverhypesPage(userId: string, opts: { cursor?: string; limit: number; q?: string }) {
  const t = overhypesTable;
  const afterId = parseIdCursor(opts.cursor);
  const filter = allTermsMatch(queryTerms(opts.q), ownOverhypeFields);
  const scope = and(eq(t.createdById, userId), liveContent(t), ne(t.status, "quarantined"), filter);
  const [rows, matches] = await Promise.all([
    db
      .select({
        id: t.id,
        factId: t.factId,
        templateId: t.templateId,
        imageUrl: t.imageUrl,
        permalinkSlug: t.permalinkSlug,
        isPublic: t.isPublic,
        createdAt: t.createdAt,
        originalWidth: t.originalWidth,
        originalHeight: t.originalHeight,
        uploadFileSizeBytes: t.uploadFileSizeBytes,
        reactionCounts: t.reactionCounts,
        imageSource: t.imageSource,
        bakedAt: t.bakedAt,
        restricted: rowRestricted("overhype"),
        // "Maxed" (PLAN_PHASE17_MEME_MAXIT.md, Admin/User UX): the Overhype's larger file is published.
        maxed: sql<boolean>`${publishedLargerOverhypeSql} IS NOT NULL`.mapWith(Boolean),
      })
      .from(t)
      .where(and(scope, afterId !== null ? lt(t.id, afterId) : undefined))
      .orderBy(desc(t.id))
      .limit(opts.limit + 1),
    matchCount(filter, opts.cursor, () => db.select(COUNT).from(t).where(scope)),
  ]);
  const page = idPage(rows, opts.limit);
  return { ...page, items: page.items.map(({ bakedAt, ...r }) => ({ ...r, imageUrl: overhypeDisplayUrl({ ...r, bakedAt }) })), matches };
}

// ── Recently deleted ───────────────────────────────────────────────

export type DeletedItem =
  | { kind: "photo"; key: string; objectPath: string; deletedAt: string; purgeAfter: string }
  | { kind: "generated"; key: string; id: number; storagePath: string; deletedAt: string; purgeAfter: string }
  | { kind: "overhype"; key: string; slug: string; deletedAt: string; purgeAfter: string; madeWithAi: boolean; imageUrl: string };

/**
 * "Delete now" from Recently deleted: ends a deleted item's restore window at
 * once, so it leaves the list and the content purger removes it on its next
 * hourly run. Only the owner's own still-restorable item is touched; a photo's
 * derivatives, deleted with it, go with it.
 */
export async function purgeNow(
  userId: string,
  item: { kind: "photo" | "generated" | "overhype"; key: string },
  now = new Date(),
): Promise<ContentChangeResult> {
  const ended = { purgeAfter: now };
  if (item.kind === "photo") {
    const t = uploadImageMetadataTable;
    return db.transaction(async (tx) => {
      const [row] = await tx
        .update(t)
        .set(ended)
        .where(and(eq(t.objectPath, item.key), eq(t.userId, userId), restorable(t, now)))
        .returning({ objectPath: t.objectPath });
      if (!row) return "not_found";
      await tx
        .update(t)
        .set(ended)
        .where(and(eq(t.userId, userId), eq(t.sourceObjectPath, item.key), restorable(t, now)));
      return "ok";
    });
  }
  if (item.kind === "generated") {
    const id = Number.parseInt(item.key, 10);
    if (!Number.isSafeInteger(id) || String(id) !== item.key) return "not_found";
    const t = userAiImagesTable;
    const [row] = await db
      .update(t)
      .set(ended)
      .where(and(eq(t.id, id), eq(t.userId, userId), isAiImage, restorable(t, now), aiImageIsOwnersOwn(t)))
      .returning({ id: t.id });
    return row ? "ok" : "not_found";
  }
  const m = overhypesTable;
  const [row] = await db
    .update(m)
    .set(ended)
    .where(and(eq(m.permalinkSlug, item.key), eq(m.createdById, userId), restorable(m, now)))
    .returning({ id: m.id });
  return row ? "ok" : "not_found";
}

/** The label each kind is shown under in Recently deleted (the Library's `KIND_LABEL`), matched by its filter. */
const DELETED_KIND_LABEL: Record<DeletedItem["kind"], string> = { photo: "Photo", generated: "AI Image", overhype: "Overhype" };

/** The most items Recently deleted shows; older ones are still restorable by their key. */
const RECENTLY_DELETED_LIMIT = 200;

/**
 * Everything the member deleted that is still restorable, newest deletion
 * first. A row deleted before the restore window existed (`purge_after` null:
 * the content retired in launch Phase 4) is not theirs to restore and is not
 * listed; nor is quarantined content, nor a photo's derivatives (they restore
 * with the photo).
 *
 * With `q`, only the items matching it, filtered before the cap (plan
 * PLAN_SEARCH_AND_FILTER.md §2): an item matches on the kind label the list
 * shows it under, and on its words as its own list matches them (an Overhype's
 * caption, an AI Image's fact and subject); never on a storage path or an id.
 */
export async function listRecentlyDeleted(userId: string, q?: string): Promise<{ items: DeletedItem[]; truncated: boolean }> {
  const now = new Date();
  const terms = queryTerms(q);
  const match = (label: string, own?: (p: string) => SQL[]) =>
    allTermsMatch(terms, (p) => [sql`${label} ILIKE ${p}`, ...(own ? own(p) : [])]);
  const u = uploadImageMetadataTable;
  const a = userAiImagesTable;
  const m = overhypesTable;
  const [photos, generated, overhypes] = await Promise.all([
    db
      .select({ objectPath: u.objectPath, deletedAt: u.deletedAt, purgeAfter: u.purgeAfter })
      .from(u)
      .where(and(eq(u.userId, userId), restorable(u, now), isNull(u.transform), uploadNotQuarantined, match(DELETED_KIND_LABEL.photo)))
      .orderBy(desc(u.deletedAt))
      .limit(RECENTLY_DELETED_LIMIT + 1),
    db
      .select({ id: a.id, storagePath: a.storagePath, deletedAt: a.deletedAt, purgeAfter: a.purgeAfter })
      .from(a)
      .where(and(eq(a.userId, userId), isAiImage, restorable(a, now), aiImageIsOwnersOwn(a), match(DELETED_KIND_LABEL.generated, ownAiImageFields)))
      .orderBy(desc(a.deletedAt))
      .limit(RECENTLY_DELETED_LIMIT + 1),
    db
      .select({ slug: m.permalinkSlug, deletedAt: m.deletedAt, purgeAfter: m.purgeAfter, imageSource: m.imageSource, imageUrl: m.imageUrl, bakedAt: m.bakedAt })
      .from(m)
      .where(and(eq(m.createdById, userId), restorable(m, now), ne(m.status, "quarantined"), match(DELETED_KIND_LABEL.overhype, ownOverhypeFields)))
      .orderBy(desc(m.deletedAt))
      .limit(RECENTLY_DELETED_LIMIT + 1),
  ]);
  const iso = (d: Date | null) => (d ?? now).toISOString();
  const all: DeletedItem[] = [
    ...photos.map((r) => ({ kind: "photo" as const, key: r.objectPath, objectPath: r.objectPath, deletedAt: iso(r.deletedAt), purgeAfter: iso(r.purgeAfter) })),
    ...generated.map((r) => ({ kind: "generated" as const, key: String(r.id), id: r.id, storagePath: r.storagePath, deletedAt: iso(r.deletedAt), purgeAfter: iso(r.purgeAfter) })),
    ...overhypes.map((r) => ({ kind: "overhype" as const, key: r.slug, slug: r.slug, deletedAt: iso(r.deletedAt), purgeAfter: iso(r.purgeAfter), madeWithAi: overhypeMadeWithAi(r.imageSource), imageUrl: overhypeDisplayUrl(r) })),
  ].sort((x, y) => y.deletedAt.localeCompare(x.deletedAt));
  return { items: all.slice(0, RECENTLY_DELETED_LIMIT), truncated: all.length > RECENTLY_DELETED_LIMIT };
}
