import { publishedLargerOverhypeIdSql, publishedLargerOverhypeSql } from "../lib/enlargements/overhypes";
import { overhypeMaxItView, startMaxItFromOverhype } from "../lib/enlargements/overhypeMaxIt";
import { answerMaxItError } from "../lib/enlargements/view";
import { overhypeMadeWithAi } from "../lib/madeWithAi";
import { can, requireFeature } from "../lib/featureAccess";
import { settleItemStatus, statusAnswer, withItemStatus } from "../lib/itemStatus";
import { isPermalinkSlugShape } from "../lib/permalinkSlug";
import { freeTasteOf } from "../lib/memberPictures/freeTaste";
import { overhypeEmbedsSomeone, setNoIndex } from "../lib/memberPictures/searchExclusion";
import { rowRestricted, factPublic } from "../lib/reports/restrictions";
import { Router, type IRouter, type Request, type Response } from "express";
import { type AuthenticatedRequest } from "../middlewares/authMiddleware";
import { createHash } from "crypto";
import { sendStorageBody } from "../lib/sendStorageBody";
import { db } from "@workspace/db";
import { overhypesTable, factsTable, usersTable, lookStylesTable } from "@workspace/db/schema";
import { getViewerReactions, reactionFields, ownsItem } from "../lib/reactions";
import { eq, ne, desc, and, inArray, gt, count, sql, getTableColumns } from "drizzle-orm";
import {
  SaveOverhypeBody,
} from "../lib/validators/overhypeBuilder";
import { createOverhypeRecord, CreateOverhypeError } from "../lib/createOverhypeRecord";
import { recordOverhypeMadeFromFact } from "../lib/activity";
import { z } from "zod";
import { ObjectStorageService } from "../lib/objectStorage";
import { ownedAiImageServedPath } from "../lib/objectAccess";
import { ownedAiPicturePath } from "../lib/uploadOwnership";
import { renderPersonalized } from "../lib/renderCanonical";
import { legacyOverhypePaths } from "../lib/storageKeys";
import { parseSizeParam } from "../lib/pictureCopies/sizes";
import { sendSized } from "../lib/pictureCopies/serve";
import { overhypeDisplayUrl, storedOverhypePath } from "../lib/pictureCopies/overhypeFile";
import { renderStoredOverhype } from "../lib/overhypeBake";
import { classifyAndDecide } from "../lib/moderation/nsfwClassifier";
import { quarantineImage } from "../lib/moderation/quarantine";
import { ModerationRejectedError, GENERIC_REJECT_MESSAGE } from "../lib/moderation/types";
import { principalFromRequest } from "../lib/featureAccess";
import { resolveOverhypeDecisions } from "../lib/createOverhypeRecord";
import { isAtLeastLegendary, deriveUserRole } from "../lib/userRole";
import { requireAdmin } from "./admin";
import { getUploadImageMetadata } from "./storage";
import { CACHE, setPublicCache, setPublicCors, checkConditional, setNoStore } from "../lib/cacheHeaders";
import { itemAccess, itemByteAccess, overhypeItem, publiclyListable } from "../lib/overhypeVisibility";
import { RESTORED, deletionStamp, legendaryMarkOf, liveContent, publicHandleOf, restorable } from "../lib/contentVisibility";
import { CODE_SETTINGS } from "../lib/codeSettings";

const router: IRouter = Router();
const objectStorageService = new ObjectStorageService();

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Extracts a human-readable error message from a generation failure.
 * fal.ai errors include a `body.detail` string that's more informative than the top-level message.
 */
function extractGenerationError(err: unknown): string {
  if (err && typeof err === "object") {
    const e = err as Record<string, unknown>;
    // fal.ai ApiError: { message, body: { detail } }
    const detail = e["body"] && typeof e["body"] === "object"
      ? (e["body"] as Record<string, unknown>)["detail"]
      : undefined;
    if (typeof detail === "string" && detail.trim()) return detail.trim();
    if (typeof e["message"] === "string" && e["message"].trim()) return e["message"].trim();
  }
  return "Image generation failed. Please try again.";
}

function isNoFaceError(err: unknown): boolean {
  const msg = extractGenerationError(err).toLowerCase();
  return msg.includes("no face detected") || msg.includes("facexlib") || msg.includes("face detect");
}

// ─── Rate limiting & idempotency ──────────────────────────────────────────────
// The Phase-4 daily save cap is enforced by counting recent live Overhypes for the
// authenticated user (timestamps-over-aggregates principle — no denormalised
// counter to drift). Caps come from admin_config so they can be tuned without
// a deploy.

/**
 * Idempotency map for /api/overhypes POSTs. Protects against double-clicks and
 * client-side network retries: a second POST from the same user with the
 * same canonicalised input within `IDEM_WINDOW_MS` returns the Overhype created
 * by the first POST instead of inserting a duplicate row. The map is in-
 * process only — survives a single server instance, which is sufficient
 * because the user-perceived race is between two requests on the same TCP
 * socket pair.
 */
const IDEM_WINDOW_MS = 60_000;
const idempotencyMap = new Map<string, { overhypeId: number; permalinkSlug: string; expiresAt: number }>();

function pruneIdempotencyMap(now: number): void {
  for (const [key, entry] of idempotencyMap.entries()) {
    if (entry.expiresAt <= now) idempotencyMap.delete(key);
  }
}

/**
 * Recursively serialise a value with object keys sorted alphabetically at
 * every depth. JSON.stringify's array-of-strings replacer is the wrong tool
 * here — it filters keys at every depth, including nested ones we want to
 * keep — so we walk the structure ourselves.
 */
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

// ─── Validation ────────────────────────────────────────────────────────────────
// The full request schemas live in lib/validators/overhypeBuilder.ts so the three
// Phase-4 endpoints (preview/download/save) share one source of truth.

/**
 * Permalink slug generator. nanoid with the standard URL-safe alphabet
 * (`A-Za-z0-9_-`) at length 10 — collision probability for 1M Overhypes is
 * roughly 1 in 2.3M (alphabet=64, length=10 → ~1.15e18 combos, birthday-paradox
 * approximation `n^2 / (2 * 64^10) ≈ 4e-7`). The unique constraint on
 * `permalink_slug` plus a 3-attempt retry loop is more than enough to absorb
 * the rare collision. Slugs are immutable once minted; soft-deleted Overhypes
 * keep their slug forever (the row stays, the unique constraint blocks
 * reissue).
 */

// ─── Routes ────────────────────────────────────────────────────────────────────

/**
 * POST /overhypes
 *
 * Saves the Overhype recipe (fact + image source + text options) to the DB.
 * Does NOT generate or store any image — the PNG is rendered on demand by
 * GET /overhypes/:slug/image so we never pay for image storage.
 */
router.post("/overhypes", async (req: Request, res: Response) => {
  setNoStore(res);
  if (!req.isAuthenticated()) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }

  const parsed = SaveOverhypeBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid input", details: parsed.error.flatten() });
    return;
  }

  // Validation, idempotency, daily-cap enforcement, slug allocation, the bake
  // and the row insert all live inside createOverhypeRecord, keeping this route a
  // thin delegate. (The photo was NSFW-classified when it was uploaded.)

  // Resolved here, at submission time, from the request's principal — which is
  // the only place "view as user" is visible. `createOverhypeRecord` applies these
  // rather than re-deriving them.
  const decisions = await resolveOverhypeDecisions(principalFromRequest(req));

  try {
    const result = await createOverhypeRecord({
      userId: req.user.id,
      factId: parsed.data.factId,
      imageSource: parsed.data.imageSource,
      textOptions: parsed.data.textOptions ?? null,
      framingTransform: parsed.data.framingTransform ?? null,
      aspectRatio: parsed.data.aspectRatio,
      isPublic: parsed.data.isPublic,
      ...(parsed.data.watermark !== undefined ? { watermark: parsed.data.watermark } : {}),
      name: parsed.data.name,
      pronouns: parsed.data.pronouns,
      decisions,
    });

    if (result.idempotent) {
      res.status(200).json({
        id: result.overhypeId,
        overhypeId: result.overhypeId,
        permalinkSlug: result.permalinkSlug,
        slug: result.permalinkSlug,
        permalinkUrl: result.permalinkUrl,
        imageUrl: result.imageUrl,
        idempotent: true,
      });
      return;
    }

    res.status(201).json({
      id: result.overhypeId,
      overhypeId: result.overhypeId,
      factId: result.factId,
      templateId: result.templateId,
      imageUrl: result.imageUrl,
      permalinkSlug: result.permalinkSlug,
      slug: result.permalinkSlug,
      permalinkUrl: result.permalinkUrl,
      createdAt: result.createdAt,
    });
  } catch (err) {
    if (err instanceof CreateOverhypeError) {
      if (err.status === 429 && typeof err.body["retryAfterSeconds"] === "number") {
        res.setHeader("Retry-After", String(err.body["retryAfterSeconds"]));
      }
      // Strip the auxiliary retryAfterSeconds field from the JSON body — keep
      // wire shape identical to the legacy inline handler.
      const body: Record<string, unknown> = { ...err.body };
      delete body["retryAfterSeconds"];
      res.status(err.status).json(body);
      return;
    }
    throw err;
  }
});

/**
 * An Overhype the address no longer shows (Phase 17, increment 2): why, when its status record says it was
 * public (maker's delete, under review, removed); otherwise as one that never existed. An item deleted
 * before status records existed has none, and gets the neutral answer.
 */
async function answerMissing(res: Response, slug: string): Promise<void> {
  const status = await statusAnswer("overhype", slug);
  if (status) { res.status(410).json({ error: "Overhype not available", ...status }); return; }
  res.status(404).json({ error: "Overhype not found" });
}

// GET /overhypes/:slug
router.get("/overhypes/:slug", async (req: Request, res: Response) => {
  const slug = req.params["slug"] as string;
  if (!slug) { res.status(400).json({ error: "Slug required" }); return; }
  // No slug can have this shape: answered as missing, with a code that says the link is malformed (Phase 17, increment 2).
  if (!isPermalinkSlugShape(slug)) { res.status(404).json({ error: "Overhype not found", code: "BAD_ADDRESS" }); return; }

  const [overhype] = await db
    .select({ ...getTableColumns(overhypesTable), isLive: liveContent(overhypesTable), restricted: rowRestricted("overhype"), largerPath: publishedLargerOverhypeSql })
    .from(overhypesTable)
    .where(eq(overhypesTable.permalinkSlug, slug))
    .limit(1);
  if (!overhype) { await answerMissing(res, slug); return; }
  // Owner-only enforcement for private Overhypes, BEFORE the not-live 410 below.
  // A live private Overhype tells a non-viewer it is private (403 `private`), so
  // its link reads as real rather than broken (#591; David, 2026-11-21, Q2).
  // A deleted private Overhype stays a plain 404 to a non-viewer, as does every
  // other surface (image, OG, share copy, reactions): only this detail route says
  // "private", and it says nothing more. See lib/overhypeVisibility.ts.
  const access = itemAccess(overhypeItem(overhype), req);
  if (access === "private" || access === "not_found") {
    setNoStore(res);
    if (access === "private") { res.status(403).json({ error: "This Overhype is private", private: true }); return; }
    await answerMissing(res, slug);
    return;
  }
  if (access === "removed") {
    setNoStore(res);
    await answerMissing(res, slug);
    return;
  }
  // A private Overhype visible to its owner must never be cached publicly.
  if (!overhype.isPublic) setNoStore(res);
  // An Overhype embedding a Someone Else AI Image is kept out of search engines
  // (plan PLAN_FRIEND_PHOTO_PROTECTIONS.md, intent 7).
  const noIndex = await overhypeEmbedsSomeone(overhype);
  if (noIndex) setNoIndex(res);

  // Use frozen text if available (stored at creation time), otherwise fall back
  // to dynamic rendering for Overhypes created before this column was added.
  let factText = overhype.renderedFactText ?? null;
  let createdByName: string | null = null;
  // The creator page the name links to (launch Phase 6, increment 5).
  let createdByHandle: string | null = null;
  // The maker carries the Legendary mark (Phase 17, increment 5).
  let createdByLegendary = false;

  if (!factText) {
    const [fact] = await db
      .select({ text: factsTable.text, canonicalText: factsTable.canonicalText })
      .from(factsTable)
      .where(and(eq(factsTable.id, overhype.factId), factPublic()))
      .limit(1);

    let creatorPronouns: string | null = null;
    if (overhype.createdById) {
      const [user] = await db
        .select({ displayName: usersTable.displayName, pronouns: usersTable.pronouns, handle: publicHandleOf(), legendary: legendaryMarkOf() })
        .from(usersTable)
        .where(and(eq(usersTable.id, overhype.createdById), eq(usersTable.isActive, true)))
        .limit(1);
      createdByName = user?.displayName ?? null;
      createdByHandle = user?.handle ?? null;
      createdByLegendary = user?.legendary === true;
      creatorPronouns = user?.pronouns ?? null;
    }

    const rawTemplate = fact?.text ?? fact?.canonicalText ?? "";
    factText = createdByName && rawTemplate
      ? renderPersonalized(rawTemplate, createdByName, creatorPronouns)
      : (fact?.canonicalText ?? fact?.text ?? "");
  } else if (overhype.createdById) {
    const [user] = await db
      .select({ displayName: usersTable.displayName, handle: publicHandleOf(), legendary: legendaryMarkOf() })
      .from(usersTable)
      .where(and(eq(usersTable.id, overhype.createdById), eq(usersTable.isActive, true)))
      .limit(1);
    createdByName = user?.displayName ?? null;
    createdByHandle = user?.handle ?? null;
    createdByLegendary = user?.legendary === true;
  }

  const viewerId = (req as AuthenticatedRequest).isAuthenticated?.() ? (req as AuthenticatedRequest).user.id : undefined;
  const maxed = overhype.largerPath != null;
  const [viewerReactions, maxIt, freeTaste] = await Promise.all([
    getViewerReactions(viewerId, "overhype", [overhype.id]),
    // "Max it" (PLAN_PHASE17_MEME_MAXIT.md D8): everyone learns whether the larger file is published; its
    // owner, from the one rule the press enforces, where both steps stand and whether a press would start.
    overhypeMaxItView(req, overhype, maxed),
    // What a maker without Legendary has not tried yet, on an Overhype their free Hy made (Issue #2429); absent for anyone else.
    ownsItem(overhype.createdById, viewerId) ? freeTasteOf(viewerId!, overhype.imageSource, principalFromRequest(req)) : undefined,
  ]);
  const viewerSet = viewerReactions.get(overhype.id);

  res.json({
    id: overhype.id,
    factId: overhype.factId,
    templateId: overhype.templateId,
    imageUrl: overhypeDisplayUrl(overhype),
    permalinkSlug: overhype.permalinkSlug,
    permalinkUrl: `/o/${overhype.permalinkSlug}`,
    isPublic: overhype.isPublic,
    factText,
    createdAt: overhype.createdAt.toISOString(),
    createdById: overhype.createdById ?? null,
    createdByName,
    createdByHandle,
    createdByLegendary,
    originalWidth: overhype.originalWidth ?? null,
    originalHeight: overhype.originalHeight ?? null,
    uploadFileSizeBytes: overhype.uploadFileSizeBytes ?? null,
    noIndex,
    ...reactionFields(overhype.reactionCounts, viewerSet, ownsItem(overhype.createdById, viewerId)),
    isNsfw: overhype.isNsfw ?? false,
    imageTransform: overhype.imageTransform ?? null,
    imageSource: overhype.imageSource ?? null,
    // The page and every inline display keep `imageUrl`; only the full-screen view and a download open
    // `fullImageUrl`, the larger file once it is published (D5, D9; Intent 7).
    maxed,
    fullImageUrl: `/api/overhypes/${overhype.permalinkSlug}/full`,
    maxIt,
    ...(freeTaste ? { freeTaste } : {}),
  });
});

// GET /facts/:factId/overhypes?visibility=community|my-public|my-private|public|mine
router.get("/facts/:factId/overhypes", async (req: Request, res: Response) => {
  const factId = parseInt((req.params["factId"] ?? "") as string);
  if (isNaN(factId)) { res.status(400).json({ error: "Invalid factId" }); return; }

  const rawVisibility = req.query["visibility"] as string | undefined;
  type Visibility = "community" | "my-public" | "my-private" | "mine" | "public";
  const VALID: Visibility[] = ["community", "my-public", "my-private", "mine", "public"];
  const visibility: Visibility = (VALID.includes(rawVisibility as Visibility) ? rawVisibility : "community") as Visibility;

  const rawSort = req.query["sort"] as string | undefined;
  const sort: "top" | "new" = rawSort === "new" ? "new" : "top";

  // auth-gated visibility modes
  const requiresAuth = visibility === "mine" || visibility === "my-public" || visibility === "my-private";
  if (requiresAuth && !req.isAuthenticated()) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }

  const factFilter = eq(overhypesTable.factId, factId);

  const userId = req.user?.id;
  const visibilityFilter =
    visibility === "community"
      ? and(
          factFilter,
          publiclyListable(overhypesTable),
          userId ? ne(overhypesTable.createdById, userId) : undefined,
        )
    : visibility === "my-public"
      ? and(factFilter, eq(overhypesTable.createdById, userId!), eq(overhypesTable.isPublic, true), liveContent(overhypesTable))
    : visibility === "my-private"
      ? and(factFilter, eq(overhypesTable.createdById, userId!), eq(overhypesTable.isPublic, false), liveContent(overhypesTable))
    : visibility === "mine"
      ? and(factFilter, eq(overhypesTable.createdById, userId!), liveContent(overhypesTable))
      : and(factFilter, publiclyListable(overhypesTable));

  const maxOverhypes = CODE_SETTINGS.maxOverhypesPerFact;
  const orderBy = sort === "new"
    ? [desc(overhypesTable.createdAt)]
    : [desc(overhypesTable.reactionPeople), desc(overhypesTable.createdAt)];
  const overhypes = await db
    .select()
    .from(overhypesTable)
    .where(visibilityFilter)
    .orderBy(...orderBy)
    .limit(maxOverhypes);

  const viewerReactions = await getViewerReactions(userId, "overhype", overhypes.map((m) => m.id));

  res.json({
    overhypes: overhypes.map(m => ({
      id: m.id,
      factId: m.factId,
      templateId: m.templateId,
      imageUrl: overhypeDisplayUrl(m),
      permalinkSlug: m.permalinkSlug,
      isPublic: m.isPublic,
      createdById: m.createdById,
      createdAt: m.createdAt.toISOString(),
      aspectRatio: m.aspectRatio ?? "landscape",
      originalWidth: m.originalWidth ?? null,
      originalHeight: m.originalHeight ?? null,
      uploadFileSizeBytes: m.uploadFileSizeBytes ?? null,
      madeWithAi: overhypeMadeWithAi(m.imageSource),
      ...reactionFields(m.reactionCounts, viewerReactions.get(m.id), ownsItem(m.createdById, userId)),
    })),
  });
});

/**
 * GET /overhypes/:slug/image
 *
 * Renders the Overhype PNG on demand from the stored recipe.
 * Returns a long-lived Cache-Control header so browsers and any CDN in front
 * of the app cache the result — only the first request per slug triggers a
 * render; subsequent requests are served from cache at zero CPU/storage cost.
 *
 * Backwards-compatible: Overhypes created before the recipe-based architecture
 * (imageSource === null) are served from GCS as before.
 */
/**
 * GET /overhypes/ai-user/image — serve a user-owned reference AI image by storage path.
 * Requires auth and ownership (row must exist in user_ai_images for this user).
 * `full=1` serves the larger copy "Max it" published, where there is one (Issue #2022: a deleted
 * AI Image's public addresses refuse it, so Recently Deleted's picture view reads it here).
 * IMPORTANT: must be registered before /overhypes/:slug/image to avoid wildcard capture.
 */
router.get("/overhypes/ai-user/image", async (req: Request, res: Response) => {
  // `size` names a screen-size copy (Issue #2017): one of a closed set, else a 400 before any read.
  const sized = parseSizeParam(req.query["size"]);
  if (!sized.ok) { res.status(400).json({ error: "Unknown size" }); return; }
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }

  const storagePath = String(req.query["storagePath"] ?? "").trim();
  if (!storagePath || !storagePath.startsWith("/objects/")) {
    res.status(400).json({ error: "Invalid storagePath" }); return;
  }

  // Verify ownership — the shared AI-reference ownership check
  // (see lib/objectAccess.ts).
  const full = !sized.size && req.query["full"] === "1";
  const servedPath = await ownedAiImageServedPath(req.user.id, storagePath, { full });
  if (!servedPath) {
    res.status(403).json({ error: "Image not found or not owned by you" }); return;
  }

  if (sized.size) {
    // Owner-only and never shared, as the unsized answer: the representation of the file served to the owner.
    await sendSized(req, res, { sourcePath: objectStorageService.normalizeObjectEntityPath(servedPath), size: sized.size, cache: "private", fallbackType: "image/png", log: { storagePath } });
    return;
  }

  try {
    // An AI Image is served as its marked copy, never its untouched original (plan PLAN_OVERHYPE_WHO_2.md).
    const normalized = objectStorageService.normalizeObjectEntityPath(servedPath);
    const objectFile = await objectStorageService.getObjectEntityFile(normalized);
    const response = await objectStorageService.downloadObject(objectFile, 3600);
    // The format the image was stored as (image tracing saves engine output
    // under its true format); PNG only for an object stored without a type.
    res.setHeader("Content-Type", response.headers.get("content-type") || "image/png");
    // The full view is never kept: a restored picture may be maxed later at this same address.
    res.setHeader("Cache-Control", full ? "private, no-store" : "private, max-age=3600");
    response.headers.forEach((value: string, key: string) => {
      if (key.toLowerCase() !== "content-type" && key.toLowerCase() !== "cache-control") res.setHeader(key, value);
    });
    res.status(200);
    await sendStorageBody(res, response.body, { storagePath });
  } catch (err) {
    req.log.error({ err, storagePath }, "Failed to serve user AI reference image");
    res.status(404).json({ error: "Image not found" });
  }
});

/**
 * GET /overhypes/ai-picture/:aiImageId/original?factId=N — the unmarked AI Image,
 * for its owner's Overhype builder only (Issue #1399, reversing the server-drawn
 * preview of plan PLAN_OVERHYPE_WHO_2.md): the builder previews an AI Image
 * like a photo, in the browser, and the marks are drawn into the file only when
 * Make my Overhype saves it. The gate is the save's own (`ownedAiPicturePath`):
 * the caller's own live member picture on this fact, so this serves nothing a
 * save could not already use. Every other read keeps serving the marked copy.
 * Never cached anywhere: the marked copy is what a shared URL may ever show.
 */
router.get("/overhypes/ai-picture/:aiImageId/original", async (req: Request, res: Response) => {
  setNoStore(res);
  if (!req.isAuthenticated()) { res.status(401).json({ error: "Unauthorized" }); return; }
  const aiImageId = Number(req.params["aiImageId"]);
  const factId = Number(req.query["factId"]);
  if (!Number.isSafeInteger(aiImageId) || aiImageId <= 0 || !Number.isSafeInteger(factId) || factId <= 0) {
    res.status(400).json({ error: "Invalid aiImageId or factId" }); return;
  }
  const storagePath = await ownedAiPicturePath(aiImageId, req.user.id, factId);
  if (!storagePath) { res.status(403).json({ error: "ai_picture_not_owned" }); return; }
  try {
    const objectFile = await objectStorageService.getObjectEntityFile(objectStorageService.normalizeObjectEntityPath(storagePath));
    const response = await objectStorageService.downloadObject(objectFile, 0);
    res.setHeader("Content-Type", response.headers.get("content-type") || "image/png");
    res.status(200);
    await sendStorageBody(res, response.body, { storagePath });
  } catch (err) {
    req.log.error({ err, aiImageId }, "Failed to serve an AI Image's original to its owner");
    res.status(404).json({ error: "Image not found" });
  }
});

router.get("/overhypes/:slug/image", async (req: Request, res: Response) => {
  const slug = req.params["slug"] as string;
  if (!slug) { res.status(400).end(); return; }
  // `size` names a screen-size copy (Issue #2017): one of a closed set, else a 400 before any read. With no
  // size, this route behaves exactly as before, byte for byte.
  const sized = parseSizeParam(req.query["size"]);
  if (!sized.ok) { res.status(400).json({ error: "Unknown size" }); return; }

  const [overhype] = await db
    .select({ ...getTableColumns(overhypesTable), isLive: liveContent(overhypesTable), restricted: rowRestricted("overhype") })
    .from(overhypesTable)
    .where(eq(overhypesTable.permalinkSlug, slug))
    .limit(1);
  // The rule's byte-path form (lib/overhypeVisibility.ts): refused like a missing
  // image to anyone it is hidden from; a deleted Overhype to all but its creator,
  // who sees it in Recently deleted (plan S17).
  const access = itemByteAccess(overhype && overhypeItem(overhype), req);
  if (access === "refuse" || !overhype) { res.status(404).end(); return; }
  // Private and deleted Overhype images must be no-store (never publicly/edge cacheable).
  const overhypeIsPrivate = access === "serve-uncached";
  // Before any answer, a 304 included: an Overhype embedding a Someone Else
  // AI Image is not for search engines (plan PLAN_FRIEND_PHOTO_PROTECTIONS.md, intent 7).
  if (await overhypeEmbedsSomeone(overhype)) setNoIndex(res);
  // Decided before any answer, a 304 included (Issue #596, Phase Two). The
  // storage branch below re-asserts it after copying the object's headers.
  if (overhypeIsPrivate) setNoStore(res);

  // ── A sized request (Issue #2017) ────────────────────────────────
  // The decision above ran on the Overhype, unchanged; now the representation of its stored file. A sized
  // request never takes the live render: an Overhype with no stored file is a 404 at a size.
  if (sized.size) {
    const objectPath = await storedOverhypePath({ slug, bakedAt: overhype.bakedAt, filePath: overhype.filePath, imageSource: overhype.imageSource }).catch((err) => {
      req.log.warn({ err, slug }, "an Overhype's stored file could not be looked for");
      return null;
    });
    if (objectPath) {
      await sendSized(req, res, { sourcePath: objectPath, size: sized.size, cache: overhypeIsPrivate ? "no-store" : "public", fallbackType: "image/jpeg", log: { slug } });
      return;
    }
    setNoStore(res);
    res.status(404).end();
    return;
  }

  // ── The Overhype's file (plan S16) ───────────────────────────────────
  // An Overhype is baked to a file at save; a legacy Overhype was stored as one before
  // recipes existed. Either way the file is the Overhype and is served as is,
  // whatever has happened to its photo since. Stored files are write-once, so
  // one ETag per slug is exact, and a revalidation needs no storage read.
  if (!overhype.imageSource || overhype.bakedAt) {
    const etag = `"overhype-${slug}"`;
    if (checkConditional(req, res, etag)) return;
    // A baked Overhype's file is where its row says; a legacy one may sit under any of the older forms.
    const candidates = overhype.bakedAt ? [overhype.filePath!] : legacyOverhypePaths(slug);
    for (const objectPath of candidates) {
      const objectFile = await objectStorageService.getObjectEntityFile(objectPath).catch(() => null);
      if (!objectFile) continue;
      const response = await objectStorageService.downloadObject(objectFile, 86400);
      res.status(response.status);
      response.headers.forEach((value, key) => res.setHeader(key, value));
      if (overhypeIsPrivate) {
        setNoStore(res);
      } else {
        setPublicCache(res, CACHE.OVERHYPE_IMAGE, etag);
        setPublicCors(res);
      }
      await sendStorageBody(res, response.body, { slug });
      return;
    }
    if (!overhype.imageSource) {
      res.status(404).end();
      return;
    }
    req.log.warn({ slug }, "a baked Overhype's file is missing; serving the live render");
  }

  // ── A recipe Overhype not baked yet, or whose file is missing ────────
  // Rendered live, as every recipe Overhype was before baking (lib/overhypeBake.ts,
  // backfillOverhypeBakes, bakes the unbaked ones at boot).
  try {
    const imageBuffer = await renderStoredOverhype(overhype);
    const bytesHash = createHash("sha256").update(imageBuffer).digest("hex").slice(0, 16);
    const etag = `"overhype-live-${slug}-${bytesHash}"`;
    if (checkConditional(req, res, etag)) return;
    res.setHeader("Content-Type", "image/jpeg");
    if (overhypeIsPrivate) {
      setNoStore(res);
    } else {
      setPublicCors(res);
      setPublicCache(res, CACHE.OVERHYPE_IMAGE, etag);
    }
    res.setHeader("Content-Length", imageBuffer.length);
    res.status(200).send(imageBuffer);
  } catch (err) {
    req.log.error({ err, slug }, "Overhype render failed");
    res.status(502).end();
  }
});

// GET /overhypes/:slug/full — the full representation (PLAN_PHASE17_MEME_MAXIT.md D5, D9): the larger file
// "Max it" published, for the full-screen view and a download only, to exactly whoever `/image` serves,
// with its search exclusion. Its validator names the row, and a published file is final, so a public one
// may be cached at the edge; before it is published this serves the Overhype's own file and is never cached,
// so a view or a download made after maxing never gets the smaller one from a cache.
router.get("/overhypes/:slug/full", async (req: Request, res: Response) => {
  const slug = req.params["slug"] as string;
  if (!slug) { res.status(400).end(); return; }
  const [overhype] = await db
    .select({ ...getTableColumns(overhypesTable), isLive: liveContent(overhypesTable), restricted: rowRestricted("overhype"), largerPath: publishedLargerOverhypeSql, largerId: publishedLargerOverhypeIdSql })
    .from(overhypesTable)
    .where(eq(overhypesTable.permalinkSlug, slug))
    .limit(1);
  const access = itemByteAccess(overhype && overhypeItem(overhype), req);
  if (access === "refuse" || !overhype) { setNoStore(res); res.status(404).end(); return; }
  if (await overhypeEmbedsSomeone(overhype)) setNoIndex(res);
  const larger = overhype.largerPath && overhype.largerId != null ? { path: overhype.largerPath, rowId: overhype.largerId } : null;
  // Not maxed (or a legacy Overhype): the Overhype's own file, through the one route that serves it, never cached here.
  const path = larger?.path ?? overhype.filePath;
  if (!path) { setNoStore(res); res.redirect(302, `/api/overhypes/${slug}/image`); return; }
  const shared = larger !== null && access === "serve";
  const etag = `"overhype-${slug}-full-${larger?.rowId ?? 0}"`;
  if (shared && checkConditional(req, res, etag)) return;
  try {
    const objectFile = await objectStorageService.getObjectEntityFile(path);
    const response = await objectStorageService.downloadObject(objectFile, shared ? 86400 : 3600);
    res.status(response.status);
    response.headers.forEach((value, key) => res.setHeader(key, value));
    if (!response.headers.get("content-type")) res.setHeader("Content-Type", "image/jpeg");
    if (shared) { setPublicCache(res, CACHE.OVERHYPE_IMAGE, etag); setPublicCors(res); } else { setNoStore(res); }
    await sendStorageBody(res, response.body, { slug });
  } catch (err) {
    req.log.error({ err, slug, path }, "[overhypes] the full representation could not be served");
    if (!res.headersSent) { setNoStore(res); res.status(404).end(); }
  }
});

// DELETE /overhypes/:slug — delete an Overhype (creator only). It stays restorable
// from Recently deleted for the restore window; the content purger removes
// its row and its file after that (plan S2, jobs/contentPurger.ts). Its photo
// is untouched (S14).
/** A press of "Max it" on an Overhype (D2): a fresh request id per press, resent as is after a lost response. */
const overhypeMaxBody = z.object({ requestId: z.string().uuid(), override: z.boolean().optional() }).strict();

router.post("/overhypes/:slug/max", async (req: Request, res: Response) => {
  if (!req.user) { res.status(401).json({ error: "Authentication required" }); return; }
  setNoStore(res);
  const slug = String(req.params["slug"] ?? "").trim();
  const parsed = overhypeMaxBody.safeParse(req.body);
  if (!isPermalinkSlugShape(slug) || !parsed.success) { res.status(400).json({ error: "A request id is required" }); return; }
  const [overhype] = await db
    .select({ ...getTableColumns(overhypesTable), isLive: liveContent(overhypesTable), restricted: rowRestricted("overhype") })
    .from(overhypesTable)
    .where(eq(overhypesTable.permalinkSlug, slug))
    .limit(1);
  if (!overhype) { res.status(404).json({ error: "Overhype not found" }); return; }
  try {
    const started = await startMaxItFromOverhype({ req, overhype, requestId: parsed.data.requestId, override: parsed.data.override === true });
    res.status(202).json(started);
  } catch (err) {
    if (answerMaxItError(res, err, "overhype")) return;
    throw err;
  }
});

router.delete("/overhypes/:slug", async (req: Request, res: Response) => {
  if (!req.user) { res.status(401).json({ error: "Authentication required" }); return; }
  const slug = req.params["slug"] as string;
  if (!slug) { res.status(400).json({ error: "Slug required" }); return; }

  const [overhype] = await db
    .select({ id: overhypesTable.id, createdById: overhypesTable.createdById, deletedAt: overhypesTable.deletedAt })
    .from(overhypesTable)
    .where(eq(overhypesTable.permalinkSlug, slug))
    .limit(1);

  if (!overhype) { res.status(404).json({ error: "Overhype not found" }); return; }
  if (overhype.createdById !== req.user.id) { res.status(403).json({ error: "You can only delete your own Overhypes" }); return; }
  if (overhype.deletedAt) { res.status(410).json({ error: "Overhype already deleted" }); return; }

  const stamp = await deletionStamp();
  // The maker's delete records why the address stopped working, when the Overhype was public (Phase 17, increment 2).
  await db.transaction((tx) => withItemStatus(tx, "overhype", overhype.id, () => tx
    .update(overhypesTable)
    .set(stamp)
    .where(and(eq(overhypesTable.id, overhype.id), liveContent(overhypesTable)))
    .returning({ id: overhypesTable.id }), { deletedBy: "maker", changed: (rows) => rows.length > 0 }));

  res.json({ success: true, purgeAfter: stamp.purgeAfter.toISOString() });
});

// PATCH /overhypes/:slug/visibility — the owner switches a live Overhype between public
// and private from its page (#875, R3). Public is everyone's; making an Overhype
// private is the Legendary perk the creation path already gates
// (`overhype_private_visibility`), so the same gate applies here, failing closed.
const visibilityBody = z.object({ isPublic: z.boolean() }).strict();
router.patch("/overhypes/:slug/visibility", async (req: Request, res: Response) => {
  if (!req.user) { res.status(401).json({ error: "Authentication required" }); return; }
  const slug = req.params["slug"] as string;
  const parsed = visibilityBody.safeParse(req.body);
  if (!slug || !parsed.success) { res.status(400).json({ error: "isPublic (true or false) is required" }); return; }

  const [overhype] = await db
    .select({ id: overhypesTable.id, createdById: overhypesTable.createdById, deletedAt: overhypesTable.deletedAt, isPublic: overhypesTable.isPublic })
    .from(overhypesTable)
    .where(eq(overhypesTable.permalinkSlug, slug))
    .limit(1);
  if (!overhype) { res.status(404).json({ error: "Overhype not found" }); return; }
  if (overhype.createdById !== req.user.id) { res.status(403).json({ error: "You can only change your own Overhypes" }); return; }
  if (overhype.deletedAt) { res.status(410).json({ error: "Overhype deleted" }); return; }

  if (!parsed.data.isPublic) {
    if (!(await can(principalFromRequest(req), "overhype_private_visibility"))) {
      res.status(403).json({ error: "Private Overhypes are a Legendary feature", code: "private_not_allowed", upgradeRequired: true });
      return;
    }
  }

  await db.transaction(async (tx) => {
    const [changed] = await tx
      .update(overhypesTable)
      .set({ isPublic: parsed.data.isPublic })
      .where(and(eq(overhypesTable.id, overhype.id), liveContent(overhypesTable)))
      .returning({ id: overhypesTable.id });
    // Made public for the first time: its fact's submitter is told, once per Overhype, if it is genuinely open
    // (Phase 17 plan 1, increment 6). Made public again later writes nothing more.
    if (changed && parsed.data.isPublic && !overhype.isPublic) await recordOverhypeMadeFromFact(tx, overhype.id);
  });
  setNoStore(res);
  res.json({ isPublic: parsed.data.isPublic });
});

// POST /overhypes/:slug/restore — undo the creator's delete inside the restore window.
router.post("/overhypes/:slug/restore", async (req: Request, res: Response) => {
  if (!req.user) { res.status(401).json({ error: "Authentication required" }); return; }
  const slug = req.params["slug"] as string;

  const userId = req.user.id;
  const restored = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(overhypesTable)
      .set(RESTORED)
      .where(and(eq(overhypesTable.permalinkSlug, slug), eq(overhypesTable.createdById, userId), restorable(overhypesTable)))
      .returning({ id: overhypesTable.id });
    // Restored: its status record clears, unless something else still hides it.
    if (row) await settleItemStatus(tx, "overhype", row.id);
    return row;
  });
  if (!restored) { res.status(404).json({ error: "Nothing to restore" }); return; }
  res.json({ success: true });
});

export default router;
