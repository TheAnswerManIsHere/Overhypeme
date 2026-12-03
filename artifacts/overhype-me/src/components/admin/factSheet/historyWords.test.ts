/**
 * @purpose The admin History line for a replayed Stripe event says when the event was recorded as ignored because no handler exists for its type (launch Phase 10, section D), and adds nothing to any other replay row.
 * @subsystem payments
 */
import { describe, expect, it } from "vitest";
import { describeHistory, type FactHistoryEntry } from "./historyWords";

const entry = (detail: Record<string, unknown>) =>
  ({ action: "stripe_event_replayed", detail, gagSlot: null, picture: null }) as unknown as FactHistoryEntry;

describe("the History line of a replayed Stripe event", () => {
  it("an ignored outcome names the event type it has no handler for", () => {
    expect(describeHistory(entry({ phase: "outcome", outcome: "ignored_unhandled", eventId: "evt_1", eventType: "customer.created" })))
      .toMatchObject({ title: "Missed Stripe event replayed", detail: "Recorded as ignored: no handler for customer.created" });
  });

  it("a processed outcome and the attempt row carry no ignored line", () => {
    expect(describeHistory(entry({ phase: "outcome", outcome: "processed", eventId: "evt_1", eventType: "invoice.paid" })).detail).toBeNull();
    expect(describeHistory(entry({ phase: "attempt", eventId: "evt_1" })).detail).toBeNull();
  });
});
