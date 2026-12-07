/**
 * @purpose The Facts page hero card's picture (Issue #1673, prototype phase; plan docs/plans/PLAN_FACTS_HERO_CARD.md §2): for each fact on screen, the signed-in member's newest finished, live Overhype of that fact that shows THEM (Q17: 1 — never one of a friend or a pet), else the fact's gag example, else nothing (the page draws a placeholder, Q18). Chosen from stored records with no recent-pictures cap, so a newer picture of someone else never hides an older one of the member (Astra, C2). An older picture with no recorded subject counts only when it was drawn as a person (C3).
 * @subsystem public-site
 */
import { and, desc, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import { db, imagePromptAttemptsTable, userAiImagesTable } from "@workspace/db";
import { availableGags, exampleImagePath } from "./gags/resolver";
import { liveContent } from "./contentVisibility";
import { rowRestricted } from "./reports/restrictions";

export type HeroPicture = { factId: number; imageUrl: string | null; source: "own" | "example" | null };

/** The member's own picture of themselves per fact, newest first; at most one per fact. */
export async function ownHeroPictures(userId: string, factIds: number[]): Promise<Map<number, string>> {
  if (factIds.length === 0) return new Map();
  const a = imagePromptAttemptsTable;
  const rows = await db
    .select({ factId: a.factId, attemptId: a.id, storagePath: userAiImagesTable.storagePath, isLive: liveContent(userAiImagesTable), restricted: rowRestricted("overhype") })
    .from(a)
    .innerJoin(userAiImagesTable, eq(userAiImagesTable.attemptId, a.id))
    .where(and(
      eq(a.userId, userId),
      isNotNull(a.memberRequestId),
      inArray(a.factId, factIds),
      or(
        sql`${a.memberSubject}->>'kind' = 'me'`,
        and(isNull(a.memberSubject), eq(a.subjectRenderMode, "human_identity_i2i")),
      ),
    ))
    .orderBy(desc(a.id));
  const out = new Map<number, string>();
  for (const r of rows) {
    if (r.factId == null || out.has(r.factId) || !r.isLive || r.restricted) continue;
    out.set(r.factId, `/api/memes/ai-user/image?storagePath=${encodeURIComponent(r.storagePath)}`);
  }
  return out;
}

/** The fact's first offered gag's male example (the one the fact page shows first), or null. */
async function examplePicture(factId: number): Promise<string | null> {
  const gags = await availableGags(factId);
  const male = gags.find((g) => g.examples.male != null)?.examples.male;
  return male == null ? null : exampleImagePath(male);
}

export async function heroPictures(factIds: number[], userId: string | null): Promise<HeroPicture[]> {
  const own = userId ? await ownHeroPictures(userId, factIds) : new Map<number, string>();
  // PROTOTYPE (LEDGER.md): one gag read per fact without its own picture.
  return Promise.all(factIds.map(async (factId): Promise<HeroPicture> => {
    const mine = own.get(factId);
    if (mine) return { factId, imageUrl: mine, source: "own" };
    const example = await examplePicture(factId);
    return example ? { factId, imageUrl: example, source: "example" } : { factId, imageUrl: null, source: null };
  }));
}
