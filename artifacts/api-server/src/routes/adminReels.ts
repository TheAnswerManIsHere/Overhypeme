/**
 * @purpose PROTOTYPE (Issue #2235; plan PLAN_REEL_PROMPT_BUILDER.md): the admin routes of the Reels page, where David directs an Overhype Reel in parts and renders it. The dev site only: on a published deployment every one of these answers 404.
 * @subsystem visual-pipeline
 *
 *   GET   /admin/reels/options          the outfits, and that the page exists here
 *   GET   /admin/reels/facts            any fact, active or not, by number or words
 *   POST  /admin/reels/asks             draft, suggest or read back: one paid request per key
 *   GET   /admin/reels/asks/:key        where that request stands
 *   GET   /admin/reels/takes            a fact's takes, newest first
 *   POST  /admin/reels/takes            render: one paid clip per key
 *   PATCH /admin/reels/takes/:id        score and notes
 *   POST  /admin/reels/takes/:id/collect  look again for a clip already paid for
 *   GET   /admin/reels/takes/:id/video  the clip, with ranges so it can be skipped through
 */
import { Router, type IRouter, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { and, desc, eq, ilike } from "drizzle-orm";
import { db } from "@workspace/db";
import { factsTable } from "@workspace/db/schema";
import {
  REEL_PROMPT_MAX, compileReel, reelDirectionSchema, reelPartSchema, reelShapeSchema, reelStarSchema,
  type ReelDirection, type ReelFactView, type ReelOutfitOption, type ReelPart, type ReelStar,
} from "@workspace/api-zod/reelDirection";
import { requireAdmin } from "./admin";
import { bounded, idParams, int, intId, posInt, qSearch, text } from "../lib/adminInputBounds";
import { isPublishedDeployment } from "../lib/env";
import { renderCanonical } from "../lib/renderCanonical";
import { offeredOutfit, offeredOutfits } from "../lib/memberPictures/outfits";
import { ObjectStorageService } from "../lib/objectStorage";
import { startAsk, readAsk } from "../lib/reels/asks";
import { draftReel, readReelPrompt, suggestReelPart } from "../lib/reels/direct";
import { ReelRefused, collectAgain, createTake, judgeTake, listTakes, outfitOf, readTake } from "../lib/reels/takes";
import { logger } from "../lib/logger";

const router: IRouter = Router();
const storage = new ObjectStorageService();

/** After `requireAdmin` and the bounds, so a published site tells a non-admin nothing either. */
function devSiteOnly(_req: Request, res: Response, next: NextFunction): void {
  if (isPublishedDeployment()) { res.status(404).json({ error: "Not found" }); return; }
  next();
}

const key = z.string().min(8).max(64).regex(/^[A-Za-z0-9-]+$/);
const NO_FACT = "That fact is gone.";

router.get("/admin/reels/options", requireAdmin, bounded(), devSiteOnly, (_req: Request, res: Response) => {
  const outfits: ReelOutfitOption[] = offeredOutfits().map((o) => ({ ...o, lettering: offeredOutfit(o.id)?.lettering === true }));
  res.json({ outfits });
});

const factView = (f: { id: number; text: string; isActive: boolean }): ReelFactView => ({ id: f.id, text: renderCanonical(f.text), template: f.text, isActive: f.isActive });
const factColumns = { id: factsTable.id, text: factsTable.text, isActive: factsTable.isActive };

async function readFact(id: number): Promise<ReelFactView | null> {
  const [f] = await db.select(factColumns).from(factsTable).where(eq(factsTable.id, id)).limit(1);
  return f ? factView(f) : null;
}

router.get("/admin/reels/facts", requireAdmin, bounded({ query: z.strictObject({ q: qSearch.optional() }) }), devSiteOnly, async (req: Request, res: Response) => {
  const q = String(req.query["q"] ?? "").trim();
  if (/^#?\d{1,9}$/.test(q)) {
    const fact = await readFact(Number(q.replace("#", "")));
    res.json({ facts: fact ? [fact] : [] });
    return;
  }
  const terms = q.split(/\s+/).filter(Boolean).slice(0, 8).map((t) => ilike(factsTable.text, `%${t.replace(/[\\%_]/g, "\\$&")}%`));
  const rows = await db.select(factColumns).from(factsTable).where(terms.length ? and(...terms) : undefined).orderBy(desc(factsTable.id)).limit(20);
  res.json({ facts: rows.map(factView) });
});

const askBody = z.strictObject({
  key,
  kind: z.enum(["draft", "suggest", "read"]),
  factId: posInt,
  star: reelStarSchema,
  shape: reelShapeSchema,
  direction: reelDirectionSchema.optional(),
  part: reelPartSchema.optional(),
});

router.post("/admin/reels/asks", requireAdmin, bounded({ body: askBody }), devSiteOnly, async (req: Request, res: Response) => {
  const b = askBody.parse(req.body);
  const fact = await readFact(b.factId);
  if (!fact) { res.status(404).json({ error: NO_FACT }); return; }
  const star: ReelStar = b.star;
  if (b.kind === "draft") {
    res.status(202).json(startAsk(b.key, async () => ({ state: "done", direction: await draftReel(fact.template, star, b.shape) })));
    return;
  }
  const direction: ReelDirection | undefined = b.direction;
  const part: ReelPart | undefined = b.part;
  if (!direction || (b.kind === "suggest" && !part)) { res.status(400).json({ error: "The direction is missing." }); return; }
  if (b.kind === "suggest") {
    res.status(202).json(startAsk(b.key, async () => ({ state: "done", direction: await suggestReelPart(fact.template, star, direction, part!) })));
    return;
  }
  try {
    const { prompt } = compileReel(direction, star, outfitOf(direction, star));
    if (prompt.length > REEL_PROMPT_MAX) throw new ReelRefused("The prompt is too long for the engine. Shorten some of the parts.");
    res.status(202).json(startAsk(b.key, async () => ({ state: "done", reading: await readReelPrompt(prompt) })));
  } catch (err) { refused(err, res); }
});

function refused(err: unknown, res: Response): void {
  if (!(err instanceof ReelRefused)) throw err;
  res.status(400).json({ error: err.message });
}

router.get("/admin/reels/asks/:key", requireAdmin, bounded({ params: z.strictObject({ key }) }), devSiteOnly, (req: Request, res: Response) => {
  const view = readAsk(String(req.params["key"]));
  if (!view) { res.status(404).json({ error: "The server restarted before the AI answered. Nothing is asked again by itself; press the button to ask again." }); return; }
  res.setHeader("Cache-Control", "no-store");
  res.json(view);
});

router.get("/admin/reels/takes", requireAdmin, bounded({ query: z.strictObject({ factId: intId }) }), devSiteOnly, async (req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store");
  res.json({ takes: await listTakes(Number(req.query["factId"])) });
});

const takeBody = z.strictObject({ key, factId: posInt, star: reelStarSchema, direction: reelDirectionSchema });

router.post("/admin/reels/takes", requireAdmin, bounded({ body: takeBody }), devSiteOnly, async (req: Request, res: Response) => {
  const b = takeBody.parse(req.body);
  if (!(await readFact(b.factId))) { res.status(404).json({ error: NO_FACT }); return; }
  try {
    res.status(202).json({ take: await createTake({ factId: b.factId, star: b.star, direction: b.direction, clientKey: b.key }) });
  } catch (err) { refused(err, res); }
});

const judgeBody = z.strictObject({ score: int(1, 5).nullable().optional(), notes: text(4000).optional() });

router.patch("/admin/reels/takes/:id", requireAdmin, bounded({ params: idParams, body: judgeBody }), devSiteOnly, async (req: Request, res: Response) => {
  const take = await judgeTake(Number(req.params["id"]), judgeBody.parse(req.body));
  if (!take) { res.status(404).json({ error: "That take is gone." }); return; }
  res.json({ take });
});

router.post("/admin/reels/takes/:id/collect", requireAdmin, bounded({ params: idParams }), devSiteOnly, async (req: Request, res: Response) => {
  const take = await collectAgain(Number(req.params["id"]));
  if (!take) { res.status(404).json({ error: "That take is gone." }); return; }
  res.status(202).json({ take });
});

/** One byte range of a file `size` long; null when none was asked for, "bad" when it cannot be met. */
export function byteRange(header: string | undefined, size: number): { start: number; end: number } | null | "bad" {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header ?? "");
  if (!m || (!m[1] && !m[2])) return null;
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  return start > end || start >= size ? "bad" : { start, end };
}

router.get("/admin/reels/takes/:id/video", requireAdmin, bounded({ params: idParams }), devSiteOnly, async (req: Request, res: Response) => {
  const take = await readTake(Number(req.params["id"]));
  if (!take?.videoPath) { res.status(404).json({ error: "This take has no clip." }); return; }
  const file = await storage.getObjectEntityFile(take.videoPath);
  const size = Number((await file.getMetadata())[0].size);
  const range = byteRange(req.headers.range, size);
  res.setHeader("Accept-Ranges", "bytes");
  if (range === "bad") { res.status(416).setHeader("Content-Range", `bytes */${size}`); res.end(); return; }
  res.setHeader("Content-Type", "video/mp4");
  res.setHeader("Cache-Control", "private, max-age=86400");
  res.setHeader("Content-Length", range ? range.end - range.start + 1 : size);
  if (range) res.status(206).setHeader("Content-Range", `bytes ${range.start}-${range.end}/${size}`);
  const stream = file.createReadStream(range ?? {});
  stream.on("error", (err: unknown) => { logger.warn({ err, takeId: take.id }, "[reels] a clip could not be streamed"); res.destroy(); });
  res.on("close", () => { stream.destroy(); });
  stream.pipe(res);
});

export default router;
