/**
 * @purpose Ask the AI whether a comment should be held for review, returning an assessment and writing nothing
 * @subsystem community
 *
 * Launch Phase 9, increment 1 (plan docs/plans/PLAN_PHASE9_COMMUNITY_TAKEDOWN.md,
 * *Comments*). Replaces `moderateComment`, which flagged a comment and moved
 * the fact's count itself, swallowed malformed output, and could act after a
 * person had. This returns a verdict; only the comment lifecycle acts on it.
 *
 * Every failure — a timeout, a refusal, malformed output, an outage — is
 * `unavailable`, which the lifecycle turns into a hold (Q7: 1). The screen
 * holds; it never rejects.
 */
import { callUtilityLLM, JUDGEMENT_REASONING_EFFORT } from "../utilityLLM";
import { withCostKind } from "../costLedger/context";
import { logger } from "../logger";

export type CommentAssessment =
  | { verdict: "publish"; reason: string }
  | { verdict: "hold"; reason: string }
  | { verdict: "unavailable" };

/** How long a trusted member's post waits for the screen before it is held instead. */
export const SCREEN_TIME_BUDGET_MS = 8_000;

const SYSTEM_PROMPT =
  "You screen comments for a humor website where people post playful, exaggerated boasts about each other. " +
  "Decide whether a comment can be published at once or should wait for a human moderator. " +
  "Hold it if it is spam or promotion (links, ads, contact details), harassment or threats, hate speech, sexual content, " +
  "content about a minor, personal information about someone, or anything a careful moderator would want to see first. " +
  "Be generous with jokes, rough language in a comedic context, teasing between friends, and enthusiasm. " +
  'Respond ONLY with JSON: {"hold": true or false, "reason": "one short sentence a moderator can read"}.';

async function assess(text: string): Promise<CommentAssessment> {
  const response = await withCostKind("comment_screening", () =>
    callUtilityLLM({
      maxTokens: 200,
      reasoningEffort: JUDGEMENT_REASONING_EFFORT,
      responseFormat: { type: "json_object" },
      timeoutMs: SCREEN_TIME_BUDGET_MS,
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: `Comment: ${text}` },
      ],
    }),
  );
  const raw = response.choices[0]?.message?.content;
  if (!raw) return { verdict: "unavailable" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { verdict: "unavailable" };
  }
  if (!parsed || typeof parsed !== "object") return { verdict: "unavailable" };
  const { hold, reason } = parsed as { hold?: unknown; reason?: unknown };
  if (typeof hold !== "boolean") return { verdict: "unavailable" };
  const why = typeof reason === "string" && reason.trim() ? reason.trim().slice(0, 300) : hold ? "Held by the AI screen." : "Nothing to hold.";
  return hold ? { verdict: "hold", reason: why } : { verdict: "publish", reason: why };
}

/**
 * The screen's assessment of `text`, within the time budget. Never throws:
 * anything other than a well-formed answer in time is `unavailable`.
 */
export async function assessComment(text: string): Promise<CommentAssessment> {
  let timer: NodeJS.Timeout | undefined;
  try {
    const timeout = new Promise<CommentAssessment>((resolve) => {
      timer = setTimeout(() => resolve({ verdict: "unavailable" }), SCREEN_TIME_BUDGET_MS + 500);
    });
    return await Promise.race([assessImpl(text), timeout]);
  } catch (err) {
    logger.warn({ errType: err instanceof Error ? err.name : typeof err, textLength: text.length }, "[comments] screen unavailable");
    return { verdict: "unavailable" };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

let assessImpl: (text: string) => Promise<CommentAssessment> = assess;
/** Test seam: force a verdict, a delay or a failure without a live model. Reset in afterEach. */
export function __setCommentAssessorForTest(fn: ((text: string) => Promise<CommentAssessment>) | null): void {
  assessImpl = fn ?? assess;
}
