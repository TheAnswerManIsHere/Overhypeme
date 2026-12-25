/**
 * @purpose The privacy rule for member-made items: who may see an Overhype or an AI Image, per row (`itemAccess`; its byte-path form `itemByteAccess`; its audience half `canViewOverhype`) and as the SQL filter every public listing uses (`publiclyListable`). One rule for both kinds (decisions.md 2026-11-28, Q21: 2; plan docs/plans/PLAN_PHASE6_THE_LOOP.md §1). Every surface that can reach someone other than an item's owner is listed in `__tests__/phase6.privacyRule.test.ts`, which proves the rule on each.
 * @subsystem studio
 */
import type { Request } from "express";
import { and, eq, sql, type SQL } from "drizzle-orm";
import { overhypesTable, userAiImagesTable } from "@workspace/db/schema";
import { db } from "@workspace/db";
import { liveContent } from "./contentVisibility";
import { rowNotRestricted, rowRestricted } from "./reports/restrictions";

/** The fields of an item needed to decide who is its audience. */
export interface OverhypeVisibility {
  isPublic: boolean;
  createdById: string | null;
}

/**
 * Whether the caller is in an item's audience, its state aside.
 *
 * Public items (`isPublic === true`) are for everyone. A private one (an
 * explicit owner choice, behind the `overhype_private_visibility` entitlement) is
 * **owner-only**: its creator or an admin. A private item with no creator
 * (`createdById === null`, its account gone) is admin-only — fail closed.
 */
export function canViewOverhype(overhype: OverhypeVisibility, req: Request): boolean {
  if (overhype.isPublic) return true;
  const userId = req.user?.id;
  if (userId && userId === overhype.createdById) return true;
  return isAdmin(req);
}

/** The operational admin, as authMiddleware resolved it (`isRealAdmin`, never the view-as-user `isAdmin`). */
function isAdmin(req: Request): boolean {
  return req.user?.isRealAdmin === true;
}

/**
 * An item's audience plus its state: what the rule decides from. Every field
 * is required, so a caller that did not select one fails to compile rather
 * than skipping that part of the rule; `overhypeItem` and `aiImageItem` build it.
 */
export interface ItemState extends OverhypeVisibility {
  /** `liveContent`: not deleted by its owner, and its owner's account is not being deleted. */
  isLive: boolean;
  /** An Overhype's moderation status; anything but `live` is not found to everyone, admins included, so a viewable public item is the same for every viewer. Null for an AI Image, which has none. */
  status: string | null;
  /** An AI Image's fact must be active. Null for an Overhype, which has its own life once baked. */
  factIsActive: boolean | null;
  /**
   * Restricted by a report (launch Phase 9, increment 2; `rowRestricted`):
   * not found to every viewer on every ordinary surface, its owner and
   * admins included (admin handling reads through its own path). Passed
   * explicitly, never folded into `isLive`.
   */
  restricted: boolean;
}

/** An Overhype row, as the rule reads it. */
export function overhypeItem(m: { isPublic: boolean; createdById: string | null; isLive: boolean; status: string; restricted: boolean }): ItemState {
  return { isPublic: m.isPublic, createdById: m.createdById, isLive: m.isLive, status: m.status, factIsActive: null, restricted: m.restricted };
}

/** An AI Image, as the rule reads it. */
export function aiImageItem(o: { isPublic: boolean; ownerId: string; isLive: boolean; factIsActive: boolean; restricted: boolean }): ItemState {
  return { isPublic: o.isPublic, createdById: o.ownerId, isLive: o.isLive, status: null, factIsActive: o.factIsActive, restricted: o.restricted };
}

/**
 * What the caller may know of an item:
 *   - `viewable`  — show it;
 *   - `private`   — it is live and private and the caller is not its audience;
 *   - `removed`   — the caller is its audience, but it is no longer live;
 *   - `retained`  — an AI Image whose fact is off the site (deactivated, or
 *                   held or restricted by a report), asked for by its own
 *                   owner while it is live and not itself restricted: theirs to
 *                   open, download and delete, and to no one else, admins
 *                   included (Phase 17 plan 1, Amendment 1; David's Q61: 1).
 *                   Never "viewable": a caller that tests for `viewable` keeps
 *                   refusing it, so sharing, reactions, previews and public
 *                   caching stay closed to it unless a surface opts in;
 *   - `not_found` — missing, held by moderation (to every viewer, admins
 *                   included: quarantine has no viewer and no release path,
 *                   docs/ai-context/legal-safety-moderation.md), a private item
 *                   that is no longer live, or an AI Image whose fact is not live
 *                   to anyone but its owner.
 *
 * Because no exception admits anyone to a held item, `viewable` on a public
 * item means every viewer gets it: that is what lets a public answer be
 * cached at the edge, keyed by address alone (cloudflare/og-router).
 *
 * Callers MUST answer `private` and `not_found` alike on every surface but an
 * item's own detail route, which may say "this is private" and nothing more
 * (#591; David, 2026-11-21), so a slug or id guess learns nothing; and keep
 * every response that is not a viewable public item out of the edge cache
 * (`setNoStore`). What each route does with `removed` is its own (an Overhype's
 * page says "removed"; an AI Image's says "not found").
 */
export type ItemAccess = "viewable" | "private" | "removed" | "retained" | "not_found";

export function itemAccess(item: ItemState | null | undefined, req: Request): ItemAccess {
  if (!item) return "not_found";
  if (item.restricted) return "not_found";
  if (item.status !== null && item.status !== "live") return "not_found";
  if (item.factIsActive === false) {
    const isOwner = req.user?.id != null && req.user.id === item.createdById;
    return isOwner && item.isLive ? "retained" : "not_found";
  }
  if (!canViewOverhype(item, req)) return item.isLive ? "private" : "not_found";
  return item.isLive ? "viewable" : "removed";
}

/**
 * The rule on a byte path (an item's image, its file): `serve` publicly,
 * `serve-uncached` (to its audience only, never into a shared cache), or
 * `refuse` like a missing object. A removed item's bytes go to its owner
 * alone, who sees it in Recently deleted (plan S17).
 */
/**
 * An Overhype looked up by its permalink slug and judged for this request: its id
 * (null when there is no such Overhype) and what the viewer may do with it. The
 * Overhype counterpart of `aiImageForRequest`, for the share routes.
 */
export async function overhypeForRequest(slug: string, req: Request): Promise<{ id: number | null; access: ItemAccess }> {
  const [overhype] = await db
    .select({ id: overhypesTable.id, isLive: liveContent(overhypesTable), isPublic: overhypesTable.isPublic, createdById: overhypesTable.createdById, status: overhypesTable.status, restricted: rowRestricted("overhype") })
    .from(overhypesTable)
    .where(eq(overhypesTable.permalinkSlug, slug))
    .limit(1);
  return overhype ? { id: overhype.id, access: itemAccess(overhypeItem(overhype), req) } : { id: null, access: "not_found" };
}

export function itemByteAccess(item: ItemState | null | undefined, req: Request): "serve" | "serve-uncached" | "refuse" {
  const access = itemAccess(item, req);
  if (access === "viewable") return item!.isPublic ? "serve" : "serve-uncached";
  if (access === "retained") return "serve-uncached";
  if (access === "removed" && req.user?.id != null && req.user.id === item!.createdById) return "serve-uncached";
  return "refuse";
}

/**
 * The rule as a WHERE clause: the rows anyone may see in a public listing.
 * Public, live (its owner has not deleted it and is not leaving), and, for an
 * Overhype, not held by moderation. An AI Image's fact is the listing's own join;
 * a listing of AI Images adds `factsTable.isActive`.
 */
export function publiclyListable(table: typeof overhypesTable | typeof userAiImagesTable): SQL {
  return and(
    eq(table.isPublic, true),
    liveContent(table),
    table === overhypesTable ? eq(overhypesTable.status, "live") : undefined,
    rowNotRestricted(table === overhypesTable ? "overhype" : "ai_image"),
  )!;
}

/**
 * The rule as SQL for an AI Image read by its own owner: `itemAccess` answers
 * them "viewable" or "retained" exactly when it is live and not itself
 * restricted, whatever its visibility and whatever its fact's state (Phase 17
 * plan 1, Amendment 1). Read where an owner's own list links to AI Image pages
 * (the credit statement, #1491), so a link never leads to "not found"; change
 * it with `itemAccess`.
 */
export function aiImageOpenableByOwner(): SQL<boolean> {
  return sql<boolean>`(${liveContent(userAiImagesTable)} AND ${rowNotRestricted("ai_image")})`;
}
