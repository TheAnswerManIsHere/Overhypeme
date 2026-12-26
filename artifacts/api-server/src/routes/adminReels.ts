/**
 * @purpose PROTOTYPE (Issue #2235; plans PLAN_REEL_PROMPT_BUILDER.md and PLAN_FACT_GAG_WORKSPACE.md): the admin routes of a fact's video gags, which David directs in parts and renders in the fact's gags screen. The dev site only: on a published deployment every one of these answers 404.
 * @subsystem visual-pipeline
 *
 *   GET   /admin/reels/options          the outfits, and that video gags exist here
 *   GET   /admin/reels/place            where a fact is worked on, for the old Reels page's address
 *   GET   /admin/reels/gags             a fact's video gags
 *   POST  /admin/reels/gags             add an empty one, up to three
 *   PUT   /admin/reels/gags/:id         save its words; 409 when newer ones are there
 *   PATCH /admin/reels/gags/:id         choose its clip, remove it or bring it back
 *   PUT   /admin/reels/gags/:id/finish  save the announcer's marks and pacing and the captions' look
 *   GET   /admin/reels/readings         a video gag's announcer readings, newest first
 *   POST  /admin/reels/readings         read the fact aloud: one paid reading per key
 *   GET   /admin/reels/readings/:id/audio  the reading's sound
 *   POST  /admin/reels/asks             draft, suggest or read back: one paid request per key
 *   GET   /admin/reels/asks/:key        where that request stands
 *   GET   /admin/reels/takes            a video gag's takes, newest first
 *   POST  /admin/reels/takes            render: one paid clip per key
 *   POST  /admin/reels/takes/:id/collect  look again for a clip already paid for
 *   GET   /admin/reels/takes/:id/video  the clip, with ranges so it can be skipped through
 */
import { Router, type IRouter, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db } from "@workspace/db";
import { factsTable } from "@workspace/db/schema";
import {
  REEL_PROMPT_MAX, compileReel, reelDirectionSchema, reelPartSchema, reelShapeSchema, reelStarSchema,
  type ReelDirection, type ReelOutfitOption, type ReelPart, type ReelStar,
} from "@workspace/api-zod/reelDirection";
import { reelFinishSchema, reelMarksSchema } from "@workspace/api-zod/reelVoice";
import { requireAdmin } from "./admin";
import { bounded, idParams, int, intId, posInt } from "../lib/adminInputBounds";
import { isProductionEnv } from "../lib/env";
import { offeredOutfit, offeredOutfits } from "../lib/memberPictures/outfits";
import { ObjectStorageService } from "../lib/objectStorage";
import { startAsk, readAsk } from "../lib/reels/asks";
import { draftReel, readReelPrompt, suggestReelPart } from "../lib/reels/direct";
import { ReelRefused, collectAgain, createTake, listTakes, outfitOf, readTake } from "../lib/reels/takes";
import { askReading, listReadings, readingAudioPath } from "../lib/reels/readings";
import { addGag, chooseTake, listGags, readGag, saveFinish, saveGag, setRemoved, whereIsFact } from "../lib/reels/gags";
import { logger } from "../lib/logger";

const router: IRouter = Router();
const storage = new ObjectStorageService();

/** After `requireAdmin` and the bounds, so a published site tells a non-admin nothing either. */
function devSiteOnly(_req: Request, res: Response, next: NextFunction): void {
  if (isProductionEnv()) { res.status(404).json({ error: "Not found" }); return; }
  next();
}

const key = z.string().min(8).max(64).regex(/^[A-Za-z0-9-]+$/);
const NO_FACT = "That fact is gone.";
const NO_GAG = "That video gag is gone.";

router.get("/admin/reels/options", requireAdmin, bounded(), devSiteOnly, (_req: Request, res: Response) => {
  const outfits: ReelOutfitOption[] = offeredOutfits().map((o) => ({ ...o, lettering: offeredOutfit(o.id)?.lettering === true }));
  res.json({ outfits });
});

async function readFact(id: number): Promise<{ template: string } | null> {
  const [f] = await db.select({ template: factsTable.text }).from(factsTable).where(eq(factsTable.id, id)).limit(1);
  return f ?? null;
}

const ofFact = bounded({ query: z.strictObject({ factId: intId }) });

router.get("/admin/reels/place", requireAdmin, ofFact, devSiteOnly, async (req: Request, res: Response) => {
  const path = await whereIsFact(Number(req.query["factId"]));
  if (!path) { res.status(404).json({ error: NO_FACT }); return; }
  res.json({ path });
});

router.get("/admin/reels/gags", requireAdmin, ofFact, devSiteOnly, async (req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store");
  const factId = Number(req.query["factId"]);
  const [gags, fact] = await Promise.all([listGags(factId), readFact(factId)]);
  res.json({ gags, template: fact?.template ?? "" });
});

const addBody = z.strictObject({ factId: posInt });
router.post("/admin/reels/gags", requireAdmin, bounded({ body: addBody }), devSiteOnly, async (req: Request, res: Response) => {
  try {
    const gag = await addGag(addBody.parse(req.body).factId);
    if (!gag) { res.status(404).json({ error: NO_FACT }); return; }
    res.status(201).json({ gag });
  } catch (err) { refused(err, res); }
});

const saveBody = z.strictObject({ version: int(1, 2_147_483_646), star: reelStarSchema, direction: reelDirectionSchema });
router.put("/admin/reels/gags/:id", requireAdmin, bounded({ params: idParams, body: saveBody }), devSiteOnly, async (req: Request, res: Response) => {
  const b = saveBody.parse(req.body);
  const saved = await saveGag(Number(req.params["id"]), b.version, b.star, b.direction);
  if (!saved) { res.status(404).json({ error: NO_GAG }); return; }
  if (saved.conflict) { res.status(409).json({ error: "This video gag was changed in another window.", gag: saved.gag }); return; }
  res.json({ gag: saved.gag });
});

const patchBody = z.union([z.strictObject({ removed: z.boolean() }), z.strictObject({ chosenTakeId: posInt.nullable() })]);
router.patch("/admin/reels/gags/:id", requireAdmin, bounded({ params: idParams, body: patchBody }), devSiteOnly, async (req: Request, res: Response) => {
  const id = Number(req.params["id"]);
  const b = patchBody.parse(req.body);
  try {
    const gag = "removed" in b ? await setRemoved(id, b.removed) : await chooseTake(id, b.chosenTakeId);
    if (!gag) { res.status(404).json({ error: NO_GAG }); return; }
    res.json({ gag });
  } catch (err) { refused(err, res); }
});

const finishBody = z.strictObject({ finish: reelFinishSchema });
router.put("/admin/reels/gags/:id/finish", requireAdmin, bounded({ params: idParams, body: finishBody }), devSiteOnly, async (req: Request, res: Response) => {
  const gag = await saveFinish(Number(req.params["id"]), finishBody.parse(req.body).finish);
  if (!gag) { res.status(404).json({ error: NO_GAG }); return; }
  res.json({ gag });
});

router.get("/admin/reels/readings", requireAdmin, bounded({ query: z.strictObject({ gagId: intId }) }), devSiteOnly, async (req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store");
  res.json({ readings: await listReadings(Number(req.query["gagId"])) });
});

const readingBody = z.strictObject({ key, gagId: posInt, marks: reelMarksSchema });
router.post("/admin/reels/readings", requireAdmin, bounded({ body: readingBody }), devSiteOnly, async (req: Request, res: Response) => {
  const b = readingBody.parse(req.body);
  const found = await readGag(b.gagId);
  if (!found || found.gag.removed) { res.status(404).json({ error: NO_GAG }); return; }
  try {
    const reading = await askReading({ gagId: b.gagId, marks: b.marks, clientKey: b.key });
    if (!reading) { res.status(404).json({ error: NO_FACT }); return; }
    res.status(202).json({ reading });
  } catch (err) { refused(err, res); }
});

router.get("/admin/reels/readings/:id/audio", requireAdmin, bounded({ params: idParams }), devSiteOnly, async (req: Request, res: Response) => {
  const path = await readingAudioPath(Number(req.params["id"]));
  if (!path) { res.status(404).json({ error: "This reading has no sound." }); return; }
  const [buffer] = await (await storage.getObjectEntityFile(path)).download();
  res.setHeader("Content-Type", "audio/mpeg");
  res.setHeader("Cache-Control", "private, max-age=86400");
  res.send(buffer);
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

router.get("/admin/reels/takes", requireAdmin, bounded({ query: z.strictObject({ gagId: intId }) }), devSiteOnly, async (req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store");
  res.json({ takes: await listTakes(Number(req.query["gagId"])) });
});

const takeBody = z.strictObject({ key, gagId: posInt, star: reelStarSchema, direction: reelDirectionSchema });

router.post("/admin/reels/takes", requireAdmin, bounded({ body: takeBody }), devSiteOnly, async (req: Request, res: Response) => {
  const b = takeBody.parse(req.body);
  const found = await readGag(b.gagId);
  if (!found || found.gag.removed) { res.status(404).json({ error: NO_GAG }); return; }
  if (!(await readFact(found.factId))) { res.status(404).json({ error: NO_FACT }); return; }
  try {
    res.status(202).json({ take: await createTake({ factId: found.factId, gagId: b.gagId, star: b.star, direction: b.direction, clientKey: b.key }) });
  } catch (err) { refused(err, res); }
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
