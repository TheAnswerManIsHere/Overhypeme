/**
 * @purpose An Overhype's own page data, image and visibility switch (plan docs/plans/PLAN_PHASE7_OVERHYPES.md §2):
 *   GET   /api/overhypes/:slug              the page: 200 to a viewer, and to the owner of one whose fact is off the site (`factOff`, Phase 17 plan 1, Amendment 1); 403 `{ private: true }` for a live private one, so its page can say so and nothing more (as `GET /memes/:slug`); 404 otherwise
 *   GET   /api/overhypes/:slug/image        the picture: publicly cached when public, no-store for a private one's owner or an admin and for the owner of one whose fact is off, 404 to anyone else
 *   GET   /api/overhypes/:slug/full         the full representation (Phase 17 plan 3, M7): the larger marked copy "Max it" published, for the full-screen view and a download only, to exactly whoever `/image` serves; the screen-size picture, never cached, while it is not maxed
 *   POST  /api/overhypes/:slug/max          body { requestId }: the owner's "Max it" (Phase 17 plan 3, M1, M2): 202 `{ run }`, the new run or the one the picture already has; 403 `{ code: "MAX_IT_REFUSED", reason, upgradeRequired?, renewsAt? }` when the rule refuses; 404 when it is not theirs
 *   PATCH /api/overhypes/:slug/visibility   body { isPublic }: the owner only; private needs `meme_private_visibility`, as a meme; 409 `FACT_OFF` while its fact is off the site
 *   POST  /api/overhypes/:slug/redo         body { requestId }: the owner's monthly redo (Phase 17 plan 2, C): 1 Hy back, the Overhype kept; 200 `{ applied, balance, nextAt }` (a retry of a return made answers `applied: false`); 409 `{ code: REDO_REFUSED, reason, nextAt }` when the rule refuses; 404 when it is not theirs
 * Deleting one is the owner's `DELETE /users/me/ai-images/:id`; an admin's takedown is `POST /admin/content/takedown` with kind `overhype`.
 * @subsystem studio
 */
import { statusAnswer } from "../lib/itemStatus";
import { isPermalinkSlugShape } from "../lib/permalinkSlug";
import { Router, type IRouter, type Request, type Response } from "express";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { db } from "@workspace/db";
import { userAiImagesTable } from "@workspace/db/schema";
import { loadOverhype, overhypeForRequest, overhypeImageUrl, type OverhypeRecord } from "../lib/overhypes";
import { liveContent } from "../lib/contentVisibility";
import { getViewerReactions, reactionFields, ownsItem } from "../lib/reactions";
import { can, principalFromRequest } from "../lib/featureAccess";
import { CACHE, checkConditional, setNoStore, setPublicCache, setPublicCors } from "../lib/cacheHeaders";
import { ObjectStorageService } from "../lib/objectStorage";
import { sendStorageBody } from "../lib/sendStorageBody";
import { setNoIndex } from "../lib/memberPictures/searchExclusion";
import { factPublicForWrite } from "../lib/factWriteGuard";
import { redoEligibility, returnForRedo, RedoRefusedError, REDO_REQUEST_ID_MAX } from "../lib/credits/redo";
import { publishedEnlargementOf, overhypeFullImageUrl } from "../lib/enlargements/files";
import { maxItView } from "../lib/enlargements/view";
import { startEnlargement, EnlargementRefusedError, EnlargementSourceUnreadableError } from "../lib/enlargements/start";
import { parseSizeParam } from "../lib/pictureCopies/sizes";
import { sendSized } from "../lib/pictureCopies/serve";

const router: IRouter = Router();
const storage = new ObjectStorageService();



router.get("/overhypes/:slug", async (req: Request, res: Response) => {
  const slug = String(req.params["slug"] ?? "").trim();
  setNoStore(res);
  if (!isPermalinkSlugShape(slug)) { res.status(404).json({ error: "Overhype not found", code: "BAD_ADDRESS" }); return; }
  const access = await overhypeForRequest(slug, req);
  if (access.status === "not_found") {
    // Why the address stopped working, for an Overhype that was public (Phase 17, increment 2); else as never existed.
    const status = await statusAnswer("overhype", slug);
    if (status) { res.status(410).json({ error: "Overhype not available", ...status }); return; }
    res.status(404).json({ error: "Overhype not found" });
    return;
  }
  if (access.status === "private") { res.status(403).json({ private: true, error: "This Overhype is private" }); return; }
  const o = access.overhype;
  if (o.someone) setNoIndex(res);
  const isOwner = req.user?.id === o.ownerId;
  // Independent reads, together. Its one done "Max it" run, if any: the "Maxed" indication and the full
  // representation both derive from it (M7).
  const [viewerReactions, enlarged, owner] = await Promise.all([
    getViewerReactions(req.user?.id, "overhype", [o.id]),
    publishedEnlargementOf(o.id),
    isOwner ? Promise.all([can(principalFromRequest(req), "meme_private_visibility"), redoEligibility(o.ownerId, o.id), maxItView(req, o)]) : null,
  ]);
  const viewerSet = viewerReactions.get(o.id);
  // A fact restricted by a report keeps its words withheld, here too (Amendment 1, B); a pulled one's stay.
  const withheld = o.factOff === "held" || o.factOff === "removed";
  res.json({
    // The reaction row's target id (PUT /reactions/overhype/:id).
    id: o.id,
    slug: o.slug,
    factId: o.factId,
    factText: withheld ? null : o.factText,
    // What factText was rendered from, so the page draws it through the shared renderer (#1384).
    factReading: withheld ? null : o.factReading,
    // Why its fact is off the site, when it is: then only its owner gets this answer, and nothing on the
    // page may put it in front of anyone else (no share, no visibility switch, no meme, no reactions).
    factOff: access.status === "retained" ? o.factOff : null,
    imageUrl: overhypeImageUrl(o.slug),
    // The picture carries "Made with AI" drawn in, so the page lays no label over it (#1398).
    marked: o.servedPath !== o.storagePath,
    // "Max it" (Phase 17 plan 3, Q81 as amended): the page itself keeps the screen-size picture; only the
    // full-screen view and a download open `fullImageUrl`, the larger one once it is maxed.
    maxed: enlarged !== null,
    fullImageUrl: enlarged ? overhypeFullImageUrl(o.slug) : overhypeImageUrl(o.slug),
    aspectRatio: o.shape,
    isPublic: o.isPublic,
    ownerName: o.ownerName,
    // The creator page the name links to (launch Phase 6, increment 5).
    ownerHandle: o.ownerHandle,
    ownerLegendary: o.ownerLegendary,
    createdAt: o.createdAt.toISOString(),
    // The page tells search engines not to index it (plan PLAN_FRIEND_PHOTO_PROTECTIONS.md, intent 7).
    noIndex: o.someone,
    ...reactionFields(o.reactionCounts, viewerSet, isOwner),
    isOwner,
    // The owner's own controls, from the same rules the switch enforces.
    ...(isOwner ? {
      aiImageId: o.id,
      drawnAs: o.drawnAs,
      canMakePrivate: owner![0],
      // The monthly redo, from its one rule (lib/credits/redo.ts): whether this picture can be returned now, and why not.
      redo: redoView(owner![1]),
      // "Max it", from its one rule (lib/enlargements): the picture's run, and whether a new one could start now.
      maxIt: owner![2],
    } : {}),
  });
});

/**
 * Serve one of an Overhype's files to the audience `access` allows: publicly cached (with `etag`) only
 * when `shared`, never into a shared cache otherwise. The one serving path `/image` and `/full` share.
 */
async function serveOverhypeFile(req: Request, res: Response, o: OverhypeRecord, file: { path: string; etag: string; shared: boolean; fallbackType: string }): Promise<void> {
  if (o.someone) setNoIndex(res);
  if (file.shared && checkConditional(req, res, file.etag)) return;
  try {
    const stored = await storage.getObjectEntityFile(storage.normalizeObjectEntityPath(file.path));
    const response = await storage.downloadObject(stored, file.shared ? 86400 : 3600);
    res.status(response.status);
    response.headers.forEach((value, key) => res.setHeader(key, value));
    if (!response.headers.get("content-type")) res.setHeader("Content-Type", file.fallbackType);
    // A private Overhype's image, or one whose fact is off, is never cacheable at the edge.
    if (file.shared) { setPublicCache(res, CACHE.MEME_IMAGE, file.etag); setPublicCors(res); } else { setNoStore(res); }
    await sendStorageBody(res, response.body, { slug: o.slug });
  } catch (err) {
    req.log.error({ err, slug: o.slug, path: file.path }, "[overhypes] a picture could not be served");
    if (!res.headersSent) { setNoStore(res); res.status(404).end(); }
  }
}

router.get("/overhypes/:slug/image", async (req: Request, res: Response) => {
  // `size` names a screen-size copy (Issue #2017): one of a closed set, else a 400 before any read. With no
  // size, this route behaves exactly as before, byte for byte.
  const sized = parseSizeParam(req.query["size"]);
  if (!sized.ok) { setNoStore(res); res.status(400).json({ error: "Unknown size" }); return; }
  const access = await overhypeForRequest(String(req.params["slug"] ?? "").trim(), req);
  if (access.status !== "viewable" && access.status !== "retained") { setNoStore(res); res.status(404).end(); return; }
  const o = access.overhype;
  if (sized.size) {
    if (o.someone) setNoIndex(res);
    await sendSized(req, res, {
      sourcePath: storage.normalizeObjectEntityPath(o.servedPath), size: sized.size,
      cache: access.status === "viewable" && o.isPublic ? "public" : "no-store", fallbackType: "image/png", log: { slug: o.slug },
    });
    return;
  }
  // Shared caching only for a picture that is actually public: never its stored flag alone (Amendment 1, A).
  await serveOverhypeFile(req, res, o, { path: o.servedPath, etag: `"overhype-${o.slug}"`, shared: access.status === "viewable" && o.isPublic, fallbackType: "image/png" });
});

/**
 * The full representation (M7): the larger marked copy, to exactly the audience `/image` serves. Its
 * validator names the run, and a run is final (Q85: 1), so a public maxed picture may be cached at the
 * edge; before it is maxed this serves the screen-size picture and is never cached, so a view or a
 * download made after maxing never gets the smaller one from a cache.
 */
router.get("/overhypes/:slug/full", async (req: Request, res: Response) => {
  const access = await overhypeForRequest(String(req.params["slug"] ?? "").trim(), req);
  if (access.status !== "viewable" && access.status !== "retained") { setNoStore(res); res.status(404).end(); return; }
  const o = access.overhype;
  const enlarged = await publishedEnlargementOf(o.id);
  await serveOverhypeFile(req, res, o, {
    path: enlarged?.markedPath ?? o.servedPath,
    etag: `"overhype-${o.slug}-full-${enlarged?.runId ?? 0}"`,
    shared: enlarged !== null && access.status === "viewable" && o.isPublic,
    fallbackType: "image/jpeg",
  });
});

/** A press of "Max it": a fresh request id per press, resent as is after a lost response. */
const maxBody = z.object({ requestId: z.string().uuid(), override: z.boolean().optional() }).strict();

router.post("/overhypes/:slug/max", async (req: Request, res: Response) => {
  if (!req.user) { res.status(401).json({ error: "Authentication required" }); return; }
  setNoStore(res);
  const slug = String(req.params["slug"] ?? "").trim();
  const parsed = maxBody.safeParse(req.body);
  if (!isPermalinkSlugShape(slug) || !parsed.success) { res.status(400).json({ error: "A request id is required" }); return; }
  try {
    const run = await startEnlargement({ req, slug, requestId: parsed.data.requestId, override: parsed.data.override === true });
    res.status(202).json({ run: { id: run.id, state: run.state } });
  } catch (err) {
    if (err instanceof EnlargementSourceUnreadableError) {
      res.status(503).json({ error: "This picture can't be read just now. Try again in a moment.", code: "MAX_IT_RETRY" });
      return;
    }
    if (err instanceof EnlargementRefusedError) {
      if (err.reason === "not_found") { res.status(404).json({ error: "Overhype not found" }); return; }
      res.status(403).json({
        error: "This Overhype can't be maxed now",
        code: "MAX_IT_REFUSED",
        reason: err.reason,
        ...(err.reason === "not_entitled" ? { upgradeRequired: true, feature: "max_it" } : {}),
        renewsAt: err.renewsAt?.toISOString() ?? null,
      });
      return;
    }
    throw err;
  }
});

const visibilityBody = z.object({ isPublic: z.boolean() }).strict();

router.patch("/overhypes/:slug/visibility", async (req: Request, res: Response) => {
  if (!req.user) { res.status(401).json({ error: "Authentication required" }); return; }
  setNoStore(res);
  const slug = String(req.params["slug"] ?? "").trim();
  const parsed = visibilityBody.safeParse(req.body);
  if (!slug || !parsed.success) { res.status(400).json({ error: "isPublic (true or false) is required" }); return; }
  const o = await loadOverhype(slug);
  if (!o || !o.isLive || o.ownerId !== req.user.id) { res.status(404).json({ error: "Overhype not found" }); return; }
  if (!parsed.data.isPublic && !(await can(principalFromRequest(req), "meme_private_visibility"))) {
    res.status(403).json({ error: "Private Overhypes are a Legendary feature", code: "private_not_allowed", upgradeRequired: true });
    return;
  }
  const userId = req.user.id;
  // The fact is read in the write's own transaction, under a lock on its row, so it cannot come off the
  // site between the check and the write (Amendment 1, B). The stored choice is kept while it is off.
  const done = await db.transaction(async (tx) => {
    if (!(await factPublicForWrite(tx, o.factId))) return false;
    await tx.update(userAiImagesTable).set({ isPublic: parsed.data.isPublic })
      .where(and(eq(userAiImagesTable.id, o.id), eq(userAiImagesTable.userId, userId), liveContent(userAiImagesTable)));
    return true;
  });
  if (!done) { res.status(409).json({ error: "This Overhype's fact is off the site", code: "FACT_OFF" }); return; }
  res.json({ isPublic: parsed.data.isPublic });
});

/** The redo as the page reads it: member-safe, the dates as ISO strings. */
function redoView(r: { eligible: boolean; reason: string | null; legendary: boolean; available: boolean; nextAt: Date | null }) {
  return { eligible: r.eligible, reason: r.reason, legendary: r.legendary, available: r.available, nextAt: r.nextAt?.toISOString() ?? null };
}

const redoBody = z.object({ requestId: z.string().trim().min(8).max(REDO_REQUEST_ID_MAX).regex(/^[A-Za-z0-9_-]+$/) }).strict();

router.post("/overhypes/:slug/redo", async (req: Request, res: Response) => {
  if (!req.user) { res.status(401).json({ error: "Authentication required" }); return; }
  setNoStore(res);
  const slug = String(req.params["slug"] ?? "").trim();
  const parsed = redoBody.safeParse(req.body);
  if (!isPermalinkSlugShape(slug) || !parsed.success) { res.status(400).json({ error: "A request id is required" }); return; }
  const o = await loadOverhype(slug);
  // Only the caller's own picture is passed. Another's, or one purged since, is none: the rule then answers
  // a request id it already granted (the retry after a lost response, C3) and anything else as not found,
  // the same whether or not the address exists.
  const imageId = o && o.ownerId === req.user.id ? o.id : null;
  try {
    const result = await returnForRedo({ userId: req.user.id, imageId, requestId: parsed.data.requestId });
    res.json({ applied: result.applied, balance: result.balance, nextAt: result.nextAt?.toISOString() ?? null });
  } catch (err) {
    if (err instanceof RedoRefusedError) {
      if (err.reason === "not_found") { res.status(404).json({ error: "Overhype not found" }); return; }
      res.status(409).json({ error: "This Overhype can't be returned", code: "REDO_REFUSED", reason: err.reason, nextAt: err.nextAt?.toISOString() ?? null });
      return;
    }
    throw err;
  }
});

export default router;
