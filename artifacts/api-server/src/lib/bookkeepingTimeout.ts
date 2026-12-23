/**
 * A deadline for post-provider bookkeeping work.
 *
 * WHY THIS EXISTS. Several paths need a figure *only* so a ledger row can be
 * written, at a point where the provider has already completed and been paid.
 * Those lookups run queries, and a query first takes a client from the shared
 * pool — which sets no `connectionTimeoutMillis` (see `lib/db/src/index.ts`),
 * so under saturation the checkout queues with no deadline. An unbounded wait
 * there stalls a request whose real work is finished, purely for bookkeeping.
 *
 * RACED HERE, DETACHED FOR `noteLedgerWriteFailure`. The difference is whether
 * anything needs the answer. These callers do, and have a documented fallback for
 * not getting it in time, so they race. Nothing needs `noteLedgerWriteFailure`'s,
 * so it is not waited for at all (see `memberCosts.recordCost`). A race abandons
 * the wait, never the work: a query or a transaction that loses it still runs to
 * its end and releases its own client, so racing neither leaks a connection nor
 * relieves a saturated pool (Issue #511;
 * `.agents/memory/race-a-query-detach-a-transaction.md`).
 *
 * Blowing the deadline must always land somewhere that already handles a failed
 * lookup. Every caller routes it into a catch that skips the row and increments
 * `ledger_write_failures`, so a timeout is an instance of a handled case rather
 * than a new failure mode.
 */

/** Deliberately generous: this should fire on genuine saturation, not on a
 * merely slow environment. A too-tight bound would silently skip ledger rows
 * under ordinary load, which is the fail-open this subsystem exists to close. */
export const BOOKKEEPING_LOOKUP_TIMEOUT_MS = 10_000;

export function withBookkeepingTimeout<T>(work: Promise<T>, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new Error(`${label} exceeded ${BOOKKEEPING_LOOKUP_TIMEOUT_MS}ms`)),
      BOOKKEEPING_LOOKUP_TIMEOUT_MS,
    );
  });
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer)) as Promise<T>;
}
