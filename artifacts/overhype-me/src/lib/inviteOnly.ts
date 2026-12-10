/**
 * @purpose What the web app knows about the invite gate (launch Phase 18, increment 1): the code the server refuses an account in without an invite with, the screen the app answers it with, and a listener any request refused with that code notifies, so a signed-in uninvited account that tries to contribute is shown the invite-only screen; a refused sign-up shows its own message on its own form instead.
 * @subsystem accounts-auth
 */

/** The code the server answers with, at sign-up and at the verified-actor gate (api-server `lib/seedParticipation.ts`). */
export const INVITE_REQUIRED_CODE = "INVITE_REQUIRED";

/** The screen an uninvited account is shown when refused. */
export const INVITE_ONLY_PATH = "/account/invite-only";

const listeners = new Set<() => void>();

export function onInviteRefusal(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Reads an API response for the invite refusal without consuming it: the caller still reads the original. */
export async function inspectForInviteRefusal(response: Response): Promise<void> {
  if (response.status !== 403) return;
  try {
    const body = (await response.clone().json()) as { code?: unknown };
    if (body?.code === INVITE_REQUIRED_CODE) for (const l of listeners) l();
  } catch {
    /* not JSON: not ours */
  }
}
