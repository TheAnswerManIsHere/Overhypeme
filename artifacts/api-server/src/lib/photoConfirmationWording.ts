/**
 * @purpose The words a member confirms for a photo and the header an upload carries them in (launch Phase 14, increment 5), with no database import, so the acceptance driver, which runs where no database is configured, can read them.
 * @subsystem accounts-auth
 */
/**
 * The words a member confirms, by kind of photo. **Changing either text means
 * changing `version`**: a confirmation stores only the version, so a version
 * must name exactly one text (`__tests__/phase14.photoConfirmation.test.ts` holds the
 * digest of each version's text and fails a text change that keeps it).
 */
export const PHOTO_CONFIRMATION = {
  version: "2026-11-30",
  photo:
    "This photo shows me, or a pet of mine, and I agree to Overhype.me using it as the Privacy Policy describes: checking it for safety, and making the pictures and memes I ask for from it.",
  friend_photo:
    "I have permission from the person in this photo (or from the pet's owner) to upload it, and to Overhype.me using it as the Privacy Policy describes, for this one Overhype.",
} as const;

/** The request header an upload carries its confirmation in: the wording version the member confirmed. */
export const PHOTO_CONFIRMATION_HEADER = "x-photo-confirmation";
