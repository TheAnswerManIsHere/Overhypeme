/**
 * @purpose What a report names (launch Phase 9, increment 2): resolves a reported Overhype, AI Image, photo, fact or comment to its canonical key, its owner, a snapshot of what it showed, where its material lives, and whether the reporter may see it; and finds an intimate image's known copies.
 * @subsystem community
 *
 * An Overhype and an AI Image are reported by their public slug and keyed by
 * their row id (`content_reports.target_key`); a photo by its object path; a
 * fact and a comment by id. A target that does not exist resolves to
 * `exists: false`, and every intake path answers it exactly as it answers
 * one that does (plan, *Security, Permissions, and Validation*).
 */
import type { Request } from "express";
import { and, eq, inArray, ne, or, sql } from "drizzle-orm";
import { db } from "@workspace/db";
import {
  commentsTable,
  factsTable,
  overhypesTable,
  uploadImageMetadataTable,
  userAiImagesTable,
  type ClaimMaterial,
  type KnownCopy,
  type ReportTargetKind,
} from "@workspace/db/schema";
import { liveContent } from "../contentVisibility";
import { itemAccess, overhypeItem, aiImageItem } from "../overhypeVisibility";
import { aiImageObjectPaths, enlargedPathsSql } from "../objectAccess";
import { enlargedFileOwnersSql, enlargedPhotoOwnersSql, photoEnlargedPathsSql, publishedEnlargementSql, uploadObjectPaths } from "../enlargements/files";
import { overhypeEnlargedPathsSql, overhypeFilePaths, publishedLargerOverhypeSql } from "../enlargements/overhypes";
import { MEMBER_PICTURE_IMAGE_TYPE } from "../memberPictures/settlement";
import { commentVisible } from "../comments/visibility";
import { factPublic, rowRestricted, type Executor } from "./restrictions";
import { itemHref } from "../itemStatus";

export interface ResolvedTarget {
  exists: boolean;
  kind: ReportTargetKind;
  /** The canonical key (`content_reports.target_key`); the submitted key when it does not exist. */
  key: string;
  ownerId: string | null;
  /** What it showed at intake, for the queue and the record. */
  snapshot: Record<string, unknown>;
  material: ClaimMaterial;
  /** Whether a member reporting it may see it now (ordinary intake refuses what they cannot). */
  viewableBy: (req: Request) => boolean;
}

/** A fact's or comment's id as submitted, or null. */
export function positiveInt(key: string): number | null {
  const id = Number(key);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

const nothing = (kind: ReportTargetKind, key: string): ResolvedTarget => ({
  exists: false, kind, key, ownerId: null, snapshot: {}, material: {}, viewableBy: () => false,
});

/**
 * A report's data for its reporter's Activity entries (Phase 17 plan 1, increment 6): the report, the kind of
 * item, and where the item lives, as the key `resolveTarget` looks it up by and the page it opens. A photo
 * has no page of its own, so no place.
 */
export function reportActivityData(reportId: number, kind: ReportTargetKind, key: string, snapshot: Record<string, unknown> | null | undefined): Record<string, unknown> {
  return { reportId, itemKind: kind, ...(reportedItemPlace(kind, key, snapshot) ?? {}) };
}

function reportedItemPlace(kind: ReportTargetKind, key: string, snapshot: Record<string, unknown> | null | undefined): { lookup: string; href: string } | null {
  const s = snapshot ?? {};
  const slug = typeof s["slug"] === "string" ? (s["slug"] as string) : null;
  switch (kind) {
    case "overhype":
    case "ai_image": return slug ? { lookup: slug, href: itemHref(kind, slug) } : null;
    case "fact": return { lookup: key, href: itemHref(kind, key) };
    case "comment": return typeof s["factId"] === "number" ? { lookup: key, href: `/facts/${s["factId"]}` } : null;
    default: return null;
  }
}

/** Resolve a submitted (kind, key) to the item it names. */
export async function resolveTarget(kind: ReportTargetKind, submitted: string, executor: Executor = db): Promise<ResolvedTarget> {
  const key = submitted.trim().slice(0, 300);
  if (!key) return nothing(kind, key);
  switch (kind) {
    case "overhype": {
      const [m] = await executor
        .select({
          id: overhypesTable.id, slug: overhypesTable.permalinkSlug, createdById: overhypesTable.createdById, isPublic: overhypesTable.isPublic,
          status: overhypesTable.status, isLive: liveContent(overhypesTable), restricted: rowRestricted("overhype"),
          text: overhypesTable.renderedFactText, factId: overhypesTable.factId,
          enlargedPaths: overhypeEnlargedPathsSql, bakedAt: overhypesTable.bakedAt, filePath: overhypesTable.filePath,
          // The larger file the full-screen view and a download served at intake, when it was maxed (D7).
          fullPath: publishedLargerOverhypeSql,
        })
        .from(overhypesTable)
        .where(eq(overhypesTable.permalinkSlug, key))
        .limit(1);
      if (!m) return nothing(kind, key);
      return {
        exists: true, kind, key: String(m.id), ownerId: m.createdById,
        // Which file each view was served at intake (D7), as an AI Image's: a report taken before the Overhype's
        // larger file was published records none and keeps referring to the version it saw.
        // An Overhype never baked has no file of its own to record, and is read as before (rendered from its recipe).
        snapshot: { slug: m.slug, ownerId: m.createdById, text: m.text, factId: m.factId, isPublic: m.isPublic, ...(m.bakedAt ? { served: { screen: m.filePath, full: m.fullPath ?? null } } : {}) },
        material: { objectPaths: overhypeFilePaths({ slug: m.slug, enlargedPaths: m.enlargedPaths }), ownerId: m.createdById },
        viewableBy: (req) => itemAccess(overhypeItem(m), req) === "viewable",
      };
    }
    case "ai_image": {
      const [o] = await executor
        .select({
          id: userAiImagesTable.id, slug: userAiImagesTable.permalinkSlug, ownerId: userAiImagesTable.userId, isPublic: userAiImagesTable.isPublic,
          isLive: liveContent(userAiImagesTable), restricted: rowRestricted("ai_image"), factId: userAiImagesTable.factId,
          storagePath: userAiImagesTable.storagePath, markedPath: userAiImagesTable.markedPath, enlargedPaths: enlargedPathsSql,
          // The larger marked copy the full-screen view and a download served at intake, when it was maxed (M6).
          fullPath: publishedEnlargementSql,
          factIsActive: sql<boolean>`(${factPublic()})`.mapWith(Boolean),
        })
        .from(userAiImagesTable)
        .innerJoin(factsTable, eq(factsTable.id, userAiImagesTable.factId))
        .where(and(eq(userAiImagesTable.permalinkSlug, key), eq(userAiImagesTable.imageType, MEMBER_PICTURE_IMAGE_TYPE)))
        .limit(1);
      if (!o) return nothing(kind, key);
      return {
        exists: true, kind, key: String(o.id), ownerId: o.ownerId,
        // Which marked picture each view was served at intake (Phase 17 plan 3, M6): an enlargement can change
        // a face, so the screen-size and the larger version can be different evidence. A report taken before
        // the picture was maxed records no larger one and keeps referring to the version it saw. The picture without
        // its mark is named too: the one file that may stand in for the page's when that is gone (#2032).
        snapshot: { slug: o.slug, ownerId: o.ownerId, factId: o.factId, isPublic: o.isPublic, original: o.storagePath, served: { screen: o.markedPath ?? o.storagePath, full: o.fullPath ?? null } },
        material: { objectPaths: aiImageObjectPaths(o), ownerId: o.ownerId },
        viewableBy: (req) => itemAccess(aiImageItem(o), req) === "viewable",
      };
    }
    case "photo": {
      const [p] = await executor
        .select({
          path: uploadImageMetadataTable.objectPath, ownerId: uploadImageMetadataTable.userId, isLive: liveContent(uploadImageMetadataTable), restricted: rowRestricted("photo"),
          enlargedPaths: photoEnlargedPathsSql,
        })
        .from(uploadImageMetadataTable)
        .where(eq(uploadImageMetadataTable.objectPath, key))
        .limit(1);
      if (!p) return nothing(kind, key);
      return {
        exists: true, kind, key: p.path, ownerId: p.ownerId,
        snapshot: { objectPath: p.path, ownerId: p.ownerId },
        // The photo and the larger copy "Max it" made of it (D4, D7): both are preserved, and both are found
        // again by their hashes. The larger copy is never served, so the snapshot names only the photo.
        material: { objectPaths: uploadObjectPaths({ objectPath: p.path, enlargedPaths: p.enlargedPaths }), ownerId: p.ownerId },
        viewableBy: () => p.isLive && !p.restricted,
      };
    }
    case "fact": {
      const id = positiveInt(key);
      if (id === null) return nothing(kind, key);
      const [f] = await executor
        .select({ id: factsTable.id, text: factsTable.text, ownerId: factsTable.submittedById, visible: sql<boolean>`(${factPublic()})`.mapWith(Boolean) })
        .from(factsTable)
        .where(eq(factsTable.id, id))
        .limit(1);
      if (!f) return nothing(kind, key);
      return {
        exists: true, kind, key: String(f.id), ownerId: f.ownerId,
        snapshot: { text: f.text, ownerId: f.ownerId },
        material: { text: f.text, ownerId: f.ownerId },
        viewableBy: () => f.visible,
      };
    }
    case "comment": {
      const id = positiveInt(key);
      if (id === null) return nothing(kind, key);
      const [c] = await executor
        .select({ id: commentsTable.id, text: commentsTable.text, ownerId: commentsTable.authorId, factId: commentsTable.factId, visible: sql<boolean>`(${commentVisible()})`.mapWith(Boolean) })
        .from(commentsTable)
        .where(eq(commentsTable.id, id))
        .limit(1);
      if (!c) return nothing(kind, key);
      return {
        exists: true, kind, key: String(c.id), ownerId: c.ownerId,
        snapshot: { text: c.text, ownerId: c.ownerId, factId: c.factId },
        material: { text: c.text, ownerId: c.ownerId },
        viewableBy: () => c.visible,
      };
    }
  }
}

/** The content hashes of stored files: their provenance sha256, an upload's scan hash (the stored bytes' hash for an Overhype photo; for a profile photo, stored re-encoded, the hash of the file as sent: #1716), and their published screen-size copies' (Issue #2017). */
export async function hashesOfPaths(paths: string[], executor: Executor = db): Promise<string[]> {
  if (!paths.length) return [];
  const list = sql.join(paths.map((p) => sql`${p}`), sql`, `);
  const rows = await executor.execute<{ h: string }>(sql`
    SELECT sha256 AS h FROM image_provenance WHERE object_path IN (${list}) AND sha256 IS NOT NULL
    UNION
    SELECT arachnid_sha256_hex AS h FROM upload_image_metadata WHERE object_path IN (${list}) AND arachnid_sha256_hex IS NOT NULL
    UNION
    -- The file's published screen-size copies (Issue #2017): an upload of a copy's exact bytes is the same picture.
    SELECT sha256 AS h FROM picture_copies WHERE source_object_path IN (${list}) AND sha256 IS NOT NULL`);
  return [...new Set(rows.rows.map((r) => r.h.toLowerCase()))];
}

/**
 * Every item holding a stored file with one of `hashes`: Overhypes, uploads and
 * AI Images, by provenance, and uploads by their scan hash. The one rule for
 * "the same picture" (intake's and uphold's discovery both use it).
 */
export async function itemsWithHashes(hashes: string[], executor: Executor = db): Promise<KnownCopy[]> {
  if (!hashes.length) return [];
  const exact = await executor.execute<{ object_path: string | null; overhype_slug: string | null }>(sql`
    SELECT DISTINCT object_path, overhype_slug FROM image_provenance WHERE sha256 IN (${sql.join(hashes.map((h) => sql`${h}`), sql`, `)})
      -- A screen-size copy is never an item, and two pictures are never linked because their copies coincide
      -- (two photos can share a centre crop; Issue #2017): a copy's hash matches only an upload of its bytes.
      AND kind <> 'screen_copy'`);
  const slugs = [...new Set(exact.rows.map((r) => r.overhype_slug).filter((x): x is string => !!x))];
  const files = [...new Set(exact.rows.filter((r) => !r.overhype_slug && r.object_path).map((r) => r.object_path!))];
  const fileList = files.length ? sql.join(files.map((f) => sql`${f}`), sql`, `) : null;
  const [overhypes, uploads, enlargedPhotos, scanned, aiImages] = await Promise.all([
    slugs.length ? executor.select({ id: overhypesTable.id }).from(overhypesTable).where(inArray(overhypesTable.permalinkSlug, slugs)) : [],
    files.length ? executor.select({ p: uploadImageMetadataTable.objectPath }).from(uploadImageMetadataTable).where(inArray(uploadImageMetadataTable.objectPath, files)) : [],
    // A larger copy "Max it" made of a photo is the photo's too (D7), found by the run's enlarged path.
    fileList ? executor.execute<{ p: string }>(sql`SELECT o.photo_path AS p FROM ${enlargedPhotoOwnersSql(fileList)} AS o(photo_path)`).then((r) => r.rows) : [],
    executor.select({ p: uploadImageMetadataTable.objectPath }).from(uploadImageMetadataTable).where(inArray(uploadImageMetadataTable.arachnidSha256Hex, hashes)),
    files.length
      ? executor.select({ id: userAiImagesTable.id }).from(userAiImagesTable).where(and(
          or(
            inArray(userAiImagesTable.storagePath, files), inArray(userAiImagesTable.markedPath, files),
            // Either larger file "Max it" made is the AI Image's too (M6).
            sql`${userAiImagesTable.id} IN ${enlargedFileOwnersSql(fileList!)}`,
          ),
          eq(userAiImagesTable.imageType, MEMBER_PICTURE_IMAGE_TYPE),
        ))
      : [],
  ]);
  return [
    ...overhypes.map((m): KnownCopy => ({ kind: "overhype", key: String(m.id), why: "exact" })),
    ...[...uploads, ...enlargedPhotos, ...scanned].map((u): KnownCopy => ({ kind: "photo", key: u.p, why: "exact" })),
    ...aiImages.map((o): KnownCopy => ({ kind: "ai_image", key: String(o.id), why: "exact" })),
  ];
}

/** Overhypes built on any of `sources` (photos and AI Images), as known copies: the shared "built on it" rule, `overhypesBuiltOn`, applied per kind. */
export async function overhypesEmbedding(sources: Array<{ kind: ReportTargetKind; key: string }>, executor: Executor = db): Promise<KnownCopy[]> {
  const ids = [
    ...(await overhypesBuiltOn("uploadKey", sources.filter((s) => s.kind === "photo").map((s) => s.key), executor)),
    ...(await overhypesBuiltOn("aiImageId", sources.filter((s) => s.kind === "ai_image").map((s) => s.key), executor)),
  ];
  return [...new Set(ids)].map((id) => ({ kind: "overhype", key: String(id), why: "embeds" }));
}

/**
 * An intimate image's known copies (plan, *The intimate-image request*):
 * exact copies of the reported picture, found by its stored files' content
 * hashes, and Overhypes or AI Images that embed it, found by their recorded
 * source. A picture that merely shares a source photo with it is not a copy
 * and is not listed.
 */
export async function findKnownCopies(target: ResolvedTarget, executor: Executor = db): Promise<KnownCopy[]> {
  if (!target.exists || !target.material.objectPaths?.length) return [];
  const out = new Map<string, KnownCopy>();
  const found = [
    ...(await itemsWithHashes(await hashesOfPaths(target.material.objectPaths, executor), executor)),
    ...(await overhypesEmbedding([{ kind: target.kind, key: target.key }], executor)),
  ];
  for (const c of found) {
    if (c.kind === target.kind && c.key === target.key) continue;
    if (!out.has(`${c.kind}:${c.key}`)) out.set(`${c.kind}:${c.key}`, c);
  }
  return [...out.values()];
}

/**
 * The Overhypes (not rejected) whose recorded source (`overhypes.image_source`) is one
 * of these photos (`uploadKey`) or AI Images (`aiImageId`), by id: the one
 * "built on it" rule known copies and the Someone Else lineage share.
 */
export async function overhypesBuiltOn(field: "uploadKey" | "aiImageId", keys: string[], executor: Executor = db, createdById?: string): Promise<number[]> {
  if (keys.length === 0) return [];
  const rows = await executor.select({ id: overhypesTable.id }).from(overhypesTable).where(and(
    inArray(sql<string>`${overhypesTable.imageSource}->>${field}`, keys),
    ne(overhypesTable.status, "rejected"),
    ...(createdById ? [eq(overhypesTable.createdById, createdById)] : []),
  ));
  return rows.map((r) => r.id);
}

/** The stored files of an item by its canonical key (a report's `target_key`), whatever its state; empty when it has none. */
export async function originalPaths(kind: ReportTargetKind, key: string, executor: Executor = db): Promise<string[]> {
  if (kind === "photo") {
    const [p] = await executor.select({ objectPath: uploadImageMetadataTable.objectPath, enlargedPaths: photoEnlargedPathsSql }).from(uploadImageMetadataTable).where(eq(uploadImageMetadataTable.objectPath, key)).limit(1);
    return uploadObjectPaths(p ?? { objectPath: key, enlargedPaths: [] });
  }
  const id = positiveInt(key);
  if (id === null) return [];
  if (kind === "overhype") {
    const [m] = await executor.select({ slug: overhypesTable.permalinkSlug, enlargedPaths: overhypeEnlargedPathsSql }).from(overhypesTable).where(eq(overhypesTable.id, id)).limit(1);
    return m ? overhypeFilePaths(m) : [];
  }
  if (kind === "ai_image") {
    const [o] = await executor.select({ storagePath: userAiImagesTable.storagePath, markedPath: userAiImagesTable.markedPath, enlargedPaths: enlargedPathsSql }).from(userAiImagesTable).where(eq(userAiImagesTable.id, id)).limit(1);
    return o ? aiImageObjectPaths(o) : [];
  }
  return [];
}
