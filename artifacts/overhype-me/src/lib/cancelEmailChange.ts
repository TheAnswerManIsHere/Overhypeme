/**
 * @purpose Asks the server to cancel the account's pending email change and says truthfully what happened (Issue #2083): cancelled, nothing was waiting (or its link had already been opened) with the address the account has now, a different account signed in since, or a failure worded by the failure-copy table.
 * @subsystem accounts-auth
 */
import { failureCopy, failureOf } from "@/lib/failure-copy";

export type CancelEmailChangeResult =
  | { kind: "cancelled" | "notWaiting"; email: string | null }
  | { kind: "otherAccount" | "failed"; message: string };

const FAILED = { fallback: "We couldn't cancel the change. Try again." };

/** `accountId` is the account whose notice was pressed; the server cancels nothing when someone else is signed in. */
export async function cancelEmailChange(accountId: string): Promise<CancelEmailChangeResult> {
  try {
    const res = await fetch(`${import.meta.env.BASE_URL ?? "/"}api/users/me/email-change/cancel`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accountId }),
    });
    const body = (await res.json().catch(() => null)) as { cancelled?: unknown; email?: unknown } | null;
    if (res.ok && typeof body?.cancelled === "boolean") {
      return { kind: body.cancelled ? "cancelled" : "notWaiting", email: typeof body.email === "string" ? body.email : null };
    }
    const failure = failureOf(res.status, body);
    return { kind: failure.code === "ACCOUNT_CHANGED" ? "otherAccount" : "failed", message: failureCopy(failure, FAILED) };
  } catch (err) {
    return { kind: "failed", message: failureCopy(err, FAILED) };
  }
}
