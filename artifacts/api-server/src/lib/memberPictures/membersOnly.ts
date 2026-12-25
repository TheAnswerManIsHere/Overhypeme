/**
 * @purpose The one rule for what comes with Legendary while making a picture, looks and outfits alike: a member may use it when they hold its entitlement, or when the picture is the one their free Hy pays for.
 * @subsystem membership
 *
 * The page's answer and the command's early check ask it of the next picture;
 * the spend asks it of the lot it actually drew (`imagePromptAttempts.ts`), so
 * two requests cannot both ride one free Hy.
 */
export function mayUseMembersOnly(entitled: boolean, paidByFreeHy: boolean): boolean {
  return entitled || paidByFreeHy;
}

/** Something that comes with Legendary, asked for by a member who may not use it now: the code the page reads, and the member's words. */
export class MembersOnlyRefusedError extends Error {
  constructor(readonly code: "look_members_only" | "outfit_members_only", message: string) {
    super(message);
    this.name = "MembersOnlyRefusedError";
  }
}

/** The refusal's words: the outfit comes with Legendary. */
export const OUTFIT_REFUSED_MESSAGE = `Outfits come with Legendary. Pick "Whatever the scene calls for", or go Legendary to wear any of them.`;

export const outfitRefused = () => new MembersOnlyRefusedError("outfit_members_only", OUTFIT_REFUSED_MESSAGE);
