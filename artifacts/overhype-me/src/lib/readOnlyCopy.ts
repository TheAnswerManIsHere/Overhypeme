/**
 * @purpose The read-only pause's code and refusal wording, with no behaviour, so the failure-copy table can word a refusal without depending on readOnlyNotice's state (which tests replace); readOnlyNotice re-exports them.
 * @subsystem operations
 */

/** The code the server's read-only gate answers with (api-server `lib/readOnlyMode.ts`). */
export const READ_ONLY_CODE = "READ_ONLY_MODE";

/** The title of the toast shown when an action is refused (David, #1109 Q32). */
export const READ_ONLY_REFUSED_TITLE = "Overhype.me is undergoing maintenance";

/** The text under that title (David, #1109 Q32). */
export const READ_ONLY_REFUSED_MESSAGE =
  "Real men get pedicures. We can't process any data until we're done waiting for our toes to dry. Try again in a few minutes.";

/** Title and text as one message, for a form that shows an error without a title. */
export const READ_ONLY_REFUSED_FULL = `${READ_ONLY_REFUSED_TITLE}. ${READ_ONLY_REFUSED_MESSAGE}`;

/** Whether an answer is the read-only gate's refusal: a 503 carrying READ_ONLY_CODE. */
export function isReadOnlyAnswer(status: unknown, body: unknown): boolean {
  return status === 503 && !!body && typeof body === "object" && (body as { code?: unknown }).code === READ_ONLY_CODE;
}
