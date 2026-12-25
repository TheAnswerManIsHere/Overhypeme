/**
 * @purpose The photo types an Overhype upload can be picked as, which of them /api/storage/upload-overhype takes as sent (JPEG, PNG and HEIC, converted to JPEG on the server; plan PLAN_PHASE7_IMAGE_OFFERING.md §7), the one rule for when the browser's conversion fails, and a file's type read from its name when the browser reports none.
 * @subsystem studio
 */

/**
 * What the server takes as it is. The browser's conversion to JPEG is an
 * optimisation, so when it fails (Chrome and Firefox cannot read a HEIC) a file
 * of one of these types is sent unchanged and the server converts it.
 */
export const OVERHYPE_SERVER_TYPES: ReadonlySet<string> = new Set(["image/jpeg", "image/png", "image/heic", "image/heif"]);

/** What the photo pickers offer: the server's types, and a WebP, which only the browser converts. */
export const OVERHYPE_PICKER_TYPES: ReadonlySet<string> = new Set([...OVERHYPE_SERVER_TYPES, "image/webp"]);

/** The `accept` list for an Overhype photo input. The extensions cover browsers that report no type for a HEIC. */
export const OVERHYPE_PICKER_ACCEPT = [...OVERHYPE_PICKER_TYPES, ".heic", ".heif"].join(",");

/** The profile photo's `accept` list: every Overhype photo type, so one photo works in both places (W3, Issue #1566), and a GIF. */
export const PROFILE_PICKER_ACCEPT = `${OVERHYPE_PICKER_ACCEPT},image/gif`;

/** Whether a file can be picked as a profile photo. */
export function isProfilePhotoType(type: string): boolean {
  return OVERHYPE_PICKER_TYPES.has(type) || type === "image/gif";
}

const TYPE_BY_EXTENSION: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  heic: "image/heic",
  heif: "image/heif",
};

/** A file's image type: what the browser says, or, when it says nothing (Windows, for a HEIC), what its name says. */
export function imageTypeOf(file: File): string {
  if (file.type) return file.type.toLowerCase();
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  return TYPE_BY_EXTENSION[ext] ?? "";
}

/** Whether a browser can show this type in an <img>; a HEIC is shown from the stored JPEG instead. */
export function browserShows(type: string): boolean {
  return type !== "image/heic" && type !== "image/heif";
}

/**
 * The bytes to send for a photo: the browser's JPEG when `convert` succeeds,
 * otherwise the file as it is, with its own type, when `sendAsIs` holds that
 * type. Rethrows the conversion's error when neither works.
 */
export async function convertOrSendAsIs<T extends { blob: Blob }>(
  file: File,
  convert: (file: File) => Promise<T>,
  sendAsIs: ReadonlySet<string> = OVERHYPE_SERVER_TYPES,
): Promise<{ body: Blob; contentType: string; converted: T | null }> {
  try {
    const converted = await convert(file);
    return { body: converted.blob, contentType: "image/jpeg", converted };
  } catch (err) {
    const type = imageTypeOf(file);
    if (!sendAsIs.has(type)) throw err;
    return { body: file, contentType: type, converted: null };
  }
}
