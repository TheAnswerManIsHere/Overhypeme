/**
 * @purpose How long a member's picture may stay undelivered before it is ended (launch Phase 7, increment 2), and the one statement of "still being drawn" built from it, with no app imports so the settlement pass, the friend's-photo cleanup and the engine cleanup read the same rule without a module cycle.
 * @subsystem visual-pipeline
 */
import { sql, type SQL } from "drizzle-orm";

/** A picture still undelivered this long after it was asked for is ended, whatever its jobs say. */
export const PICTURE_DEADLINE_MS = 2 * 60 * 60_000;

/**
 * A member's picture (`image_prompt_attempts` under `alias`) still being drawn:
 * no picture, no error, inside the deadline. Its inputs are still needed, since
 * a retry sends them again.
 */
export function stillDrawing(alias: string): SQL {
  return sql.raw(`(${alias}.generated_image_object_path IS NULL AND ${alias}.error IS NULL AND ${alias}.created_at > now() - interval '${PICTURE_DEADLINE_MS} milliseconds')`);
}
