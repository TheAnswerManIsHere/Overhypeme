/**
 * @purpose "That's me" reports on a Someone Else AI Image (plan docs/plans/PLAN_FRIEND_PHOTO_PROTECTIONS.md, increment 4, product intents 9 and 10; Q45, Q46, Q51: 1): the lineage that decides whether a report qualifies, the copies it hides at once, and what upholding it does — the uploader's Someone Else switched off, every AI Image and Overhype that uploader made from the same photo file removed, the file refused for Someone Else from any account, and the engine copies released for cleanup. Built on Phase 9's restrictions; adds causes and consequences to them and no second reporting system.
 * @subsystem legal-safety
 *
 * The three hooks agreed for Phase 9 (Issue #1521, 2026-12-05):
 * - **The cause.** The reported item and its lineage are hidden with Phase
 *   9's own causes, `report` for the item and `known_copy` for the rest,
 *   recorded as the report's known copies so a dismissal lifts them. The
 *   uploader's other pictures from the same file take `same_photo`. The
 *   account's loss of Someone Else is a sibling row
 *   (`someone_else_account_restrictions`), since an account is not a
 *   reportable item.
 * - **The lineage** is `someoneLineageOf`: the Someone Else AI Image a target
 *   is or embeds (through the Overhype's recorded source, as Phase 9 finds
 *   embedding Overhypes), and every Overhype embedding it. Whether a picture is
 *   Someone Else is the attempt's stored subject, never a request field.
 * - **The uphold hook** is `upholdSomeoneElse`, called inside Phase 9's
 *   decision transaction, so the report's closure and its consequences commit
 *   together or not at all.
 *
 * "The same photo file" is the stored file's SHA-256 (`source_image_sha256`
 * on the attempt, `arachnid_sha256_hex` on the upload), never a path, and
 * never recognition of the person across different photos.
 */
import { and, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import {
  imagePromptAttemptsTable,
  overhypesTable,
  someoneElseAccountRestrictionsTable,
  someoneElseRefusedPhotosTable,
  uploadImageMetadataTable,
  userAiImagesTable,
  type ContentReport,
  type KnownCopy,
  type ReportTargetKind,
} from "@workspace/db/schema";
import { isSomeoneSubject } from "../imagePrompt/likenessRule";
import { aiImageIdOfOverhypeSource } from "../memberPictures/searchExclusion";
import { MEMBER_PICTURE_IMAGE_TYPE } from "../memberPictures/settlement";
import { releaseVendorCopiesForUploads } from "../vendorCleanup";
import { placeRestriction, type Executor } from "./restrictions";
import { overhypesBuiltOn, positiveInt } from "./targets";
import type { Tx } from "./common";
import { recordMemberAction } from "../memberAudit";

/** What a qualifying report records at intake, so its uphold still knows after the picture is gone. */
export interface SomeoneElseSnapshot {
  /** The Someone Else AI Image (`user_ai_images.id`) the target is or embeds; null when it is gone. */
  aiImageId: number | null;
  /** Who made it: the account an uphold switches Someone Else off for. */
  ownerId: string | null;
  /** The source photo file's SHA-256; null when none was recorded. */
  sha256: string | null;
}

export interface SomeoneLineage extends SomeoneElseSnapshot {
  /** The AI Image and every Overhype embedding it, other than the reported item itself. */
  copies: KnownCopy[];
}

/** The Someone Else AI Image with this id, as the lineage needs it; null when it is not one. */
async function someoneAiImage(id: number, executor: Executor): Promise<{ ownerId: string; sha256: string | null } | null> {
  const [row] = await executor.select({
    ownerId: userAiImagesTable.userId,
    memberSubject: imagePromptAttemptsTable.memberSubject,
    sha256: imagePromptAttemptsTable.sourceImageSha256,
  }).from(userAiImagesTable)
    .innerJoin(imagePromptAttemptsTable, eq(imagePromptAttemptsTable.id, userAiImagesTable.attemptId))
    .where(and(eq(userAiImagesTable.id, id), eq(userAiImagesTable.imageType, MEMBER_PICTURE_IMAGE_TYPE)))
    .limit(1);
  return row && isSomeoneSubject(row.memberSubject) ? { ownerId: row.ownerId, sha256: row.sha256 ?? null } : null;
}

/**
 * The Someone Else lineage of a reported item (its canonical key), or null
 * when the item is not, and does not embed, a Someone Else AI Image. An Overhype
 * whose source AI Image is gone still qualifies when it recorded being made
 * from one (`overhypes.search_excluded`); its lineage is then the Overhype alone.
 */
export async function someoneLineageOf(kind: ReportTargetKind, key: string, executor: Executor): Promise<SomeoneLineage | null> {
  const id = positiveInt(key);
  if (id === null) return null;
  let aiImageId: number;
  let madeFromSomeone = false;
  let madeBy: string | null = null;
  if (kind === "ai_image") {
    aiImageId = id;
  } else if (kind === "overhype") {
    const [m] = await executor.select({ imageSource: overhypesTable.imageSource, searchExcluded: overhypesTable.searchExcluded, createdById: overhypesTable.createdById })
      .from(overhypesTable).where(eq(overhypesTable.id, id)).limit(1);
    const source = m ? aiImageIdOfOverhypeSource(m.imageSource) : null;
    if (source === null) return null;
    aiImageId = source;
    madeFromSomeone = m!.searchExcluded === true;
    madeBy = m!.createdById ?? null;
  } else {
    return null;
  }
  const found = await someoneAiImage(aiImageId, executor);
  if (!found) {
    if (!madeFromSomeone) return null;
    // The source AI Image is gone but the Overhype recorded it (PR #1656, round
    // 1): its siblings are still found by the recorded id, and its creator is
    // the AI Image's owner, since only an AI Image's owner can make an Overhype on
    // it. The photo file's hash went with the source, so it is not refused.
    const copies: KnownCopy[] = (await overhypesBuiltOn("aiImageId", [String(aiImageId)], executor))
      .filter((overhypeId) => overhypeId !== id)
      .map((overhypeId) => ({ kind: "overhype" as const, key: String(overhypeId), why: "embeds" as const }));
    return { aiImageId: null, ownerId: madeBy, sha256: null, copies };
  }
  const copies: KnownCopy[] = [];
  if (kind !== "ai_image") copies.push({ kind: "ai_image", key: String(aiImageId), why: "source" });
  for (const overhypeId of await overhypesBuiltOn("aiImageId", [String(aiImageId)], executor)) {
    if (kind === "overhype" && overhypeId === id) continue;
    copies.push({ kind: "overhype", key: String(overhypeId), why: "embeds" });
  }
  return { aiImageId, ownerId: found.ownerId, sha256: found.sha256, copies };
}

/** The snapshot a qualifying report stores, from its lineage. */
export function snapshotOf(lineage: SomeoneLineage): SomeoneElseSnapshot {
  return { aiImageId: lineage.aiImageId, ownerId: lineage.ownerId, sha256: lineage.sha256 };
}

/** The Someone Else snapshot a report recorded at intake; null for any other report. */
export function someoneElseOf(report: Pick<ContentReport, "category" | "targetSnapshot">): SomeoneElseSnapshot | null {
  if (report.category !== "about_me") return null;
  const s = report.targetSnapshot["someoneElse"];
  return s && typeof s === "object" ? s as SomeoneElseSnapshot : null;
}

/** Merge two copy lists, the first's entries winning. */
export function mergeCopies(a: KnownCopy[], b: KnownCopy[]): KnownCopy[] {
  const out = new Map<string, KnownCopy>();
  for (const c of [...a, ...b]) if (!out.has(`${c.kind}:${c.key}`)) out.set(`${c.kind}:${c.key}`, c);
  return [...out.values()];
}

export interface UpholdOutcome {
  accountRestricted: boolean;
  photoRefused: boolean;
  /** Items newly hidden as the uploader's other pictures from the same file (Q51: 1). */
  samePhoto: number;
  /** Engine copies of the photo released for cleanup now. */
  copiesReleased: number;
}

/**
 * Upholding a qualifying report, inside Phase 9's decision transaction: the
 * reported lineage stays hidden (the caller restricts the report's known
 * copies), and here —
 * 1. the uploader's Someone Else is switched off until David restores it;
 * 2. the photo file is refused for Someone Else from any account;
 * 3. every AI Image that uploader made from the same file, every Overhype built
 *    on one, and every Overhype that uploader made directly from a photo with
 *    that file, is hidden (`same_photo`);
 * 4. the engine copies of that uploader's photos with that file are released
 *    for cleanup at once (the sweep deletes them; nothing here waits on fal).
 * An uploader whose account is gone loses nothing more; the file is still refused.
 */
export async function upholdSomeoneElse(tx: Tx, report: ContentReport, adminId: string, snap: SomeoneElseSnapshot): Promise<UpholdOutcome> {
  const out: UpholdOutcome = { accountRestricted: false, photoRefused: false, samePhoto: 0, copiesReleased: 0 };
  if (snap.ownerId) {
    const placed = await tx.execute<{ id: number }>(sql`
      INSERT INTO someone_else_account_restrictions (user_id, report_id, placed_by)
      SELECT ${snap.ownerId}, ${report.id}, ${adminId}
      WHERE EXISTS (SELECT 1 FROM users WHERE id = ${snap.ownerId})
      ON CONFLICT (user_id) WHERE lifted_at IS NULL DO NOTHING
      RETURNING id`);
    out.accountRestricted = placed.rows.length > 0;
    if (out.accountRestricted) {
      await recordMemberAction(tx, { memberId: snap.ownerId, actorId: adminId, action: "someone_else_account_restricted", detail: { reportId: report.id } });
    }
  }
  if (!snap.sha256) return out;
  const refused = await tx.insert(someoneElseRefusedPhotosTable)
    .values({ sha256: snap.sha256, reportId: report.id, refusedBy: adminId })
    .onConflictDoNothing()
    .returning({ sha256: someoneElseRefusedPhotosTable.sha256 });
  out.photoRefused = refused.length > 0;
  if (!snap.ownerId) return out;

  // Q51: 1 — the uploader's pictures from the same file, and what is built on them.
  const aiImages = await tx.select({ id: userAiImagesTable.id }).from(userAiImagesTable)
    .innerJoin(imagePromptAttemptsTable, eq(imagePromptAttemptsTable.id, userAiImagesTable.attemptId))
    .where(and(
      eq(userAiImagesTable.userId, snap.ownerId),
      eq(userAiImagesTable.imageType, MEMBER_PICTURE_IMAGE_TYPE),
      eq(imagePromptAttemptsTable.sourceImageSha256, snap.sha256),
    ));
  const aiImageIds = aiImages.map((o) => o.id);
  const photos = await tx.select({ path: uploadImageMetadataTable.objectPath }).from(uploadImageMetadataTable)
    .where(and(eq(uploadImageMetadataTable.userId, snap.ownerId), eq(uploadImageMetadataTable.arachnidSha256Hex, snap.sha256)));
  const paths = photos.map((p) => p.path);
  const overhypeIds = new Set(await overhypesBuiltOn("aiImageId", aiImageIds.map(String), tx));
  for (const id of await overhypesBuiltOn("uploadKey", paths, tx, snap.ownerId)) overhypeIds.add(id);
  const already = new Set([`${report.targetKind}:${report.targetKey}`, ...report.knownCopies.map((c) => `${c.kind}:${c.key}`)]);
  const items: { kind: ReportTargetKind; key: string }[] = [
    ...aiImageIds.map((id) => ({ kind: "ai_image" as const, key: String(id) })),
    ...[...overhypeIds].map((id) => ({ kind: "overhype" as const, key: String(id) })),
  ].filter((i) => !already.has(`${i.kind}:${i.key}`));
  for (const i of items) await placeRestriction(tx, { kind: i.kind, key: i.key, cause: "same_photo", reportId: report.id, placedBy: adminId });
  out.samePhoto = items.length;
  out.copiesReleased = await releaseVendorCopiesForUploads(tx, paths);
  return out;
}

/**
 * This report no longer supports a removal — David lifted an upheld report's
 * own hold on the reported item, or dismissed it — so it no longer refuses its
 * photo file, and the file's hash is cleared from its snapshot (the retention
 * rule: kept while the removal stands). Another upheld report's refusal of the
 * same file stands (PR #1656, round 1). The account restriction is separate
 * and lifts only by David's restore.
 */
export async function releaseSomeoneElseReport(tx: Tx, reportId: number): Promise<void> {
  await tx.delete(someoneElseRefusedPhotosTable).where(eq(someoneElseRefusedPhotosTable.reportId, reportId));
  await tx.execute(sql`
    UPDATE content_reports SET target_snapshot = jsonb_set(target_snapshot, '{someoneElse,sha256}', 'null'::jsonb)
    WHERE id = ${reportId} AND target_snapshot->'someoneElse' ? 'sha256' AND target_snapshot->'someoneElse'->>'sha256' IS NOT NULL`);
}

/** The account's current Someone Else restriction, for the admin profile; null when it has none. */
export async function accountRestrictionOf(userId: string, executor: Executor): Promise<{ id: number; placedAt: Date; placedBy: string | null; reportId: number | null } | null> {
  const [r] = await executor.select({
    id: someoneElseAccountRestrictionsTable.id,
    placedAt: someoneElseAccountRestrictionsTable.placedAt,
    placedBy: someoneElseAccountRestrictionsTable.placedBy,
    reportId: someoneElseAccountRestrictionsTable.reportId,
  }).from(someoneElseAccountRestrictionsTable)
    .where(and(eq(someoneElseAccountRestrictionsTable.userId, userId), isNull(someoneElseAccountRestrictionsTable.liftedAt)))
    .limit(1);
  return r ?? null;
}

/** SQL: a report row (aliased `alias`) that hides at once because it is a "that's me" report on a Someone Else picture. */
export function qualifyingReportSql(alias: string) {
  const a = sql.raw(alias);
  return sql`(${a}.category = 'about_me' AND ${a}.target_snapshot ? 'someoneElse')`;
}

/**
 * David's restore (intent 9): the account's Someone Else restriction lifts,
 * audited with who and why, and nothing else changes — the hidden pictures
 * stay hidden and the photo file stays refused. False when there was none.
 */
/** The account's last restore, for the admin profile; null when it has had none. */
export async function lastRestoreOf(userId: string, executor: Executor): Promise<{ at: Date; by: string | null; reason: string | null } | null> {
  const [last] = await executor.select({
    at: someoneElseAccountRestrictionsTable.liftedAt, by: someoneElseAccountRestrictionsTable.liftedBy, reason: someoneElseAccountRestrictionsTable.liftReason,
  }).from(someoneElseAccountRestrictionsTable)
    .where(and(eq(someoneElseAccountRestrictionsTable.userId, userId), isNotNull(someoneElseAccountRestrictionsTable.liftedAt)))
    .orderBy(desc(someoneElseAccountRestrictionsTable.liftedAt)).limit(1);
  return last?.at ? { at: last.at, by: last.by, reason: last.reason } : null;
}

export async function restoreSomeoneElse(tx: Tx, userId: string, adminId: string, reason: string): Promise<boolean> {
  const lifted = await tx.update(someoneElseAccountRestrictionsTable)
    .set({ liftedAt: new Date(), liftedBy: adminId, liftReason: reason })
    .where(and(eq(someoneElseAccountRestrictionsTable.userId, userId), isNull(someoneElseAccountRestrictionsTable.liftedAt)))
    .returning({ id: someoneElseAccountRestrictionsTable.id, reportId: someoneElseAccountRestrictionsTable.reportId });
  if (lifted.length === 0) return false;
  await recordMemberAction(tx, { memberId: userId, actorId: adminId, action: "someone_else_account_restored", detail: { reportId: lifted[0]!.reportId, reason } });
  return true;
}
