/**
 * Phase-4 transient render endpoints.
 *
 *   POST /api/render-preview   signed-in only               | streams image bytes
 *   POST /api/render-download  same render | streams as Content-Disposition attachment
 *
 * Both endpoints share `composeTracedOverhype` from `lib/overhypeComposite.ts`: the
 * same drawing for identical inputs, each picture watermarked with its own
 * provenance record id and recorded before it is sent (image tracing, #912),
 * so two renders of one recipe differ only in that invisible mark.
 *
 * Neither endpoint writes to GCS or the Overhypes table — the bytes live only in
 * the response body, and their provenance record. Every call (success, rejected, or errored) is recorded
 * in `transient_renders` for abuse detection. Per-IP rate limiting is
 * enforced at the Cloudflare WAF edge layer; see docs/cloudflare-rate-limits.md.
 *
 * An anonymous caller is refused (403 `mode_requires_auth`): every remaining
 * image source is the user's own photo, which carries ownership state and needs
 * a session plus the ownership check below. Anonymous previews used the stock
 * and template backgrounds, deleted in launch Phase 4 (removals 5 and 6).
 */

import { PROFILE_PHOTO_HIDDEN, factPublic, isRestricted } from "../lib/reports/restrictions";
import { sendRefusal, unconfirmedRefusalFor } from "../lib/photoConfirmation";
import { ownedAiPicturePath, userOwnsUpload } from "../lib/uploadOwnership";
import { Router, type IRouter, type Request, type Response } from "express";
import { db } from "@workspace/db";
import { factsTable } from "@workspace/db/schema";
import { and, eq, isNull } from "drizzle-orm";

import { setNoStore } from "../lib/cacheHeaders";
import { can, principalFromRequest } from "../lib/featureAccess";
import { composeTracedOverhype, IdentityProfileMissingError } from "../lib/overhypeComposite";
import { ANONYMOUS_ACTOR, actorForUser } from "../lib/provenance/records";
import { OverhypeRenderError } from "../lib/provenance/overhype";
import { ObjectNotFoundError } from "../lib/objectStorage";
import {
  RenderRequestBody,
  deriveRenderMode,
  type ImageSource,
  type RenderMode,
  type RenderRequest,
} from "../lib/validators/overhypeBuilder";
import { logTransientRender, ipFromRequest } from "../lib/transientRenderLog";

const router: IRouter = Router();

/**
 * Slugify a fact's text into a filename-safe stub for the download
 * Content-Disposition header. Capped at 60 chars so the filename stays under
 * Windows / macOS path limits when combined with the Overhype prefix.
 */
function factSlug(text: string | null | undefined, factId: number): string {
  if (!text) return `fact-${factId}`;
  const slug = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return slug || `fact-${factId}`;
}

interface RouteContext {
  endpoint: "preview" | "download";
  parsed: RenderRequest;
  isAuthenticated: boolean;
  userId: string | null;
  membershipTier: string;
  profileImageObjectPath: string | null;
  /** The `ai_picture` source's object path, resolved once its ownership is checked. */
  aiPictureObjectPath: string | null;
}

/**
 * Run all the request-time checks — input validation, fact lookup, tier gate,
 * asset-ownership gate. Returns either a parsed-and-resolved context or an
 * already-handled response (the caller should `return` immediately).
 *
 * Logs to `transient_renders` with `result='rejected'` on every rejection
 * path so abuse-pattern queries see the failed attempts too.
 */
async function validateAndResolve(
  req: Request,
  res: Response,
  endpoint: "preview" | "download",
): Promise<{ ctx: RouteContext; fact: { id: number; text: string | null; canonicalText: string | null }; mode: RenderMode } | null> {
  const startedAt = Date.now();
  const ip = ipFromRequest(req);

  const parsed = RenderRequestBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "invalid_input", details: parsed.error.flatten() });
    void logTransientRender({
      endpoint,
      ip,
      result: "rejected",
      rejectionReason: "invalid_input",
      latencyMs: Date.now() - startedAt,
    });
    return null;
  }

  const isAuthenticated = req.isAuthenticated();
  const userId = isAuthenticated ? req.user.id : null;
  const membershipTier = isAuthenticated ? (req.user.membershipTier ?? "registered") : "unregistered";
  const profileImageObjectPath = isAuthenticated && typeof req.user.profileImageUrl === "string"
    ? req.user.profileImageUrl.replace(/^\/api\/storage/, "")
    : null;

  const mode = deriveRenderMode(parsed.data.imageSource);

  // Self-upload and identity images carry per-user ownership state and
  // require a session; no anonymous mode remains.
  if (!isAuthenticated) {
    res.status(403).json({ error: "mode_requires_auth" });
    void logTransientRender({
      endpoint,
      ip,
      mode,
      result: "rejected",
      rejectionReason: "mode_requires_auth",
      latencyMs: Date.now() - startedAt,
    });
    return null;
  }

  // Look up the fact. Soft-deleted / inactive facts are treated as missing.
  const [fact] = await db
    .select({ id: factsTable.id, text: factsTable.text, canonicalText: factsTable.canonicalText })
    .from(factsTable)
    .where(and(eq(factsTable.id, parsed.data.factId), factPublic()))
    .limit(1);
  if (!fact) {
    res.status(404).json({ error: "fact_not_found" });
    void logTransientRender({
      endpoint,
      userId,
      ip,
      mode,
      result: "rejected",
      rejectionReason: "fact_not_found",
      latencyMs: Date.now() - startedAt,
    });
    return null;
  }

  // A preview or a download is a new use of the photo it is drawn from, named
  // directly or as the profile photo, so it must carry the member's
  // confirmation (launch Phase 14, increment 5). Read beside ownership; acted
  // on only once ownership passes. No profile photo is the composer's own
  // refusal, unchanged.
  const photoPath = parsed.data.imageSource.type === "upload"
    ? parsed.data.imageSource.uploadKey
    : parsed.data.imageSource.type === "identity" ? profileImageObjectPath : null;
  const unconfirmed = photoPath ? unconfirmedRefusalFor(userId ?? "", photoPath) : Promise.resolve(null);
  // An early refusal below returns without awaiting it; a failure it holds is then read nowhere.
  unconfirmed.catch(() => {});

  // For uploaded assets, confirm ownership matches the authenticated user
  // and the upload is not soft-deleted. Cross-user / orphaned uploads are
  // rejected — never let the renderer pull bytes a user does not own.
  if (parsed.data.imageSource.type === "upload") {
    const ownershipOk = await userOwnsUpload(parsed.data.imageSource.uploadKey, userId);
    if (!ownershipOk) {
      res.status(403).json({ error: "upload_not_owned" });
      void logTransientRender({
        endpoint,
        factId: fact.id,
        userId,
        ip,
        mode,
        result: "rejected",
        rejectionReason: "upload_not_owned",
        latencyMs: Date.now() - startedAt,
      });
      return null;
    }
  }

  // A restricted profile photo is not reusable either (Q8: 1; Codex, PR #1517 round 2).
  if (parsed.data.imageSource.type === "identity" && profileImageObjectPath && (await isRestricted("photo", profileImageObjectPath))) {
    res.status(403).json(PROFILE_PHOTO_HIDDEN);
    void logTransientRender({
      endpoint,
      factId: fact.id,
      userId,
      ip,
      mode,
      result: "rejected",
      rejectionReason: "profile_photo_hidden",
      latencyMs: Date.now() - startedAt,
    });
    return null;
  }

  const refusal = await unconfirmed;
  if (refusal) {
    sendRefusal(res, refusal);
    void logTransientRender({
      endpoint,
      factId: fact.id,
      userId,
      ip,
      mode,
      result: "rejected",
      rejectionReason: "photo_confirmation_required",
      latencyMs: Date.now() - startedAt,
    });
    return null;
  }

  // The watermark is on unless a member allowed to remove it unticked it (Q41).
  if (parsed.data.watermark === false && !(await can(principalFromRequest(req), "remove_watermark"))) {
    res.status(403).json({ error: "watermark_required", message: "Removing the Overhype.me watermark is a Legendary feature." });
    void logTransientRender({
      endpoint,
      factId: fact.id,
      userId,
      ip,
      mode,
      result: "rejected",
      rejectionReason: "watermark_required",
      latencyMs: Date.now() - startedAt,
    });
    return null;
  }

  // An AI picture must be one of the caller's own live pictures of this fact.
  let aiPicturePath: string | null = null;
  if (parsed.data.imageSource.type === "ai_picture") {
    aiPicturePath = await ownedAiPicturePath(parsed.data.imageSource.aiImageId, userId, fact.id);
    if (!aiPicturePath) {
      res.status(403).json({ error: "ai_picture_not_owned" });
      void logTransientRender({
        endpoint,
        factId: fact.id,
        userId,
        ip,
        mode,
        result: "rejected",
        rejectionReason: "ai_picture_not_owned",
        latencyMs: Date.now() - startedAt,
      });
      return null;
    }
  }

  return {
    ctx: {
      endpoint,
      parsed: parsed.data,
      isAuthenticated,
      userId,
      membershipTier,
      profileImageObjectPath,
      aiPictureObjectPath: aiPicturePath,
    },
    fact,
    mode,
  };
}

router.post("/render-preview", async (req: Request, res: Response) => {
  setNoStore(res);
  const startedAt = Date.now();
  const ip = ipFromRequest(req);

  const resolved = await validateAndResolve(req, res, "preview");
  if (!resolved) return;
  const { ctx, fact, mode } = resolved;

  try {
    const result = await composeTracedOverhype(
      {
        factTextTemplate: fact.text ?? fact.canonicalText ?? "",
        name: ctx.parsed.name,
        pronouns: ctx.parsed.pronouns,
        imageSource: ctx.parsed.imageSource,
        textOptions: ctx.parsed.textOptions,
        framingTransform: ctx.parsed.framingTransform ?? null,
        aspectRatio: ctx.parsed.aspectRatio ?? "landscape",
        watermark: ctx.parsed.watermark !== false,
      },
      { profileImageObjectPath: ctx.profileImageObjectPath, aiPictureObjectPath: ctx.aiPictureObjectPath },
      { kind: "preview", actor: ctx.userId ? actorForUser(ctx.userId, "member") : ANONYMOUS_ACTOR, factId: fact.id },
    );

    res.setHeader("Content-Type", result.mime);
    res.setHeader("Content-Length", result.buffer.length);
    res.status(200).send(result.buffer);

    void logTransientRender({
      endpoint: "preview",
      factId: fact.id,
      userId: ctx.userId,
      ip,
      mode,
      result: "success",
      latencyMs: Date.now() - startedAt,
    });
  } catch (err) {
    handleRenderError(req, res, err, {
      endpoint: "preview",
      factId: fact.id,
      userId: ctx.userId,
      ip,
      mode,
      startedAt,
    });
  }
});

router.post("/render-download", async (req: Request, res: Response) => {
  setNoStore(res);
  const startedAt = Date.now();
  const ip = ipFromRequest(req);

  const resolved = await validateAndResolve(req, res, "download");
  if (!resolved) return;
  const { ctx, fact, mode } = resolved;

  try {
    const result = await composeTracedOverhype(
      {
        factTextTemplate: fact.text ?? fact.canonicalText ?? "",
        name: ctx.parsed.name,
        pronouns: ctx.parsed.pronouns,
        imageSource: ctx.parsed.imageSource,
        textOptions: ctx.parsed.textOptions,
        framingTransform: ctx.parsed.framingTransform ?? null,
        aspectRatio: ctx.parsed.aspectRatio ?? "landscape",
        watermark: ctx.parsed.watermark !== false,
      },
      { profileImageObjectPath: ctx.profileImageObjectPath, aiPictureObjectPath: ctx.aiPictureObjectPath },
      { kind: "download", actor: ctx.userId ? actorForUser(ctx.userId, "member") : ANONYMOUS_ACTOR, factId: fact.id },
    );

    const filename = `overhype-${factSlug(fact.text ?? fact.canonicalText, fact.id)}.jpg`;
    res.setHeader("Content-Type", result.mime);
    res.setHeader("Content-Length", result.buffer.length);
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.status(200).send(result.buffer);

    void logTransientRender({
      endpoint: "download",
      factId: fact.id,
      userId: ctx.userId,
      ip,
      mode,
      result: "success",
      latencyMs: Date.now() - startedAt,
    });
  } catch (err) {
    handleRenderError(req, res, err, {
      endpoint: "download",
      factId: fact.id,
      userId: ctx.userId,
      ip,
      mode,
      startedAt,
    });
  }
});

interface ErrorContext {
  endpoint: "preview" | "download";
  factId: number;
  userId: string | null;
  ip: string;
  mode: RenderMode;
  startedAt: number;
}

function handleRenderError(req: Request, res: Response, thrown: unknown, ctx: ErrorContext): void {
  // The traced render wraps a failure of the drawing itself; its expected causes keep their own answers.
  const err = thrown instanceof OverhypeRenderError ? thrown.cause : thrown;
  if (err instanceof IdentityProfileMissingError) {
    res.status(400).json({ error: "identity_profile_missing" });
    void logTransientRender({
      endpoint: ctx.endpoint,
      factId: ctx.factId,
      userId: ctx.userId,
      ip: ctx.ip,
      mode: ctx.mode,
      result: "rejected",
      rejectionReason: "identity_profile_missing",
      latencyMs: Date.now() - ctx.startedAt,
    });
    return;
  }
  if (err instanceof ObjectNotFoundError) {
    res.status(404).json({ error: "asset_not_found" });
    void logTransientRender({
      endpoint: ctx.endpoint,
      factId: ctx.factId,
      userId: ctx.userId,
      ip: ctx.ip,
      mode: ctx.mode,
      result: "rejected",
      rejectionReason: "asset_not_found",
      latencyMs: Date.now() - ctx.startedAt,
    });
    return;
  }
  req.log.error({ err, factId: ctx.factId, mode: ctx.mode }, "Render failed");
  res.status(502).json({ error: "render_failed" });
  void logTransientRender({
    endpoint: ctx.endpoint,
    factId: ctx.factId,
    userId: ctx.userId,
    ip: ctx.ip,
    mode: ctx.mode,
    result: "error",
    rejectionReason: err instanceof Error ? err.name : "unknown",
    latencyMs: Date.now() - ctx.startedAt,
  });
}

export default router;

// Re-export so consumers can avoid digging into validators/overhypeBuilder.
export type { ImageSource };
