/**
 * @purpose What an Overhype made with a member's free Hy offers its maker (docs/plans/PLAN_FREE_TASTE.md, Issue #2429): the Legendary looks, and an outfit of each type, they have not used yet. A display hint that grants nothing: whether a look or outfit may be used is still decided at the spend (`looks.ts`, `outfits.ts`). Any link that is missing between the Overhype and the Hy that paid for it, and any error, is no offer; the page is never held up by it.
 * @subsystem membership
 */
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { creditLedgerTable, db, imagePromptAttemptsTable, userAiImagesTable } from "@workspace/db";
import { can } from "../featureAccess";
import { lotIsFree } from "../credits/ledger";
import { pictureRef } from "../credits/pictures";
import { logger } from "../logger";
import { activeMembersOnlyLooks } from "./looks";
import { offeredOutfits } from "./outfits";
import { aiImageIdOfOverhypeSource } from "./searchExclusion";

export interface FreeTaste {
  looks: Array<{ id: string; label: string; previewImagePath: string | null }>;
  outfits: Array<{ id: string; label: string; imagePath: string }>;
}

/** What an AI Image shows, by how it was drawn; null for one drawn some other way, which fits no outfit. */
const FITS: Record<string, "person" | "pet" | undefined> = { human_identity_i2i: "person", nonhuman_subject_i2i: "pet" };

/** The AI Image's attempt when this maker's free Hy paid for it. `fundingOfPicture` would not do: "unpaid" there is also Hy an admin gave. */
async function drawnOnFreeHy(userId: string, imageSource: unknown): Promise<{ shows: "person" | "pet" | undefined } | null> {
  const imageId = aiImageIdOfOverhypeSource(imageSource);
  if (imageId == null) return null;
  const [drawn] = await db.select({ attemptId: imagePromptAttemptsTable.id, mode: imagePromptAttemptsTable.subjectRenderMode })
    .from(userAiImagesTable)
    .innerJoin(imagePromptAttemptsTable, eq(imagePromptAttemptsTable.id, userAiImagesTable.attemptId))
    .where(and(eq(userAiImagesTable.id, imageId), eq(userAiImagesTable.userId, userId))).limit(1);
  if (!drawn) return null;
  const [spend] = await db.select({ lotId: creditLedgerTable.lotId }).from(creditLedgerTable)
    .where(and(eq(creditLedgerTable.kind, "picture_spend"), eq(creditLedgerTable.ref, pictureRef(drawn.attemptId)))).limit(1);
  return spend?.lotId != null && await lotIsFree(spend.lotId) ? { shows: FITS[drawn.mode ?? ""] } : null;
}

/** The looks and outfits of every AI Image this member was given, deleted ones included. */
async function usedBy(userId: string): Promise<{ looks: Set<string | null>; outfits: Set<string | null> }> {
  const rows = await db.selectDistinct({
    look: sql<string | null>`${imagePromptAttemptsTable.renderControls}->>'styleId'`,
    outfit: sql<string | null>`${imagePromptAttemptsTable.renderControls}->'outfit'->>'id'`,
  }).from(imagePromptAttemptsTable)
    .where(and(eq(imagePromptAttemptsTable.userId, userId), isNotNull(imagePromptAttemptsTable.memberDeliveredAt)));
  return { looks: new Set(rows.map((r) => r.look)), outfits: new Set(rows.map((r) => r.outfit)) };
}

/** For the Overhype's maker, as its page was asked for: undefined when there is nothing to offer. */
export async function freeTasteOf(userId: string, imageSource: unknown, principal: Parameters<typeof can>[0]): Promise<FreeTaste | undefined> {
  try {
    const [hasLooks, hasOutfits] = await Promise.all([can(principal, "styled_looks"), can(principal, "virtual_outfits")]);
    if (hasLooks && hasOutfits) return undefined;
    const drawn = await drawnOnFreeHy(userId, imageSource);
    if (!drawn) return undefined;
    const [all, used] = await Promise.all([activeMembersOnlyLooks(), usedBy(userId)]);
    const looks = hasLooks ? [] : all.filter((l) => !used.looks.has(l.id));
    // One of each type, the first they have not worn.
    const firsts = new Map<string, ReturnType<typeof offeredOutfits>[number]>();
    if (!hasOutfits) {
      for (const o of offeredOutfits()) if (o.fits === drawn.shows && !used.outfits.has(o.id) && !firsts.has(o.group)) firsts.set(o.group, o);
    }
    const outfits = [...firsts.values()];
    if (looks.length + outfits.length === 0) return undefined;
    return {
      looks: looks.map(({ id, label, previewImagePath }) => ({ id, label, previewImagePath })),
      outfits: outfits.map(({ id, label, imagePath }) => ({ id, label, imagePath })),
    };
  } catch (err) {
    logger.warn({ err }, "[freeTaste] could not be worked out; the page goes without it");
    return undefined;
  }
}
