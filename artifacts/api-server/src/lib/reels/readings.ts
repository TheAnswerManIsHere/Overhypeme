/**
 * @purpose PROTOTYPE (Issue #2235): the announcer's readings of a fact for one video gag. A reading is saved before it is asked for and asked for once per press; its sound and its words' times are kept, and pacing and captions are worked out from them for free.
 * @subsystem visual-pipeline
 *
 * It takes a few seconds and about two cents, so it runs in this process
 * rather than the job queue (a shortcut, in the feature's LEDGER.md): a
 * server stopped meanwhile leaves a reading that never comes, which reads as
 * failed after a while and is never asked for again by itself.
 */
import { and, desc, eq } from "drizzle-orm";
import { db } from "@workspace/db";
import { factsTable, reelGagsTable, reelReadingsTable, reelTakesTable, type ReelReadingRow } from "@workspace/db/schema";
import { resolveIdentityForms, type ResolvedIdentityForms } from "@workspace/api-zod";
import { REEL_STAR_NAME, type ReelStar } from "@workspace/api-zod/reelDirection";
import {
  REEL_VOICE_ENDPOINT, REEL_VOICE_NAME, reelLineWords, reelReadingPriceUsd, reelScript, reelSpokenWords,
  type ReelMark, type ReelReadingView, type ReelScript, type ReelSpokenWord,
} from "@workspace/api-zod/reelVoice";
import { withCostContext } from "../costLedger/context";
import { aiPauseReasonOf } from "../costLedger/pause";
import { falContentRefusal, falPermanentRejection } from "../falClient";
import { FAL_PENDING_STATUSES, FalHttpError, renderFal } from "../renderFalTransport";
import { downloadToBuffer } from "../imageEngineRequest";
import { ObjectStorageService } from "../objectStorage";
import { logger } from "../logger";
import { ReelRefused } from "./takes";

const storage = new ObjectStorageService();
const POLL_MS = 700;
const GIVE_UP_MS = 2 * 60_000;
/** How expressive: the setting of the reading David chose. */
const STABILITY = 0.3;

export const starForms = (star: ReelStar): ResolvedIdentityForms =>
  resolveIdentityForms(REEL_STAR_NAME, star === "male" ? "he/him" : star === "female" ? "she/her" : "they/them");

const view = (r: ReelReadingRow): ReelReadingView => {
  const lost = r.status === "asking" && Date.now() - r.createdAt.getTime() > GIVE_UP_MS + 30_000;
  return {
    id: r.id, gagId: r.gagId, marks: r.marks as ReelMark[], text: r.script, words: r.words as ReelSpokenWord[], createdAt: r.createdAt.toISOString(),
    status: lost ? "failed" : r.status, error: lost ? "The server stopped before this reading arrived. Ask for another." : r.error,
  };
};

export const listReadings = async (gagId: number): Promise<ReelReadingView[]> =>
  (await db.select().from(reelReadingsTable).where(eq(reelReadingsTable.gagId, gagId)).orderBy(desc(reelReadingsTable.id)).limit(100)).map(view);

export async function readingAudioPath(id: number): Promise<string | null> {
  const [r] = await db.select({ path: reelReadingsTable.audioPath }).from(reelReadingsTable).where(eq(reelReadingsTable.id, id)).limit(1);
  return r?.path ?? null;
}

/** The fact's template and whose name it is read with: the star of the chosen clip. */
async function lineOf(gagId: number): Promise<{ template: string; star: ReelStar } | null> {
  const [r] = await db.select({ template: factsTable.text, star: reelGagsTable.star, chosen: reelTakesTable.star }).from(reelGagsTable)
    .innerJoin(factsTable, eq(factsTable.id, reelGagsTable.factId)).leftJoin(reelTakesTable, eq(reelTakesTable.id, reelGagsTable.chosenTakeId))
    .where(eq(reelGagsTable.id, gagId)).limit(1);
  return r ? { template: r.template, star: (r.chosen ?? r.star) as ReelStar } : null;
}

/** Ask for a reading. A key already used answers with the reading it made. Null when the fact is gone. */
export async function askReading(input: { gagId: number; marks: ReelMark[]; clientKey: string }): Promise<ReelReadingView | null> {
  const line = await lineOf(input.gagId);
  if (!line) return null;
  const script = reelScript(reelLineWords(line.template, starForms(line.star)), input.marks);
  if (script.text.length > 5000) throw new ReelRefused("This fact is too long for the voice.");
  const [made] = await db.insert(reelReadingsTable).values({ ...input, script: script.text }).onConflictDoNothing({ target: reelReadingsTable.clientKey }).returning();
  if (!made) {
    const [earlier] = await db.select().from(reelReadingsTable).where(eq(reelReadingsTable.clientKey, input.clientKey)).limit(1);
    return view(earlier!);
  }
  void withCostContext({ kind: "reel_builder", estimateUsd: reelReadingPriceUsd(script.text) }, () => run(made.id, script)).catch(async (err: unknown) => {
    logger.warn({ err, readingId: made.id }, "[reels] a reading failed");
    await finish(made.id, { status: "failed", error: reason(err) }).catch((e: unknown) => logger.warn({ err: e, readingId: made.id }, "[reels] a failed reading could not be recorded"));
  });
  return view(made);
}

const finish = (id: number, patch: Partial<ReelReadingRow>) => db.update(reelReadingsTable).set(patch).where(and(eq(reelReadingsTable.id, id), eq(reelReadingsTable.status, "asking")));

class ReadingError extends Error {}
function reason(err: unknown): string {
  if (err instanceof ReadingError) return err.message;
  if (aiPauseReasonOf(err)) return "AI work is paused, so nothing was sent.";
  const refused = falContentRefusal(err) ?? falPermanentRejection(err);
  if (refused) return `The voice could not read this (${refused}).`;
  if (err instanceof FalHttpError && err.status < 500) return `fal turned the request away (${err.status}), so nothing was read.`;
  return "The voice did not answer. Nothing is asked again by itself.";
}

async function run(id: number, script: ReelScript): Promise<void> {
  const requestId = await renderFal().submit(REEL_VOICE_ENDPOINT, { text: script.text, voice: REEL_VOICE_NAME, stability: STABILITY, timestamps: true });
  await finish(id, { requestId });
  const until = Date.now() + GIVE_UP_MS;
  while (FAL_PENDING_STATUSES.has(await renderFal().status(REEL_VOICE_ENDPOINT, requestId))) {
    if (Date.now() > until) throw new ReadingError("The voice took too long. Ask for another reading.");
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
  const out = (await renderFal().result(REEL_VOICE_ENDPOINT, requestId)) as { audio?: { url?: unknown }; timestamps?: unknown } | null;
  if (typeof out?.audio?.url !== "string") throw new ReadingError("The voice answered without any sound.");
  const words = reelSpokenWords(out.timestamps, script.spoken);
  if (!words) throw new ReadingError("The voice's word times did not match the fact, so it cannot be paced or captioned. Ask for another reading.");
  const audioPath = await storage.uploadObjectBuffer({ subPath: `reel-readings/${id}.mp3`, buffer: await downloadToBuffer(out.audio.url), contentType: "audio/mpeg" });
  await finish(id, { status: "done", audioPath, words });
}
