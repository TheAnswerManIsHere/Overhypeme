/**
 * @purpose A Someone Else picture that finishes after its photo file was refused by an upheld "that's me" report arrives hidden (plan docs/plans/PLAN_FRIEND_PHOTO_PROTECTIONS.md, increment 4, *Reports*), inside the delivery transaction.
 * @subsystem legal-safety
 *
 * Apart from `someoneElse.ts` so the delivery path (`memberPictures/settlement.ts`)
 * does not import the report lineage, which imports the delivery module.
 */
import { and, eq, isNull } from "drizzle-orm";
import { someoneElseRefusedPhotosTable } from "@workspace/db/schema";
import { isSomeoneSubject } from "../imagePrompt/likenessRule";
import { placeRestriction, type Executor } from "./restrictions";

/**
 * A Someone Else picture that finishes after its photo file was refused is
 * hidden on arrival (plan, *Reports*: "work on an affected photo that
 * completes after the decision is restricted on arrival"), inside the
 * delivery transaction. Returns whether it was hidden.
 */
export async function restrictOnArrival(tx: Executor, aiImageId: number, sha256: string | null, memberSubject: unknown): Promise<boolean> {
  if (!sha256 || !isSomeoneSubject(memberSubject)) return false;
  const [refused] = await tx.select({ reportId: someoneElseRefusedPhotosTable.reportId }).from(someoneElseRefusedPhotosTable)
    .where(and(eq(someoneElseRefusedPhotosTable.sha256, sha256), isNull(someoneElseRefusedPhotosTable.liftedAt))).limit(1);
  if (!refused) return false;
  await placeRestriction(tx, { kind: "overhype", key: aiImageId, cause: "same_photo", reportId: refused.reportId ?? null });
  return true;
}
