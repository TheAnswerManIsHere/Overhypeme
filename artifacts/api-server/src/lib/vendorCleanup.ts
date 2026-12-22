/**
 * @purpose Engine cleanup of a member's photo (plan PLAN_FRIEND_PHOTO_PROTECTIONS.md, increment 3, intent 8; Issue #1365): every copy of a member's photo handed to fal is recorded before its bytes are sent and deleted once its use ends, and every generation request made with one has its payload and generated files deleted at fal once nothing of ours still needs it. Durable records, retried until done, counted on Queue Health.
 * @subsystem visual-pipeline
 *
 * Two halves, each with a record that outlives the content it describes:
 *
 * - **Input files** (`vendor_file_cleanups`). A copy is recorded the moment
 *   fal names its address and before the photo's bytes are sent, so no copy
 *   exists at fal without a row; a crash between the two leaves a row whose
 *   delete finds nothing, which counts as cleaned. A copy is kept while it can
 *   still be needed: until `hold_until`, and while the picture it was linked to
 *   is still being drawn (no picture, no error, inside the picture deadline: a
 *   retry sends the same address again). A copy linked to a picture goes as
 *   soon as that picture is delivered or has failed; a copy uploaded by a
 *   "Max it" run is kept while the run is queued or running, whichever of its
 *   attempts uploaded it, and goes once the run has ended (Issue #1993); the
 *   rest when their hold
 *   runs out, or at once when their use ends early: the friend's photo is
 *   cleaned, the account is purged, the photo is taken down.
 *
 * - **Requests** (`image_generation_requests.vendor_cleanup`). A request made
 *   for a member's picture is marked `pending` when it is recorded, before it
 *   is submitted. It is cleaned (fal's *Delete request payloads*, which also
 *   deletes its generated files) once its delivery has committed, or once it
 *   is a known failure, or once its picture is no longer being drawn: nothing
 *   is cleaned while a recovery could still collect it. A request fal never
 *   accepted needs nothing (`not_sent`); one whose receipt was lost and never
 *   found cannot be named (`untraceable`), and is counted. A receipt decides on
 *   every run: an `untraceable` request whose receipt is saved later is taken
 *   up again (PR #1639, round 2).
 *
 * Recovery reads fal's request history to find a lost receipt
 * (`renderRequestRecovery.ts`), and a cleaned request's entry no longer
 * carries its input. Only a request whose receipt we hold is ever cleaned,
 * and a request whose receipt we hold is never a lost one, so recovery skips
 * every entry without its input that one of our rows already names, and still
 * treats any other entry without its input as ambiguous.
 *
 * A failed delete keeps its error and is retried after a lease; nothing is
 * marked done that fal did not confirm, and an address fal no longer has (404)
 * counts as gone. Removal from our own pages never waits on any of this.
 *
 * The payload delete needs a fal key that may delete requests (fal, *Delete
 * request payloads*: "Key on the FULL preset, or any key whose permissions
 * include the ones this API lists"). It reads `FAL_CLEANUP_KEY` when set, else
 * the app's own key; a key without the permission gets a 403, recorded as a
 * failure and retried (probe, Issue #1637, 2026-12-05).
 */
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { db, imageGenerationRequestsTable, vendorFileCleanupsTable, type VendorFileKind } from "@workspace/db";
import { deleteFalFile, deleteFalRequestPayloads, initiateFalUpload, putFalUpload } from "./falClient";
import { renderFal, FAL_PENDING_STATUSES } from "./renderFalTransport";
import { PICTURE_DEADLINE_MS, stillDrawing } from "./memberPictures/deadline";
import { logger } from "./logger";
import type { Executor } from "./visualConceptOwner";

/** How long a copy not linked to a picture is kept: one picture's deadline and a margin for the request that made it. */
export const MEMBER_COPY_HOLD_MS = PICTURE_DEADLINE_MS + 15 * 60_000;
/** The sweep never deletes a copy younger than this: an upload recorded but still sending its bytes (PR #1639, round 1). */
const MIN_AGE = "10 minutes";
/** How long a claimed row is left to the run that claimed it, and the least time between two tries of a failing row. */
const CLAIM_LEASE = "10 minutes";
const SWEEP_BATCH = 100;
const CONCURRENCY = 6;

// ─── The vendor calls, replaceable in tests ─────────────────────────────────

export interface VendorCleanupCalls {
  /** Delete one uploaded file; resolves when fal deleted it or reports it already gone. */
  deleteFile(fileUrl: string): Promise<void>;
  /**
   * Delete a request's payload and generated files. `gone` when fal has no
   * such request; `deleted` when it confirmed every file; else throws.
   */
  deletePayloads(requestId: string): Promise<"deleted" | "gone">;
  /** fal's queue status word for a request, for one whose last known status was not final. */
  status(endpointId: string, requestId: string): Promise<string>;
}

let callsOverride: Partial<VendorCleanupCalls> | null = null;
/** Test seam: replace any of the vendor calls. */
export function __setVendorCleanupCallsForTest(calls: Partial<VendorCleanupCalls> | null): void {
  callsOverride = calls;
}

/** Delete one engine copy from fal (tests replace the call). */
export async function deleteVendorFile(fileUrl: string): Promise<void> {
  return callsOverride?.deleteFile ? callsOverride.deleteFile(fileUrl) : deleteFalFile(fileUrl);
}

function calls(): VendorCleanupCalls {
  return {
    deleteFile: deleteVendorFile,
    deletePayloads: callsOverride?.deletePayloads ?? deleteFalRequestPayloads,
    status: callsOverride?.status ?? ((endpointId, requestId) => renderFal().status(endpointId, requestId)),
  };
}

// ─── Recording an input copy before its bytes are sent ──────────────────────

export interface VendorCopyMeta {
  kind: VendorFileKind;
  userId: string | null;
  /** The stored photo copied (`upload_image_metadata.object_path`). */
  uploadObjectPath: string | null;
  /** Kept at least this long from now. */
  holdMs: number;
  /** The "Max it" run uploading it: the copy is then kept until that run ends. */
  enlargementId?: number;
}

/** Record a copy (idempotent on its address). */
export async function recordVendorCopy(fileUrl: string, meta: VendorCopyMeta, source: "recorded" | "backfill" = "recorded"): Promise<void> {
  await db.insert(vendorFileCleanupsTable).values({
    fileUrl,
    kind: meta.kind,
    userId: meta.userId,
    uploadObjectPath: meta.uploadObjectPath,
    enlargementId: meta.enlargementId ?? null,
    holdUntil: sql`now() + ${`${Math.max(0, Math.round(meta.holdMs))} milliseconds`}::interval` as never,
    source,
  }).onConflictDoNothing({ target: vendorFileCleanupsTable.fileUrl });
}

/** The two steps of an upload to fal's CDN: ask for the address, then send the bytes. */
export interface VendorUploadSteps {
  initiate(contentType: string, lifecycleSeconds: number): Promise<{ uploadUrl: string; fileUrl: string }>;
  put(uploadUrl: string, bytes: Uint8Array, contentType: string): Promise<void>;
}

let uploadStepsOverride: VendorUploadSteps | null = null;
/** Test seam: replace the two upload steps, to prove the record comes between them. */
export function __setVendorUploadStepsForTest(steps: VendorUploadSteps | null): void {
  uploadStepsOverride = steps;
}

const liveUploadSteps: VendorUploadSteps = { initiate: initiateFalUpload, put: putFalUpload };

/**
 * Upload a member's photo to fal with its record written in between: fal names
 * the address, the row commits, then the bytes go. Under the recorded double,
 * or a test's whole-upload stand-in (`legacyUpload`), nothing reaches fal and
 * the row is written as soon as the address is known.
 */
export async function uploadRecordedCopy(
  bytes: Uint8Array,
  contentType: string,
  lifecycleSeconds: number,
  meta: VendorCopyMeta,
  legacyUpload: ((bytes: Uint8Array, contentType: string) => Promise<string>) | null,
): Promise<string> {
  const steps = uploadStepsOverride ?? (legacyUpload ? null : liveUploadSteps);
  if (!steps) {
    if (!legacyUpload) throw new Error("no upload path for a member's photo");
    const url = await legacyUpload(bytes, contentType);
    await recordVendorCopy(url, meta);
    return url;
  }
  const { uploadUrl, fileUrl } = await steps.initiate(contentType, lifecycleSeconds);
  await recordVendorCopy(fileUrl, meta);
  await steps.put(uploadUrl, bytes, contentType);
  return fileUrl;
}

/** Link a copy to the picture drawing from it: it is then kept while that picture is drawn, and goes once it is delivered or has failed. */
export async function linkVendorCopyToAttempt(fileUrl: string, attemptId: number): Promise<void> {
  await db.update(vendorFileCleanupsTable).set({ attemptId })
    .where(and(eq(vendorFileCleanupsTable.fileUrl, fileUrl), isNull(vendorFileCleanupsTable.attemptId), isNull(vendorFileCleanupsTable.cleanedAt)));
}

// ─── Ending a copy's use early ──────────────────────────────────────────────

const t = vendorFileCleanupsTable;
const releaseSet = { holdUntil: sql`now()` as never, attemptId: null, enlargementId: null };
/**
 * A cleaned copy's record keeps no account: nothing reads the account of a
 * cleaned copy, and a record written just after its account was purged (an
 * upload in flight as the purge ran), or backfilled for an account already
 * gone, would otherwise name that account for good (PR #1639, round 1).
 */
const cleanedSet = { cleanedAt: sql`now()` as never, lastError: null, userId: null };

/**
 * Every outstanding copy of an account's photos is due now (account purge),
 * and no record names the account any more: the obligation stays, the person
 * goes. Inside the purge's transaction. Returns how many copies were released.
 */
export async function releaseVendorCopiesForAccount(tx: Executor, userId: string): Promise<number> {
  // One statement over every row of theirs: the outstanding ones become due,
  // and every one stops naming the account.
  const rows = await tx.update(t).set({
    userId: null,
    holdUntil: sql`CASE WHEN ${t.cleanedAt} IS NULL THEN now() ELSE ${t.holdUntil} END` as never,
    attemptId: sql`CASE WHEN ${t.cleanedAt} IS NULL THEN NULL ELSE ${t.attemptId} END` as never,
    enlargementId: sql`CASE WHEN ${t.cleanedAt} IS NULL THEN NULL ELSE ${t.enlargementId} END` as never,
  }).where(eq(t.userId, userId)).returning({ outstanding: sql<boolean>`${t.cleanedAt} IS NULL` });
  return rows.filter((r) => r.outstanding).length;
}

/** Every outstanding copy of these stored photos is due now (a takedown). Inside the caller's transaction. */
export async function releaseVendorCopiesForUploads(tx: Executor, objectPaths: string[]): Promise<number> {
  if (objectPaths.length === 0) return 0;
  const rows = await tx.update(t).set(releaseSet).where(and(inArray(t.uploadObjectPath, objectPaths), isNull(t.cleanedAt))).returning({ id: t.id });
  return rows.length;
}

/**
 * Delete one copy now, recording it first if it was not (a copy from before
 * this release). Throws when fal did not confirm, leaving the row outstanding
 * with its error for the sweep.
 */
export async function cleanVendorCopyNow(fileUrl: string, meta: Omit<VendorCopyMeta, "holdMs">): Promise<void> {
  const open = and(eq(t.fileUrl, fileUrl), isNull(t.cleanedAt));
  await recordVendorCopy(fileUrl, { ...meta, holdMs: 0 }, "backfill");
  await db.update(t).set({ ...releaseSet, attempts: sql`${t.attempts} + 1`, lastAttemptAt: sql`now()` as never }).where(open);
  try {
    await calls().deleteFile(fileUrl);
  } catch (err) {
    await db.update(t).set({ lastError: errText(err) }).where(open);
    throw err;
  }
  await db.update(t).set(cleanedSet).where(open);
}

// ─── The sweep ──────────────────────────────────────────────────────────────

/**
 * The "Max it" run `runCol` names is still queued or running (Phase 17 plan 3, M9): its request at fal
 * holds the result the run has yet to download, and may not have read its copy of the picture yet
 * (Issue #1993), so both are cleaned once the run is done or has failed.
 */
const enlarging = (runCol: string) => sql`EXISTS (SELECT 1 FROM picture_enlargements e WHERE e.id = ${sql.raw(runCol)} AND e.state IN ('queued', 'running'))`;
/** The picture `attemptCol` names is still being drawn (`stillDrawing`, the one statement of that rule). */
const drawing = (attemptCol: string) => sql`EXISTS (SELECT 1 FROM image_prompt_attempts a WHERE a.id = ${sql.raw(attemptCol)} AND ${stillDrawing("a")})`;

export interface VendorCleanupResult {
  filesCleaned: number;
  filesFailed: number;
  requestsCleaned: number;
  requestsFailed: number;
  /** Requests fal never accepted, or whose receipt was lost: closed with nothing to delete. */
  requestsClosed: number;
  /** Requests still drawing at fal, left for a later run. */
  requestsInFlight: number;
}

function errText(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).slice(0, 2000);
}

async function inBatches<T>(rows: T[], fn: (row: T) => Promise<void>): Promise<void> {
  for (let i = 0; i < rows.length; i += CONCURRENCY) await Promise.all(rows.slice(i, i + CONCURRENCY).map(fn));
}

/**
 * One run: adopt any copy the previous release recorded only on its own
 * column, then delete every copy and request that is due. Claims are short
 * statements that stamp the try and count it, skipping rows another run holds
 * or tried within the lease, so a failing row never holds up the rest.
 */
export async function runVendorCleanup(limit = SWEEP_BATCH): Promise<VendorCleanupResult> {
  const result: VendorCleanupResult = { filesCleaned: 0, filesFailed: 0, requestsCleaned: 0, requestsFailed: 0, requestsClosed: 0, requestsInFlight: 0 };
  if (Date.now() - processStartedAt < ADOPT_FOR_MS) await adoptUnrecordedCopies();
  const vendor = calls();
  await Promise.all([cleanFiles(vendor, limit, result), cleanRequests(vendor, limit, result)]);
  if (Object.values(result).some((n) => n > 0)) logger.info(result, "[vendor-cleanup] run");
  return result;
}

/** The input-file half of a run: claim what is due, delete it at fal, record each result. */
async function cleanFiles(vendor: VendorCleanupCalls, limit: number, result: VendorCleanupResult): Promise<void> {
  const files = await db.execute<{ id: string; file_url: string }>(sql`
    UPDATE vendor_file_cleanups SET attempts = attempts + 1, last_attempt_at = now()
    WHERE id IN (
      SELECT f.id FROM vendor_file_cleanups f
      WHERE f.cleaned_at IS NULL
        AND (f.last_attempt_at IS NULL OR f.last_attempt_at < now() - ${CLAIM_LEASE}::interval)
        AND (f.hold_until <= now() OR f.attempt_id IS NOT NULL OR f.enlargement_id IS NOT NULL)
        -- Never in its first minutes: its upload may still be sending bytes,
        -- and a delete that ran first would find nothing and let them land.
        AND f.created_at < now() - ${MIN_AGE}::interval
        AND NOT (f.attempt_id IS NOT NULL AND ${drawing("f.attempt_id")})
        AND NOT ${enlarging("f.enlargement_id")}
      ORDER BY f.last_attempt_at ASC NULLS FIRST, f.id
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    )
    RETURNING id, file_url`);
  await deleteClaimedFiles(vendor, files.rows, result);
}

/** Delete copies already claimed (their try stamped and counted) and record each result; a failure is left for the sweep. */
async function deleteClaimedFiles(vendor: VendorCleanupCalls, rows: Array<{ id: string; file_url: string }>, result: Pick<VendorCleanupResult, "filesCleaned" | "filesFailed">): Promise<void> {
  await inBatches(rows, async (row) => {
    const open = and(eq(t.id, Number(row.id)), isNull(t.cleanedAt));
    try {
      await vendor.deleteFile(row.file_url);
      await db.update(t).set(cleanedSet).where(open);
      result.filesCleaned++;
    } catch (err) {
      await db.update(t).set({ lastError: errText(err) }).where(open);
      result.filesFailed++;
      logger.warn({ id: row.id, err: errText(err) }, "[vendor-cleanup] an engine copy could not be deleted; retried later");
    }
  });
}

/**
 * Delete every copy a "Max it" run uploaded, whichever attempt uploaded it, once the run has ended;
 * nothing while it is still queued or running (Issue #1993). One claim decides both, so a run is never
 * judged ended on a stale read. A delete fal refuses is recorded and retried by the sweep.
 */
export async function cleanVendorCopiesOfEndedRun(enlargementId: number): Promise<void> {
  const claimed = await db.execute<{ id: string; file_url: string }>(sql`
    UPDATE vendor_file_cleanups f SET attempts = attempts + 1, last_attempt_at = now()
    WHERE f.enlargement_id = ${enlargementId} AND f.cleaned_at IS NULL AND NOT ${enlarging("f.enlargement_id")}
    RETURNING f.id, f.file_url`);
  await deleteClaimedFiles(calls(), claimed.rows, { filesCleaned: 0, filesFailed: 0 });
}

/** The request half of a run: claim what is due, delete it at fal (or close it when there is nothing there), record each result. */
async function cleanRequests(vendor: VendorCleanupCalls, limit: number, result: VendorCleanupResult): Promise<void> {
  const r = imageGenerationRequestsTable;
  // A receipt decides, every run: a request closed `untraceable` whose receipt
  // was saved afterwards (by the submit, the cost record or a recovery that
  // finished as its picture ended) is owed its cleanup again (PR #1639, round
  // 2). Receipts arrive within minutes, so a week bounds the look-back to a
  // range the created-at index serves.
  await db.execute(sql`
    UPDATE image_generation_requests SET vendor_cleanup = 'pending', vendor_cleanup_error = NULL, vendor_cleanup_tried_at = NULL
    WHERE vendor_cleanup = 'untraceable' AND vendor_request_id IS NOT NULL
      AND created_at > now() - ${REOPEN_WITHIN}::interval`);
  const requests = await db.execute<{ id: string; endpoint_id: string; vendor_request_id: string | null; vendor_status: string | null }>(sql`
    UPDATE image_generation_requests g SET vendor_cleanup_attempts = vendor_cleanup_attempts + 1, vendor_cleanup_tried_at = now()
    WHERE g.id IN (
      SELECT q.id FROM image_generation_requests q
      WHERE q.vendor_cleanup = 'pending'
        AND (q.vendor_cleanup_tried_at IS NULL OR q.vendor_cleanup_tried_at < now() - ${CLAIM_LEASE}::interval)
        AND (q.vendor_status IN ('FAILED', 'REFUSED') OR ((q.attempt_id IS NULL OR NOT ${drawing("q.attempt_id")}) AND NOT ${enlarging("q.enlargement_id")}))
      ORDER BY q.vendor_cleanup_tried_at ASC NULLS FIRST, q.id
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    )
    RETURNING g.id, g.endpoint_id, g.vendor_request_id, g.vendor_status`);
  const close = async (id: number, state: "cleaned" | "not_sent" | "untraceable") => {
    await beforeRequestClose?.(id);
    await db.update(r).set({ vendorCleanup: state, vendorCleanedAt: state === "cleaned" ? sql`now()` as never : null, vendorCleanupError: null })
      // Nothing-to-delete closes only while the row still has no receipt: one
      // saved between the claim and now leaves the row pending for the next run.
      .where(and(eq(r.id, id), eq(r.vendorCleanup, "pending"), state === "cleaned" ? undefined : isNull(r.vendorRequestId)));
  };
  await inBatches(requests.rows, async (row) => {
    const id = Number(row.id);
    try {
      if (!row.vendor_request_id) {
        // fal answered the submission with an error, or it was never sent
        // (paused): nothing is at fal. Otherwise the receipt was lost and the
        // picture is no longer being drawn, so nothing of ours can name it.
        await close(id, row.vendor_status === "FAILED" || row.vendor_status === "REFUSED" ? "not_sent" : "untraceable");
        result.requestsClosed++;
        return;
      }
      // In flight at fal when last seen: tracked until it ends. A request fal
      // no longer knows (its status read answers 404) is gone, like a delete's 404.
      const inFlight = row.vendor_status !== "COMPLETED" && row.vendor_status !== "FAILED"
        && await vendor.status(row.endpoint_id, row.vendor_request_id).then((st) => FAL_PENDING_STATUSES.has(st), (err) => {
          if ((err as { status?: unknown } | null)?.status === 404) return false;
          throw err;
        });
      if (inFlight) {
        result.requestsInFlight++;
        return;
      }
      await vendor.deletePayloads(row.vendor_request_id);
      await close(id, "cleaned");
      result.requestsCleaned++;
    } catch (err) {
      await db.update(r).set({ vendorCleanupError: errText(err) }).where(and(eq(r.id, id), eq(r.vendorCleanup, "pending")));
      result.requestsFailed++;
      logger.warn({ generationRequestId: id, err: errText(err) }, "[vendor-cleanup] a request could not be deleted at fal; retried later");
    }
  });
}

let beforeRequestClose: ((generationRequestId: number) => Promise<void>) | null = null;
/** Test seam: run between a request's claim and its close, where a receipt can land. */
export function __setBeforeRequestCloseForTest(fn: ((generationRequestId: number) => Promise<void>) | null): void {
  beforeRequestClose = fn;
}

/** How far back the sweep looks for an `untraceable` request whose receipt arrived after it was closed. */
const REOPEN_WITHIN = "7 days";

const processStartedAt = Date.now();
/** How long after a process starts it adopts the previous release's copies: covers a publish's overlap; the 0215 backfill covers everything older. */
const ADOPT_FOR_MS = 2 * 60 * 60_000;

/**
 * Copies the previous release recorded only on its own columns (a friend's
 * photo's copy, a stored photo's copy drawn as Someone Else) while the two
 * releases overlap during a publish: recorded here, so nothing is left only
 * to its expiry. Runs for the first hours of a process only (`ADOPT_FOR_MS`).
 */
async function adoptUnrecordedCopies(): Promise<void> {
  await db.execute(sql`
    INSERT INTO vendor_file_cleanups (file_url, kind, user_id, upload_object_path, hold_until, source)
    SELECT u.friend_reference_url, 'friend_photo', (SELECT x.id FROM users x WHERE x.id = u.user_id), u.object_path,
           coalesce(u.friend_deadline, now()) + ${`${MEMBER_COPY_HOLD_MS} milliseconds`}::interval, 'backfill'
      FROM upload_image_metadata u
     WHERE u.purpose = 'friend' AND u.friend_reference_url IS NOT NULL AND u.friend_cleaned_at IS NULL
    ON CONFLICT (file_url) DO NOTHING`);
  await db.execute(sql`
    INSERT INTO vendor_file_cleanups (file_url, kind, user_id, attempt_id, hold_until, source)
    SELECT a.member_reference_url, 'member_photo', (SELECT x.id FROM users x WHERE x.id = a.user_id), a.id, a.created_at + ${`${MEMBER_COPY_HOLD_MS} milliseconds`}::interval, 'backfill'
      FROM image_prompt_attempts a
     WHERE a.member_reference_url IS NOT NULL AND a.member_reference_cleaned_at IS NULL
    ON CONFLICT (file_url) DO NOTHING`);
}

// ─── Counts ─────────────────────────────────────────────────────────────────

export interface VendorCleanupCounts {
  /** Engine copies of members' photos still in use (kept while their picture can need them). */
  filesInUse: number;
  /** Copies due and waiting for the next run. */
  filesWaiting: number;
  /** Copies whose delete has failed at least once and is still outstanding. */
  filesFailing: number;
  filesCleaned: number;
  /** Member-picture requests still to clean at fal (in use or waiting). */
  requestsPending: number;
  requestsFailing: number;
  requestsCleaned: number;
  /** Requests whose receipt was lost: fal may keep them up to its own limit. */
  requestsUntraceable: number;
}

export async function vendorCleanupCounts(executor: Executor = db): Promise<VendorCleanupCounts> {
  const [files, requests] = await Promise.all([executor.execute(sql`
    WITH f AS (
      SELECT cleaned_at, last_error,
             ((hold_until > now() AND attempt_id IS NULL AND enlargement_id IS NULL) OR (attempt_id IS NOT NULL AND ${drawing("attempt_id")}) OR ${enlarging("vendor_file_cleanups.enlargement_id")}) AS in_use
        FROM vendor_file_cleanups
    )
    SELECT
      count(*) FILTER (WHERE cleaned_at IS NULL AND last_error IS NULL AND in_use)::int AS in_use,
      count(*) FILTER (WHERE cleaned_at IS NULL AND last_error IS NULL AND NOT in_use)::int AS waiting,
      count(*) FILTER (WHERE cleaned_at IS NULL AND last_error IS NOT NULL)::int AS failing,
      count(*) FILTER (WHERE cleaned_at IS NOT NULL)::int AS cleaned
    FROM f`), executor.execute(sql`
    SELECT
      count(*) FILTER (WHERE vendor_cleanup = 'pending' OR (vendor_cleanup = 'untraceable' AND vendor_request_id IS NOT NULL))::int AS pending,
      count(*) FILTER (WHERE vendor_cleanup = 'pending' AND vendor_cleanup_error IS NOT NULL)::int AS failing,
      count(*) FILTER (WHERE vendor_cleanup = 'cleaned')::int AS cleaned,
      count(*) FILTER (WHERE vendor_cleanup = 'untraceable' AND vendor_request_id IS NULL)::int AS untraceable
    FROM image_generation_requests WHERE vendor_cleanup IS NOT NULL`)]);
  const [f] = files.rows as Array<{ in_use: number; waiting: number; failing: number; cleaned: number }>;
  const [q] = requests.rows as Array<{ pending: number; failing: number; cleaned: number; untraceable: number }>;
  return {
    filesInUse: f?.in_use ?? 0, filesWaiting: f?.waiting ?? 0, filesFailing: f?.failing ?? 0, filesCleaned: f?.cleaned ?? 0,
    requestsPending: q?.pending ?? 0, requestsFailing: q?.failing ?? 0, requestsCleaned: q?.cleaned ?? 0, requestsUntraceable: q?.untraceable ?? 0,
  };
}
