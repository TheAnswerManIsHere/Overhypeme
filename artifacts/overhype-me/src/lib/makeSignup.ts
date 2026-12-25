/**
 * @purpose Why Create account is open (Issue #1731): a signed-out visitor who asks to make an Overhype or an AI Image goes straight to Create account, returning to that builder, and the page says what the account is for (David, 2026-12-10).
 * @subsystem public-site
 */

/** The builder a return path names: a fact's Overhype builder or its AI Image page; null for anything else. */
export function makeIntentOf(from: string | null | undefined): "overhype" | "ai-image" | null {
  const path = (from ?? "").split(/[?#]/)[0] ?? "";
  const m = /^\/facts\/\d+\/(overhype|ai-image|picture)\/?$/.exec(path);
  if (!m) return null;
  return m[1] === "overhype" ? "overhype" : "ai-image";
}

/** The line Create account or Sign in shows for that builder; null when the visit is not about making something. */
export function signupReasonFor(from: string | null | undefined, mode: "signup" | "login"): string | null {
  const intent = makeIntentOf(from);
  if (!intent) return null;
  if (mode === "signup") {
    return intent === "overhype"
      ? "To make your own Overhype, you'll need to create an account first."
      : "To create an Overhype, you'll need to create an account first.";
  }
  return intent === "overhype" ? "Sign in to make your own Overhype." : "Sign in to create your Overhype.";
}

/** The promise every signed-out make button carries (David: "they should all have a strong CTA"). */
export const FREE_SIGN_UP_LINE = "Free to sign up. Your first Overhype is on us.";
