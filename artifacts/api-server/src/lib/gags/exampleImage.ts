/**
 * @purpose Send an offered gag's approved example picture, the one rule both its addresses share: the fact page's `/api/member-pictures/examples/:attemptId/image` and a fact link preview's `/api/og/facts/:factId/image` (launch Phase 17, increment 7). Served only while the attempt is an offered gag's approved example right now, so a draft example, a removed gag's and an inactive fact's are never reachable.
 * @subsystem visual-pipeline
 */
import type { Request, Response } from "express";
import { eq } from "drizzle-orm";
import { db, imagePromptAttemptsTable } from "@workspace/db";
import { availableGags } from "./resolver";
import { ObjectNotFoundError, ObjectStorageService } from "../objectStorage";
import { sendStorageBody } from "../sendStorageBody";
import { CACHE, setNoStore, setPublicCache } from "../cacheHeaders";

const storage = new ObjectStorageService();

/**
 * Answer `res` with example `attemptId`'s picture, public for a short while,
 * or a 404 when it is not an offered gag's approved example now. The caller
 * has already validated the id. A 404 and a 503 are no-store.
 */
export async function sendOfferedExample(req: Request, res: Response, attemptId: number): Promise<void> {
  const [attempt] = await db.select({ factId: imagePromptAttemptsTable.factId, path: imagePromptAttemptsTable.generatedImageObjectPath })
    .from(imagePromptAttemptsTable).where(eq(imagePromptAttemptsTable.id, attemptId)).limit(1);
  const offered = attempt ? (await availableGags(attempt.factId)).some((g) => Object.values(g.examples).includes(attemptId)) : false;
  await streamExample(req, res, attemptId, offered ? attempt?.path ?? null : null);
}

/**
 * Answer `res` with example `attemptId`'s stored picture, for a caller that
 * has already established it is an offered gag's approved example now (the
 * fact card's picture reads it from `availableGags`, which applies the
 * fact-public rule). No picture is a 404; a storage failure a 503.
 */
export async function sendExampleFile(req: Request, res: Response, attemptId: number): Promise<void> {
  const [attempt] = await db.select({ path: imagePromptAttemptsTable.generatedImageObjectPath })
    .from(imagePromptAttemptsTable).where(eq(imagePromptAttemptsTable.id, attemptId)).limit(1);
  await streamExample(req, res, attemptId, attempt?.path ?? null);
}

/** The picture stored at `path`, public for a short while; no path is a 404, a storage failure a 503, both no-store. */
async function streamExample(req: Request, res: Response, attemptId: number, path: string | null): Promise<void> {
  setNoStore(res);
  if (!path) { res.status(404).json({ error: "Example not found" }); return; }
  try {
    const file = await storage.getObjectEntityFile(path);
    const response = await storage.downloadObject(file, 3600);
    res.setHeader("Content-Type", response.headers.get("content-type") || "image/png");
    setPublicCache(res, CACHE.GAG_EXAMPLE);
    res.status(200);
    await sendStorageBody(res, response.body, { storagePath: path });
  } catch (err) {
    if (err instanceof ObjectNotFoundError) { res.status(404).json({ error: "Example not found" }); return; }
    req.log.error({ err, attemptId }, "[gags] example image could not be read");
    res.status(503).json({ error: "Example unavailable" });
  }
}
