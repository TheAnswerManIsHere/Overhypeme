/**
 * @purpose Makes the handling copy that satisfies a copy claim (launch Phase 9, increment 2): the reported picture's stored files copied under the restricted prefix, or a fact's or comment's text, with who owned it; a failed copy leaves the claim in force and the report "preservation pending", retried by the reports job.
 * @subsystem community
 *
 * Handling copies are readable only by admin handling. They live under
 * `restricted/handling/`, which `ObjectStorageService.deleteObject` refuses
 * without `force`, and expire on the Q13 schedule once their matter closes
 * (`expireHandlingCopies`), never while another open matter names the item.
 * A hold (involves a minor) makes no copy: the claim keeps the original.
 */
import { randomUUID } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { contentReportsTable, handlingCopiesTable, overhypesTable, preservationClaimsTable, type ContentReport, type PreservationClaim } from "@workspace/db/schema";
import { ObjectNotFoundError, ObjectStorageService } from "../objectStorage";
import { childSafetyHoldsTargetSql } from "./preservation";
import { renderStoredOverhype } from "../overhypeBake";
import { logger } from "../logger";

export type CopyOutcome = "made" | "already" | "pending" | "not_needed";

function handlingSubPath(ext: string): string {
  const now = new Date();
  return `restricted/handling/${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, "0")}/${randomUUID()}.${ext}`;
}

const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif" };

/** What reading a stored file needs of the storage service. */
export type ReadableStorage = Pick<ObjectStorageService, "getObjectEntityFile" | "downloadObject">;

/** A stored file's bytes and type, or null when it cannot be read. */
export async function readStored(storage: ObjectStorageService, path: string): Promise<{ bytes: Buffer; contentType: string } | null> {
  const r = await readStoredOrMissing(storage, path);
  return r === "missing" ? null : r;
}

/**
 * A stored file's bytes and type; `"missing"` when storage says it does not
 * exist (destroyed), or null for any other failure (which may pass).
 */
export async function readStoredOrMissing(storage: ReadableStorage, path: string): Promise<{ bytes: Buffer; contentType: string } | "missing" | null> {
  try {
    const file = await storage.getObjectEntityFile(path);
    const res = await storage.downloadObject(file, 0);
    if (res.status === 404) return "missing";
    if (!res.ok) return null;
    return { bytes: Buffer.from(await res.arrayBuffer()), contentType: (res.headers.get("content-type") ?? "image/png").split(";")[0]!.trim() };
  } catch (err) {
    return err instanceof ObjectNotFoundError ? "missing" : null;
  }
}

const DAY = 86_400_000;
/** Q13: handling copies go 30 days after an intimate-image or picture-of-me matter closes, 12 months after a copyright one. */
export function copyExpiryFor(category: ContentReport["category"], closedAt: Date): Date | null {
  if (category === "about_me") return new Date(closedAt.getTime() + 30 * DAY);
  if (category === "copyright") return new Date(closedAt.getTime() + 365 * DAY);
  return null;
}

/**
 * Make the handling copy for one claim, idempotently. Returns `made` when it
 * satisfied the claim now, `already` when it was satisfied, `not_needed` for
 * a hold or a released claim, and `pending` when a file that exists could not
 * be copied now, even after others were (the error is recorded on the claim,
 * and nothing partial is published).
 */
export async function makeHandlingCopy(claimId: number, storage = new ObjectStorageService()): Promise<CopyOutcome> {
  const [claim] = await db.select().from(preservationClaimsTable).where(eq(preservationClaimsTable.id, claimId)).limit(1);
  if (!claim) return "not_needed";
  if (claim.kind === "hold" || claim.releasedAt || claim.unavailableAt) return "not_needed";
  if (claim.satisfiedAt) return "already";

  const copies: Array<{ objectPath?: string; contentType?: string; textContent?: string; sourcePath?: string }> = [];
  let missing = 0;
  // A file that exists but could not be read or copied now (Issue #1874): the
  // copy is incomplete, so the claim stays pending and the job retries it. A
  // file verifiably gone ("missing") is not a failure: no retry brings it back.
  let failed = false;
  try {
    if (claim.material.text != null) {
      copies.push({ textContent: claim.material.text });
    } else {
      for (const path of claim.material.objectPaths ?? []) {
        const stored = await readStoredOrMissing(storage, path);
        if (stored === "missing") { missing++; continue; }
        if (!stored) { failed = true; break; }
        const objectPath = await storage.uploadRestrictedObjectBuffer({
          subPath: handlingSubPath(EXT[stored.contentType] ?? "bin"), buffer: stored.bytes, contentType: stored.contentType,
        });
        copies.push({ objectPath, contentType: stored.contentType, sourcePath: path });
      }
      // A recipe Overhype never baked has no file: render it from its recipe.
      if (!failed && copies.length === 0 && claim.targetKind === "overhype") {
        const [overhype] = await db.select().from(overhypesTable).where(eq(overhypesTable.id, Number(claim.targetKey))).limit(1);
        if (overhype?.imageSource) {
          const bytes = await renderStoredOverhype(overhype);
          const objectPath = await storage.uploadRestrictedObjectBuffer({ subPath: handlingSubPath("jpg"), buffer: bytes, contentType: "image/jpeg" });
          copies.push({ objectPath, contentType: "image/jpeg" });
        }
      }
    }
  } catch (err) {
    failed = true;
    logger.warn({ err, claimId }, "[reports] handling copy failed; the claim stays in force");
  }

  // Files this call uploaded, deleted again if they are not published: a copy
  // nothing records is never expired (Codex, PR #1517 round 2).
  const discard = async () => {
    for (const c of copies) {
      if (c.objectPath) await storage.deleteObject(c.objectPath, { force: true }).catch((err) => logger.warn({ err, claimId }, "[reports] an unpublished handling copy could not be deleted"));
    }
  };

  if (failed && copies.length > 0) {
    // Some files were copied before one failed: never published as the whole
    // copy. The claim keeps the originals until the retry copies every file.
    await discard();
    await db.update(preservationClaimsTable).set({ lastError: "some of its files could not be copied yet" }).where(eq(preservationClaimsTable.id, claimId));
    return "pending";
  }

  if (copies.length === 0) {
    const paths = claim.material.objectPaths ?? [];
    // Every file the claim names is verifiably gone (destroyed before the
    // claim could protect it): recorded as unavailable, not retried forever.
    // An Overhype with a recipe is not gone while its row is there.
    const gone = paths.length > 0 && missing === paths.length && !(claim.targetKind === "overhype" && (await overhypeHasRecipe(claim.targetKey)));
    await db.update(preservationClaimsTable)
      .set(gone ? { unavailableAt: new Date(), lastError: "its files were already gone" } : { lastError: "nothing could be copied yet" })
      .where(eq(preservationClaimsTable.id, claimId));
    return gone ? "not_needed" : "pending";
  }
  let outcome: CopyOutcome;
  try {
    outcome = await publishCopies(claim, copies);
  } catch (err) {
    await discard();
    throw err;
  }
  if (outcome !== "made") await discard();
  return outcome;
}

async function publishCopies(claim: PreservationClaim, copies: Array<{ objectPath?: string; contentType?: string; textContent?: string; sourcePath?: string }>): Promise<CopyOutcome> {
  const claimId = claim.id;
  return db.transaction(async (tx) => {
    // The report first, under the lock a decision takes, so a copy published
    // during or after closure gets the closure's deadline (Q13).
    const [report] = claim.reportId === null ? [] : await tx.select().from(contentReportsTable).where(eq(contentReportsTable.id, claim.reportId)).for("update");
    const [still] = await tx.select({ satisfiedAt: preservationClaimsTable.satisfiedAt, releasedAt: preservationClaimsTable.releasedAt })
      .from(preservationClaimsTable).where(eq(preservationClaimsTable.id, claimId)).for("update");
    if (!still || still.satisfiedAt) return "already" as const;
    // Released while the files were being copied (a dismissal): nothing to keep.
    if (still.releasedAt) return "not_needed" as const;
    const expiresAt = report?.closedAt ? copyExpiryFor(report.category, report.closedAt) : null;
    await tx.insert(handlingCopiesTable).values(copies.map((c) => ({
      claimId, reportId: claim.reportId, targetKind: claim.targetKind, targetKey: claim.targetKey,
      objectPath: c.objectPath ?? null, sourcePath: c.sourcePath ?? null, contentType: c.contentType ?? null, textContent: c.textContent ?? null,
      ownerSnapshot: { ownerId: claim.material.ownerId ?? null },
      expiresAt,
    })));
    await tx.update(preservationClaimsTable).set({ satisfiedAt: new Date(), lastError: null }).where(eq(preservationClaimsTable.id, claimId));
    return "made" as const;
  });
}

async function overhypeHasRecipe(key: string): Promise<boolean> {
  const [m] = await db.select({ s: overhypesTable.imageSource }).from(overhypesTable).where(eq(overhypesTable.id, Number(key))).limit(1);
  return !!m?.s;
}

/** Every copy claim still waiting for its copy: the reports job retries them. */
export async function pendingCopyClaims(): Promise<PreservationClaim[]> {
  return db.select().from(preservationClaimsTable).where(and(
    eq(preservationClaimsTable.kind, "copy"),
    isNull(preservationClaimsTable.satisfiedAt),
    isNull(preservationClaimsTable.releasedAt),
    isNull(preservationClaimsTable.unavailableAt),
  ));
}

/**
 * Destroy handling copies past their expiry (Q13: 30 days after an
 * intimate-image or picture-of-me matter closes, 12 months after a copyright
 * removal), never one child safety governs and never while another open
 * matter names the same item. Returns how many were destroyed.
 */
export async function expireHandlingCopies(now = new Date(), storage = new ObjectStorageService()): Promise<number> {
  const due = await db.execute<{ id: string; object_path: string | null }>(sql`
    SELECT h.id, h.object_path FROM handling_copies h
    WHERE h.destroyed_at IS NULL AND h.expires_at IS NOT NULL AND h.expires_at <= ${now}
      AND h.child_safety_quarantine_id IS NULL
      AND NOT ${childSafetyHoldsTargetSql(sql`h.target_kind`, sql`h.target_key`)}
      AND NOT EXISTS (
        SELECT 1 FROM content_reports r
        WHERE r.target_kind = h.target_kind AND r.target_key = h.target_key AND r.status <> 'closed'
      )
    LIMIT 200
  `);
  let n = 0;
  for (const r of due.rows) {
    try {
      if (r.object_path) await storage.deleteObject(r.object_path, { force: true });
      await db.update(handlingCopiesTable).set({ destroyedAt: new Date(), textContent: null })
        .where(and(eq(handlingCopiesTable.id, Number(r.id)), isNull(handlingCopiesTable.destroyedAt)));
      n++;
    } catch (err) {
      logger.warn({ err, handlingCopyId: r.id }, "[reports] a handling copy could not be destroyed; retried next run");
    }
  }
  return n;
}
