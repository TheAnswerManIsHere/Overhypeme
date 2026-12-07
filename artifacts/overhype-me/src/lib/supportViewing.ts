/**
 * @purpose The support credential of sign in as a member (plan PLAN_ADMIN_USERS_SUPPORT.md, increment 5), held per tab in sessionStorage so every request this document makes carries it (main.tsx's fetch interceptor sends it as X-Support-Viewing, and sends no Bearer beside it); entering and leaving are full page loads that discard all client state (rule 7). startViewing asks for a credential, holds it, confirms it with the server, and loads the page as the member; a definite refusal, or a browser that cannot hold it, leaves the admin themselves and says so, while an outcome nobody knows keeps the credential so the bar can read the truth and Exit. exitViewing ends the viewing, restores the admin (storing a Bearer token when that is how this browser signs in), drops the credential once the server has answered, and loads the admin's page.
 * @subsystem accounts-auth
 */
import { readBearerToken, storeBearerToken } from "./bearerToken";

export const SUPPORT_VIEWING_HEADER = "X-Support-Viewing";
const KEY = "support_viewing";

export function readSupportCredential(): string | null {
  try { return sessionStorage.getItem(KEY); } catch { return null; }
}

function holdCredential(credential: string): boolean {
  try {
    sessionStorage.setItem(KEY, credential);
    return sessionStorage.getItem(KEY) === credential;
  } catch {
    return false;
  }
}

export function dropSupportCredential(): void {
  try { sessionStorage.removeItem(KEY); } catch { /* nothing held */ }
}

/** True when this tab is viewing as a member (or was, until it leaves). */
export function isViewingAsMember(): boolean {
  return readSupportCredential() !== null;
}

async function errorOf(res: Response, fallback: string): Promise<string> {
  try {
    const body = (await res.json()) as { error?: string };
    return body.error ?? fallback;
  } catch {
    return fallback;
  }
}

/**
 * Starts a viewing of `memberId`. Resolves with an error in words when it did
 * not start (the admin is still signed in as themselves); on success the page
 * is already loading as the member.
 */
export async function startViewing(memberId: string, landing = "/profile"): Promise<string | null> {
  const res = await fetch(`/api/admin/users/${encodeURIComponent(memberId)}/viewings`, { method: "POST", credentials: "include" });
  if (!res.ok) return errorOf(res, "The viewing didn't start. Try again.");
  const { credential } = (await res.json()) as { credential: string };
  if (!holdCredential(credential)) {
    return "This browser can't hold the viewing (its storage is blocked), so it didn't start. You're still signed in as yourself.";
  }
  // The interceptor now sends the credential; the server answers this as the member, and parks the admin's session.
  const confirmed = await fetch("/api/support-viewing/confirm", { method: "POST", credentials: "include" }).catch(() => null);
  if (confirmed && !confirmed.ok && confirmed.status < 500) {
    // A definite refusal: nothing was parked, and the admin is still themselves.
    dropSupportCredential();
    return errorOf(confirmed, "The viewing didn't start. Try again.");
  }
  // Started, or an outcome nobody knows (no answer, or a server error after
  // the start may have committed): the credential is kept and the page loads
  // as the viewing. The bar then reads the server's answer, live or ended,
  // and its Exit restores the admin either way (PR #1671 round 1).
  window.location.assign(landing);
  return null;
}

/**
 * Ends the viewing and returns this tab to the admin, by a full page load.
 * The credential is dropped only once the server has answered Exit (or
 * refused the credential outright); when the answer is lost, it is kept and
 * the page reloads as the viewing, so Exit can be pressed again and the
 * admin's parked sign-in is never stranded without it (PR #1671 round 1).
 */
export async function exitViewing(returnTo = "/admin/users"): Promise<void> {
  const usedBearer = readBearerToken() !== null;
  const res = await fetch("/api/support-viewing/exit", {
    method: "POST", credentials: "include", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ bearer: usedBearer }),
  }).catch(() => null);
  if (!res || res.status >= 500) {
    window.location.reload();
    return;
  }
  if (res.ok) {
    const body = (await res.json().catch(() => ({}))) as { restored?: boolean; token?: string };
    if (body.token && usedBearer) storeBearerToken(body.token);
  }
  dropSupportCredential();
  window.location.assign(returnTo);
}
