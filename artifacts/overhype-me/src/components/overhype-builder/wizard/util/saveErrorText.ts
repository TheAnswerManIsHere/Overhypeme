/**
 * @purpose The words a failed Overhype save shows the member (#1357; Phase 17, increment 1): worded by the failure-copy table from the answer's code and status, or the refusal's declared member-facing text — never the server's `error` or a raw code such as `render_failed`.
 * @subsystem studio
 */
import { failureCopy, failureOf } from "@/lib/failure-copy";

const SAVE_FAILED = { fallback: "We couldn't save your Overhype. Try saving again." };

export function saveErrorText(body: unknown, status: number): string {
  return failureCopy(failureOf(status, body), SAVE_FAILED);
}

/** The words for whatever a save threw: a refused answer or a dropped connection. */
export function saveFailureText(err: unknown): string {
  return failureCopy(err, SAVE_FAILED);
}
