/**
 * @purpose The permalink slug alphabet and length an Overhype's and an AI Image's links share (ten characters of A-Z, a-z, 0-9): lib/createOverhypeRecord.ts, the AI Image delivery and migration 0177 all draw from it.
 * @subsystem studio
 */
import { customAlphabet } from "nanoid";

export const generatePermalinkSlug = customAlphabet("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789", 10);

/**
 * Whether a string could be a permalink slug at all (Phase 17, increment 2): letters and digits, at most the
 * column's 16. An address that fails this is malformed (a link cut short or mangled), not a missing item.
 */
export function isPermalinkSlugShape(slug: string): boolean {
  return /^[A-Za-z0-9]{1,16}$/.test(slug);
}
