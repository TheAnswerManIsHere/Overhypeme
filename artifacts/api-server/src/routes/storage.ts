import express, { Router, type IRouter, type Request, type Response } from "express";
import { type AuthenticatedRequest } from "../middlewares/authMiddleware";
import { sendStorageBody } from "../lib/sendStorageBody";
import { ObjectStorageService, ObjectNotFoundError } from "../lib/objectStorage";
import { ObjectPermission } from "../lib/objectAcl";
import { contentRowOfObject, userCanReadObject } from "../lib/objectAccess";
import { byteAccess } from "../lib/contentVisibility";
import { itemByteAccess } from "../lib/overhypeVisibility";
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";
import { CACHE, setPublicCache, setPublicCors, setNoStore } from "../lib/cacheHeaders";
import {
  MAX_UPLOAD_SIZE_MB,
  getUploadImageMetadata,
  heicForFraming,
  processAndStoreUserUpload,
} from "../lib/userImageUpload";
import { checkConfirmationVersion, confirmationFromRequest, sendRefusal } from "../lib/photoConfirmation";
import { refuseSomeoneElse } from "../lib/memberPictures/someoneElse";
import { memberRefusal } from "../lib/memberRefusal";
import { parseSizeParam } from "../lib/pictureCopies/sizes";
import { copySourceOf } from "../lib/pictureCopies/paths";
import { answerConditional, chooseRepresentation } from "../lib/pictureCopies/serve";
import { isLookSample, lookSampleTile } from "../lib/lookSampleTile";

export { getUploadImageMetadata } from "../lib/userImageUpload";
export type { UploadImageMetadata } from "../lib/userImageUpload";

const router: IRouter = Router();
const objectStorageService = new ObjectStorageService();

/**
 * POST /storage/upload-avatar
 *
 * Server-side profile photo upload, available to every authenticated user.
 * The profile photo is treated as a free identity asset — it is reused as the
 * face/likeness reference for Overhypes, AI image generation, and AI video Overhypes.
 * Accepts the raw image binary as the request body (Content-Type: image/*),
 * capped at 5 MB.
 *
 * Delegates the full validation + moderation + storage pipeline to
 * processAndStoreUserUpload — the same helper that backs every other user
 * image upload in the system.
 */
router.post(
  "/storage/upload-avatar",
  express.raw({ type: "image/*", limit: "5mb" }),
  async (req: Request, res: Response) => {
    const result = await processAndStoreUserUpload(
      req,
      res,
      req.body,
      req.headers["content-type"],
      { variant: "avatar", confirmation: confirmationFromRequest(req) },
    );
    if (!result) return;
    res.json({ objectPath: result.objectPath });
  },
);

/**
 * POST /storage/upload-overhype
 *
 * Server-side upload for Overhype background images. The client always sends a
 * JPEG (Content-Type: image/jpeg) that has already been pre-processed
 * (oriented, capped at the client max dimension, and compressed to fit under
 * MAX_UPLOAD_SIZE_MB). The picture data is stored as sent — no resize, no
 * recompress — so every available pixel survives; only the embedded data
 * (location, camera details, comments) is cut out, keeping the orientation
 * tag (#1744).
 *
 * Delegates the full validation + moderation + storage pipeline to
 * processAndStoreUserUpload.
 */
router.post(
  "/storage/upload-overhype",
  express.raw({ type: "*/*", limit: `${MAX_UPLOAD_SIZE_MB}mb` }),
  async (req: Request, res: Response) => {
    const purpose = req.query["purpose"] === "friend" ? "friend" : undefined;
    // A friend's photo only while Someone Else is available to this request
    // (plan PLAN_FRIEND_PHOTO_PROTECTIONS.md, increment 1): refused before the
    // photo is checked, stored or sent anywhere.
    if (purpose === "friend" && await refuseSomeoneElse(req, res)) return;
    const result = await processAndStoreUserUpload(
      req,
      res,
      req.body,
      req.headers["content-type"],
      // `?purpose=friend`: a photo of someone else, for one AI Image (plan PLAN_OVERHYPE_WHO.md).
      {
        variant: "overhype",
        purpose,
        confirmation: confirmationFromRequest(req),
      },
    );
    if (!result) return;
    res.json({
      objectPath: result.objectPath,
      width: result.width,
      height: result.height,
      isLowRes: result.isLowRes,
      fileSizeBytes: result.fileSizeBytes,
    });
  },
);

/**
 * POST /storage/prepare-heic
 *
 * A member's HEIC in, the same photo as a JPEG back, for the framing window in
 * a browser that cannot open one. Not an upload: nothing is stored
 * (`heicForFraming`).
 */
router.post(
  "/storage/prepare-heic",
  express.raw({ type: "*/*", limit: `${MAX_UPLOAD_SIZE_MB}mb` }),
  async (req: Request, res: Response) => {
    const jpeg = await heicForFraming(req, res, req.body, req.headers["content-type"], confirmationFromRequest(req));
    if (!jpeg) return;
    res.type("image/jpeg").send(jpeg);
  },
);

/**
 * An upload address of an earlier release (docs/plans/PLAN_OVERHYPE_RENAME.md, MNC-6): a form opened before the words
 * last changed still posts there, with the words it showed. It is told to reload and confirm, as at today's address, and
 * nothing it sent is read or kept. Anything else is not here.
 */
router.post("/storage/:address", (req: Request, res: Response, next: express.NextFunction) => {
  const given = String(req.params["address"]).startsWith("upload-") ? confirmationFromRequest(req) : undefined;
  const refusal = given ? checkConfirmationVersion(given) : null;
  if (!refusal) { next(); return; }
  req.resume();
  sendRefusal(res, refusal);
});

router.use(["/storage/upload-overhype", "/storage/prepare-heic"], (
  err: Error & { type?: string; status?: number },
  _req: Request,
  res: Response,
  _next: express.NextFunction,
) => {
  if (err.type === "entity.too.large" || err.status === 413) {
    res.status(413).json(memberRefusal(`File too large. Maximum upload size is ${MAX_UPLOAD_SIZE_MB}MB.`));
    return;
  }
  res.status(500).json({ error: "Upload failed" });
});

/**
 * GET /storage/public-objects/*
 *
 * Serve public assets from PUBLIC_OBJECT_SEARCH_PATHS.
 * These are unconditionally public — no authentication or ACL checks.
 * IMPORTANT: Always provide this endpoint when object storage is set up.
 */
router.get("/storage/public-objects/*filePath", async (req: Request, res: Response) => {
  try {
    const raw = req.params.filePath;
    const filePath = Array.isArray(raw) ? raw.join("/") : raw;
    if (filePath.startsWith("restricted/")) {
      res.status(404).json({ error: "File not found" });
      return;
    }
    const file = await objectStorageService.searchPublicObject(filePath);
    if (!file) {
      res.status(404).json({ error: "File not found" });
      return;
    }

    const response = await objectStorageService.downloadObject(file, 86400);

    res.status(response.status);
    response.headers.forEach((value, key) => {
      if (key.toLowerCase() !== "cache-control") res.setHeader(key, value);
    });
    setPublicCache(res, CACHE.PUBLIC_OBJECT);
    setPublicCors(res);

    await sendStorageBody(res, response.body, { route: req.path });
  } catch (error) {
    req.log.error({ err: error }, "Error serving public object");
    res.status(500).json({ error: "Failed to serve public object" });
  }
});

/**
 * GET /storage/objects/*
 *
 * Serve object entities from PRIVATE_OBJECT_DIR.
 * Public objects (e.g. profile images) are served without authentication.
 * Private objects require the requesting user to be the owner.
 */
router.get("/storage/objects/*path", async (req: AuthenticatedRequest, res: Response) => {
  try {
    const raw = req.params.path;
    const wildcardPath = Array.isArray(raw) ? raw.join("/") : raw;
    // Hard refuse anything in the moderation/quarantine prefix. The prefix
    // is application-scoped — bytes never go through the user-facing serve
    // path, regardless of ACL state or auth state.
    if (wildcardPath.startsWith("restricted/")) {
      res.status(404).json({ error: "Object not found" });
      return;
    }
    // `size` names a screen-size copy (Issue #2017): one of a closed set, else a 400 before any read. With no
    // size, this route behaves exactly as before, byte for byte.
    const sized = parseSizeParam(req.query["size"]);
    if (!sized.ok) {
      res.status(400).json({ error: "Unknown size" });
      return;
    }
    const objectPath = `/objects/${wildcardPath}`;
    // A copy is never addressable on its own: its own path is refused as if it did not exist.
    if (await copySourceOf(db, objectPath)) {
      res.status(404).json({ error: "Object not found" });
      return;
    }
    // Content its owner deleted is refused like a missing object, before any
    // storage read, to everyone but that owner (plan S17). This runs before
    // userCanReadObject, whose legacy owner fallback does not ask.
    // An Overhype's file follows the privacy rule whatever ACL a legacy file was
    // written with (lib/overhypeVisibility.ts; plan PLAN_PHASE6_THE_LOOP.md §1).
    const row = await contentRowOfObject(objectPath);
    const access = row?.kind === "overhype" ? itemByteAccess(row.item, req) : byteAccess(row, req.user?.id);
    if (access === "refuse") {
      res.status(404).json({ error: "Object not found" });
      return;
    }
    const objectFile = await objectStorageService.getObjectEntityFile(objectPath);

    // Canonical READ authorization (ACL + legacy upload-owner fallback + ACL
    // heal). Shared with the video generator so both gate private-object reads
    // identically — see lib/objectAccess.ts.
    const canAccess = await userCanReadObject(objectStorageService, objectFile, objectPath, req);

    if (!canAccess) {
      res.status(req.isAuthenticated() ? 403 : 401).json({ error: req.isAuthenticated() ? "Forbidden" : "Unauthorized" });
      return;
    }

    const isPublic = await objectStorageService.canAccessObjectEntity({
      userId: undefined,
      objectFile,
      requestedPermission: ObjectPermission.READ,
    });

    // A look's small picture (Issue #2429): made from its public sample here, and the same for good. Failing is an error, never the sample itself.
    if (sized.size === "tile" && isPublic && isLookSample(objectPath)) {
      const tile = await lookSampleTile(objectPath);
      setPublicCache(res, CACHE.STATIC_IMMUTABLE);
      setPublicCors(res);
      if (answerConditional(req, res, { kind: "source", etag: `"${tile.sha256}"` })) return;
      res.type(tile.mime).send(tile.bytes);
      return;
    }

    // The source's decision above ran unchanged; only now is the representation chosen. A ready copy gets
    // the cache decision the source gets; a fallback (the source, while an applicable copy is not ready or
    // could not be prepared) is never stored by any cache. A copy arrives with its download prepared, so a
    // failure before any byte is sent has already fallen back.
    const ttl = isPublic ? 86400 : 3600;
    const representation = sized.size ? await chooseRepresentation(objectPath, sized.size, ttl) : null;

    const setCache = () => {
      if (representation?.kind === "fallback") {
        setNoStore(res);
        if (isPublic && access !== "serve-uncached") setPublicCors(res);
      } else if (access === "serve-uncached") {
        // Its owner looking at it in Recently deleted, or a private Overhype's file: never into a shared cache.
        setNoStore(res);
      } else if (isPublic) {
        setPublicCache(res, CACHE.PUBLIC_OBJECT);
        setPublicCors(res);
      } else {
        res.setHeader("Cache-Control", CACHE.PRIVATE_OBJECT);
      }
    };

    // A sized response carries its own representation's validator, answered after the selection. An
    // unsized one is exactly as before.
    if (representation) {
      setCache();
      if (answerConditional(req, res, representation)) return;
    }

    const response = representation?.kind === "copy"
      ? representation.download
      : await objectStorageService.downloadObject(objectFile, ttl);

    res.status(response.status);
    response.headers.forEach((value, key) => {
      if (key.toLowerCase() !== "cache-control") res.setHeader(key, value);
    });
    setCache();

    await sendStorageBody(res, response.body, { route: req.path });
  } catch (error) {
    if (error instanceof ObjectNotFoundError) {
      req.log.warn({ err: error }, "Object not found");
      res.status(404).json({ error: "Object not found" });
      return;
    }
    req.log.error({ err: error }, "Error serving object");
    res.status(500).json({ error: "Failed to serve object" });
  }
});

export default router;
