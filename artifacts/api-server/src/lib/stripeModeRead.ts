/**
 * @purpose The strict read of the stored Stripe mode (`stripe_live_mode`): straight from the row, no cache and no default on failure. A leaf module so both the account guard (`stripeAccountGuard.ts`, point 2 of its header) and the credit readers (`credits/mode.ts`) use one read without importing each other's graphs.
 * @subsystem membership
 */
import { getConfigStringStrict, type ConfigExecutor } from "./adminConfig.js";

/**
 * Read `stripe_live_mode` straight from the row.
 *
 * Neither `loadAll()`'s cache nor its TTL, and no default on failure — see
 * point 2 in the module header. `isLiveMode()`'s lenient behavior is untouched
 * for its other callers; this is an additional strict read, not a rewrite.
 */
/** Counts direct-row mode reads, so the hot-path amplification claim has an oracle. */
let strictModeReads = 0;
export function __strictModeReadsForTests(): number {
  return strictModeReads;
}

let readModeRow: (executor?: ConfigExecutor) => Promise<boolean> = async (executor) =>
  // An absent row is a readable answer, not a failure: the seed has never run
  // or the key was removed, and both mean "not live". A read that THREW is what
  // must not resolve to a mode, and `getConfigStringStrict` is the sibling of
  // the cached getters that propagates rather than defaulting.
  (await getConfigStringStrict("stripe_live_mode", executor)) === "true";

/**
 * Test seam. Returns a restore function.
 *
 * A failing row read has no other reachable trigger: the only way to make
 * `getConfigStringStrict` throw from a test is to break the database for every
 * other suite in the process. The behaviour that needs an oracle — that a
 * failure is throttled rather than re-queried once per request — is not
 * testable without it.
 */
export function __setStrictModeReaderForTests(fn: (executor?: ConfigExecutor) => Promise<boolean>): () => void {
  const previous = readModeRow;
  readModeRow = fn;
  return () => {
    readModeRow = previous;
  };
}

/** Test seam: zero the read counter (with the guard's own reset). */
export function __resetStrictModeReadsForTests(): void {
  strictModeReads = 0;
}

/**
 * The stored mode, from the row. A caller inside a transaction passes it, so
 * the read takes no second pool connection while the transaction holds one
 * (PR #1524, round 1); outside one, the pool.
 */
export async function readStripeLiveModeStrict(executor?: ConfigExecutor): Promise<boolean> {
  strictModeReads++;
  return readModeRow(executor);
}

