/**
 * @purpose The codes a member's AI picture can end with, and the words a member reads for each (launch Phase 7, increment 2): one table, beside the codes, so a code added without its words is a type error rather than a silent "something went wrong".
 * @subsystem visual-pipeline
 */
import { ENGINE_REFUSED_ERROR_CODE } from "../imagePromptAttempts";
import { AI_ACCOUNT_STOPPED_CODE } from "@workspace/api-zod";
import { AI_PAUSED_ERROR_CODE } from "../costLedger/pause";

/** The output check refused the finished picture: quarantined, never delivered, its credit returned. */
export const OUTPUT_REFUSED_ERROR_CODE = "output_refused";
/** The spend backstop retired by Issue #2071 refused a paid call: kept for pictures that ended with it. */
export const SPEND_BACKSTOP_ERROR_CODE = "spend_backstop";
/** The recovery pass found the picture stranded or past its deadline. */
export const STRANDED_ERROR_CODE = "member_picture_stranded";
/** It finished after the recovery pass had stopped it and returned its credit. */
export const LATE_AFTER_RETURN_ERROR_CODE = "member_picture_returned";

/**
 * Each entry says what happened to this one picture, in the past tense: the
 * Library replays a failed picture's words for a day after it ended, so words
 * describing a passing state of the service ("are paused… try again later")
 * would read, hours after a resume, as that state still holding. The live
 * refusal at admission keeps its own present-tense words (`AI_PAUSED_MEMBER_MESSAGE`).
 */
const WORDS: Readonly<Record<string, string>> = {
  [ENGINE_REFUSED_ERROR_CODE]: "The image engine would not draw this scene from this photo. Try another photo, look or gag.",
  [OUTPUT_REFUSED_ERROR_CODE]: "This picture didn't pass our content check, so it can't be used.",
  [SPEND_BACKSTOP_ERROR_CODE]: "Pictures were temporarily unavailable for this account, so this one wasn't drawn.",
  // Paid AI work is paused (the stop or the tripwire, launch Phase 11): the picture ended and its credit returned.
  [AI_PAUSED_ERROR_CODE]: "AI pictures were paused when this one was asked for, so it wasn't drawn.",
  // Its account was stopped, or turned off, while it was being drawn (Issue #2071).
  [AI_ACCOUNT_STOPPED_CODE]: "Your account's AI work was paused while this one was being drawn, so it wasn't finished.",
  [STRANDED_ERROR_CODE]: "This picture took too long to draw, so it was stopped.",
  [LATE_AFTER_RETURN_ERROR_CODE]: "This picture took too long to draw, so it was stopped.",
  render_input_invalid: "This picture could not be drawn from what was saved for it.",
  vendor_request_rejected: "The image engine rejected the request for this picture.",
};

/** A failed picture's reason, in words a member can act on; never an engine's internals. */
export function memberFailureWords(code: string | null): string {
  return (code && WORDS[code]) ?? "Something went wrong while drawing this picture.";
}
