/**
 * @purpose A friend's photo, uploaded for one Someone Else AI Image (plan docs/plans/PLAN_OVERHYPE_WHO.md): open for 24 hours or until its AI Image is delivered, used only by the Someone Else check and command and by an Overhype saved on it meanwhile (`createOverhypeRecord.ts`), with one tracked copy handed to the image engine, then cleaned from live storage and from the engine. The only writer of `upload_image_metadata`'s friend columns.
 * @subsystem visual-pipeline
 *
 * The lifecycle, in the plan's words:
 * - **Open** from upload until its AI Image is delivered or `friend_deadline`
 *   (upload + 24 hours) passes, whichever comes first. Then **closed**: no new
 *   check, reference or request may use it. A replay of a request already
 *   admitted still answers from its attempt (the command's request lookup
 *   comes before any photo read).
 * - **Admission and cleanup coordinate through the row.** A request is
 *   admitted only by a conditional update that requires the photo to be open,
 *   and it stamps `friend_last_admitted_at`. Cleanup touches a closed photo
 *   only once no attempt drawing from it is unsettled and no admission is
 *   recent enough that its attempt may not be written yet. So cleanup never
 *   deletes an admitted attempt's input, and a closed photo never gets a new
 *   engine copy.
 * - **One engine copy.** The reference is uploaded once, with a three-day
 *   vendor lifetime (longer than the longest hold: 24 hours open plus the
 *   two-hour picture deadline), recorded on the row and reused, and recorded
 *   for engine cleanup before its bytes are sent (lib/vendorCleanup.ts).
 *   Cleanup also deletes it from the vendor explicitly.
 * - **Cleanup** deletes the live file and the vendor copy, records each step
 *   and retries a failed one on the next run; a second run is a no-op. Backups
 *   follow the 2026-10-29 decision, as for every deletion.
 */
import { destroyFiles } from "../reports/preservation";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db, imagePromptAttemptsTable, uploadImageMetadataTable } from "@workspace/db";
import { ObjectStorageService } from "../objectStorage";
import { liveContent } from "../contentVisibility";
import { rowNotRestricted } from "../reports/restrictions";
import { uploadMemberReference } from "./reference";
import { FRIEND_REFERENCE_UPLOAD_LIFECYCLE } from "../falRetention";
import { cleanVendorCopyNow, MEMBER_COPY_HOLD_MS, __setVendorCleanupCallsForTest } from "../vendorCleanup";
import { stillDrawing } from "./deadline";
import { logger } from "../logger";

/** How long a friend's photo stays open when no AI Image is delivered from it (a Postgres interval). */
const FRIEND_PHOTO_OPEN_MS = 24 * 60 * 60_000;
export const FRIEND_PHOTO_OPEN_FOR = `${FRIEND_PHOTO_OPEN_MS} milliseconds`;
/** The engine copy's vendor lifetime, in seconds (`falRetention.ts`). */
export const FRIEND_REFERENCE_LIFETIME_SECONDS = FRIEND_REFERENCE_UPLOAD_LIFECYCLE.expiresIn;
/** An admission this recent may not have written its attempt yet, so cleanup waits for it. */
const ADMISSION_SETTLE_MS = 10 * 60_000;

/** A friend's photo that is not the caller's, not live, or already closed: it cannot be used again. */
export class FriendPhotoUnavailableError extends Error {
  constructor(readonly reason: "not_friend_photo" | "closed") {
    super(reason === "closed"
      ? "This photo has already been used or has expired. Upload it again to make another AI Image."
      : "Upload a photo of them for this AI Image.");
    this.name = "FriendPhotoUnavailableError";
  }
}

const t = uploadImageMetadataTable;
const isFriendPhoto = (uploadKey: string, userId: string) => and(
  eq(t.objectPath, uploadKey), eq(t.userId, userId), eq(t.purpose, "friend"), liveContent(t), isNull(t.friendCleanedAt),
  // A restricted photo is not reusable, a friend's photo too (Q8: 1; Codex, PR #1517 round 3).
  rowNotRestricted("photo"),
);
const isOpen = sql`${t.friendClosedAt} IS NULL AND ${t.friendDeadline} > now()`;

/** Whether `uploadKey` is one of `userId`'s friend's photos, and still open. */
export async function friendPhotoState(uploadKey: string, userId: string): Promise<"open" | "closed" | null> {
  const [row] = await db.select({ open: sql<boolean>`${isOpen}` }).from(t).where(isFriendPhoto(uploadKey, userId)).limit(1);
  if (!row) return null;
  return row.open ? "open" : "closed";
}

/**
 * Admit a Someone Else request against an open friend's photo: a conditional
 * stamp that fails once the photo is closed. Throws when it is not the
 * member's friend's photo or no longer open.
 */
export async function admitFriendPhoto(uploadKey: string, userId: string): Promise<void> {
  const rows = await db.update(t).set({ friendLastAdmittedAt: sql`now()` })
    .where(and(isFriendPhoto(uploadKey, userId), isOpen))
    .returning({ objectPath: t.objectPath });
  if (rows.length > 0) return;
  throw new FriendPhotoUnavailableError((await friendPhotoState(uploadKey, userId)) === null ? "not_friend_photo" : "closed");
}

const storage = new ObjectStorageService();

/**
 * The one engine copy of an open friend's photo: the recorded one, or a new
 * upload on the friend's-photo lifetime, recorded only while the photo is
 * still open. A copy made by a racing caller, or after closure, is deleted
 * from the vendor at once.
 */
export async function friendReferenceUrl(uploadKey: string, userId: string): Promise<string> {
  const [row] = await db.select({ url: t.friendReferenceUrl, open: sql<boolean>`${isOpen}` })
    .from(t).where(isFriendPhoto(uploadKey, userId)).limit(1);
  if (!row) throw new FriendPhotoUnavailableError("not_friend_photo");
  if (!row.open) throw new FriendPhotoUnavailableError("closed");
  if (row.url) return row.url;
  // Recorded for cleanup before its bytes are sent (lib/vendorCleanup.ts),
  // kept at least until the photo's last possible use: open for 24 hours,
  // then one picture's deadline. Cleanup below deletes it as soon as the
  // photo is cleaned.
  const made = await uploadMemberReference(uploadKey, { userId, kind: "friend_photo", holdMs: FRIEND_PHOTO_OPEN_MS + MEMBER_COPY_HOLD_MS });
  const kept = await db.update(t).set({ friendReferenceUrl: made })
    .where(and(isFriendPhoto(uploadKey, userId), isNull(t.friendReferenceUrl), isOpen))
    .returning({ url: t.friendReferenceUrl });
  if (kept.length > 0) return made;
  // Another caller recorded a copy first, or the photo closed meanwhile: ours goes.
  await cleanVendorCopyNow(made, { kind: "friend_photo", userId, uploadObjectPath: uploadKey })
    .catch((err) => logger.warn({ err }, "[friendPhoto] a duplicate engine copy could not be deleted yet; the engine cleanup retries it"));
  const [now] = await db.select({ url: t.friendReferenceUrl, open: sql<boolean>`${isOpen}` }).from(t).where(isFriendPhoto(uploadKey, userId)).limit(1);
  if (now?.open && now.url) return now.url;
  throw new FriendPhotoUnavailableError("closed");
}

/** Close a friend's photo at its AI Image's delivery. Inside the delivery's transaction. */
export async function closeFriendPhoto(objectPath: string, tx: { execute: typeof db.execute }): Promise<void> {
  await tx.execute(sql`
    UPDATE upload_image_metadata SET friend_closed_at = now()
    WHERE object_path = ${objectPath} AND purpose = 'friend' AND friend_closed_at IS NULL
  `);
}

/** Tests replace the vendor's file delete (the engine cleanup's call, lib/vendorCleanup.ts). */
export function __setFriendVendorDeleteForTest(fn: ((fileUrl: string) => Promise<void>) | null): void {
  __setVendorCleanupCallsForTest(fn ? { deleteFile: fn } : null);
}

export interface FriendPhotoCleanupResult {
  /** Photos closed this run because their deadline passed. */
  closed: number;
  /** Photos whose live file and engine copy were deleted this run. */
  cleaned: number;
  /** Closed photos still held by an unsettled attempt or a recent admission. */
  waiting: number;
  /** Photos whose cleanup failed this run; retried next run. */
  failed: number;
  /** Engine copies of stored photos drawn as Someone Else, deleted this run (PLAN_OVERHYPE_WHO_2.md). */
  referencesCleaned: number;
  /** Engine copies whose delete failed this run; retried next run. */
  referencesFailed: number;
}

/**
 * One cleanup run: close photos past their deadline, then clean every closed
 * one no attempt still needs. Idempotent; a failed step is recorded and
 * retried next run.
 */
export async function runFriendPhotoCleanup(limit = 50): Promise<FriendPhotoCleanupResult> {
  const closedRows = await db.update(t).set({ friendClosedAt: sql`now()` })
    .where(and(eq(t.purpose, "friend"), isNull(t.friendClosedAt), isNull(t.friendCleanedAt), sql`${t.friendDeadline} <= now()`))
    .returning({ objectPath: t.objectPath });

  // Held photos are counted and skipped before the batch is taken, so they
  // never fill it; failing photos come after the rest and rotate among
  // themselves, so neither can starve a photo that is ready (PR #1363, round 1).
  const held = sql`(u.friend_last_admitted_at IS NOT NULL AND u.friend_last_admitted_at > now() - ${`${ADMISSION_SETTLE_MS} milliseconds`}::interval
        OR EXISTS (
          SELECT 1 FROM image_prompt_attempts a
          WHERE a.member_friend_upload = u.object_path AND ${stillDrawing("a")}
        ))`;
  const closedNotCleaned = sql`u.purpose = 'friend' AND u.friend_closed_at IS NOT NULL AND u.friend_cleaned_at IS NULL`;
  const [due, waiting] = await Promise.all([
    db.execute(sql`
      SELECT u.object_path, u.friend_reference_url, u.user_id
      FROM upload_image_metadata u
      WHERE ${closedNotCleaned} AND NOT ${held}
      ORDER BY (u.friend_cleanup_error IS NOT NULL),
               CASE WHEN u.friend_cleanup_error IS NULL THEN u.friend_closed_at END,
               random()
      LIMIT ${limit}
    `),
    db.execute(sql`SELECT count(*)::int AS n FROM upload_image_metadata u WHERE ${closedNotCleaned} AND ${held}`),
  ]);
  const result: FriendPhotoCleanupResult = {
    closed: closedRows.length, cleaned: 0, failed: 0, referencesCleaned: 0, referencesFailed: 0,
    waiting: (waiting.rows[0] as { n: number } | undefined)?.n ?? 0,
  };
  for (const r of due.rows as Array<{ object_path: string; friend_reference_url: string | null; user_id: string | null }>) {
    try {
      // Through the preservation boundary (launch Phase 9, increment 2): a
      // photo a report's unsatisfied claim names is kept and retried later.
      const { kept } = await destroyFiles(storage, [r.object_path]);
      if (kept.length > 0) throw new Error("held: a report's preservation claim names this photo");
      // The engine copy goes through its cleanup record, which keeps the
      // obligation if fal fails now (lib/vendorCleanup.ts).
      if (r.friend_reference_url) await cleanVendorCopyNow(r.friend_reference_url, { kind: "friend_photo", userId: r.user_id, uploadObjectPath: r.object_path });
      await db.update(t).set({ friendCleanedAt: sql`now()`, friendCleanupError: null })
        .where(and(eq(t.objectPath, r.object_path), isNull(t.friendCleanedAt)));
      result.cleaned++;
    } catch (err) {
      result.failed++;
      await db.update(t).set({ friendCleanupError: String((err as Error).message ?? err).slice(0, 500) })
        .where(eq(t.objectPath, r.object_path));
      logger.warn({ err, objectPath: r.object_path }, "[friendPhoto] cleanup step failed; retried next run");
    }
  }

  // The second pass: the engine copy of a stored photo drawn as Someone Else
  // goes once its attempt has settled, delivered or failed. The stored photo
  // itself is the member's and is never touched (PLAN_OVERHYPE_WHO_2.md, Q37).
  // An attempt still drawing, inside the picture deadline, holds its copy;
  // failing deletes come after the rest and rotate.
  const refs = await db.execute(sql`
    SELECT a.id, a.member_reference_url, a.user_id
    FROM image_prompt_attempts a
    WHERE a.member_reference_url IS NOT NULL AND a.member_reference_cleaned_at IS NULL
      AND NOT ${stillDrawing("a")}
    ORDER BY (a.member_reference_cleanup_error IS NOT NULL),
             CASE WHEN a.member_reference_cleanup_error IS NULL THEN a.id END,
             random()
    LIMIT ${limit}
  `);
  for (const r of refs.rows as Array<{ id: number | string; member_reference_url: string; user_id: string | null }>) {
    const id = Number(r.id);
    try {
      await cleanVendorCopyNow(r.member_reference_url, { kind: "member_photo", userId: r.user_id, uploadObjectPath: null });
      await db.update(imagePromptAttemptsTable).set({ memberReferenceCleanedAt: sql`now()`, memberReferenceCleanupError: null })
        .where(and(eq(imagePromptAttemptsTable.id, id), isNull(imagePromptAttemptsTable.memberReferenceCleanedAt)));
      result.referencesCleaned++;
    } catch (err) {
      result.referencesFailed++;
      await db.update(imagePromptAttemptsTable).set({ memberReferenceCleanupError: String((err as Error).message ?? err).slice(0, 500) })
        .where(eq(imagePromptAttemptsTable.id, id));
      logger.warn({ err, attemptId: id }, "[friendPhoto] an engine copy could not be deleted; retried next run");
    }
  }
  return result;
}

/** Counts for the queue-health page: friend's photos open, waiting on cleanup, and failing it. */
export async function friendPhotoCounts(): Promise<{ open: number; awaitingCleanup: number; failing: number }> {
  const [row] = await db.execute(sql`
    SELECT
      count(*) FILTER (WHERE friend_closed_at IS NULL)::int AS open,
      count(*) FILTER (WHERE friend_closed_at IS NOT NULL AND friend_cleaned_at IS NULL)::int AS awaiting,
      count(*) FILTER (WHERE friend_cleaned_at IS NULL AND friend_cleanup_error IS NOT NULL)::int AS failing
    FROM upload_image_metadata WHERE purpose = 'friend' AND friend_cleaned_at IS NULL
  `).then((r) => r.rows as Array<{ open: number; awaiting: number; failing: number }>);
  return { open: row?.open ?? 0, awaitingCleanup: row?.awaiting ?? 0, failing: row?.failing ?? 0 };
}
