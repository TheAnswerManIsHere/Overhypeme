/**
 * @purpose A friend's photo, uploaded for one Someone Else Overhype (plan docs/plans/PLAN_OVERHYPE_WHO.md): open for 24 hours or until its Overhype is delivered, used only by the Someone Else check and command, with one tracked copy handed to the image engine, then cleaned from live storage and from the engine. The only writer of `upload_image_metadata`'s friend columns.
 * @subsystem visual-pipeline
 *
 * The lifecycle, in the plan's words:
 * - **Open** from upload until its Overhype is delivered or `friend_deadline`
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
 *   two-hour picture deadline), recorded on the row and reused. Cleanup also
 *   deletes it from the vendor explicitly.
 * - **Cleanup** deletes the live file and the vendor copy, records each step
 *   and retries a failed one on the next run; a second run is a no-op. Backups
 *   follow the 2026-10-29 decision, as for every deletion.
 */
import { and, eq, isNull, sql } from "drizzle-orm";
import { db, uploadImageMetadataTable } from "@workspace/db";
import { ObjectStorageService } from "../objectStorage";
import { uploadReferenceBytes } from "../defaultReferenceResolver";
import { getFalApiKey } from "../falClient";
import { logger } from "../logger";

/** How long a friend's photo stays open when no Overhype is delivered from it (a Postgres interval). */
export const FRIEND_PHOTO_OPEN_FOR = "24 hours";
/** The engine copy's vendor lifetime, in seconds: three days outlasts 24 hours open plus the two-hour picture deadline. */
export const FRIEND_REFERENCE_LIFETIME_SECONDS = 3 * 24 * 60 * 60;
/** An admission this recent may not have written its attempt yet, so cleanup waits for it. */
const ADMISSION_SETTLE_MS = 10 * 60_000;
/** An attempt older than this is past the picture deadline and cannot still be drawing. */
const PICTURE_HOLD_MS = 2 * 60 * 60_000;
const MEMBER_REFERENCE_MAX_EDGE_PX = 1024;
const FAL_DELETE_URL = "https://rest.fal.ai/storage/files/delete";

/** A friend's photo that is not the caller's, not live, or already closed: it cannot be used again. */
export class FriendPhotoUnavailableError extends Error {
  constructor(readonly reason: "not_friend_photo" | "closed") {
    super(reason === "closed"
      ? "This photo has already been used or has expired. Upload it again to make another Overhype."
      : "Upload a photo of them for this Overhype.");
    this.name = "FriendPhotoUnavailableError";
  }
}

const t = uploadImageMetadataTable;
const isFriendPhoto = (uploadKey: string, userId: string) => and(
  eq(t.objectPath, uploadKey), eq(t.userId, userId), eq(t.purpose, "friend"), isNull(t.deletedAt), isNull(t.friendCleanedAt),
);
const isOpen = sql`${t.friendClosedAt} IS NULL AND ${t.friendDeadline} > now()`;

/** Whether `uploadKey` is one of `userId`'s friend's photos, and still open. */
export async function friendPhotoState(uploadKey: string, userId: string): Promise<"open" | "closed" | null> {
  const [row] = await db.select({ open: sql<boolean>`${isOpen}` }).from(t).where(isFriendPhoto(uploadKey, userId)).limit(1);
  if (!row) return null;
  return row.open ? "open" : "closed";
}

/** Whether `uploadKey` is a friend's photo at all (any owner, any state): used to keep it out of every other path. */
export async function isAnyFriendPhoto(uploadKey: string): Promise<boolean> {
  const [row] = await db.select({ p: t.purpose }).from(t).where(eq(t.objectPath, uploadKey)).limit(1);
  return row?.p === "friend";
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
  const file = await storage.getObjectEntityFile(uploadKey);
  const res = await storage.downloadObject(file);
  const made = await uploadReferenceBytes(Buffer.from(await res.arrayBuffer()), MEMBER_REFERENCE_MAX_EDGE_PX,
    { expiresIn: FRIEND_REFERENCE_LIFETIME_SECONDS });
  const kept = await db.update(t).set({ friendReferenceUrl: made })
    .where(and(isFriendPhoto(uploadKey, userId), isNull(t.friendReferenceUrl), isOpen))
    .returning({ url: t.friendReferenceUrl });
  if (kept.length > 0) return made;
  // Another caller recorded a copy first, or the photo closed meanwhile: ours goes.
  await deleteVendorFile(made).catch((err) => logger.warn({ err }, "[friendPhoto] a duplicate engine copy could not be deleted; it expires on its own"));
  const [now] = await db.select({ url: t.friendReferenceUrl, open: sql<boolean>`${isOpen}` }).from(t).where(isFriendPhoto(uploadKey, userId)).limit(1);
  if (now?.open && now.url) return now.url;
  throw new FriendPhotoUnavailableError("closed");
}

/** Close the friend's photo an attempt drew from, at its delivery. Inside the delivery's transaction. */
export async function closeFriendPhotoOfAttempt(attemptId: number, tx: { execute: typeof db.execute }): Promise<void> {
  await tx.execute(sql`
    UPDATE upload_image_metadata SET friend_closed_at = now()
    WHERE purpose = 'friend' AND friend_closed_at IS NULL
      AND object_path = (SELECT member_friend_upload FROM image_prompt_attempts WHERE id = ${attemptId})
  `);
}

type VendorDelete = (fileUrl: string) => Promise<void>;
let vendorDeleteOverride: VendorDelete | null = null;
/** Tests replace the vendor's delete call. */
export function __setFriendVendorDeleteForTest(fn: VendorDelete | null): void { vendorDeleteOverride = fn; }

/** Delete one file from fal's CDN (fal, *fal CDN — Deleting Files*: needs the key's `assets:write` permission). */
async function deleteVendorFile(fileUrl: string): Promise<void> {
  if (vendorDeleteOverride) return vendorDeleteOverride(fileUrl);
  const key = getFalApiKey();
  if (!key) throw new Error("no fal key to delete the engine copy with");
  const res = await fetch(FAL_DELETE_URL, {
    method: "POST",
    headers: { Authorization: `Key ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ file_url: fileUrl }),
  });
  // A file already gone (deleted, or expired) is what cleanup wants.
  if (!res.ok && res.status !== 404) throw new Error(`fal refused the delete: ${res.status}`);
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
}

/**
 * One cleanup run: close photos past their deadline, then clean every closed
 * one no attempt still needs. Idempotent; a failed step is recorded and
 * retried next run.
 */
export async function runFriendPhotoCleanup(limit = 200): Promise<FriendPhotoCleanupResult> {
  const closedRows = await db.update(t).set({ friendClosedAt: sql`now()` })
    .where(and(eq(t.purpose, "friend"), isNull(t.friendClosedAt), isNull(t.friendCleanedAt), sql`${t.friendDeadline} <= now()`))
    .returning({ objectPath: t.objectPath });

  const due = await db.execute(sql`
    SELECT u.object_path, u.friend_reference_url,
      (u.friend_last_admitted_at IS NOT NULL AND u.friend_last_admitted_at > now() - ${`${ADMISSION_SETTLE_MS} milliseconds`}::interval
        OR EXISTS (
          SELECT 1 FROM image_prompt_attempts a
          WHERE a.member_friend_upload = u.object_path
            AND a.generated_image_object_path IS NULL AND a.error IS NULL
            AND a.created_at > now() - ${`${PICTURE_HOLD_MS} milliseconds`}::interval
        )) AS held
    FROM upload_image_metadata u
    WHERE u.purpose = 'friend' AND u.friend_closed_at IS NOT NULL AND u.friend_cleaned_at IS NULL
    ORDER BY u.friend_closed_at
    LIMIT ${limit}
  `);
  const result: FriendPhotoCleanupResult = { closed: closedRows.length, cleaned: 0, waiting: 0, failed: 0 };
  for (const r of due.rows as Array<{ object_path: string; friend_reference_url: string | null; held: boolean }>) {
    if (r.held) { result.waiting++; continue; }
    try {
      await storage.deleteObject(r.object_path);
      if (r.friend_reference_url) await deleteVendorFile(r.friend_reference_url);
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
