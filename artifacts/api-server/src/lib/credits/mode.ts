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
 */
import { sql, type SQL } from "drizzle-orm";
import { creditLedgerTable } from "@workspace/db";
import { readStripeLiveModeStrict } from "../stripeAccountGuard";

/** The stored Stripe mode could not be read, so which credits count is unknown: a spend is refused, never guessed. */
export class CreditModeUnreadableError extends Error {
  readonly code = "credit_mode_unreadable";
  constructor(cause: unknown) {
    super("Your credits can't be checked right now, so nothing was spent. Try again in a minute.");
    this.name = "CreditModeUnreadableError";
    this.cause = cause;
  }
}

/**
 * The active Stripe mode for credits: true for live. The strict read of the
 * stored mode, never `isLiveMode()`, which answers "test" both for "stored as
 * test" and for "the read failed" — on the live site that would hide every real
 * credit and surface test ones.
 */
export async function readCreditMode(): Promise<boolean> {
  try {
    return await readStripeLiveModeStrict();
  } catch (err) {
    throw new CreditModeUnreadableError(err);
  }
}

/**
 * SQL: the ledger row whose `id` and `lot_id` columns are given is visible in
 * mode `live`. The row's lot is `lot_id` when it names one, else the row itself;
 * the row is hidden only when that lot was paid for in the other mode.
 */
export function visibleInMode(live: boolean, id: SQL, lotId: SQL): SQL {
  return sql`NOT EXISTS (SELECT 1 FROM credit_purchases mode_p WHERE mode_p.lot_id = COALESCE(${lotId}, ${id}) AND mode_p.livemode <> ${live})`;
}

/** `visibleInMode` for a query over `credit_ledger` under its own name. */
export const ledgerRowVisibleIn = (live: boolean): SQL =>
  visibleInMode(live, sql`${creditLedgerTable.id}`, sql`${creditLedgerTable.lotId}`);
