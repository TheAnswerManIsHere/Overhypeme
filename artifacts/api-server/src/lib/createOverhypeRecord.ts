/**
 * createOverhypeRecord — shared Overhype-row creation logic.
 *
 * Extracted from POST /api/overhypes so non-HTTP callers create the same row
 * shape. Behaviour mirrors the route's path 1:1 for every image variant
 * (upload / identity). (A `"video"` variant written by the video pipeline went
 * with video, a `"template"` variant with the gradient templates and a
 * `"stock"` variant with stock photos, launch Phase 4.)
 *
 * The route handler in routes/overhypes.ts becomes a thin wrapper around this
 * function — same checks, same idempotency, same status codes. The function
 * never sends a response; instead it throws a typed error or returns the
 * persisted row. Callers translate errors into HTTP status codes.
 */

import { factPublicForWrite } from "./factWriteGuard";
import { admitFriendPhoto, FriendPhotoUnavailableError } from "./memberPictures/friendPhoto";
import { isRefusedPhoto, PHOTO_REFUSED } from "./memberPictures/someoneElse";
import { isSomeoneAiImage } from "./memberPictures/searchExclusion";
import { PROFILE_PHOTO_HIDDEN, SOURCE_HIDDEN, factPublic, isRestricted } from "./reports/restrictions";
import { admitOverhype, alertAdmitted, enterCopyBoundary, type AdmittedCopy } from "./reports/copyMatching";
import { unconfirmedRefusalFor } from "./photoConfirmation";
import { createHash } from "crypto";
import { generatePermalinkSlug } from "./permalinkSlug";
import { db } from "@workspace/db";
import {
  overhypesTable,
  factsTable,
  usersTable,
} from "@workspace/db/schema";
import { and, eq, gt, count } from "drizzle-orm";
import { type ImageSource } from "./validators/overhypeBuilder";
import { renderPersonalized } from "./renderCanonical";
import { ownedAiPicturePath, userOwnsUpload } from "./uploadOwnership";
import { can, type Principal } from "./featureAccess";
import { getUploadImageMetadata } from "./userImageUpload";
import { renderTracedOverhype, storeOverhypeFile } from "./overhypeBake";
import { OverhypeRenderError } from "./provenance/overhype";
import { actorForUser } from "./provenance/records";
import { logger } from "./logger";
import { creditHeatBestEffort } from "./heat";
import { markUsedInOverhype } from "./memberPictures/usedInOverhype";
import { recordOverhypeMadeFromFact } from "./activity";
import { liveContent } from "./contentVisibility";
import { effectiveTierExpr } from "./membershipState";
import { CODE_SETTINGS } from "./codeSettings";
import { scheduleOverhypeRedraws } from "./enlargements/overhypes";
import { requestCopies } from "./pictureCopies/work";


const IDEM_WINDOW_MS = 60_000;
interface IdemEntry {
  overhypeId: number;
  permalinkSlug: string;
  expiresAt: number;
}
const idempotencyMap = new Map<string, IdemEntry>();

function pruneIdempotencyMap(now: number): void {
  for (const [key, entry] of idempotencyMap.entries()) {
    if (entry.expiresAt <= now) idempotencyMap.delete(key);
  }
}

function canonicalize(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map(canonicalize).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  const parts = keys.map((k) => `${JSON.stringify(k)}:${canonicalize(obj[k])}`);
  return `{${parts.join(",")}}`;
}

function computeIdemKey(userId: string, parsed: Record<string, unknown>): string {
  return createHash("sha256").update(`${userId}|${canonicalize(parsed)}`).digest("hex");
}

const generateSlug = generatePermalinkSlug;

export interface CreateOverhypeRecordInput {
  userId: string;
  factId: number;
  imageSource: ImageSource;
  textOptions?: Record<string, unknown> | null;
  framingTransform?: { offsetX: number; offsetY: number } | null;
  aspectRatio?: "landscape" | "square" | "portrait";
  isPublic?: boolean;
  /** "Include Overhype.me watermark" (Q41); false needs `remove_watermark`. */
  watermark?: boolean;
  name?: string;
  pronouns?: string;
  /**
   * The authorization decisions for the features this path gates, resolved by
   * the CALLER at submission time.
   *
   * Required, not optional, and deliberately so: this function used to re-read
   * the stored admin flag from the user row and resolve its own gates, which
   * cannot see session-scoped "view as user" state. An admin previewing as a
   * registered user would have bypassed every gate here through the background
   * path. Making the field required puts the compiler in charge of enumerating
   * the callers — there are only two, and both now resolve against a real
   * principal.
   */
  decisions: OverhypeAuthorizationDecisions;
}

/** The boolean features the Overhype-creation path gates. */
export const OVERHYPE_GATED_FEATURES = [
  "overhype_private_visibility",
  "overhype_rate_limit_high",
  "remove_watermark",
] as const;

export type OverhypeAuthorizationDecisions = {
  [K in (typeof OVERHYPE_GATED_FEATURES)[number]]: boolean;
};

/**
 * Resolves the Overhype path's decisions for a principal. Call this at SUBMISSION
 * time; for queued work persist the result and hand it back rather than
 * calling this again at execution time, which would resolve against whatever
 * the grid says *then*.
 */
export async function resolveOverhypeDecisions(principal: Principal): Promise<OverhypeAuthorizationDecisions> {
  const [privateVisibility, rateLimitHigh, removeWatermark] = await Promise.all([
    can(principal, "overhype_private_visibility"),
    can(principal, "overhype_rate_limit_high"),
    can(principal, "remove_watermark"),
  ]);
  return {
    overhype_private_visibility: privateVisibility,
    overhype_rate_limit_high: rateLimitHigh,
    remove_watermark: removeWatermark,
  };
}

export interface CreateOverhypeRecordResult {
  overhypeId: number;
  permalinkSlug: string;
  permalinkUrl: string;
  imageUrl: string;
  idempotent?: boolean;
  /** Auxiliary fields used by some callers (route handler). */
  factId?: number;
  templateId?: string;
  createdAt?: string;
}

export class CreateOverhypeError extends Error {
  public readonly status: number;
  public readonly body: Record<string, unknown>;
  constructor(status: number, body: Record<string, unknown>) {
    super(typeof body["error"] === "string" ? body["error"] : "create_overhype_failed");
    this.name = "CreateOverhypeError";
    this.status = status;
    this.body = body;
  }
}

/**
 * Persist an Overhype row from the various sources the builder supports.
 * Throws CreateOverhypeError on validation / policy failures so the route can
 * translate the error into an HTTP status. Never sends a response.
 */
export async function createOverhypeRecord(
  input: CreateOverhypeRecordInput,
): Promise<CreateOverhypeRecordResult> {
  const { userId, factId, textOptions, framingTransform } = input;
  let imageSource = input.imageSource;
  const aspectRatio = input.aspectRatio ?? "landscape";

  // ── Authorization: decided by the caller, at submission time ────────
  // This function no longer resolves its own gates. It used to read the user
  // row and derive `tier`/`role` from the stored admin flag, which meant two
  // different vocabularies answered the same question — the PR #402 shape —
  // and meant the background path could not see "view as user" at all.
  //
  // The entitlement half of the union now lives in `featureAccess.ts`, and the
  // decisions arrive already made. What survives here is only the *application*
  // of those decisions.
  const { decisions } = input;
  const canPrivate = decisions.overhype_private_visibility;
  const highRateLimit = decisions.overhype_rate_limit_high;

  // ── Gate: private visibility ─────────────────────────────────────────
  // Fail CLOSED on an explicit private request we cannot honour. Coercing it
  // to public instead is how an entitlement mismatch became a data exposure:
  // the caller asked for owner-only, got a 201, and the Overhype was world-
  // readable at its permalink. Publishing what someone asked to keep private
  // must never be a silent outcome. Omitting the field is not a request for
  // privacy and still defaults to public, so pipeline callers are unaffected.
  if (input.isPublic === false && !canPrivate) {
    throw new CreateOverhypeError(403, { error: "Private Overhypes are a Legendary feature.", code: "private_not_allowed" });
  }
  const isPublic = input.isPublic ?? true;
  // The watermark is on unless a member allowed to remove it unticked it (Q41):
  // an unticked request from anyone else is refused, never quietly marked.
  if (input.watermark === false && !decisions.remove_watermark) {
    throw new CreateOverhypeError(403, { error: "watermark_required", message: "Removing the Overhype.me watermark is a Legendary feature." });
  }

  // A named upload must be the saver's own (#804): the Overhype's image is made
  // from these bytes and may be public. An identity source is the account's
  // own profile photo, so it is checked by construction, not here.
  // A photo of a friend they uploaded for an AI Image may back an Overhype too
  // (David, 2026-12-25; plan PLAN_ONE_BUILDER.md, PI-28), while it is still
  // open: admitting it holds its cleanup while this save reads it, and the
  // bake below outlives it. Every other use still refuses it (`userOwnsUpload`).
  let friendsPhoto = false;
  if (imageSource.type === "upload" && !(await userOwnsUpload(imageSource.uploadKey, userId))) {
    try {
      await admitFriendPhoto(imageSource.uploadKey, userId);
    } catch (err) {
      if (!(err instanceof FriendPhotoUnavailableError)) throw err;
      if (err.reason === "not_friend_photo") throw new CreateOverhypeError(403, { error: "upload_not_owned" });
      throw new CreateOverhypeError(410, { error: "friend_photo_closed", code: "friend_photo_closed", message: "That photo of them has been deleted, as every new photo of a friend is. Upload it again to make this Overhype." });
    }
    // Taken down when the person in it reported it: refused here as for an AI Image of them.
    if (await isRefusedPhoto(imageSource.uploadKey)) throw new CreateOverhypeError(422, { ...PHOTO_REFUSED });
    friendsPhoto = true;
  }
  // An AI picture must be one of the saver's own live pictures of this fact,
  // checked here on its own terms: it never passes as an upload, and an
  // example or another member's picture never satisfies it.
  if (imageSource.type === "ai_picture" && !(await ownedAiPicturePath(imageSource.aiImageId, userId, factId))) {
    throw new CreateOverhypeError(403, { error: "ai_picture_not_owned" });
  }

  // Identity → resolve into upload via the user's profile photo.
  if (imageSource.type === "identity") {
    const [u] = await db
      .select({ profileImageUrl: usersTable.profileImageUrl })
      .from(usersTable)
      .where(eq(usersTable.id, userId))
      .limit(1);
    const profileUrl = u?.profileImageUrl;
    const PROFILE_PREFIX = "/api/storage";
    if (!profileUrl || typeof profileUrl !== "string" || !profileUrl.startsWith(`${PROFILE_PREFIX}/objects/`)) {
      throw new CreateOverhypeError(400, { error: "Add a profile photo to create an identity Overhype.", code: "profile_photo_required" });
    }
    const uploadKey = profileUrl.slice(PROFILE_PREFIX.length);
    // A restricted photo is not reusable, as the profile photo too (Q8: 1;
    // Codex, PR #1517 round 2).
    if (await isRestricted("photo", uploadKey)) throw new CreateOverhypeError(403, PROFILE_PHOTO_HIDDEN);
    imageSource = { type: "upload", uploadKey };
  }

  // A saved Overhype is a new use of the photo it is made from, so the photo must
  // carry the member's confirmation (launch Phase 14, increment 5), whether
  // it was named directly or as the profile photo. Checked on the resolved
  // upload, after ownership.
  const refusal = imageSource.type === "upload" ? await unconfirmedRefusalFor(userId, imageSource.uploadKey) : null;
  if (refusal) throw new CreateOverhypeError(refusal.status, refusal.body);

  // ── Daily save cap ──────────────────────────────────────────────────
  const dailyCap = highRateLimit
    ? CODE_SETTINGS.overhypeDailySaveCapLegendary
    : CODE_SETTINGS.overhypeDailySaveCapFree;
  const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const [{ count: recentCount }] = await db
    .select({ count: count() })
    .from(overhypesTable)
    .where(
      and(
        eq(overhypesTable.createdById, userId),
        gt(overhypesTable.createdAt, oneDayAgo),
        liveContent(overhypesTable),
      ),
    );
  if (Number(recentCount) >= dailyCap) {
    throw new CreateOverhypeError(429, {
      error: "daily_cap_reached",
      // The limit as a code and data; the client words it and, for a free member, offers Legendary (Phase 17, increment 5).
      code: "daily_cap_reached",
      limit: dailyCap,
      retryAfterSeconds: 60 * 60,
      message: `Daily save cap of ${dailyCap} Overhypes reached. Try again in 24 hours.`,
    });
  }

  // ── Personalisation snapshot ────────────────────────────────────────
  // Resolved before the idempotency lookup: the baked caption depends on it,
  // so two saves that differ only in who the caption names are two Overhypes.
  const [profile] = await db
    .select({ displayName: usersTable.displayName, pronouns: usersTable.pronouns })
    .from(usersTable)
    .where(eq(usersTable.id, userId))
    .limit(1);
  const effectiveName = input.name ?? profile?.displayName ?? null;
  const effectivePronouns = input.pronouns ?? profile?.pronouns ?? null;

  // ── Idempotency window ──────────────────────────────────────────────
  const now = Date.now();
  pruneIdempotencyMap(now);
  const idemKey = computeIdemKey(userId, {
    factId,
    imageSource,
    textOptions: textOptions ?? null,
    framingTransform: framingTransform ?? null,
    aspectRatio,
    isPublic,
    name: effectiveName,
    pronouns: effectivePronouns,
    // The watermark choice changes the file, so it changes which Overhype this is
    // (PR #1377, round 1); omitted and true are the same Overhype.
    watermark: input.watermark !== false,
  });
  const idemHit = idempotencyMap.get(idemKey);
  if (idemHit && idemHit.expiresAt > now) {
    return {
      overhypeId: idemHit.overhypeId,
      permalinkSlug: idemHit.permalinkSlug,
      permalinkUrl: `/o/${idemHit.permalinkSlug}`,
      imageUrl: `/api/overhypes/${idemHit.permalinkSlug}/image`,
      idempotent: true,
    };
  }

  // ── Look up fact ────────────────────────────────────────────────────
  const [fact] = await db
    .select({ id: factsTable.id, text: factsTable.text, canonicalText: factsTable.canonicalText })
    .from(factsTable)
    .where(and(eq(factsTable.id, factId), factPublic()))
    .limit(1);
  if (!fact) {
    throw new CreateOverhypeError(404, { error: "Fact not found" });
  }

  const rawTemplate = fact.text ?? fact.canonicalText ?? "";
  const renderedFactText = effectiveName && rawTemplate
    ? renderPersonalized(rawTemplate, effectiveName, effectivePronouns)
    : (fact.canonicalText ?? fact.text ?? null);

  // ── Slug allocation ─────────────────────────────────────────────────
  let slug = generateSlug();
  for (let i = 0; i < 3; i++) {
    const [existing] = await db
      .select({ id: overhypesTable.id })
      .from(overhypesTable)
      .where(eq(overhypesTable.permalinkSlug, slug))
      .limit(1);
    if (!existing) break;
    slug = generateSlug();
    if (i === 2) {
      logger.error({ userId }, "[createOverhypeRecord] Slug allocation failed after 3 attempts");
      throw new CreateOverhypeError(500, { error: "slug_alloc_failed" });
    }
  }

  // ── Determine templateId for DB ─────────────────────────────────────
  const templateIdForDb = "photo_upload";

  // ── Upload metadata (only for type=upload) ──────────────────────────
  const uploadMeta = imageSource.type === "upload"
    ? await getUploadImageMetadata(imageSource.uploadKey)
    : null;

  // ── Bake (plan S16) ─────────────────────────────────────────────────
  // The Overhype is rendered once, here, from the stored photo and stored as its
  // own file before its row exists, so from its first view it no longer
  // depends on the photo. The caption uses the identity this save used, the
  // same one `renderedFactText` records.
  let baked: Buffer;
  try {
    // Watermarked with its provenance record id, stamped and recorded before it is stored (image tracing, #912).
    baked = await renderTracedOverhype(
      {
        fact,
        creator: effectiveName ? { displayName: effectiveName, pronouns: effectivePronouns } : undefined,
        textOptions: textOptions ?? null,
        imageSource,
        aspectRatio,
        framingTransform: framingTransform ?? null,
        watermark: input.watermark !== false,
      },
      { kind: "overhype_bake", actor: actorForUser(userId, "member"), slug, factId, overhypeCreatorId: userId },
    );
  } catch (err) {
    if (err instanceof OverhypeRenderError) {
      logger.warn({ err: err.cause, userId }, "[createOverhypeRecord] could not render the Overhype from its photo");
      throw new CreateOverhypeError(422, { error: "render_failed", message: "This picture couldn't be made into an Overhype. Try another photo or AI Image." });
    }
    logger.error({ err, slug }, "[createOverhypeRecord] could not record the baked Overhype");
    throw new CreateOverhypeError(503, { error: "storage_unavailable", message: "The Overhype could not be saved. Try again." });
  }
  let filePath: string;
  try {
    filePath = await storeOverhypeFile(slug, baked);
  } catch (err) {
    logger.error({ err, slug }, "[createOverhypeRecord] could not store the baked Overhype");
    throw new CreateOverhypeError(503, { error: "storage_unavailable", message: "The Overhype could not be saved. Try again." });
  }

  // ── Persist ─────────────────────────────────────────────────────────
  const insertValues: typeof overhypesTable.$inferInsert = {
    factId,
    templateId: templateIdForDb,
    imageUrl: `/api/overhypes/${slug}/image`,
    permalinkSlug: slug,
    textOptions: (textOptions ?? null) as never,
    imageSource: imageSource as never,
    // Shows someone else, by a Someone Else AI Image or a friend's own photo: kept out of search engines for the Overhype's
    // whole life (plan PLAN_FRIEND_PHOTO_PROTECTIONS.md, intent 7).
    searchExcluded: imageSource?.type === "ai_picture" ? await isSomeoneAiImage(imageSource.aiImageId) : friendsPhoto,
    framingTransform: (framingTransform ?? null) as never,
    isPublic,
    isLowRes: uploadMeta?.isLowRes ?? false,
    originalWidth: uploadMeta?.width ?? null,
    originalHeight: uploadMeta?.height ?? null,
    uploadFileSizeBytes: uploadMeta?.fileSizeBytes ?? null,
    createdById: userId,
    aspectRatio,
    renderedFactText: renderedFactText ?? null,
    // The choice the bake above drew with, kept so "Max it" redraws the Overhype with the same marks (D6).
    watermark: input.watermark !== false,
    artifactType: "image",
    bakedAt: new Date(),
    filePath,
  };

  // Making an Overhype heats its fact, once per person per fact across Overhypes and
  // AI Images (Q10; lib/heat.ts), committed with the Overhype, in its own
  // savepoint, so a failed credit costs the credit, never the Overhype.
  // The insert is a copy-matching participant (#1635; plan
  // PLAN_PHASE9_COPY_ON_ARRIVAL.md, *Overhypes from a reported picture or a
  // copy*): inside the boundary, a source hidden since the checks above is
  // refused, and a source that is an intimate-image report's picture or one
  // of its copies makes this Overhype a copy too (restricted at once under an
  // upheld report that still matches).
  const overhypeSource = imageSource.type === "upload" ? { kind: "photo" as const, key: imageSource.uploadKey }
    : imageSource.type === "ai_picture" ? { kind: "ai_image" as const, key: String(imageSource.aiImageId) }
    : null;
  let admitted: AdmittedCopy[] = [];
  const overhype = await db.transaction(async (tx) => {
    if (overhypeSource) {
      await enterCopyBoundary(tx, "admission");
      if (await isRestricted(overhypeSource.kind, overhypeSource.key, tx)) throw new CreateOverhypeError(403, SOURCE_HIDDEN);
    }
    await creditHeatBestEffort(tx, { userId, factId, kind: "made", itemKind: "fact", itemId: factId },
      (err) => logger.warn({ err, userId, factId }, "[createOverhypeRecord] could not credit the fact's heat"));
    // The fact is read again under a lock on its row, so it cannot come off the site between the check
    // above and this insert (Phase 17 plan 1, Amendment 1, B): an Overhype is never made on a fact that is off.
    // After the heat credit, which takes the heat lock before the fact's row: the same lock order.
    if (!(await factPublicForWrite(tx, factId))) throw new CreateOverhypeError(404, { error: "Fact not found" });
    const [row] = await tx.insert(overhypesTable).values(insertValues).returning();
    // Its AI Image leaves its maker's public page and search, for good (plan PLAN_ONE_BUILDER.md, PI-10).
    if (imageSource.type === "ai_picture") await markUsedInOverhype(tx, imageSource.aiImageId, userId);
    if (overhypeSource) admitted = await admitOverhype(tx, row!.id, overhypeSource);
    // An Overhype of a source already maxed gets its larger file too (PLAN_PHASE17_MEME_MAXIT.md D5).
    await scheduleOverhypeRedraws(tx, { overhypeId: row!.id });
    // An Overhype that went live publicly, not restricted on arrival, tells its fact's submitter, with it.
    await recordOverhypeMadeFromFact(tx, row!.id);
    return row!;
  });
  alertAdmitted(admitted, "overhype");
  // Its screen-size copies, after the row commits and outside it, so a resize failure never fails a save
  // (plan PLAN_SCREEN_SIZE_COPIES.md, *Making copies*; Issue #2017). Never throws.
  await requestCopies(overhype.filePath!);

  idempotencyMap.set(idemKey, {
    overhypeId: overhype.id,
    permalinkSlug: overhype.permalinkSlug,
    expiresAt: Date.now() + IDEM_WINDOW_MS,
  });

  return {
    overhypeId: overhype.id,
    permalinkSlug: overhype.permalinkSlug,
    permalinkUrl: `/o/${overhype.permalinkSlug}`,
    imageUrl: overhype.imageUrl,
    factId: overhype.factId,
    templateId: overhype.templateId,
    createdAt: overhype.createdAt.toISOString(),
  };
}
