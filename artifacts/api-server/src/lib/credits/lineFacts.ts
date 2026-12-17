/**
 * @purpose The facts a Hypium history line names (Issue #1921, plan PLAN_CREDIT_HISTORY_WORDS.md): for ledger rows, which purchase each concerns, its plan or pack count, and why a take-back or give-back moved — read in one batched query from what was recorded when it happened, for the statement, the Activity feed and the admin view alike.
 * @subsystem membership
 *
 * A grant's purchase is the one whose lot it is; a take-back's or give-back's is the one whose lot it names.
 * Only member-safe fields leave here: never a payment id, a ref, a note, an actor or a lot.
 */
import { sql } from "drizzle-orm";
import { db, type CreditMembershipPeriod, type CreditMovementCause, type CreditPurchaseKind } from "@workspace/db";
import { NO_CREDIT_LINE_FACTS, type CreditLineCause, type CreditLineFacts, type CreditLinePlan, type CreditLinePurchase } from "@workspace/api-zod";
import type { Executor } from "../visualConceptOwner";

// The words' lists and the database's are one list each: a purchase kind, a plan or a cause added to either
// without the other does not compile, so nothing sellable can reach a member without its own words (David,
// 2026-12-15, Issue #1921).
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const purchasesMatch: Same<CreditLinePurchase, CreditPurchaseKind> extends true ? true : never = true;
const causesMatch: Same<CreditLineCause, CreditMovementCause> extends true ? true : never = true;
/** Each billing period that names one plan, to that plan; `mixed` names none. */
export const PLAN_OF_PERIOD: Record<Exclude<CreditMembershipPeriod, "mixed">, CreditLinePlan> = { month: "monthly", year: "annual" };
const plansMatch: Same<CreditLinePlan, (typeof PLAN_OF_PERIOD)[keyof typeof PLAN_OF_PERIOD]> extends true ? true : never = true;
void purchasesMatch; void causesMatch; void plansMatch;

export function planOfPeriod(period: string | null): CreditLinePlan | null {
  return period && period in PLAN_OF_PERIOD ? PLAN_OF_PERIOD[period as keyof typeof PLAN_OF_PERIOD] : null;
}

type FactsRow = { id: string | number; purchase: string | null; period: string | null; packs: number | null; cause: string | null };

/** The facts of each named ledger row of the account; a row with none on record is absent from the map. */
export async function creditLineFacts(userId: string, ledgerIds: readonly number[], executor: Executor = db): Promise<Map<number, CreditLineFacts>> {
  const out = new Map<number, CreditLineFacts>();
  if (ledgerIds.length === 0) return out;
  const ids = sql.join([...new Set(ledgerIds)].map((id) => sql`${id}`), sql`, `);
  const { rows } = await executor.execute<FactsRow>(sql`
    SELECT l.id, p.kind AS purchase, p.membership_period AS period, p.pack_count AS packs, mc.cause
    FROM credit_ledger l
    LEFT JOIN credit_purchases p
      ON p.user_id = l.user_id
     AND p.lot_id = CASE WHEN l.kind IN ('pack_grant', 'membership_grant') THEN l.id
                         WHEN l.kind IN ('reversal', 'reversal_release') THEN l.lot_id END
    LEFT JOIN credit_movement_causes mc ON mc.ledger_id = l.id
    WHERE l.user_id = ${userId} AND l.id IN (${ids})
      AND (p.id IS NOT NULL OR mc.ledger_id IS NOT NULL)`);
  for (const r of rows) {
    const purchase = (r.purchase === "pack" || r.purchase === "membership") ? r.purchase : null;
    out.set(Number(r.id), {
      ...NO_CREDIT_LINE_FACTS,
      purchase,
      plan: purchase === "membership" ? planOfPeriod(r.period) : null,
      packs: purchase === "pack" && r.packs != null && r.packs > 0 ? Number(r.packs) : null,
      cause: (r.cause as CreditLineCause | null) ?? null,
    });
  }
  return out;
}
