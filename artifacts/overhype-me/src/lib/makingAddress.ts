/**
 * @purpose Where a make button leads (docs/plans/PLAN_MAKING_PAGES.md, PI-10): the one function every "Overhype me" and "Make your own" asks, given what is made, the fact, whether the visitor is signed in and whether the fact can be drawn. Signed out, it is Create account, which says why and returns to the making page, so the fact page is never passed through.
 * @subsystem public-site
 */
import { signupHrefFrom } from "@/lib/safe-return-to";

export type MakingKind = "overhype" | "ai-image";

/** The page that makes one of these from this fact. */
export function makingPath(kind: MakingKind, factId: number | string): string {
  return `/facts/${factId}/${kind}`;
}

/** The caption step opened on an AI Image of this fact: the server's read of that picture says what the builder starts with. */
export function captionPath(factId: number | string, pictureSlug: string): string {
  return `${makingPath("overhype", factId)}?${new URLSearchParams({ picture: pictureSlug })}`;
}

export interface MakingVisit {
  kind: MakingKind;
  factId: number | string;
  /** Null: not known, because the sign-in check is running or failed. That is not "signed out". */
  signedIn: boolean | null;
  /** Whether the fact has anything to draw; where a sender has not been told, `useMake` asks first. */
  drawable?: boolean;
}

/**
 * The address. A fact with nothing to draw offers their own photo on its own page
 * (Q26: 1), rather than a sign-up for something that cannot be made.
 */
export function makingHref({ kind, factId, signedIn, drawable = true }: MakingVisit): string {
  const path = makingPath(kind, factId);
  return signedIn !== false || (kind === "ai-image" && !drawable) ? path : signupHrefFrom(path);
}
