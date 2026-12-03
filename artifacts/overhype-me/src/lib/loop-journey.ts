/**
 * @purpose Where the loop's one button, "Make your own" (launch Phase 6, increment 3; Q3: 3, Q4: 1), takes someone who is not the item's owner: the builder that makes what was shared, on that fact — straight there when signed in, and through sign-up with that destination as the return-to when signed out, so set-up ends ready to make one rather than back on the shared page.
 * @subsystem public-site
 */
import { signupHrefFrom } from "@/lib/safe-return-to";

/** What was shared: a meme leads to the meme builder, an Overhype to the fact's Overhype page. */
export type SharedKind = "meme" | "overhype";

/** The page that makes another one of what was shared, on the same fact (Q3: 3). */
export function makeYourOwnDestination(kind: SharedKind, factId: number | string): string {
  return kind === "meme" ? `/facts/${factId}/meme` : `/facts/${factId}/overhype`;
}

/**
 * Where the button goes. Signed out, it is sign-up, opened on Create account
 * (`/signup`, Issue #1541), with the destination as
 * the return-to (the sign-in page's `from`, stored with the account at
 * registration and handed back after the email is verified), never the page
 * it was tapped on.
 */
export function makeYourOwnHref(kind: SharedKind, factId: number | string, signedIn: boolean): string {
  const destination = makeYourOwnDestination(kind, factId);
  return signedIn ? destination : signupHrefFrom(destination);
}

/** The button's words (Q4: 1). */
export const MAKE_YOUR_OWN_LABEL = "Make your own";
export const MAKE_YOUR_OWN_SUBLINE = "about you or a friend";
