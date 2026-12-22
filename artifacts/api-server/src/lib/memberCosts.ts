/**
 * @purpose A member's own cost history: what each AI submission made for them cost, one row each, kept 13 months, and the counter of rows that could not be written
 * @subsystem cost-ledger
 *
 * A record, not a limit: nothing is refused from it. The per-Hypium block that
 * read it was retired by Issue #2071 (`costLedger/accountStop.ts` is the
 * account's daily stop, read from its own table).
 */

import { db } from "@workspace/db";
import { userGenerationCostsTable } from "@workspace/db/schema";
import { sql } from "drizzle-orm";
import { logger } from "./logger";

export interface RecordCostParams {
  userId: string;
  jobType: "image";
  endpointId: string;
  unitPriceAtCreation: number;
  billingUnits: number;
  computedCostUsd: number;
  pricingFetchedAt: Date;
  jobReferenceId?: string | null;
  /**
   * Cost provenance, REQUIRED — deliberately not optional and deliberately not
   * defaulted. Every call site knows which branch produced its figure, and a
   * default would silently record the wrong provenance for whichever site
   * forgot to pass it. `false` = derived from fal's published rate; `true` =
   * derived from an operator-configured estimate or a hard-coded fallback.
   *
   * NOT measured-vs-estimated: no row here holds an actual provider charge.
   */
  isEstimated: boolean;
}

/**
 * Record a completed generation job's cost into the ledger.
 * Call this AFTER a successful fal.ai call — not before.
 * Never throws: it runs after the provider has already been paid, so failing
 * the user's generation here would punish them for our bookkeeping.
 *
 * A swallowed failure is NOT harmless, and the plan is explicit that this is
 * accepted rather than solved (David, 2026-08-17): the member's recorded cost
 * stays permanently low from that moment on. `noteLedgerWriteFailure` is what makes that visible instead
 * of silent — it does not make it correct.
 */
export async function recordCost(params: RecordCostParams): Promise<void> {
  try {
    await db.insert(userGenerationCostsTable).values({
      userId: params.userId,
      jobType: params.jobType,
      endpointId: params.endpointId,
      unitPriceAtCreation: String(params.unitPriceAtCreation),
      billingUnits: String(params.billingUnits),
      computedCostUsd: String(params.computedCostUsd),
      pricingFetchedAt: params.pricingFetchedAt,
      jobReferenceId: params.jobReferenceId ?? null,
      isEstimated: params.isEstimated,
    // An engine request's cost (`genreq:<id>`) is unique (migration 0173): a
    // second collection of the same request records nothing more, and is not
    // a lost write.
    }).onConflictDoNothing();
  } catch (err) {
    logger.warn(
      { err, userId: params.userId, jobType: params.jobType, endpointId: params.endpointId },
      "[memberCosts] recordCost failed (non-fatal) — this user's recorded spend is now permanently understated",
    );
    // NOT awaited. The bounds inside `noteLedgerWriteFailure` cover the SQL,
    // but `db.transaction` first waits for a client from the shared pool, and
    // that pool sets no `connectionTimeoutMillis` — so under saturation the
    // checkout queues with no deadline and none of the SQL-level timeouts have
    // been installed yet. Awaiting it can therefore still delay a response
    // whose provider has already completed and been paid.
    //
    // Detaching is the right bound rather than a JS-side race on the whole
    // call: abandoning a pending `pool.connect()` does not cancel it, so the
    // client is still acquired and would have to be released by someone —
    // racing it leaks a connection instead of freeing one.
    //
    // Raising `connectionTimeoutMillis` on the pool would also fix this, and is
    // deliberately not done here: that pool serves every query in the process,
    // so bounding checkout globally is a real behaviour change for unrelated
    // paths and deserves its own consideration rather than riding along with a
    // diagnostic counter.
    //
    // Losing the counter write at process exit is acceptable and already
    // documented below: the structured log line above is the floor.
    void noteLedgerWriteFailure();
  }
}

/**
 * Record that a ledger write was lost, so a human can see it without reading
 * logs. Counter plus most-recent timestamp in `admin_config`; deliberately not
 * a per-failure table, because an unbounded second write path on a database
 * that is already failing makes things worse rather than better.
 *
 * ITS OWN FAILURE IS EXPECTED AND ACCEPTED. If `recordCost`'s insert failed
 * because the database is unavailable, this write fails for the same reason —
 * so the structured log line above is the floor and this counter is a
 * best-effort improvement on it. Specifying a signal that survives its own
 * dependency's outage would produce an implementation that quietly doesn't.
 *
 * What it does catch is the quiet case: a constraint violation, a
 * serialization failure, one lost insert against an otherwise-healthy database
 * — where nothing else is on fire and no other alarm would ever sound. A total
 * outage is already loud through every failing request.
 */
export async function noteLedgerWriteFailure(): Promise<void> {
  try {
    // ONE statement, in ONE transaction, under a hard database-side time bound.
    //
    // Both keys are single rows that every concurrent failure contends for, and
    // this runs on the synchronous path of a request whose provider has already
    // been paid. Two things follow, and neither is optional:
    //
    //  * The two upserts are one multi-row statement rather than two round
    //    trips. Concurrent callers therefore lock the two rows in the same
    //    order (VALUES order), so a burst serialises instead of deadlocking,
    //    and a failure costs one round trip rather than two.
    //  * `lock_timeout` / `statement_timeout` bound the wait *in Postgres*.
    //    A JS-side race on the SQL would not help: it abandons the promise
    //    while the connection stays blocked, so the pool — the resource
    //    actually under pressure — is still consumed. `SET LOCAL` reverts at
    //    commit, so neither setting leaks onto the pooled connection.
    //
    // These bound the SQL only. They cannot bound the pool checkout that
    // `db.transaction` performs first, which is why `recordCost` detaches this
    // call rather than awaiting it — see the comment at that call site.
    //
    // The bound is short on purpose. This counter is a diagnostic; a user's
    // response must not wait seconds on it while the database is already
    // struggling. Timing out here lands in the catch below, which is the
    // documented expected outcome, not a new failure mode.
    await db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL lock_timeout = '500ms'`);
      await tx.execute(sql`SET LOCAL statement_timeout = '2s'`);
      await tx.execute(sql`
        INSERT INTO admin_config (key, value, data_type, label, description, min_value, is_public)
        VALUES
          -- 'integer', not 'number'. The /admin/config PATCH route validates
          -- 'integer' and 'float' and has NO else branch, so an unrecognised
          -- data_type silently skips validation entirely and the row accepts
          -- arbitrary text through the generic config UI. One decimal or one
          -- stray character then fails the ::bigint cast below, rolling back
          -- both keys — permanently disabling the very signal this exists to
          -- preserve. min_value 0 additionally refuses a negative count.
          ('ledger_write_failures', '1', 'integer',
           'Lost ledger writes',
           'Count of generation-cost rows that could not be written. Each one permanently understates that user''s recorded spend. Non-zero warrants investigation.',
           0, false),
          ('ledger_write_failure_last_at', now()::text, 'string',
           'Last lost ledger write',
           'Timestamp of the most recent generation-cost row that could not be written.',
           NULL, false)
        ON CONFLICT (key) DO UPDATE
          SET value = CASE admin_config.key
            WHEN 'ledger_write_failures'
              -- Total, not merely null-safe. A non-numeric value here would
              -- fail the cast and roll the whole statement back on every
              -- subsequent failure — the counter would be permanently dead,
              -- and silently, since this function swallows its own errors.
              -- Validating at the admin edge (above) does not cover a value
              -- that arrived any other way, so the increment refuses to depend
              -- on it: anything non-numeric restarts from zero rather than
              -- taking the signal down with it.
              THEN (CASE WHEN admin_config.value ~ '^[0-9]+$'
                         THEN admin_config.value::bigint ELSE 0 END + 1)::text
            ELSE now()::text
          END,
          -- Self-healing: repairs the metadata on a row created by an earlier
          -- build of this code, which ON CONFLICT would otherwise leave at its
          -- original unvalidated data_type forever.
          data_type = EXCLUDED.data_type,
          min_value = EXCLUDED.min_value
      `);
    });
  } catch (err) {
    // The floor. See the doc comment: this failing is an expected outcome of
    // the failure it reports, not a defect to guard against.
    logger.warn({ err }, "[memberCosts] could not record the ledger-write failure counter");
  }
}
