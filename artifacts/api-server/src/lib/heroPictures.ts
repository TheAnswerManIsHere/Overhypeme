/**
 * @purpose The picture each fact's card shows on the phone Facts page (Issue #1673; plan docs/plans/PLAN_FACTS_HERO_HARDENING.md): the signed-in member's newest finished, live Overhype of that fact that shows THEM (Q17: 1 — never one of a friend or a pet), else the first offered gag's approved male example (the one the fact page shows first), else nothing (the page draws a placeholder, Q18) — with the picture's shape, which decides whether the card puts it on the right or under the fact. Chosen from stored records with no recent-pictures cap, so a newer picture of someone else never hides an older one of the member. An older picture with no recorded subject counts only when it was drawn as a person.
 * @subsystem public-site
 */
import { and, desc, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { db, imagePromptAttemptsTable, userAiImagesTable } from "@workspace/db";
import { exampleImagePath, offeredExamplePictures } from "./gags/resolver";
import { liveContent } from "./contentVisibility";
import { maxedSql, overhypeFullImageUrl } from "./enlargements/files";
import { rowRestricted } from "./reports/restrictions";
import { shapeOf, type OverhypeShape } from "./overhypes";
import { loadFaceMasks } from "./exampleFaceMasks";
import type { StoredExampleFaceMask } from "@workspace/db";

export type HeroPicture =
  | { factId: number; imageUrl: string; source: "own"; shape: OverhypeShape; faceMask: null; maxed: boolean; fullImageUrl: string }
  | { factId: number; imageUrl: string; source: "example"; shape: OverhypeShape; faceMask: StoredExampleFaceMask | null }
  | { factId: number; imageUrl: null; source: null; shape: null; faceMask: null };

/** A picture's address and its shape. */
/** A member's own picture; `fullImageUrl` is what its full-screen view opens, the larger one once maxed (Phase 17 plan 3, M7). */
type Picture = { imageUrl: string; shape: OverhypeShape; maxed?: boolean; fullImageUrl?: string };

/**
 * A member picture that shows its maker (Q17: 1): a member request whose
 * subject is them, or an older one with no recorded subject that was drawn as
 * a person. Never a friend or a pet. The one statement of the rule, shared by
 * the hero card and the Fact of the Day picture (Issue #1817).
 */
export function showsTheirMaker(a: typeof imagePromptAttemptsTable = imagePromptAttemptsTable) {
  return and(
    isNotNull(a.memberRequestId),
    or(
      sql`${a.memberSubject}->>'kind' = 'me'`,
      and(isNull(a.memberSubject), eq(a.subjectRenderMode, "human_identity_i2i")),
    ),
  );
}

/** The member's own picture of themselves per fact, newest first; at most one per fact. */
export async function ownHeroPictures(userId: string, factIds: number[]): Promise<Map<number, Picture>> {
  if (factIds.length === 0) return new Map();
  const a = imagePromptAttemptsTable;
  const rows = await db
    .select({ factId: a.factId, renderControls: a.renderControls, storagePath: userAiImagesTable.storagePath, slug: userAiImagesTable.permalinkSlug, maxed: maxedSql, isLive: liveContent(userAiImagesTable), restricted: rowRestricted("overhype") })
    .from(a)
    .innerJoin(userAiImagesTable, eq(userAiImagesTable.attemptId, a.id))
    .where(and(
      eq(a.userId, userId),
      inArray(a.factId, factIds),
      showsTheirMaker(a),
    ))
    .orderBy(desc(a.id));
  const out = new Map<number, Picture>();
  for (const r of rows) {
    if (r.factId == null || out.has(r.factId) || !r.isLive || r.restricted) continue;
    const imageUrl = `/api/memes/ai-user/image?storagePath=${encodeURIComponent(r.storagePath)}`;
    out.set(r.factId, { imageUrl, shape: shapeOf(r.renderControls), maxed: r.maxed, fullImageUrl: r.maxed && r.slug ? overhypeFullImageUrl(r.slug) : imageUrl });
  }
  return out;
}

/** One picture per listed fact, in the order given; the example read is one batch for every fact without its own picture. */
export async function heroPictures(factIds: number[], userId: string | null): Promise<HeroPicture[]> {
  const own = userId ? await ownHeroPictures(userId, factIds) : new Map<number, Picture>();
  const examples = await offeredExamplePictures(factIds.filter((id) => !own.has(id)));
  // Where a moderator placed the face cut-out on each example (Issue #1733).
  const masks = await loadFaceMasks([...examples.values()].map((e) => e.attemptId));
  return factIds.map((factId): HeroPicture => {
    const mine = own.get(factId);
    if (mine) return { factId, imageUrl: mine.imageUrl, source: "own", shape: mine.shape, faceMask: null, maxed: mine.maxed === true, fullImageUrl: mine.fullImageUrl ?? mine.imageUrl };
    const example = examples.get(factId);
    if (example) return { factId, imageUrl: exampleImagePath(example.attemptId), source: "example", shape: shapeOf(example.renderControls), faceMask: masks.get(example.attemptId) ?? null };
    return { factId, imageUrl: null, source: null, shape: null, faceMask: null };
  });
}
