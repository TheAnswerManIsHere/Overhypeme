/**
 * @purpose The cost ledger's reads, in one list: fal's and OpenAI's bills and Stripe's takings, run hourly and on the Costs page's "read now"
 * @subsystem cost-ledger
 *
 * Launch Phase 11, increment 2 (Issue #1448). One list so the scheduler and
 * the page cannot drift apart; increment 3 adds its vendor bills here.
 */
import { alertUnreadSources, configuredSources, fillFalRequestBills, readFalDailyBills, readOpenAiDailyBills, readSource } from "./bills";
import type { CostSource } from "@workspace/db/schema";
import { readRevenue } from "./revenue";

/**
 * Read every source at once, note each outcome, then ring for any configured
 * source unread for two days. A provider's failure is noted, never thrown;
 * our database's failure throws, so the scheduler sees it.
 */
export async function runCostLedgerReads(now = new Date()): Promise<void> {
  const configured = configuredSources();
  const reads: Array<[CostSource, () => Promise<unknown>]> = [
    ["fal_requests", () => fillFalRequestBills({ now })],
    ["fal_account", () => readFalDailyBills({ now })],
    ["openai_account", () => readOpenAiDailyBills({ now })],
    ["stripe", () => readRevenue({ now })],
  ];
  // A source not set up is not read, so it never reads as "read" or "failing".
  await Promise.all(reads.filter(([source]) => configured[source]).map(([source, read]) => readSource(source, now, read)));
  await alertUnreadSources(now, configured);
}
