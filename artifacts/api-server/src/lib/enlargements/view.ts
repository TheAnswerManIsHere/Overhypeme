/**
 * @purpose "Max it" as the owner's AI Image page reads it (Phase 17 plan 3, M10): the picture's run (none, queued, running, done or failed, with member words for a failure), whether a new run could start now and, if not, why (the size rule's answer included, with whether "Max it anyway" may lift it), and the allowance with when it renews. Read from the same rules `startEnlargement` enforces, so the button and the route never disagree.
 * @subsystem studio
 */
import type { Request, Response } from "express";
import { desc, eq } from "drizzle-orm";
import { db } from "@workspace/db";
import { pictureEnlargementsTable } from "@workspace/db/schema";
import { can, principalFromRequest } from "../featureAccess";
import type { AiImageRecord } from "../aiImages";
import { countryOf, someoneElseRefusal } from "../memberPictures/someoneElse";
import { allowanceView, enlargementAllowance, type AllowanceView } from "./allowance";
import { EnlargementRefusedError, EnlargementSourceUnreadableError, pictureRefusal, sizeVerdictFor, type EnlargementRefusal } from "./start";
import { ENLARGEMENT_FAILURES } from "./settlement";

/** Member words for a failed run: never the vendor's or the code's. */
const FAILURE_WORDS: Record<string, string> = {
  [ENLARGEMENT_FAILURES.refused]: "The upscaler wouldn't enlarge this picture.",
  [ENLARGEMENT_FAILURES.outputRefused]: "The larger picture didn't pass our checks, so it wasn't kept.",
  [ENLARGEMENT_FAILURES.paused]: "AI work was paused while this picture was being maxed.",
  [ENLARGEMENT_FAILURES.accountStopped]: "Your account's AI work was paused while this picture was being maxed.",
  [ENLARGEMENT_FAILURES.spendRefused]: "Your account has reached its limit on AI work for now.",
};
const GENERIC_FAILURE = "Something went wrong while maxing this picture.";

/** `noun` names the source: "AI Image" or "photo". */
export function enlargementFailureWords(code: string | null, noun: "AI Image" | "photo" = "AI Image"): string {
  if (code === ENLARGEMENT_FAILURES.pictureGone) return `This ${noun} changed while it was being maxed.`;
  return (code && FAILURE_WORDS[code]) || GENERIC_FAILURE;
}

export interface MaxItView {
  /** The picture's latest run, or `none`. */
  run: "none" | "queued" | "running" | "done" | "failed";
  /** Member words for a failed run; null otherwise. */
  failure: string | null;
  /** A new run could start now. */
  available: boolean;
  /** Why it could not, when it could not and the picture is not maxed or in progress. */
  reason: EnlargementRefusal | null;
  /** "Max it anyway" is offered: the only reason is `not_needed`, which a press with the override lifts (D3). */
  canOverride: boolean;
  /** The member holds `max_it`: false shows the lock and the offer. */
  entitled: boolean;
  allowance: AllowanceView | null;
}

/** The owner's view of "Max it" for their AI Image `o`. */
export async function maxItView(req: Request, o: AiImageRecord, now = new Date()): Promise<MaxItView> {
  const t = pictureEnlargementsTable;
  const [latest] = await db.select({ state: t.state, failureCode: t.failureCode }).from(t)
    .where(eq(t.imageId, o.id)).orderBy(desc(t.id)).limit(1);
  const run = latest?.state ?? "none";
  const entitled = await can(principalFromRequest(req), "max_it");
  const allowance = entitled && req.user ? await enlargementAllowance(req.user.id, db, now) : null;
  const base = { run, failure: run === "failed" ? enlargementFailureWords(latest!.failureCode) : null, entitled, allowance: allowance ? allowanceView(allowance) : null };
  if (run === "done" || run === "queued" || run === "running") return { ...base, available: false, reason: null, canOverride: false };
  const reason: EnlargementRefusal | null =
    pictureRefusal(o, req)
    ?? (!entitled ? "not_entitled" : null)
    ?? (o.someone && req.user ? await someoneElseRefusal(countryOf(req), req.user.id) : null)
    // The size rule, in the start's order (D3, Q108: 1): an AI Image is read from its stored original.
    ?? (await sizeVerdictFor(o.storagePath))?.verdict
    ?? (allowance && allowance.used >= allowance.limit ? "over_limit" : null);
  return { ...base, available: reason === null, reason, canOverride: reason === "not_needed" };
}

/**
 * The answer a refused or unreadable "Max it" press gets, on an AI Image's route and an Overhype's alike (the client
 * reads its one shape, `pictureApi.ts`): `noun` names the item. False when `err` is neither; the route rethrows.
 */
export function answerMaxItError(res: Response, err: unknown, noun: "AI Image" | "overhype"): boolean {
  if (err instanceof EnlargementSourceUnreadableError) {
    res.status(503).json({ error: "This picture can't be read just now. Try again in a moment.", code: "MAX_IT_RETRY" });
    return true;
  }
  if (!(err instanceof EnlargementRefusedError)) return false;
  if (err.reason === "not_found") { res.status(404).json({ error: `${noun === "overhype" ? "Overhype" : "AI Image"} not found` }); return true; }
  res.status(403).json({
    error: `This ${noun} can't be maxed now`,
    code: "MAX_IT_REFUSED",
    reason: err.reason,
    ...(err.reason === "not_entitled" ? { upgradeRequired: true, feature: "max_it" } : {}),
    renewsAt: err.renewsAt?.toISOString() ?? null,
  });
  return true;
}
