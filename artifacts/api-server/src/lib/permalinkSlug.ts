/**
 * @purpose The permalink slug alphabet and length a meme's and an Overhype's links share (ten characters of A-Z, a-z, 0-9; lib/createMemeRecord.ts, migration 0177), and the unique-violation test a slug writer retries on.
 * @subsystem studio
 */
import { customAlphabet } from "nanoid";

export const generatePermalinkSlug = customAlphabet("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789", 10);

/** True for Postgres' unique violation (23505), wherever the driver nests it. */
export function isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: string; cause?: { code?: string } } | null;
  return e?.code === "23505" || e?.cause?.code === "23505";
}
