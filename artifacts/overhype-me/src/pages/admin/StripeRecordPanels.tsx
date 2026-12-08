/**
 * @purpose The admin Billing page's three Stripe record panels — Check against Stripe, Missed Stripe events, Payment history — and the one wiring between them: when one panel writes a record, the panels showing that record re-read (Issues #1275 and #1610).
 * @subsystem payments
 *
 * Each panel loads itself. A finished check run or a repair can replay missed
 * events and always records history, so it re-reads both panels below it; a
 * replay from the missed-events list records history, so it re-reads that.
 */
import { useCallback, useState } from "react";
import { MissedStripeEventsPanel } from "./MissedStripeEventsPanel";
import { StripeCheckPanel } from "./StripeCheckPanel";
import { StripeCheckBrake } from "./StripeCheckBrake";
import { PaymentHistoryPanel } from "./PaymentHistoryPanel";

export function StripeRecordPanels() {
  const [missedEventsKey, setMissedEventsKey] = useState(0);
  const [paymentHistoryKey, setPaymentHistoryKey] = useState(0);
  const bumpPaymentHistory = useCallback(() => setPaymentHistoryKey((k) => k + 1), []);
  const checkChanged = useCallback(() => {
    setMissedEventsKey((k) => k + 1);
    setPaymentHistoryKey((k) => k + 1);
  }, []);

  return (
    <>
      {/* The automatic check against Stripe — its newest run and what is waiting (launch Phase 10, increment 4) */}
      <StripeCheckPanel onChanged={checkChanged} />

      {/* The check's brake: how many members one run may remove before it holds them all (Issue #1707) */}
      <StripeCheckBrake />

      {/* Missed Stripe events — what the payment alert counts, each replayable (Issue #1244) */}
      <MissedStripeEventsPanel reloadKey={missedEventsKey} onReplayed={bumpPaymentHistory} />

      {/* Every check, replay and repair from Stripe, newest first: these records belong to no fact (Issue #1275) */}
      <PaymentHistoryPanel reloadKey={paymentHistoryKey} />
    </>
  );
}
