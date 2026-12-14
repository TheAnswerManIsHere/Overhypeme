/**
 * @purpose The fact summary every fact list sends (FactSummary in the API spec): text, the five reaction counts and the viewer's own, comments, shares, hashtags, and who submitted it — their name, picture and the handle of their creator page when it is shown. Read by the fact routes and the creator page's facts list.
 * @subsystem public-site
 */
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@workspace/db";
import { factsTable, hashtagsTable, factHashtagsTable, usersTable } from "@workspace/db/schema";
import { getViewerReactions, reactionFields, ownsItem } from "./reactions";
import { profilePictureUrl } from "./profilePicture";
import { legendaryMarkOf, publicHandleOf } from "./contentVisibility";

/** The fact summaries every fact list sends (FactSummary in the API spec); the creator page's facts list reads it too. */
export async function buildFactSummaries(facts: (typeof factsTable.$inferSelect)[], userId?: string) {
  if (!facts.length) return [];
  const ids = facts.map((f) => f.id);

  const fhRows = await db.select({ factId: factHashtagsTable.factId, name: hashtagsTable.name })
    .from(factHashtagsTable).innerJoin(hashtagsTable, eq(factHashtagsTable.hashtagId, hashtagsTable.id))
    .where(inArray(factHashtagsTable.factId, ids));
  const hMap = new Map<number, string[]>();
  for (const r of fhRows) { if (!hMap.has(r.factId)) hMap.set(r.factId, []); hMap.get(r.factId)!.push(r.name); }

  const rMap = await getViewerReactions(userId, "fact", ids);

  const sIds = [...new Set(facts.filter((f) => f.submittedById).map((f) => f.submittedById!))];
  const sMap = new Map<string, { displayName: string | null; avatarUrl: string | null; handle: string | null; legendary: boolean }>();
  if (sIds.length) {
    // A member's picture is their uploaded profile photo, or none (lib/profilePicture.ts).
    const rows = await db.select({
      id: usersTable.id,
      displayName: usersTable.displayName,
      profileImageUrl: usersTable.profileImageUrl,
      handle: publicHandleOf(),
      legendary: legendaryMarkOf(),
    })
      .from(usersTable).where(and(inArray(usersTable.id, sIds), eq(usersTable.isActive, true)));
    for (const r of rows) {
      sMap.set(r.id, { displayName: r.displayName, avatarUrl: profilePictureUrl(r.profileImageUrl), handle: r.handle, legendary: r.legendary });
    }
  }

  return facts.map((f) => ({
    // The five counts and the viewer's own; the 👎 count, and Wilson which would
    // reveal it, never leave the server except to admins.
    id: f.id, text: f.text, ...reactionFields(f.reactionCounts, rMap.get(f.id), ownsItem(f.submittedById, userId)),
    commentCount: f.commentCount, shareCount: f.shareCount, hashtags: hMap.get(f.id) ?? [],
    submittedBy: f.submittedById ? (sMap.get(f.submittedById)?.displayName ?? null) : null,
    submittedByImage: f.submittedById ? (sMap.get(f.submittedById)?.avatarUrl ?? null) : null,
    submittedByHandle: f.submittedById ? (sMap.get(f.submittedById)?.handle ?? null) : null,
    submittedByLegendary: f.submittedById ? (sMap.get(f.submittedById)?.legendary ?? false) : false,
    createdAt: f.createdAt.toISOString(),
    updatedAt: f.updatedAt.toISOString(),
  }));
}
