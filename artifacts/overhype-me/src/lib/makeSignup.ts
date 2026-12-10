/**
 * @purpose Why Create account is open (welcome-screen prototype, Issue #1731, version 3): a signed-out visitor who asks to make a meme or an Overhype goes straight to Create account, returning to that builder, and the page says what the account is for (David, 2026-12-10).
 * @subsystem public-site
 */

/** The builder a return path names: a fact's meme builder or its Overhype page; null for anything else. */
export function makeIntentOf(from: string | null | undefined): "meme" | "overhype" | null {
  const path = (from ?? "").split(/[?#]/)[0] ?? "";
  const m = /^\/facts\/\d+\/(meme|overhype|picture)\/?$/.exec(path);
  if (!m) return null;
  return m[1] === "meme" ? "meme" : "overhype";
}

/** The line Create account or Sign in shows for that builder; null when the visit is not about making something. */
export function signupReasonFor(from: string | null | undefined, mode: "signup" | "login"): string | null {
  const intent = makeIntentOf(from);
  if (!intent) return null;
  if (mode === "signup") {
    return intent === "meme"
      ? "To make your own meme, you'll need to create an account first."
      : "To create an Overhype, you'll need to create an account first.";
  }
  return intent === "meme" ? "Sign in to make your own meme." : "Sign in to create your Overhype.";
}

/** The promise every signed-out make button carries (David: "they should all have a strong CTA"). */
export const FREE_SIGN_UP_LINE = "Free to sign up. Your first Overhype is on us.";
