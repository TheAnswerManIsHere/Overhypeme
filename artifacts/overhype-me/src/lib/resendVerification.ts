/**
 * @purpose Asks the server to send another verification email and says truthfully whether it did (#1109 D8): every resend button used to claim the email was sent whatever the server answered, including while the site was paused.
 * @subsystem accounts
 */
import { failureCopy, failureOf } from "@/lib/failure-copy";

export interface ResendResult {
  sent: boolean;
  /**
   * The address is already verified, so nothing was sent (#884). The server
   * answers this only to an `ifNoneOut` request; the caller moves the person
   * on rather than claiming a link.
   */
  verified?: true;
  /** What to tell the visitor: the confirmation, or why nothing was sent. */
  message: string;
}

export const RESEND_SENT_MESSAGE = "A new verification email has been sent. Please check your inbox.";
const RESEND_FAILED_MESSAGE = "We couldn't send the email. Please try again in a moment.";

/** `ifNoneOut`: send only when no unexpired link is already out (the check-email page's arrival send). */
export async function resendVerification(options: { ifNoneOut?: boolean } = {}): Promise<ResendResult> {
  try {
    const res = await fetch(`${import.meta.env.BASE_URL ?? "/"}api/auth/resend-verification`, {
      method: "POST",
      credentials: "include",
      ...(options.ifNoneOut ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ifNoneOut: true }) } : {}),
    });
    const body = await res.json().catch(() => null);
    if (res.ok) {
      // The server says "verified" for an already-verified address, whichever way it was asked (Phase 17, increment 1).
      if ((body as { status?: unknown } | null)?.status === "verified") {
        return { sent: false, verified: true, message: "Your email is already verified." };
      }
      return { sent: true, message: RESEND_SENT_MESSAGE };
    }
    // Worded by the failure-copy table (the read-only pause, a refusal's member-facing reason), never the server's error.
    return { sent: false, message: failureCopy(failureOf(res.status, body), { fallback: RESEND_FAILED_MESSAGE }) };
  } catch (err) {
    return { sent: false, message: failureCopy(err, { fallback: RESEND_FAILED_MESSAGE }) };
  }
}
