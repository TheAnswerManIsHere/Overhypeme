/**
 * @purpose The share log's one write: `POST /api/share-intents` records that a signed-in member shared a fact, an Overhype or an AI Image, and by which of the eight ways (launch Phase 6, increment 2; plan docs/plans/PLAN_PHASE6_THE_LOOP.md, Proposed Design 2). Only what the member may view is recorded, by the privacy rule (`lib/overhypeVisibility`).
 * @subsystem studio
 *
 *   POST /api/share-intents   { kind: "Overhype" | "ai_image" | "fact", id: string, platform }
 *
 * `id` is the item's address: an Overhype's or an AI Image's permalink slug (the
 * value in `/o/:slug` or `/i/:slug`), or a fact's number.
 *
 * The client calls this when the share is handed off — after a successful
 * copy, after the share sheet resolves, on opening a platform's window, after
 * an invite email is accepted — and never lets it block the share itself.
 * A signed-in member's first share of an item heats its fact (lib/heat.ts).
 * A signed-out visitor's share is not recorded here (Q9: it earns no heat);
 * a fact's share counter (`POST /facts/:id/share`) is separate and unchanged.
 * Returning 204 on success matches that fire-and-forget use.
 */
import { factPublic } from "../lib/reports/restrictions";
import { Router, type IRouter, type Request, type Response } from "express";
import { db } from "@workspace/db";
import {
  factsTable, shareIntentsTable, SHARE_INTENT_PLATFORMS, SHARE_ITEM_KINDS,
  type ShareIntentPlatform, type ShareItemKind,
} from "@workspace/db/schema";
import { and, eq } from "drizzle-orm";
import { logger } from "../lib/logger";
import { overhypeForRequest } from "../lib/overhypeVisibility";
import { aiImageForRequest } from "../lib/aiImages";
import { creditHeatBestEffort, factOfItem } from "../lib/heat";

const router: IRouter = Router();

function isShareIntentPlatform(v: unknown): v is ShareIntentPlatform {
  return typeof v === "string" && (SHARE_INTENT_PLATFORMS as readonly string[]).includes(v);
}
function isShareItemKind(v: unknown): v is ShareItemKind {
  return typeof v === "string" && (SHARE_ITEM_KINDS as readonly string[]).includes(v);
}

type Target =
  | { ok: true; values: { itemKind: ShareItemKind; overhypeId?: number; aiImageId?: number; factId?: number } }
  | { ok: false; status: 404 | 410; error: string };

/** The row the share names, if the caller may view it; otherwise what to answer. */
async function resolveTarget(kind: ShareItemKind, id: string, req: Request): Promise<Target> {
  if (kind === "overhype") {
    const { id: overhypeId, access } = await overhypeForRequest(id, req);
    // Private to someone else, or missing: the same 404, BEFORE the removed
    // branch, so a deleted private Overhype does not leak through a 410.
    if (access === "private" || access === "not_found") return { ok: false, status: 404, error: "Overhype not found" };
    // The client may race a soft-delete between opening the sheet and the tap.
    if (access === "removed") return { ok: false, status: 410, error: "This Overhype has been removed." };
    return { ok: true, values: { itemKind: "overhype", overhypeId: overhypeId! } };
  }
  if (kind === "ai_image") {
    const access = await aiImageForRequest(id, req);
    if (access.status !== "viewable") return { ok: false, status: 404, error: "AI Image not found" };
    return { ok: true, values: { itemKind: "ai_image", aiImageId: access.aiImage.id } };
  }
  const factId = /^[1-9][0-9]{0,9}$/.test(id) ? Number(id) : NaN;
  if (!Number.isSafeInteger(factId)) return { ok: false, status: 404, error: "Fact not found" };
  const [fact] = await db
    .select({ id: factsTable.id })
    .from(factsTable)
    .where(and(eq(factsTable.id, factId), factPublic()))
    .limit(1);
  if (!fact) return { ok: false, status: 404, error: "Fact not found" };
  return { ok: true, values: { itemKind: "fact", factId: fact.id } };
}

router.post("/share-intents", async (req: Request, res: Response) => {
  if (!req.isAuthenticated()) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }

  const body = req.body as { kind?: unknown; id?: unknown; platform?: unknown };
  const { kind, id: rawId } = body;
  if (!isShareItemKind(kind)) {
    res.status(400).json({ error: `Invalid kind. Expected one of: ${SHARE_ITEM_KINDS.join(", ")}` });
    return;
  }
  const id = typeof rawId === "string" ? rawId.trim() : typeof rawId === "number" ? String(rawId) : "";
  if (!id) {
    res.status(400).json({ error: "id is required" });
    return;
  }
  if (!isShareIntentPlatform(body.platform)) {
    res.status(400).json({
      error: `Invalid platform. Expected one of: ${SHARE_INTENT_PLATFORMS.join(", ")}`,
    });
    return;
  }
  const platform = body.platform;

  const target = await resolveTarget(kind, id, req);
  if (!target.ok) {
    res.status(target.status).json({ error: target.error });
    return;
  }

  const userId = req.user.id;
  try {
    // The record, and the item's first share by this member heating its fact
    // (lib/heat.ts; once per person per item, so a tenth share adds nothing).
    // Only an eligible account reaches this write (requireEligibleActor), so
    // only verified members earn heat (Q9). A failed credit costs the credit
    // alone, never the record.
    await db.transaction(async (tx) => {
      const { itemKind, overhypeId, aiImageId, factId } = target.values;
      const itemId = (overhypeId ?? aiImageId ?? factId)!;
      const creditedFact = await factOfItem(tx, itemKind, itemId);
      if (creditedFact !== null) {
        await creditHeatBestEffort(tx, { userId, factId: creditedFact, kind: "share", itemKind, itemId },
          (err) => logger.warn({ err, kind, id, userId }, "share_heat_credit_failed"));
      }
      await tx.insert(shareIntentsTable).values({ ...target.values, userId, platform });
    });
  } catch (err) {
    // Best-effort: the share already happened on the client. Recorded
    // server-side for visibility; 204 keeps the client's logic simple.
    logger.warn({ err, kind, id, platform, userId: req.user.id }, "share_intent_log_failed");
  }

  res.status(204).end();
});

export default router;
