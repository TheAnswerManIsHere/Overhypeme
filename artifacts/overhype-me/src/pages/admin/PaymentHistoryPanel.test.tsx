/**
 * @purpose Issue #1275: the Payment history on admin Billing shows each check, replay and repair from Stripe in words — when, who, the mode and what came of it — keeps an earlier run's repairs after a newer run, says an unfinished attempt is unfinished, pages to older records, and re-reads when told to; who acted is the record's `by`, so a deleted admin never reads as the automatic check, and a refresh during Show older never splices two snapshots (PR #1606 round 1).
 * @subsystem payments
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PaymentHistoryPanel, paymentHistoryLine, who, type PaymentHistoryEntry } from "./PaymentHistoryPanel";
import { paymentHistoryDetail, stripeIdHref, stripeIdParts, type DetailField } from "./paymentHistoryDetail";
import { DELIVERY_CHECK_LABEL } from "@/components/admin/factSheet/historyWords";

afterEach(() => vi.unstubAllGlobals());

const at = "2026-12-04T10:00:00Z";
const RUN_NEW: PaymentHistoryEntry = { id: 9, action: "stripe_check_run", by: "admin", actorId: "a1", actorName: "Pat Admin", createdAt: at, detail: { mode: "test", actor: "admin", complete: true, examined: 4, open: 0 } };
const REPAIR_OLD: PaymentHistoryEntry = { id: 5, action: "stripe_check_repair", by: "automatic", actorId: null, actorName: null, createdAt: at, detail: { phase: "outcome", objectId: "sub_123", kind: "access_kept", mode: "test", outcome: "repaired" } };
const REPLAY: PaymentHistoryEntry = { id: 4, action: "stripe_event_replayed", by: "admin", actorId: "a1", actorName: "Pat Admin", createdAt: at, detail: { phase: "outcome", eventId: "evt_1", eventType: "invoice.paid", liveMode: true, outcome: "refused", reason: "wrong_mode" } };
const STALLED: PaymentHistoryEntry = { id: 3, action: "stripe_check_repair", by: "admin", actorId: "a1", actorName: "Pat Admin", createdAt: at, detail: { phase: "attempt", objectId: "in_9", kind: "payment_unrecorded", mode: "live" } };
const RUN_OLD: PaymentHistoryEntry = { id: 2, action: "stripe_check_run", by: "automatic", actorId: null, actorName: null, createdAt: at, detail: { mode: "test", actor: "schedule", complete: true, examined: 4, repaired: 1, open: 0 } };

function stub(pages: Record<string, { entries: PaymentHistoryEntry[]; nextBefore: number | null }>) {
  const fn = vi.fn(async (url: string) => {
    const page = pages[url];
    if (!page) throw new Error(`unexpected ${url}`);
    return { ok: true, status: 200, json: async () => page } as Response;
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

describe("PaymentHistoryPanel", () => {
  it("lists each record in words, keeps an earlier run's repair after a newer run, and pages to older ones", async () => {
    stub({
      "/api/admin/stripe/history": { entries: [RUN_NEW, REPAIR_OLD, REPLAY], nextBefore: 4 },
      "/api/admin/stripe/history?before=4": { entries: [STALLED, RUN_OLD], nextBefore: null },
    });
    render(<PaymentHistoryPanel />);
    const first = await screen.findAllByTestId("payment-history-entry");
    expect(first).toHaveLength(3);
    expect(first[0]!.textContent).toMatch(/Check against Stripe.*Pat Admin · test mode/);
    expect(first[0]!.textContent).toMatch(/started by an admin: 4 checked; nothing wrong/);
    expect(first[1]!.textContent).toMatch(/Repair from Stripe.*the automatic check · test mode/);
    expect(first[1]!.textContent).toMatch(/sub_123: repaired from Stripe/);
    expect(first[2]!.textContent).toMatch(/Missed Stripe event replayed.*live mode/);
    expect(first[2]!.textContent).toMatch(/invoice\.paid evt_1: refused: the event is in the other Stripe mode/);

    fireEvent.click(screen.getByTestId("payment-history-more"));
    await waitFor(() => expect(screen.getAllByTestId("payment-history-entry")).toHaveLength(5));
    const all = screen.getAllByTestId("payment-history-entry");
    expect(all[3]!.textContent).toMatch(/Started for in_9; no outcome was recorded/);
    expect(all[4]!.textContent).toMatch(/automatic: 4 checked; 1 repaired/);
    expect(screen.queryByTestId("payment-history-more")).toBeNull();
  });

  it("says so when nothing is recorded, and re-reads when its key changes", async () => {
    const fn = stub({ "/api/admin/stripe/history": { entries: [], nextBefore: null } });
    const { rerender } = render(<PaymentHistoryPanel reloadKey={0} />);
    expect(await screen.findByTestId("payment-history-empty")).toBeTruthy();
    rerender(<PaymentHistoryPanel reloadKey={1} />);
    await waitFor(() => expect(fn).toHaveBeenCalledTimes(2));
  });

  it("reports a failed read instead of an empty history", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 500, json: async () => ({}) }) as Response));
    render(<PaymentHistoryPanel />);
    expect((await screen.findByRole("alert")).textContent).toMatch(/could not be loaded \(HTTP 500\)/);
    expect(screen.queryByTestId("payment-history-empty")).toBeNull();
  });

  it("says who acted from the record's `by`: a deleted admin is an admin, and an older replay with no actor is not recorded", () => {
    expect(who({ ...REPAIR_OLD, by: "admin", actorId: null, actorName: null })).toBe("an admin whose account has since been deleted");
    expect(who({ ...REPLAY, by: "unknown", actorId: null, actorName: null })).toMatch(/^not recorded: the automatic check, or an admin/);
    expect(who({ ...REPAIR_OLD, by: "automatic" })).toBe("the automatic check");
  });

  it("a refresh while Show older is loading wins: the older page is dropped and paging still reaches every record", async () => {
    let releaseOlder: () => void = () => {};
    const olderGate = new Promise<void>((r) => { releaseOlder = r; });
    let firstCalls = 0;
    const NEW: PaymentHistoryEntry = { ...RUN_NEW, id: 10 };
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const json = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as Response;
      if (url === "/api/admin/stripe/history") {
        firstCalls++;
        // Before the refresh: 9, 5, 4. After it, a newer record 10 has arrived: 10, 9, 5.
        return json(firstCalls === 1 ? { entries: [RUN_NEW, REPAIR_OLD, REPLAY], nextBefore: 4 } : { entries: [NEW, RUN_NEW, REPAIR_OLD], nextBefore: 5 });
      }
      if (url === "/api/admin/stripe/history?before=4") { await olderGate; return json({ entries: [STALLED, RUN_OLD], nextBefore: null }); }
      if (url === "/api/admin/stripe/history?before=5") return json({ entries: [REPLAY, STALLED, RUN_OLD], nextBefore: null });
      throw new Error(`unexpected ${url}`);
    }));
    const { rerender } = render(<PaymentHistoryPanel reloadKey={0} />);
    await waitFor(() => expect(screen.getAllByTestId("payment-history-entry")).toHaveLength(3));
    fireEvent.click(screen.getByTestId("payment-history-more"));
    rerender(<PaymentHistoryPanel reloadKey={1} />);
    await waitFor(() => expect(screen.getAllByTestId("payment-history-entry")[0]!.textContent).toMatch(/Check against Stripe/));
    await waitFor(() => expect(screen.getAllByTestId("payment-history-entry")).toHaveLength(3));
    releaseOlder();
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getAllByTestId("payment-history-entry")).toHaveLength(3);
    expect(screen.getByTestId("payment-history-more")).toBeTruthy();
    fireEvent.click(screen.getByTestId("payment-history-more"));
    await waitFor(() => expect(screen.getAllByTestId("payment-history-entry")).toHaveLength(6));
  });

  it("labels a replay of the hourly delivery check's test event as that, and leaves a member's replay unlabelled (Operations watch, Phase 1)", () => {
    const canary: PaymentHistoryEntry = { ...REPLAY, detail: { ...REPLAY.detail, eventType: "customer.updated", outcome: "ignored_unhandled", reason: undefined, deliveryCheck: true } };
    expect(paymentHistoryLine(canary).line).toContain(DELIVERY_CHECK_LABEL);
    expect(paymentHistoryLine(REPLAY).line ?? "").not.toContain(DELIVERY_CHECK_LABEL);
  });
});

// ─── Issue #1620: the newest 5, Show more, then Show older ──────────────────

const many = (n: number, from = 100): PaymentHistoryEntry[] =>
  Array.from({ length: n }, (_, i) => ({ ...RUN_NEW, id: from - i }));

describe("PaymentHistoryPanel: the newest 5, then Show more, then Show older (Issue #1620)", () => {
  it("opens on 5 plain rows; Show more reveals the loaded rest in a scroll box with no request; Show older follows only with a cursor", async () => {
    const fn = stub({
      "/api/admin/stripe/history": { entries: many(12), nextBefore: 89 },
      "/api/admin/stripe/history?before=89": { entries: many(3, 88), nextBefore: null },
    });
    render(<PaymentHistoryPanel />);
    await waitFor(() => expect(screen.getAllByTestId("payment-history-entry")).toHaveLength(5));
    expect(screen.getByTestId("payment-history-list").getAttribute("data-scrolls")).toBe("false");
    expect(screen.queryByText(/Scroll inside the box/)).toBeNull();
    expect(screen.queryByTestId("payment-history-more")).toBeNull();

    fireEvent.click(screen.getByTestId("payment-history-show-more"));
    expect(screen.getAllByTestId("payment-history-entry")).toHaveLength(12);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("payment-history-list").getAttribute("data-scrolls")).toBe("true");
    expect(screen.getByText(/Scroll inside the box/)).toBeTruthy();
    expect(screen.queryByTestId("payment-history-show-more")).toBeNull();

    fireEvent.click(screen.getByTestId("payment-history-more"));
    await waitFor(() => expect(screen.getAllByTestId("payment-history-entry")).toHaveLength(15));
    expect(screen.queryByTestId("payment-history-more")).toBeNull();
  });

  it("with more than 5 and no older page, Show more reveals the rest and Show older never appears", async () => {
    stub({ "/api/admin/stripe/history": { entries: many(7), nextBefore: null } });
    render(<PaymentHistoryPanel />);
    await waitFor(() => expect(screen.getAllByTestId("payment-history-entry")).toHaveLength(5));
    expect(screen.queryByTestId("payment-history-more")).toBeNull();
    fireEvent.click(screen.getByTestId("payment-history-show-more"));
    expect(screen.getAllByTestId("payment-history-entry")).toHaveLength(7);
    expect(screen.queryByTestId("payment-history-more")).toBeNull();
  });

  it("a reload while Show older is loading, with the list expanded and a row open, shows one snapshot of 5, all closed, whose cursor reaches the older records", async () => {
    let releaseOlder: () => void = () => {};
    const olderGate = new Promise<void>((r) => { releaseOlder = r; });
    let firstCalls = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const json = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as Response;
      if (url === "/api/admin/stripe/history") {
        firstCalls++;
        return json(firstCalls === 1 ? { entries: many(8), nextBefore: 93 } : { entries: many(8, 101), nextBefore: 94 });
      }
      if (url === "/api/admin/stripe/history?before=93") { await olderGate; return json({ entries: many(2, 92), nextBefore: null }); }
      if (url === "/api/admin/stripe/history?before=94") return json({ entries: many(4, 93), nextBefore: null });
      throw new Error(`unexpected ${url}`);
    }));
    const { rerender } = render(<PaymentHistoryPanel reloadKey={0} />);
    await waitFor(() => expect(screen.getAllByTestId("payment-history-entry")).toHaveLength(5));
    fireEvent.click(screen.getByTestId("payment-history-show-more"));
    fireEvent.click(screen.getAllByTestId("payment-history-toggle")[0]!);
    expect(screen.getAllByTestId("payment-history-detail")).toHaveLength(1);
    fireEvent.click(screen.getByTestId("payment-history-more"));
    rerender(<PaymentHistoryPanel reloadKey={1} />);
    await waitFor(() => expect(firstCalls).toBe(2));
    await waitFor(() => expect(screen.getAllByTestId("payment-history-entry")).toHaveLength(5));
    releaseOlder();
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getAllByTestId("payment-history-entry")).toHaveLength(5);
    expect(screen.queryByTestId("payment-history-detail")).toBeNull();
    fireEvent.click(screen.getByTestId("payment-history-show-more"));
    fireEvent.click(screen.getByTestId("payment-history-more"));
    await waitFor(() => expect(screen.getAllByTestId("payment-history-entry")).toHaveLength(12));
  });
});

// ─── Issue #1621: a row opens to everything its record holds ────────────────

const flat = (fields: DetailField[], prefix = ""): string[] =>
  fields.flatMap((f) => (f.children ? [`${prefix}${f.label}`, ...flat(f.children, `${prefix}${f.label} › `)] : [`${prefix}${f.label}: ${f.value}`]));

const SUB = "sub_1QaBcDeFgHiJkL";
const EVT = "evt_1PqRsTuVwXyZ12";
const PROD = "prod_QaBcDeFgHiJ123";
const PRICE = "price_1QaBcDeFgHiJ4";

const RUN_FULL: PaymentHistoryEntry = {
  ...RUN_OLD,
  detail: {
    mode: "live", actor: "schedule", jobId: 77, startedAt: "2026-12-04T09:00:00Z", finishedAt: "2026-12-04T09:01:00Z",
    complete: true, incomplete: [], windowFrom: "2026-12-03T09:00:00Z", windowTo: "2026-12-04T09:00:00Z",
    examined: 40, findings: 25, newItems: 0, resolved: 0, open: 2, passedOverDeleted: 0,
    repaired: 23,
    repairedItems: Array.from({ length: 20 }, (_, i) => ({ objectId: `${SUB}${i}`, kind: "access_kept", userId: null, sentence: `Subscription ${SUB}${i} was active in Stripe`, removed: false, futureField: i === 0 ? "kept" : undefined })),
    notRepaired: [],
    brake: { limit: 5, members: 0, engaged: false, held: [] },
    replayed: 0, replayFailed: 0, replayWithheld: 0,
    catalogue: { readable: true, findings: 0, mirrorInStep: false },
    someNewThing: "shown anyway",
  },
};

describe("PaymentHistoryPanel: a row opens to its detail (Issue #1621)", () => {
  it("opens by click and by keyboard, closes again, and a Stripe link inside does not close it", async () => {
    stub({ "/api/admin/stripe/history": { entries: [{ ...REPAIR_OLD, detail: { ...REPAIR_OLD.detail, objectId: SUB } }], nextBefore: null } });
    render(<PaymentHistoryPanel />);
    const toggle = await screen.findByTestId("payment-history-toggle");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    const link = screen.getAllByTestId("payment-history-stripe-link")[0]!;
    expect(link.getAttribute("href")).toBe(`https://dashboard.stripe.com/test/subscriptions/${SUB}`);
    expect(link.getAttribute("target")).toBe("_blank");
    fireEvent.click(link);
    expect(screen.getByTestId("payment-history-detail")).toBeTruthy();
    fireEvent.click(toggle);
    expect(screen.queryByTestId("payment-history-detail")).toBeNull();
    // A native button: Enter and Space activate it, and it is in the Tab order.
    expect(toggle.tagName).toBe("BUTTON");
    expect(toggle.getAttribute("type")).toBe("button");
    toggle.focus();
    expect(document.activeElement).toBe(toggle);
  });

  it("a check run: every field in words, the 23-of-20 cap said, the window worded as meant-to-check, and an unknown field still shown", () => {
    const { notes, fields } = paymentHistoryDetail(RUN_FULL);
    expect(notes.join(" ")).toMatch(/23 repaired; 20 are listed in this record/);
    const lines = flat(fields);
    expect(lines).toContain("Started by: the automatic check");
    expect(lines.some((l) => l.startsWith("Meant to check for unrecorded checkouts from: "))).toBe(true);
    expect(lines).toContain("Why it did not complete: none");
    expect(lines).toContain("Passed over because they belong to a deleted account: 0");
    expect(lines).toContain("Catalogue check › The site's copy of the catalogue matched Stripe: no");
    expect(lines).toContain("Safety limit on removals › The limit stopped this run's removals: no");
    expect(lines).toContain("Some new thing: shown anyway");
    expect(lines.some((l) => l.endsWith("Future field: kept"))).toBe(true);
    const listed = fields.find((f) => f.label === "Repairs listed in this record")!;
    expect(listed.children).toHaveLength(20);
    expect(listed.children![0]!.label).toBe(`Subscription ${SUB}0 was active in Stripe`);
  });

  it("an incomplete run says so; the safety limit is named only from the run's brake", () => {
    const stopped = paymentHistoryDetail({ ...RUN_FULL, detail: { ...RUN_FULL.detail, complete: false, incomplete: ["Stripe could not be reached"], brake: { limit: 5, members: 9, engaged: true, held: [SUB] } } });
    expect(stopped.notes.join(" ")).toMatch(/did not complete, so no payment problem was marked resolved/);
    expect(stopped.notes.join(" ")).not.toMatch(/nothing (it found )?was (marked )?resolved|not fully checked/i);
    expect(stopped.notes.join(" ")).toMatch(/safety limit stopped every removal .* 9 members, over the limit of 5/);
    expect(flat(stopped.fields)).toContain(`Safety limit on removals › Held back by the limit › 1: ${SUB}`);
    const notStopped = paymentHistoryDetail({ ...RUN_FULL, detail: { ...RUN_FULL.detail, brake: { limit: 5, members: 1, engaged: false, held: [SUB] } } });
    expect(notStopped.notes.join(" ")).toMatch(/did not stop this check/);
    expect(flat(notStopped.fields)).toContain(`Safety limit on removals › Held back because their repair did not go through › 1: ${SUB}`);
    const held = paymentHistoryDetail({ ...REPAIR_OLD, detail: { ...REPAIR_OLD.detail, outcome: "held" } });
    expect(held.notes.join(" ")).toMatch(/Held on this attempt/);
    expect(flat(held.fields)).toContain("Outcome: held on this attempt: it would remove access or Hypium");
    expect(JSON.stringify(held)).not.toMatch(/limit/);
  });

  it("a repair, a replay and an offers apply each show their object, outcome and reason", () => {
    const repair = flat(paymentHistoryDetail({ ...REPAIR_OLD, detail: { ...REPAIR_OLD.detail, outcome: "refused", reason: "no repair applies" } }).fields);
    expect(repair).toEqual(expect.arrayContaining(["Object: sub_123", "Kind: access_kept", "Outcome: refused", "Reason: no repair applies", "Recorded as: the outcome"]));
    const replay = flat(paymentHistoryDetail(REPLAY).fields);
    expect(replay).toEqual(expect.arrayContaining(["Event: evt_1", "Event type: invoice.paid", "Stripe mode: live", "Reason: refused: the event is in the other Stripe mode"]));
    const apply: PaymentHistoryEntry = {
      id: 1, action: "stripe_catalogue_applied", by: "admin", actorId: "a1", actorName: "Pat Admin", createdAt: at,
      detail: { by: "admin", phase: "outcome", objectId: "catalogue:test", mode: "test", accountId: "acct_1AbCdEfGhIjKlMn", status: "failed", step: "archive a price", reason: "rate limited",
        changes: [{ kind: "price_created", id: PRICE, words: `Created ${PRICE} for ${PROD}`, extra: false }], mirror: { refreshed: [], failed: [{ id: PROD, reason: "timeout" }], inStep: null }, matchesDefinition: null },
    };
    const lines = flat(paymentHistoryDetail(apply).fields);
    expect(lines).toEqual(expect.arrayContaining([
      "How it ended: failed", "Stopped at: archive a price", "Reason: rate limited",
      `Changes made in Stripe › Created ${PRICE} for ${PROD} › Kind: price_created`,
      `Changes made in Stripe › Created ${PRICE} for ${PROD} › Extra: no`,
      "The site's copy of the catalogue › Re-read from Stripe: none",
      "The site's copy of the catalogue › Matched Stripe: none recorded",
      "Stripe matches the approved offers: none recorded",
    ]));
  });

  it("an incomplete payment check with a readable catalogue and a resolved count, and a withheld replay with no failed repair, claim nothing their record does not show", () => {
    const d = paymentHistoryDetail({ ...RUN_FULL, detail: { ...RUN_FULL.detail, complete: false, incomplete: ["Stripe's recent events could not be read"], resolved: 2, catalogue: { readable: true, findings: 2, mirrorInStep: true }, replayWithheld: 1, notRepaired: [], brake: { limit: 5, members: 0, engaged: false, held: [] } } });
    const all = [...d.notes, ...flat(d.fields)].join(" | ");
    expect(all).toContain("Problems that went away: 2");
    expect(all).toMatch(/catalogue check runs on its own and can still resolve catalogue problems/);
    expect(all).toContain("Missed Stripe events held back from replay: 1");
    expect(all).toMatch(/or one whose change was still being delivered/);
    expect(all).not.toMatch(/repair did not go through"?$|because their object's repair/);
  });

  it("finds a Checkout Session id, with its mode segment, in a sentence; links it in the record's mode, or not at all without one", () => {
    for (const id of ["cs_test_a1B2c3D4e5F6g7", "cs_live_a1B2c3D4e5F6g7"]) {
      const parts = stripeIdParts(`Checkout ${id} was paid in Stripe`, "test");
      expect(parts).toContainEqual({ id, href: `https://dashboard.stripe.com/test/search?query=${id}` });
    }
    const noMode = paymentHistoryDetail({ ...REPLAY, id: 31, detail: { phase: "attempt", objectId: "cs_live_a1B2c3D4e5F6g7" } });
    expect(noMode.notes.join(" ")).toMatch(/The Stripe mode was not recorded/);
  });

  it("links each Stripe id in the record's mode, searches where the dashboard has no page, and leaves look-alikes as text", () => {
    expect(stripeIdHref(SUB, "live")).toBe(`https://dashboard.stripe.com/subscriptions/${SUB}`);
    expect(stripeIdHref("pi_3QaBcDeFgHiJkL", "test")).toBe("https://dashboard.stripe.com/test/payments/pi_3QaBcDeFgHiJkL");
    expect(stripeIdHref("ch_3QaBcDeFgHiJkL", "live")).toBe("https://dashboard.stripe.com/payments/ch_3QaBcDeFgHiJkL");
    expect(stripeIdHref("in_1QaBcDeFgHiJkL", "live")).toBe("https://dashboard.stripe.com/invoices/in_1QaBcDeFgHiJkL");
    expect(stripeIdHref("dp_1QaBcDeFgHiJkL", "live")).toBe("https://dashboard.stripe.com/disputes/dp_1QaBcDeFgHiJkL");
    expect(stripeIdHref("du_1QaBcDeFgHiJkL", "test")).toBe("https://dashboard.stripe.com/test/disputes/du_1QaBcDeFgHiJkL");
    expect(stripeIdHref("cus_QaBcDeFgHiJkL1", "live")).toBe("https://dashboard.stripe.com/customers/cus_QaBcDeFgHiJkL1");
    expect(stripeIdHref(EVT, "test")).toBe(`https://dashboard.stripe.com/test/events/${EVT}`);
    for (const id of ["cs_test_a1B2c3D4e5F6", PROD, PRICE, "acct_1AbCdEfGhIjKlMn"]) {
      expect(stripeIdHref(id, "live")).toBe(`https://dashboard.stripe.com/search?query=${encodeURIComponent(id)}`);
    }
    const parts = stripeIdParts(`price_created: ${PRICE} on catalogue:test; price_archived`, "test");
    expect(parts.filter((p) => "id" in p).map((p) => ("id" in p ? p.id : ""))).toEqual([PRICE]);
  });

  it("a record with no Stripe mode shows its ids as text and says why there is no link", async () => {
    const attempt: PaymentHistoryEntry = { ...REPLAY, id: 30, detail: { phase: "attempt", by: "admin", eventId: EVT } };
    expect(paymentHistoryDetail(attempt).notes.join(" ")).toMatch(/The Stripe mode was not recorded, so there is no link/);
    stub({ "/api/admin/stripe/history": { entries: [attempt], nextBefore: null } });
    render(<PaymentHistoryPanel />);
    fireEvent.click(await screen.findByTestId("payment-history-toggle"));
    expect(screen.getByTestId("payment-history-detail").textContent).toContain(EVT);
    expect(screen.queryByTestId("payment-history-stripe-link")).toBeNull();
  });
});

