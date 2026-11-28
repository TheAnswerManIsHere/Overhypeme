/**
 * @purpose The words a failed meme save shows the member (#1357): the server's `message` when it sends one, its `error` when that is already a sentence, and otherwise a plain "try again" — never a raw code such as `render_failed`.
 * @subsystem studio
 */

const FALLBACK = "We couldn't save your meme. Try saving again.";

/** A machine code: lower-case words joined by underscores, with no spaces. */
const CODE = /^[a-z0-9]+(?:_[a-z0-9]+)*$/;

export function saveErrorText(body: unknown, _status: number): string {
  if (!body || typeof body !== "object") return FALLBACK;
  const { message, error } = body as { message?: unknown; error?: unknown };
  if (typeof message === "string" && message.trim()) return message;
  if (typeof error === "string" && error.trim() && !CODE.test(error.trim())) return error;
  return FALLBACK;
}
