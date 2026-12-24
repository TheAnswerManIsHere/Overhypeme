/**
 * @purpose Where a make button leads (docs/plans/PLAN_MAKING_PAGES.md, PI-10): the one function every "Make a meme", "Overhype me" and "Make your own" asks, given what is made, the fact, whether the visitor is signed in and whether the fact can be drawn. Signed out, it is Create account, which says why and returns to the making page, so the fact page is never passed through.
 * @subsystem public-site
 */
import { signupHrefFrom } from "@/lib/safe-return-to";

export type MakingKind = "meme" | "overhype";

/** The page that makes one of these from this fact. */
export function makingPath(kind: MakingKind, factId: number | string): string {
  return `/facts/${factId}/${kind}`;
}

export interface MakingVisit {
  kind: MakingKind;
  factId: number | string;
  /** Null: not known, because the sign-in check is running or failed. That is not "signed out". */
  signedIn: boolean | null;
  /** Whether the fact has anything to draw; null when the sender has not been told. */
  drawable: boolean | null;
}

/**
 * The address, or null when it turns on whether the fact can be drawn and
 * nobody has said: a fact with nothing to draw offers a meme on its own page
 * (Q26: 1), rather than a sign-up for something that cannot be made.
 */
export function makingHref({ kind, factId, signedIn, drawable }: MakingVisit): string | null {
  const path = makingPath(kind, factId);
  if (signedIn !== false) return path;
  if (kind === "overhype" && drawable === null) return null;
  return kind === "overhype" && drawable === false ? path : signupHrefFrom(path);
}
