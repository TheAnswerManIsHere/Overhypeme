/**
 * @purpose What a report names (launch Phase 9, increment 2): resolves a reported meme, Overhype, photo, fact or comment to its canonical key, its owner, a snapshot of what it showed, where its material lives, and whether the reporter may see it; and finds an intimate image's known copies.
 * @subsystem community
 *
 * A meme and an Overhype are reported by their public slug and keyed by
 * their row id (`content_reports.target_key`); a photo by its object path; a
 * fact and a comment by id. A target that does not exist resolves to
 * `exists: false`, and every intake path answers it exactly as it answers
 * one that does (plan, *Security, Permissions, and Validation*).
 */
import type { Request } from "express";
import { and, eq, ne, or, sql } from "drizzle-orm";
import { db } from "@workspace/db";
import {
  commentsTable,
  factsTable,
  memesTable,
  uploadImageMetadataTable,
  userAiImagesTable,
  type ClaimMaterial,
  type KnownCopy,
  type ReportTargetKind,
} from "@workspace/db/schema";
import { liveContent } from "../contentVisibility";
import { itemAccess, memeItem, overhypeItem } from "../memeVisibility";
import { aiImageObjectPaths } from "../objectAccess";
import { memeObjectPaths } from "../storageKeys";
import { MEMBER_PICTURE_IMAGE_TYPE } from "../memberPictures/settlement";
import { commentVisible } from "../comments/visibility";
import { factPublic, rowRestricted, type Executor } from "./restrictions";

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

const nothing = (kind: ReportTargetKind, key: string): ResolvedTarget => ({
  exists: false, kind, key, ownerId: null, snapshot: {}, material: {}, viewableBy: () => false,
});

/** Resolve a submitted (kind, key) to the item it names. */
export async function resolveTarget(kind: ReportTargetKind, submitted: string, executor: Executor = db): Promise<ResolvedTarget> {
  const key = submitted.trim().slice(0, 300);
  if (!key) return nothing(kind, key);
  switch (kind) {
    case "meme": {
      const [m] = await executor
        .select({
          id: memesTable.id, slug: memesTable.permalinkSlug, createdById: memesTable.createdById, isPublic: memesTable.isPublic,
          status: memesTable.status, isLive: liveContent(memesTable), restricted: rowRestricted("meme"),
          text: memesTable.renderedFactText, factId: memesTable.factId,
        })
        .from(memesTable)
        .where(eq(memesTable.permalinkSlug, key))
        .limit(1);
      if (!m) return nothing(kind, key);
      return {
        exists: true, kind, key: String(m.id), ownerId: m.createdById,
        snapshot: { slug: m.slug, ownerId: m.createdById, text: m.text, factId: m.factId, isPublic: m.isPublic },
        material: { objectPaths: memeObjectPaths(m.slug), ownerId: m.createdById },
        viewableBy: (req) => itemAccess(memeItem(m), req) === "viewable",
      };
    }
    case "overhype": {
      const [o] = await executor
        .select({
          id: userAiImagesTable.id, slug: userAiImagesTable.permalinkSlug, ownerId: userAiImagesTable.userId, isPublic: userAiImagesTable.isPublic,
          isLive: liveContent(userAiImagesTable), restricted: rowRestricted("overhype"), factId: userAiImagesTable.factId,
          storagePath: userAiImagesTable.storagePath, markedPath: userAiImagesTable.markedPath,
          factIsActive: sql<boolean>`(${factPublic()})`.mapWith(Boolean),
        })
        .from(userAiImagesTable)
        .innerJoin(factsTable, eq(factsTable.id, userAiImagesTable.factId))
        .where(and(eq(userAiImagesTable.permalinkSlug, key), eq(userAiImagesTable.imageType, MEMBER_PICTURE_IMAGE_TYPE)))
        .limit(1);
      if (!o) return nothing(kind, key);
      return {
        exists: true, kind, key: String(o.id), ownerId: o.ownerId,
        snapshot: { slug: o.slug, ownerId: o.ownerId, factId: o.factId, isPublic: o.isPublic },
        material: { objectPaths: aiImageObjectPaths(o), ownerId: o.ownerId },
        viewableBy: (req) => itemAccess(overhypeItem(o), req) === "viewable",
      };
    }
    case "photo": {
      const [p] = await executor
        .select({ path: uploadImageMetadataTable.objectPath, ownerId: uploadImageMetadataTable.userId, isLive: liveContent(uploadImageMetadataTable), restricted: rowRestricted("photo") })
        .from(uploadImageMetadataTable)
        .where(eq(uploadImageMetadataTable.objectPath, key))
        .limit(1);
      if (!p) return nothing(kind, key);
      return {
        exists: true, kind, key: p.path, ownerId: p.ownerId,
        snapshot: { objectPath: p.path, ownerId: p.ownerId },
        material: { objectPaths: [p.path], ownerId: p.ownerId },
        viewableBy: () => p.isLive && !p.restricted,
      };
    }
    case "fact": {
      const id = Number(key);
      if (!Number.isSafeInteger(id) || id <= 0) return nothing(kind, key);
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
      const id = Number(key);
      if (!Number.isSafeInteger(id) || id <= 0) return nothing(kind, key);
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

/**
 * An intimate image's known copies (plan, *The intimate-image request*):
 * exact copies of the reported picture, found by its stored files' content
 * hashes, and memes or Overhypes that embed it, found by their recorded
 * source. A picture that merely shares a source photo with it is not a copy
 * and is not listed.
 */
export async function findKnownCopies(target: ResolvedTarget, executor: Executor = db): Promise<KnownCopy[]> {
  if (!target.exists || !target.material.objectPaths?.length) return [];
  const paths = target.material.objectPaths;
  const out = new Map<string, KnownCopy>();
  const add = (c: KnownCopy) => {
    if (c.kind === target.kind && c.key === target.key) return;
    out.set(`${c.kind}:${c.key}`, c);
  };

  // Exact copies: any stored file with the same content hash as one of the target's.
  const exact = await executor.execute<{ object_path: string; meme_slug: string | null }>(sql`
    SELECT DISTINCT o.object_path, o.meme_slug FROM image_provenance o
    WHERE o.sha256 IN (SELECT p.sha256 FROM image_provenance p WHERE p.object_path IN (${sql.join(paths.map((p) => sql`${p}`), sql`, `)}))
      AND (o.object_path IS NULL OR o.object_path NOT IN (${sql.join(paths.map((p) => sql`${p}`), sql`, `)}))
  `);
  for (const r of exact.rows) {
    if (r.meme_slug) {
      const [m] = await executor.select({ id: memesTable.id }).from(memesTable).where(eq(memesTable.permalinkSlug, r.meme_slug)).limit(1);
      if (m) add({ kind: "meme", key: String(m.id), why: "exact" });
      continue;
    }
    if (!r.object_path) continue;
    const [u] = await executor.select({ p: uploadImageMetadataTable.objectPath }).from(uploadImageMetadataTable).where(eq(uploadImageMetadataTable.objectPath, r.object_path)).limit(1);
    if (u) { add({ kind: "photo", key: u.p, why: "exact" }); continue; }
    const [a] = await executor.select({ id: userAiImagesTable.id }).from(userAiImagesTable)
      .where(and(or(eq(userAiImagesTable.storagePath, r.object_path), eq(userAiImagesTable.markedPath, r.object_path)), eq(userAiImagesTable.imageType, MEMBER_PICTURE_IMAGE_TYPE))).limit(1);
    if (a) add({ kind: "overhype", key: String(a.id), why: "exact" });
  }

  // An uploaded photo's exact copies by its scan hash.
  if (target.kind === "photo") {
    const same = await executor.execute<{ object_path: string }>(sql`
      SELECT u.object_path FROM upload_image_metadata u
      WHERE u.arachnid_sha256_hex IS NOT NULL AND u.object_path <> ${target.key}
        AND u.arachnid_sha256_hex = (SELECT t.arachnid_sha256_hex FROM upload_image_metadata t WHERE t.object_path = ${target.key})
    `);
    for (const r of same.rows) add({ kind: "photo", key: r.object_path, why: "exact" });
  }

  // Memes built on it: a meme records the photo or AI picture it was made from.
  if (target.kind === "photo" || target.kind === "overhype") {
    const field = target.kind === "photo" ? "uploadKey" : "aiImageId";
    const embedding = await executor
      .select({ id: memesTable.id })
      .from(memesTable)
      .where(and(sql`${memesTable.imageSource}->>${field} = ${target.key}`, ne(memesTable.status, "rejected")));
    for (const m of embedding) add({ kind: "meme", key: String(m.id), why: "embeds" });
  }
  return [...out.values()];
}
