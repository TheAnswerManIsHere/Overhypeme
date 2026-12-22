/**
 * @purpose The words and codes a member meets when their own account's AI work is stopped for the day, or turned off by an administrator: one source for the server's refusals and the web app
 * @subsystem cost-ledger
 *
 * Plan docs/plans/PLAN_AI_SPEND_ALERT.md (Issue #2071). Kept apart from the
 * site's own pause: "paused for a moment" would be wrong here, and the member
 * needs to know their Hypium is untouched and when it works again.
 */
/** The account reached its daily stop: works again on the next UTC day. */
export const AI_ACCOUNT_STOPPED_CODE = "ai_account_stopped";
export const AI_ACCOUNT_STOPPED_MESSAGE =
  "Your account has used an unusual amount of AI today, so new AI work is paused until tomorrow. Your Hypium is untouched.";
/** The account's daily stop is set to 0: no AI work until an administrator changes it. */
export const AI_ACCOUNT_OFF_CODE = "ai_account_off";
export const AI_ACCOUNT_OFF_MESSAGE = "AI work is turned off for your account. Contact support if you think that's a mistake.";

export type AiAccountRefusalCode = typeof AI_ACCOUNT_STOPPED_CODE | typeof AI_ACCOUNT_OFF_CODE;

/** The member's words for each code. */
export const AI_ACCOUNT_REFUSALS: Readonly<Record<AiAccountRefusalCode, string>> = {
  [AI_ACCOUNT_STOPPED_CODE]: AI_ACCOUNT_STOPPED_MESSAGE,
  [AI_ACCOUNT_OFF_CODE]: AI_ACCOUNT_OFF_MESSAGE,
};

export function isAiAccountRefusal(code: unknown): code is AiAccountRefusalCode {
  return typeof code === "string" && Object.hasOwn(AI_ACCOUNT_REFUSALS, code);
}
