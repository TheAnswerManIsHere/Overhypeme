/**
 * Search engines are told not to index a Someone Else Overhype, or a meme
 * embedding one (plan docs/plans/PLAN_FRIEND_PHOTO_PROTECTIONS.md, product
 * intent 7; Q48: 1). Link previews and sharing are unchanged: the signal is
 * `X-Robots-Tag` on every response for such an item (its page's data, its
 * picture, its preview card) and a robots meta in the card's HTML and on the
 * page. The edge worker passes the origin's headers through, cached copies
 * included, so the signal reaches a crawler at the edge too.
 *
 * Whether a picture is Someone Else is the attempt's stored subject, never a
 * request field; a meme inherits it through its recorded AI-picture source.
 *
 * @purpose The no-index signal for a Someone Else Overhype and any meme embedding one, and the lineage read that decides it.
 * @subsystem legal-safety
 */
import type { Response } from "express";
import { eq, sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { imagePromptAttemptsTable, userAiImagesTable } from "@workspace/db/schema";
import { isSomeoneSubject } from "../imagePrompt/likenessRule";

/** The header value: no listing of the page and none of the picture. */
export const NO_INDEX = "noindex, noimageindex";

/** Marks a response as not for search engines. */
export function setNoIndex(res: Response): void {
  res.setHeader("X-Robots-Tag", NO_INDEX);
}

/** Whether the member picture with this `user_ai_images` id was drawn of someone else. */
export async function isSomeoneAiImage(aiImageId: number): Promise<boolean> {
  const [row] = await db.select({ memberSubject: imagePromptAttemptsTable.memberSubject })
    .from(userAiImagesTable)
    .innerJoin(imagePromptAttemptsTable, eq(imagePromptAttemptsTable.id, userAiImagesTable.attemptId))
    .where(eq(userAiImagesTable.id, aiImageId)).limit(1);
  return isSomeoneSubject(row?.memberSubject);
}

/** The AI picture a meme's recorded source names (`memes.image_source`), or null. */
export function aiImageIdOfMemeSource(imageSource: unknown): number | null {
  const s = imageSource as { type?: unknown; aiImageId?: unknown } | null;
  return s && s.type === "ai_picture" && Number.isInteger(Number(s.aiImageId)) ? Number(s.aiImageId) : null;
}

/** Whether a meme, by its recorded source, embeds a Someone Else Overhype. */
export async function memeEmbedsSomeone(imageSource: unknown): Promise<boolean> {
  const id = aiImageIdOfMemeSource(imageSource);
  return id != null && (await isSomeoneAiImage(id));
}

/** The SQL test, for a query over memes: its source is a Someone Else Overhype. */
export const memeSourceIsSomeone = (imageSourceColumn: unknown) => sql`EXISTS (
  SELECT 1 FROM ${userAiImagesTable} u JOIN ${imagePromptAttemptsTable} a ON a.id = u.attempt_id
  WHERE ${imageSourceColumn}->>'type' = 'ai_picture' AND u.id = (${imageSourceColumn}->>'aiImageId')::bigint
    AND a.member_subject->>'kind' = 'someone')`;
