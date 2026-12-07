/**
 * @purpose The admin History lines for payments: a replayed Stripe event names the event and what came of it in words (Issue #1275), and a run of the automatic check against Stripe says whether it was complete and what it found (launch Phase 10, increment 4); and a gag is named by its current place in the list, never its id (#1669).
 * @subsystem payments
 */
import { describe, expect, it } from "vitest";
import { describeHistory, historyFields, historySubject, type FactHistoryEntry } from "./historyWords";

const entry = (action: string, detail: Record<string, unknown>) =>
  ({ action, detail, gag: null, picture: null }) as unknown as FactHistoryEntry;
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

describe("the History line of a repair from Stripe (launch Phase 10, increment 4b)", () => {
  const repair = (detail: Record<string, unknown>) => entry("stripe_check_repair", detail);
  it("names the object and what came of it, with why when it was refused or failed", () => {
    expect(describeHistory(repair({ phase: "outcome", outcome: "repaired", objectId: "sub_1" }))).toMatchObject({ title: "Repair from Stripe", detail: "sub_1: repaired from Stripe" });
    expect(describeHistory(repair({ phase: "outcome", outcome: "held", objectId: "sub_1" })).detail).toMatch(/^sub_1: held: it would remove access or credits/);
    expect(describeHistory(repair({ phase: "outcome", outcome: "failed", reason: "Stripe did not answer", objectId: "pi_1" })).detail).toBe("pi_1: failed (Stripe did not answer)");
    expect(describeHistory(repair({ phase: "attempt", objectId: "in_1" })).detail).toBe("Started for in_1");
  });

  it("a run's line counts what it repaired and replayed", () => {
    expect(describeHistory(entry("stripe_check_run", { mode: "test", actor: "schedule", complete: true, examined: 9, repaired: 2, replayed: 1, open: 0 })).detail)
      .toBe("test mode, automatic: 9 checked; 2 repaired, 1 replayed");
  });
});

describe("a History entry about a gag (#1669)", () => {
  it("names a gag still on the fact by its current place, and one that is gone without a number", () => {
    expect(historySubject({ gag: { ordinal: 1 }, picture: "pet" })).toBe("Gag 1 · pet picture");
    expect(historySubject({ gag: { ordinal: null }, picture: null })).toBe("a removed gag");
    expect(historySubject({ gag: null, picture: null })).toBeNull();
  });

  it("does not show the gag's id among the expanded details", () => {
    const e = { action: "gag_renders_requested", detail: { gagId: 412, redraw: false }, gag: { ordinal: 2 }, picture: null } as unknown as FactHistoryEntry;
    const fields = historyFields(e);
    expect(fields.find((f) => f.label === "About")?.lines).toEqual(["Gag 2"]);
    expect(JSON.stringify(fields)).not.toMatch(/412|Gag id/);
  });
});
