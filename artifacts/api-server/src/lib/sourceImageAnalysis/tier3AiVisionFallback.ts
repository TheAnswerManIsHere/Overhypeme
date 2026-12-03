/**
 * Tier-3 AI vision fallback — escalation classifier.
 *
 * Fires only when Tier-1+Tier-2 produce an ambiguous, low-confidence, or
 * multi-subject result. Uses OpenAI Vision via the shared utility-LLM
 * wrapper with Structured Outputs so the response is always well-formed.
 *
 * Sampling: temperature 0.0, max_tokens 400. The classifier returns ONE
 * structured JSON object; no creative range needed.
 *
 * System prompt `fact_source_classifier_system`, set in code (codeOwnedPrompts.ts).
 * The active utility LLM (model + temperature defaults) is shared with
 * fact-enrichment / visual-preview via `callUtilityLLM`.
 *
 * @purpose Tier-3 classifier: asks the shared utility LLM, with a code-owned system prompt and a structured-output schema, for a SourceImageAnalysis-shaped verdict on an image URL; the analyzer calls it only on escalation.
 * @subsystem visual-pipeline
 */

import { zodResponseFormat } from "openai/helpers/zod";
import { z } from "zod";
import {
  SOURCE_SUBJECT_KIND_VALUES,
  SUBJECT_RENDER_MODE_VALUES,
  CLASSIFICATION_CONFIDENCE_VALUES,
  type SourceImageAnalysis,
  SOURCE_IMAGE_ANALYZER_VERSION,
} from "@workspace/api-zod";
import { callUtilityLLM, JUDGEMENT_REASONING_EFFORT } from "../utilityLLM";
import { getFactSourceClassifierSystem } from "../imagePromptConfig";
import { logger } from "../logger";

export const TIER3_TEMPERATURE = 0;
export const TIER3_MAX_TOKENS = 400;

/** Strict wire schema for the AI vision classifier output. */
const tier3WireSchema = z.object({
  subjectKind: z.enum(SOURCE_SUBJECT_KIND_VALUES),
  confidence: z.enum(CLASSIFICATION_CONFIDENCE_VALUES),
  hasUsableHumanFace: z.boolean(),
  hasUsableSubject: z.boolean(),
  subjectCount: z.number(),
  subjectDescription: z.string(),
  suggestedRenderMode: z.enum(SUBJECT_RENDER_MODE_VALUES),
  warnings: z.array(z.string()),
  // The child reading (plan PLAN_FRIEND_PHOTO_PROTECTIONS.md, intent 4; Q44: 1).
  // The line it draws is the system prompt's (imagePromptConfig.ts), set in code.
  plainlyChild: z.boolean(),
});

export class Tier3VisionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "Tier3VisionError";
  }
}

/**
 * How lasting a failed photo check is (Issue #1204, item 3):
 *  - `lasting`: the model was reached and refused THIS photo as an image it
 *    cannot open or read (a 400 about the image itself). Asking again with
 *    the same photo gets the same answer; another photo may work.
 *  - `passing`: anything else — a rejected key, a withdrawn model, a rate
 *    limit, an outage, a timeout, a malformed answer. Nothing about the photo
 *    is known, and the same photo may pass once the check works again.
 * A download timeout is passing even though it names the image: our storage
 * may have been slow for a moment.
 */
export type PhotoCheckFailureKind = NonNullable<SourceImageAnalysis["checkFailure"]>;

/** OpenAI's codes for an image it was handed but cannot open or read. */
const LASTING_IMAGE_CODES = new Set(["invalid_image_url", "invalid_image", "invalid_image_format", "image_parse_error"]);

export function photoCheckFailureKind(err: unknown): PhotoCheckFailureKind {
  const e = err as { status?: unknown; code?: unknown; message?: unknown } | null;
  if (!e || e.status !== 400) return "passing";
  const code = typeof e.code === "string" ? e.code : "";
  const message = typeof e.message === "string" ? e.message : "";
  if (/timeout|timed out/i.test(message)) return "passing";
  return LASTING_IMAGE_CODES.has(code) ? "lasting" : "passing";
}

/**
 * Classify the image at `imageUrl` via OpenAI vision. Returns a partial
 * `SourceImageAnalysis` (the analyzer wraps it with classificationMethod +
 * analyzerVersion). Throws Tier3VisionError on parse / network failure.
 */
export async function runTier3AiVisionFallback(imageUrl: string): Promise<
  Omit<SourceImageAnalysis, "classificationMethod" | "analyzerVersion" | "sourceImageSha256" | "detections">
> {
  const systemPrompt = await getFactSourceClassifierSystem();

  const response = await callUtilityLLM({
    temperature: TIER3_TEMPERATURE,
    maxTokens: TIER3_MAX_TOKENS,
    reasoningEffort: JUDGEMENT_REASONING_EFFORT,
    responseFormat: zodResponseFormat(tier3WireSchema, "source_image_classification"),
    messages: [
      { role: "system", content: systemPrompt },
      {
        role: "user",
        content: [
          { type: "text", text: "Classify the main visual subject of this image for meme protagonist routing. Return structured JSON only." },
          { type: "image_url", image_url: { url: imageUrl } },
        ] as unknown as string, // OpenAI SDK types accept content blocks; cast for utility-LLM signature
      },
    ],
  });

  const raw = response.choices[0]?.message?.content ?? "";
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Tier3VisionError(`tier3 returned non-JSON content: ${raw.slice(0, 200)}`);
  }
  const result = tier3WireSchema.safeParse(parsed);
  if (!result.success) {
    logger.warn({ issues: result.error.issues, raw }, "[tier3AiVision] schema validation failed");
    throw new Tier3VisionError(`tier3 schema validation failed: ${result.error.issues.map((i) => i.message).join("; ")}`);
  }
  return result.data;
}

export { SOURCE_IMAGE_ANALYZER_VERSION };
