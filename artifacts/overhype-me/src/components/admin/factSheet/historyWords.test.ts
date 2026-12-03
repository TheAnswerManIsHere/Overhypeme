/**
 * @purpose The admin History lines for payments: a replayed Stripe event names the event and what came of it in words (Issue #1275), and a run of the automatic check against Stripe says whether it was complete and what it found (launch Phase 10, increment 4).
 * @subsystem payments
 */
import { describe, expect, it } from "vitest";
import { describeHistory, type FactHistoryEntry } from "./historyWords";

const entry = (action: string, detail: Record<string, unknown>) =>
  ({ action, detail, gagSlot: null, picture: null }) as unknown as FactHistoryEntry;
const replay = (detail: Record<string, unknown>) => entry("stripe_event_replayed", detail);

describe("the History line of a replayed Stripe event", () => {
  it("an ignored outcome names the event and the type it has no handler for", () => {
    expect(describeHistory(replay({ phase: "outcome", outcome: "ignored_unhandled", eventId: "evt_1", eventType: "customer.created" })))
      .toMatchObject({ title: "Missed Stripe event replayed", detail: "customer.created evt_1: recorded as ignored: no handler for customer.created" });
  });

  it("each outcome is said in words, with the event", () => {
    expect(describeHistory(replay({ phase: "outcome", outcome: "processed", eventId: "evt_1", eventType: "invoice.paid" })).detail)
      .toBe("invoice.paid evt_1: processed");
    expect(describeHistory(replay({ phase: "outcome", outcome: "already_processed", eventId: "evt_1", eventType: "invoice.paid" })).detail)
      .toBe("invoice.paid evt_1: already processed: nothing changed");
    expect(describeHistory(replay({ phase: "outcome", outcome: "refused", reason: "wrong_mode", eventId: "evt_1" })).detail)
      .toBe("evt_1: refused: the event is in the other Stripe mode");
    expect(describeHistory(replay({ phase: "outcome", outcome: "failed", reason: "boom", eventId: "evt_1" })).detail)
      .toBe("evt_1: failed; Stripe or the database could not be reached");
  });

  it("the attempt row names the event it was started for", () => {
    expect(describeHistory(replay({ phase: "attempt", eventId: "evt_1" })).detail).toBe("Started for evt_1");
  });
});

describe("the History line of a check against Stripe", () => {
  it("a complete automatic run says what it checked and found", () => {
    expect(describeHistory(entry("stripe_check_run", { mode: "test", actor: "schedule", complete: true, examined: 12, newItems: 1, resolved: 0, open: 2 })))
      .toMatchObject({ title: "Check against Stripe", detail: "test mode, automatic: 12 checked; 1 new, 2 waiting" });
    expect(describeHistory(entry("stripe_check_run", { mode: "live", actor: "u1", complete: true, examined: 3, newItems: 0, resolved: 0, open: 0 })).detail)
      .toBe("live mode, started by an admin: 3 checked; nothing wrong");
  });

  it("an incomplete run says so and that nothing was resolved", () => {
    expect(describeHistory(entry("stripe_check_run", { mode: "test", actor: "schedule", complete: false, incomplete: ["Stripe could not be reached"] })).detail)
      .toBe("test mode, automatic: incomplete (Stripe could not be reached); nothing was resolved");
  });
});
