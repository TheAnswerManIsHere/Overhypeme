/**
 * @purpose The permalink slug alphabet and length a meme's and an Overhype's links share (ten characters of A-Z, a-z, 0-9): lib/createMemeRecord.ts, the Overhype delivery and migration 0177 all draw from it.
 * @subsystem studio
 */
import { customAlphabet } from "nanoid";

export const generatePermalinkSlug = customAlphabet("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789", 10);
