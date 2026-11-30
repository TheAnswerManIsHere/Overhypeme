/**
 * @purpose The privacy rule for member-made items: who may see a meme or an Overhype, per row (`itemAccess`, and its audience half `canViewMeme`) and as the SQL filter every public listing uses (`publiclyListable`). One rule for both kinds (decisions.md 2026-11-28, Q21: 2; plan docs/plans/PLAN_PHASE6_THE_LOOP.md §1). Every surface that can reach someone other than an item's owner is listed in `__tests__/phase6.privacyRule.test.ts`, which proves the rule on each.
 * @subsystem studio
 */
import type { Request } from "express";
import { and, eq, type SQL } from "drizzle-orm";
import { memesTable, userAiImagesTable } from "@workspace/db/schema";
import { liveContent } from "./contentVisibility";

/** The fields of an item needed to decide who is its audience. */
export interface MemeVisibility {
  isPublic: boolean;
  createdById: string | null;
}

/**
 * Whether the caller is in an item's audience, its state aside.
 *
 * Public items (`isPublic === true`) are for everyone. A private one (an
 * explicit owner choice, behind the `meme_private_visibility` entitlement) is
 * **owner-only**: its creator or an admin. A private item with no creator
 * (`createdById === null`, its account gone) is admin-only — fail closed.
 *
 * Most routes want `itemAccess`, which adds the item's state. This half stays
 * exported for the byte path, which pairs it with `byteAccess` so an owner
 * still reaches their deleted item in Recently deleted.
 */
export function canViewMeme(meme: MemeVisibility, req: Request): boolean {
  if (meme.isPublic) return true;
  const userId = req.user?.id;
  if (userId && userId === meme.createdById) return true;
  if (req.user?.isRealAdmin === true) return true;
  return false;
}

/** An item's audience plus its state: what `itemAccess` decides from. */
export interface ItemState extends MemeVisibility {
  /** `liveContent`: not deleted by its owner, and its owner's account is not being deleted. */
  isLive: boolean;
  /** A meme's moderation status; anything but `live` is shown to admins only. Overhypes have none. */
  status?: string | null;
  /** An Overhype's fact must be active; a baked meme has its own life and passes none. */
  factIsActive?: boolean;
}

/**
 * What the caller may know of an item:
 *   - `viewable`  — show it;
 *   - `private`   — it is live and private and the caller is not its audience;
 *   - `removed`   — the caller is its audience, but it is no longer live;
 *   - `not_found` — missing, held by moderation, a private item that is no
 *                   longer live, or an Overhype whose fact is not live.
 *
 * Callers MUST answer `private` and `not_found` alike on every surface but an
 * item's own detail route, which may say "this is private" and nothing more
 * (#591; David, 2026-11-21), so a slug or id guess learns nothing; and keep
 * every response that is not a viewable public item out of the edge cache
 * (`setNoStore`). What each route does with `removed` is its own (a meme's
 * page says "removed"; an Overhype's says "not found").
 */
export type ItemAccess = "viewable" | "private" | "removed" | "not_found";

export function itemAccess(item: ItemState | null | undefined, req: Request): ItemAccess {
  if (!item) return "not_found";
  const isAdmin = req.user?.isRealAdmin === true;
  if (item.status != null && item.status !== "live" && !isAdmin) return "not_found";
  if (!canViewMeme(item, req)) return item.isLive && item.factIsActive !== false ? "private" : "not_found";
  if (!item.isLive) return "removed";
  if (item.factIsActive === false) return "not_found";
  return "viewable";
}

/**
 * The rule as a WHERE clause: the rows anyone may see in a public listing.
 * Public, live (its owner has not deleted it and is not leaving), and, for a
 * meme, not held by moderation. An Overhype's fact is the listing's own join;
 * a listing of Overhypes adds `factsTable.isActive`.
 */
export function publiclyListable(table: typeof memesTable | typeof userAiImagesTable): SQL {
  if (table === memesTable) return and(eq(memesTable.isPublic, true), liveContent(memesTable), eq(memesTable.status, "live"))!;
  return and(eq(userAiImagesTable.isPublic, true), liveContent(userAiImagesTable))!;
}
