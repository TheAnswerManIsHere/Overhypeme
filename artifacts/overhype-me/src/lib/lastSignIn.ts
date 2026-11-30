/**
 * @purpose The "Last used" sign-in method, kept on this device only (David, 2026-11-01, Clerk's pattern; Issue #846): the server marks a successful sign-in with a short-lived readable cookie, and the web app moves it into this browser's storage and clears it. A failed or cancelled attempt sets no cookie, so it never changes the badge.
 * @subsystem accounts-auth
 */
export type LastSignInMethod = "password" | "google" | "apple";

const COOKIE = "oh_last_sign_in";
const STORAGE_KEY = "overhype.lastSignInMethod";

function isMethod(value: unknown): value is LastSignInMethod {
  return value === "password" || value === "google" || value === "apple";
}

/** Reads the server's mark of a successful sign-in, keeps it on this device, and clears it. Storage that is unavailable is ignored. */
export function recordLastSignIn(doc: Pick<Document, "cookie"> = document, storage: Pick<Storage, "setItem"> | null = safeStorage()): LastSignInMethod | null {
  const entry = doc.cookie.split(";").map((c) => c.trim()).find((c) => c.startsWith(`${COOKIE}=`));
  if (!entry) return null;
  const value = decodeURIComponent(entry.slice(COOKIE.length + 1));
  doc.cookie = `${COOKIE}=; Max-Age=0; Path=/; Secure; SameSite=None`;
  if (!isMethod(value)) return null;
  try {
    storage?.setItem(STORAGE_KEY, value);
  } catch {
    // Private mode or a full quota: the badge simply does not show.
  }
  return value;
}

/** The method this device last signed in with, or null. */
export function lastSignInMethod(storage: Pick<Storage, "getItem"> | null = safeStorage()): LastSignInMethod | null {
  try {
    const value = storage?.getItem(STORAGE_KEY);
    return isMethod(value) ? value : null;
  } catch {
    return null;
  }
}

function safeStorage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}
