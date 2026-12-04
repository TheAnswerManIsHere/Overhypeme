/**
 * A failed picture's words are a record of what happened to that picture, and
 * they are read long after it ended: the Library lists every picture that
 * failed in the last day with them. So none may describe a passing state of
 * the service as if it held now ("AI pictures are paused… try again later"),
 * which reads, hours after a resume, as a pause still on.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { memberFailureWords, SPEND_BACKSTOP_ERROR_CODE } from "../lib/memberPictures/failures";
import { AI_PAUSED_ERROR_CODE } from "../lib/costLedger/pause";

describe("a failed picture's words", () => {
  it("a picture the pause ended reads as history, not as a pause still on", () => {
    const words = memberFailureWords(AI_PAUSED_ERROR_CODE);
    assert.match(words, /were paused/);
    assert.doesNotMatch(words, /\bare paused\b|try again later/i);
  });

  it("a picture the spend backstop ended reads as history too", () => {
    const words = memberFailureWords(SPEND_BACKSTOP_ERROR_CODE);
    assert.match(words, /were temporarily unavailable/);
    assert.doesNotMatch(words, /\bare temporarily\b|try again later/i);
  });

  it("no code's words describe the service's state in the present tense", () => {
    for (const code of [AI_PAUSED_ERROR_CODE, SPEND_BACKSTOP_ERROR_CODE, "output_refused", "member_picture_stranded", "member_picture_returned", "engine_refused", "render_input_invalid", "vendor_request_rejected", null]) {
      assert.doesNotMatch(memberFailureWords(code), /\b(are|is) (paused|temporarily unavailable)\b|try again later/i, String(code));
    }
  });
});
