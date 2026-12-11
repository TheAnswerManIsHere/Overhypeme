/**
 * @purpose The Fact of the Day email's picture, served to any mail app with no session (Issue #1817; plan docs/plans/PLAN_FOTD_PICTURE.md): GET /api/facts/:factId/email-picture[?overhype=<slug>] answers an image for every well-formed request — the named Overhype while anyone may open it, else the fact's example with the face cut-out, else the placeholder — decided on every request that reaches the origin, publicly cacheable for at most five minutes and embeddable from another origin.
 * @subsystem public-site
 */
import { Router, type IRouter, type Request, type Response } from "express";
import { z } from "zod";
import { CACHE, setNoStore, setPublicCache, setPublicCors } from "../lib/cacheHeaders";
import { setNoIndex } from "../lib/memberPictures/searchExclusion";
import { ObjectStorageService } from "../lib/objectStorage";
import { sendStorageBody } from "../lib/sendStorageBody";
import * as Sentry from "@sentry/node";
import { logger } from "../lib/logger";
import { cutoutPictureFor, placeholderPicture, resolveEmailPicture, type EmailPicture } from "../lib/factOfTheDayPicture";

const router: IRouter = Router();
const storage = new ObjectStorageService();

const factIdParam = z.coerce.number().int().positive().max(2_147_483_647);
/** A permalink slug's alphabet and length (migration 0177): anything else is no slug at all. */
const slugParam = z.string().regex(/^[A-Za-z0-9_-]{1,16}$/);

/** Public headers: decided public, the five-minute lifetime (David, 2026-11-30), embeddable by webmail, never indexed. */
function publicPicture(res: Response, contentType: string): void {
  res.setHeader("Content-Type", contentType);
  setPublicCache(res, CACHE.FOTD_PICTURE);
  setPublicCors(res);
  setNoIndex(res);
}

async function sendPlaceholder(res: Response): Promise<void> {
  const bytes = await placeholderPicture();
  publicPicture(res, "image/png");
  res.status(200).end(bytes);
}

router.get("/facts/:factId/email-picture", async (req: Request, res: Response) => {
  setNoIndex(res);
  const factId = factIdParam.safeParse(req.params["factId"]);
  if (!factId.success) { setNoStore(res); res.status(400).json({ error: "Invalid fact" }); return; }
  const parsedSlug = slugParam.safeParse(req.query["overhype"]);
  const slug = parsedSlug.success ? parsedSlug.data : null;

  let picture: EmailPicture;
  try {
    picture = await resolveEmailPicture(factId.data, slug);
  } catch (err) {
    logger.error({ err, factId: factId.data }, "[fotd-picture] the picture could not be chosen");
    setNoStore(res);
    res.status(503).end();
    return;
  }

  try {
    if (picture.kind === "own") {
      const file = await storage.getObjectEntityFile(storage.normalizeObjectEntityPath(picture.servedPath));
      const response = await storage.downloadObject(file, 300);
      publicPicture(res, response.headers.get("content-type") || "image/png");
      res.status(200);
      await sendStorageBody(res, response.body, { factId: factId.data });
      return;
    }
    if (picture.kind === "cutout") {
      try {
        const bytes = await cutoutPictureFor(picture, storage);
        publicPicture(res, "image/jpeg");
        res.status(200).end(bytes);
        return;
      } catch (err) {
        // The email's rule (intent 1c): a cut-out that cannot be drawn shows the placeholder, and is reported.
        logger.error({ err, attemptId: picture.attemptId }, "[fotd-picture] the cut-out could not be drawn");
        Sentry.captureException(err, { tags: { fotd_picture: "cutout-failed" }, extra: { attemptId: picture.attemptId } });
      }
    }
    await sendPlaceholder(res);
  } catch (err) {
    logger.error({ err, factId: factId.data }, "[fotd-picture] the picture could not be served");
    if (!res.headersSent) { setNoStore(res); res.status(503).end(); }
  }
});

export default router;
