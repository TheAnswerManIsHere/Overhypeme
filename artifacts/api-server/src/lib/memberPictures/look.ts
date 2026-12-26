/**
 * @purpose One look at a member's finished AI Image by the utility model, for where its heads and speech bubbles are, so the caption can open clear of them (plan PLAN_ONE_BUILDER.md, increment 7). Optional in every way: whatever goes wrong, the picture is delivered without boxes and its caption opens where it always has.
 * @subsystem visual-pipeline
 */
import { and, eq, isNull } from "drizzle-orm";
import { zodResponseFormat } from "openai/helpers/zod";
import { z } from "zod";
import { db } from "@workspace/db";
import { imagePromptAttemptsTable, type ImagePromptAttempt } from "@workspace/db/schema";
import type { PictureBox, VisualPromptStrategyOverride } from "@workspace/api-zod";
import { withCostContext } from "../costLedger/context";
import { withOwnPauseWitness } from "../costLedger/pause";
import { openAiAnswerCost } from "../costLedger/pricing";
import { publishedDescriptions } from "../gags/descriptions";
import { drewGagOf } from "../gags/gagStore";
import { fencedTransaction, jobTimeLeftMs, rethrowIfOwnershipLost } from "../jobFence";
import { logger } from "../logger";
import { recordCost } from "../memberCosts";
import { renderPersonalized } from "../renderCanonical";
import { callUtilityLLM, JUDGEMENT_REASONING_EFFORT, resolveLLMSettings, withoutLlmRetries } from "../utilityLLM";
import { PICTURE_DEADLINE_MS } from "./deadline";

/** The whole step's limit, from reading the description to the answer: a member is waiting for their picture. */
export const LOOK_LIMIT_MS = 10_000;
/** Kept free before the job's own limit and the picture's deadline, to store and deliver in. */
const DELIVERY_RESERVE_MS = 30_000;
/** Less time than this and nothing is sent: no answer would arrive in it. */
const LEAST_USEFUL_MS = 1_000;
/** More boxes than any real picture has is an answer not worth trusting. */
export const MAX_BOXES = 60;
const LOOK_MAX_TOKENS = 3_000;
/** The structured answer's name, which the acceptance server's scripted look is told apart by. */
export const LOOK_SCHEMA_NAME = "picture_layout";

const answerSchema = z.object({
  items: z.array(z.object({
    kind: z.enum(["star_head", "head", "bubble"]),
    /** [top, left, bottom, right], each 0 to 1000. */
    box_2d: z.array(z.number()),
  })),
});

/** The boxes in the model's answer, as fractions of the picture; null when any part of it cannot be right. */
export function readBoxes(raw: string): PictureBox[] | null {
  let json: unknown;
  try { json = JSON.parse(raw); } catch { return null; }
  const parsed = answerSchema.safeParse(json);
  if (!parsed.success || parsed.data.items.length > MAX_BOXES) return null;
  const boxes: PictureBox[] = [];
  for (const { kind, box_2d } of parsed.data.items) {
    if (box_2d.length !== 4 || box_2d.some((n) => !Number.isFinite(n) || n < 0 || n > 1000)) return null;
    const [y0, x0, y1, x1] = box_2d.map((n) => n / 1000) as [number, number, number, number];
    if (x1 <= x0 || y1 <= y0) return null;
    boxes.push({ kind: kind === "star_head" ? "star" : kind, x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
  }
  return boxes.filter((b) => b.kind === "star").length > 1 ? null : boxes;
}

/** What the picture shows, as it was drawn, with its star called THE STAR: never a name. */
async function sceneOf(attempt: ImagePromptAttempt): Promise<string> {
  const content = drewGagOf(attempt.factEnrichmentSnapshot) as VisualPromptStrategyOverride | undefined;
  const reviewed = attempt.gagId == null ? undefined
    : (await publishedDescriptions([{ gagId: attempt.gagId, approvedContent: content }])).get(attempt.gagId);
  return renderPersonalized(reviewed ?? content?.coreSceneOverride?.trim() ?? "", "THE STAR", "they/them");
}

const promptFor = (scene: string): string => [
  scene && `The picture shows this scene: "${scene}"`,
  // A background crowd listed head by head ran past the token limit, and small heads move no caption.
  "Find every speech bubble or thought bubble, and the largest heads, of people or animals: at most eight, and never a small head in a background crowd.",
  scene && "Decide from what each one is doing which head is THE STAR's: that one is \"star_head\", there is at most one, and it is listed whatever its size.",
  "Never say who anyone is.",
  "Return JSON: {\"items\":[{\"kind\":\"star_head\"|\"head\"|\"bubble\",\"box_2d\":[ymin,xmin,ymax,xmax]}]} with coordinates from 0 to 1000.",
].filter(Boolean).join(" ");

/** How long the look may take now: nothing where storing and delivering would be put at risk. */
function timeAllowed(attempt: Pick<ImagePromptAttempt, "createdAt">): number {
  const deadline = attempt.createdAt.getTime() + PICTURE_DEADLINE_MS - Date.now();
  return Math.min(LOOK_LIMIT_MS, jobTimeLeftMs() - DELIVERY_RESERVE_MS, deadline - DELIVERY_RESERVE_MS);
}

/** Mark the look as made, before it is sent: a run that finds the mark never asks again. */
async function claimLook(attemptId: number): Promise<boolean> {
  const rows = await fencedTransaction(db, (tx) => tx.update(imagePromptAttemptsTable)
    .set({ memberLookClaimedAt: new Date() })
    .where(and(eq(imagePromptAttemptsTable.id, attemptId), isNull(imagePromptAttemptsTable.memberLookClaimedAt)))
    .returning({ id: imagePromptAttemptsTable.id }));
  return rows.length > 0;
}

/**
 * Look once at a finished member picture. Null means "not known": the claim was
 * already made, no time was left, spending was stopped, or the answer failed,
 * was late or could not be right. An empty list means nothing was found. Only
 * the loss of the job itself is thrown.
 */
export async function lookAtPicture(attempt: ImagePromptAttempt, picture: { bytes: Buffer; mimeType: string }): Promise<PictureBox[] | null> {
  const started = Date.now();
  const allowed = timeAllowed(attempt);
  const said = (outcome: string, boxes: PictureBox[] | null, err?: unknown): PictureBox[] | null => {
    logger[boxes ? "info" : "warn"]({ attemptId: attempt.id, outcome, boxes: boxes?.length ?? null, ms: Date.now() - started, ...(err ? { err } : {}) }, "[memberPictures] the look at a finished picture");
    return boxes;
  };
  if (allowed < LEAST_USEFUL_MS) return said("no time", null);
  const left = (): number => started + allowed - Date.now();
  const work = async (): Promise<PictureBox[] | null> => {
    const scene = await sceneOf(attempt);
    if (left() < LEAST_USEFUL_MS) return said("late", null);
    if (!(await claimLook(attempt.id))) return said("already asked", null);
    if (left() < LEAST_USEFUL_MS) return said("late", null);
    const response = await withoutLlmRetries(() => callUtilityLLM({
      temperature: 0,
      maxTokens: LOOK_MAX_TOKENS,
      reasoningEffort: JUDGEMENT_REASONING_EFFORT,
      timeoutMs: left(),
      responseFormat: zodResponseFormat(answerSchema, LOOK_SCHEMA_NAME),
      messages: [{
        role: "user",
        content: [
          { type: "text", text: promptFor(scene) },
          { type: "image_url", image_url: { url: `data:${picture.mimeType};base64,${picture.bytes.toString("base64")}` } },
        ],
      }],
    }));
    const { model } = await resolveLLMSettings();
    const { usd } = openAiAnswerCost("chat", model, response, false);
    await recordCost({
      userId: attempt.userId!, jobType: "image", endpointId: model, unitPriceAtCreation: usd, billingUnits: 1, computedCostUsd: usd,
      pricingFetchedAt: new Date(), jobReferenceId: `look:${attempt.id}`, isEstimated: true,
    });
    if (left() <= 0) return null;
    const boxes = readBoxes(response.choices[0]?.message?.content ?? "");
    return said(boxes ? "answered" : "unusable answer", boxes);
  };
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<PictureBox[] | null>((resolve) => { timer = setTimeout(() => resolve(said("late", null)), allowed); });
  try {
    // The site's own cost, whoever paid for the picture, and a stop it meets is its own.
    return await Promise.race([
      withOwnPauseWitness(() => withCostContext({ kind: "member_picture", funding: "unpaid", accountId: attempt.userId! }, work)),
      late,
    ]);
  } catch (err) {
    rethrowIfOwnershipLost(err);
    return said("failed", null, err);
  } finally {
    clearTimeout(timer);
  }
}
