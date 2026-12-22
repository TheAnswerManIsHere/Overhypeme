/**
 * @purpose An Overhype read by its permalink (plan docs/plans/PLAN_PHASE7_OVERHYPES.md §2): a member's finished picture (`user_ai_images`, `image_type = 'member_picture'`) with its slug, audience, fact, shape and the name it was drawn with. Who may see it is the meme rule exactly (`itemAccess`, lib/memeVisibility.ts): public to everyone; a private one to its owner and admins. A deleted one is not found; one whose fact is not live is its owner's alone (`retained`) and not found to anyone else. The one lookup the page, image, share-copy and preview routes share.
 * @subsystem studio
 */
import { isSomeoneSubject } from "./imagePrompt/likenessRule";
import { factOffSql, rowRestricted, type FactOff } from "./reports/restrictions";
import type { Request } from "express";
import { and, eq, sql, type SQL } from "drizzle-orm";
import { db } from "@workspace/db";
import { factsTable, imagePromptAttemptsTable, usersTable, userAiImagesTable } from "@workspace/db/schema";
import { legendaryMarkOf, liveContent, publicHandleOf } from "./contentVisibility";
import { itemAccess, overhypeItem } from "./memeVisibility";
import { renderPersonalized } from "./renderCanonical";
import { MEMBER_PICTURE_IMAGE_TYPE } from "./memberPictures/settlement";
import type { ReactionCounts } from "@workspace/db/schema";
import { servedPathOf } from "./objectAccess";

export type OverhypeShape = "portrait" | "landscape" | "square";

/** Where an Overhype's picture is served: the one address every reader builds. */
export const overhypeImageUrl = (slug: string) => `/api/overhypes/${slug}/image`;

export interface OverhypeRecord {
  id: number;
  slug: string;
  ownerId: string;
  ownerName: string | null;
  /** The owner's creator page, when it is shown (launch Phase 6, increment 5). */
  ownerHandle: string | null;
  /** The owner carries the Legendary mark (Phase 17, increment 5). */
  ownerLegendary: boolean;
  isPublic: boolean;
  isLive: boolean;
  /** Restricted by a report (Phase 9, increment 2): not found to everyone. */
  restricted: boolean;
  factId: number;
  /** The fact is public: active and not restricted (`factPublic()`). Named for the rule's field. */
  factIsActive: boolean;
  /**
   * Why its fact is off the site, when it is (Phase 17 plan 1, Amendment 1): `pulled`, deactivated with
   * no report holding it; `held`, restricted by a report still being looked at; `removed`, restricted by
   * a decided report. Null while the fact is public. A report-restricted fact's words are withheld.
   */
  factOff: FactOff | null;
  /** The untouched engine original: the meme renderer's and admin provenance's only. */
  storagePath: string;
  /**
   * What every member and public read serves (plan PLAN_OVERHYPE_WHO_2.md):
   * the marked copy, or the original for a picture made before marked copies.
   */
  servedPath: string;
  createdAt: Date;
  /** Its five counted reactions' stored counts (migration 0199). */
  reactionCounts: ReactionCounts;
  shape: OverhypeShape;
  /** The name and pronouns it was drawn with: its frozen prompt identity. Null when the attempt recorded none. */
  drawnAs: { name: string; pronouns: string | null } | null;
  /** The fact, rendered with the name it was drawn with (else its neutral text). */
  factText: string;
  /**
   * What `factText` was rendered from, so a page can draw it through the shared
   * renderer, the name in the brand orange (#1384): the fact's template and who it
   * was drawn as, pronouns resolved as `renderPersonalized` reads a missing set.
   * Null when `factText` is the neutral text.
   */
  factReading: { template: string; name: string; pronouns: string } | null;
  /** Drawn of someone else (the attempt's stored subject): kept out of search engines (plan PLAN_FRIEND_PHOTO_PROTECTIONS.md, intent 7). */
  someone: boolean;
}

/** A picture's shape, from the attempt's stored aspect: portrait unless it says landscape or square. */
export function shapeOf(renderControls: unknown): OverhypeShape {
  const a = (renderControls as { aspectRatio?: unknown } | null)?.aspectRatio;
  return a === "landscape" || a === "square" || a === "portrait" ? a : "portrait";
}

/**
 * Who the Overhype shows: its server-written subject snapshot, in full, where
 * it has one (plan PLAN_OVERHYPE_WHO.md, C2); otherwise, for an older picture,
 * its frozen prompt identity. A caption is never read as who was drawn.
 */
function drawnAsOf(subject: { name?: unknown; pronouns?: unknown } | null, renderControls: unknown): OverhypeRecord["drawnAs"] {
  if (subject && typeof subject.name === "string" && subject.name.trim()) {
    return { name: subject.name, pronouns: typeof subject.pronouns === "string" ? subject.pronouns : null };
  }
  const id = (renderControls as { promptIdentity?: { name?: unknown; pronouns?: unknown } } | null)?.promptIdentity;
  if (!id || typeof id.name !== "string" || !id.name.trim()) return null;
  return { name: id.name, pronouns: typeof id.pronouns === "string" ? id.pronouns : null };
}

/** The Overhype with this slug, whatever its state, or null when no member picture has it. */
export function loadOverhype(slug: string): Promise<OverhypeRecord | null> {
  return loadOverhypeWhere(eq(userAiImagesTable.permalinkSlug, slug));
}

/** The Overhype with this row id (a meme's source, PLAN_PHASE17_MEME_MAXIT.md D2), as `loadOverhype` reads one. */
export function loadOverhypeById(id: number): Promise<OverhypeRecord | null> {
  return loadOverhypeWhere(eq(userAiImagesTable.id, id));
}

async function loadOverhypeWhere(which: SQL): Promise<OverhypeRecord | null> {
  const a = userAiImagesTable;
  const [row] = await db
    .select({
      id: a.id, slug: a.permalinkSlug, ownerId: a.userId, isPublic: a.isPublic, isLive: liveContent(a), restricted: rowRestricted("overhype"),
      factId: a.factId, storagePath: a.storagePath, markedPath: a.markedPath, createdAt: a.createdAt, reactionCounts: a.reactionCounts,
      factOff: factOffSql(), factTemplate: factsTable.text, factCanonical: factsTable.canonicalText,
      renderControls: imagePromptAttemptsTable.renderControls,
      memberSubject: imagePromptAttemptsTable.memberSubject,
      ownerName: usersTable.displayName,
      ownerHandle: publicHandleOf(),
      ownerLegendary: legendaryMarkOf(),
    })
    .from(a)
    .innerJoin(factsTable, eq(factsTable.id, a.factId))
    .leftJoin(imagePromptAttemptsTable, eq(imagePromptAttemptsTable.id, a.attemptId))
    .leftJoin(usersTable, eq(usersTable.id, a.userId))
    .where(and(which, eq(a.imageType, MEMBER_PICTURE_IMAGE_TYPE)))
    .limit(1);
  if (!row || !row.slug) return null;
  const drawnAs = drawnAsOf(row.memberSubject, row.renderControls);
  const template = row.factTemplate ?? row.factCanonical ?? "";
  // renderPersonalized reads a missing pronoun set as they/them; the reading says so outright.
  const factReading = drawnAs && template ? { template, name: drawnAs.name, pronouns: drawnAs.pronouns ?? "they/them" } : null;
  return {
    id: row.id, slug: row.slug, ownerId: row.ownerId, ownerName: row.ownerName ?? null, ownerHandle: row.ownerHandle ?? null, ownerLegendary: row.ownerLegendary === true,
    isPublic: row.isPublic, isLive: row.isLive, restricted: row.restricted, factId: row.factId,
    // Public exactly when it is not off: one reading of the fact's state, not two.
    factIsActive: row.factOff == null, factOff: row.factOff ?? null,
    storagePath: row.storagePath, servedPath: servedPathOf(row), createdAt: row.createdAt, reactionCounts: row.reactionCounts, shape: shapeOf(row.renderControls), drawnAs,
    factText: factReading ? renderPersonalized(factReading.template, factReading.name, factReading.pronouns) : (row.factCanonical ?? template),
    factReading,
    someone: isSomeoneSubject(row.memberSubject),
  };
}

/**
 * What the caller may know of an Overhype:
 *   - `viewable` — public, or private and the caller is its owner or an admin;
 *   - `retained` — its fact is off the site and the caller is its owner (Phase 17 plan 1, Amendment 1):
 *                  the page, its picture (never into a shared cache) and the download, and nothing that
 *                  puts it in front of anyone else. Every surface but those answers it as `not_found`;
 *   - `private`  — live and private, and the caller may not see it: only that it is private;
 *   - `not_found` — missing, deleted, or its fact not live (to everyone but its owner).
 */
export type OverhypeAccess =
  | { status: "viewable"; overhype: OverhypeRecord }
  | { status: "retained"; overhype: OverhypeRecord }
  | { status: "private" }
  | { status: "not_found" };

export function accessOf(overhype: OverhypeRecord | null, req: Request): OverhypeAccess {
  // The shared rule; an Overhype's surfaces answer "removed" as not found.
  const access = itemAccess(overhype && overhypeItem(overhype), req);
  if (access === "viewable") return { status: "viewable", overhype: overhype! };
  if (access === "retained") return { status: "retained", overhype: overhype! };
  return { status: access === "private" ? "private" : "not_found" };
}

/** The Overhype a route's `:slug` names, as the caller may know it. */
export async function overhypeForRequest(slugParam: unknown, req: Request): Promise<OverhypeAccess> {
  const slug = String(slugParam ?? "").trim();
  return accessOf(slug ? await loadOverhype(slug) : null, req);
}
