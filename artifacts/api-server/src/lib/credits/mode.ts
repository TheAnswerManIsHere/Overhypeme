/**
 * @purpose Which credits an account holds in the active Stripe mode (launch Phase 10, increment 2; plan PLAN_PHASE10_MEMBERSHIP_MONEY.md, section B): the strict read of that mode, and the one SQL rule saying which ledger rows it shows. Every reader of a balance or a lot's unspent count, and every writer that picks lots, applies this rule.
 * @subsystem membership
 *
 * The rule, with no exception by kind: a lot paid for in one Stripe mode, and
 * every ledger row that names that lot, is invisible in the other mode; every
 * other row is visible in both. A lot's mode is its purchase's
 * (`credit_purchases.livemode`, unique on `lot_id`); a lot with no purchase
 * behind it — the free credit, an admin adjustment — is mode-neutral, so it and
 * every row naming it count in both, and a neutral credit used in one mode is
 * used in both. Nothing is written when the mode switches, so a switch back
 * restores the earlier view exactly.
 *
 * A redo lot (migration 0236; Phase 17 plan 2, C4) belongs to no purchase, so
 * its mode is stored on the lot itself at the grant (`lot_livemode`): the mode
 * of the bought membership that qualified the member, or null — neutral — when
 * only a complimentary one did. The rule reads either record the same way.
 */
import { sql, type SQL } from "drizzle-orm";
import { readStripeLiveModeStrict } from "../stripeModeRead";
import type { Executor } from "../visualConceptOwner";

/** The stored Stripe mode could not be read, so which credits count is unknown: a spend is refused, never guessed. */
export class CreditModeUnreadableError extends Error {
  readonly code = "credit_mode_unreadable";
  constructor(cause: unknown) {
    super("Your Hypium can't be checked right now, so nothing was spent. Try again in a minute.");
    this.name = "CreditModeUnreadableError";
    this.cause = cause;
  }
}

/**
 * The active Stripe mode for credits: true for live. The strict read of the
 * stored mode, never `isLiveMode()`, which answers "test" both for "stored as
 * test" and for "the read failed" — on the live site that would hide every real
 * credit and surface test ones.
  *
 * `executor` is the connection the read runs on, and it is required: a caller
 * inside a transaction passes the transaction, so the read never asks the pool
 * for a second connection while it holds one (the pool has no checkout
 * deadline; PR #1524, round 1). A caller outside one passes `db`.
 */
export async function readCreditMode(executor: Executor): Promise<boolean> {
  try {
    return await readStripeLiveModeStrict(executor);
  } catch (err) {
    throw new CreditModeUnreadableError(err);
  }
}

/** The mode given, or the stored mode read strictly when none is: the one default every reader uses. */
export async function resolveCreditMode(live: boolean | undefined, executor: Executor): Promise<boolean> {
  return live ?? readCreditMode(executor);
}

/**
 * SQL: the `credit_ledger` row under `alias` is visible in mode `live`. The
 * row's lot is `lot_id` when it names one, else the row itself; the row is
 * hidden only when that lot was paid for, or earned on a membership paid for,
 * in the other mode. The one statement
 * of the rule: every reader applies it, none restates it.
 */
export function visibleInMode(live: boolean, alias = "credit_ledger"): SQL {
  const row = sql.raw(`"${alias}"`);
  return sql`NOT EXISTS (SELECT 1 FROM credit_purchases mode_p WHERE mode_p.lot_id = COALESCE(${row}.lot_id, ${row}.id) AND mode_p.livemode <> ${live})
    AND NOT EXISTS (SELECT 1 FROM credit_ledger mode_l WHERE mode_l.id = COALESCE(${row}.lot_id, ${row}.id) AND mode_l.lot_livemode IS NOT NULL AND mode_l.lot_livemode <> ${live})`;
}
