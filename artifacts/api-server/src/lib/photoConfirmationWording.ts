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
  version: "2026-12-25",
  photo:
    "This photo shows me, or a pet of mine, and I agree to Overhype.me using it as the Privacy Policy describes: checking it for safety, and making the pictures and Overhypes I ask for from it.",
  friend_photo:
    "I have permission from the person in this photo (or from the pet's owner) to upload it, and to Overhype.me using it as the Privacy Policy describes, for this one Overhype.",
} as const;

/** The request header an upload carries its confirmation in: the wording version the member confirmed. */
export const PHOTO_CONFIRMATION_HEADER = "x-photo-confirmation";

/**
 * The tick a member gives for one Someone Else AI Image, by what the photo
 * shows (plan PLAN_FRIEND_PHOTO_PROTECTIONS.md, product intent 5; Q49: 1).
 * **Changing either text means changing `version`**: the permission event
 * stores only the version (`__tests__/someonePermission.test.ts` holds the
 * digest of each version's texts and fails a text change that keeps it). The
 * page shows the texts it reads from the server and sends back the version it
 * showed; the server refuses any other version.
 */
export const SOMEONE_TICK = {
  version: "2026-12-03",
  person: "I know them personally, I have their permission, and they're 18 or older.",
  pet: "I have permission from their owner to use this photo.",
} as const;
