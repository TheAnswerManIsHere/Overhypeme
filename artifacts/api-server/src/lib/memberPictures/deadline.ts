/**
 * @purpose How long a member's picture may stay undelivered before it is ended (launch Phase 7, increment 2), stated once with no imports so both the settlement pass and the friend's-photo cleanup read the same value without a module cycle.
 * @subsystem visual-pipeline
 */

/** A picture still undelivered this long after it was asked for is ended, whatever its jobs say. */
export const PICTURE_DEADLINE_MS = 2 * 60 * 60_000;
