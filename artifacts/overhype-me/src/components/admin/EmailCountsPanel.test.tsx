/**
 * @purpose The admin email panel (launch Phase 12, increment 5): loading, loaded with zeros shown as 0, the three groups kept apart, and failed with a retry that loads.
 * @subsystem email
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { EmailCountsPanel, type EmailCounts } from "./EmailCountsPanel";

const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response;
const zero = { profile: 0, unsubscribe_link: 0, mail_client_one_click: 0, complaint: 0, hard_bounce: 0, admin: 0 };
const COUNTS: EmailCounts = {
  onboarded: 12,
  signupAnswers: {
    fact_of_the_day: { ticked: 5, default_checked: 4, declined: 3, none: 0 },
    product_news: { ticked: 1, default_checked: 2, declined: 9, none: 0 },
  },
  choicesOn: { fact_of_the_day: 8, product_news: 7 },
  turnedOff: { last7Days: { ...zero, unsubscribe_link: 2 }, last30Days: { ...zero, unsubscribe_link: 3, complaint: 1 } },
  suppressions: { hard_bounce: 0, complaint: 1, invite_block: 2 },
  lastFactOfTheDay: { sendDay: "2026-12-03", queued: 8, skippedAtQueueing: 0, heldBackAtDelivery: 1 },
};

afterEach(() => { vi.unstubAllGlobals(); });

describe("EmailCountsPanel", () => {
  it("shows each group, with zeros as 0", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(200, COUNTS)));
    render(<EmailCountsPanel />);
    expect(screen.getByTestId("email-counts-loading")).toBeTruthy();
    await screen.findByText("Sign-up answer");
    const panel = screen.getByTestId("email-counts").textContent ?? "";
    expect(panel).toContain("What the 12 members who finished signing up answered then");
    expect(panel).toContain("Not recorded0");
    // Each list's sign-up answer on its own (Issue #1535).
    expect(screen.getByTestId("email-counts-signup-fact_of_the_day").textContent).toBe("Fact of the DayTicked the box5Left it ticked4Unticked it3Not recorded0");
    expect(screen.getByTestId("email-counts-signup-product_news").textContent).toBe("Product newsTicked the box1Left it ticked2Unticked it9Not recorded0");
    expect(panel).toContain("The email's unsubscribe link2 / 3");
    expect(panel).toContain("A spam report0 / 1");
    expect(panel).toContain("Bounced0");
    expect(panel).toContain("Asked for no invites (invites only)2");
    expect(panel).toContain("Sent on 2026-12-03");
    expect(panel).toContain("Held back at sending1");
  });

  it("says held back is not available once the batch's emails were cleared, never 0", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(200, { ...COUNTS, lastFactOfTheDay: { ...COUNTS.lastFactOfTheDay!, heldBackAtDelivery: null } })));
    render(<EmailCountsPanel />);
    await screen.findByText("Sign-up answer");
    const panel = screen.getByTestId("email-counts").textContent ?? "";
    expect(panel).toContain("Held back at sendingNot available");
    expect(panel).toContain("no longer in the email queue");
  });

  it("says when none has been sent yet", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(200, { ...COUNTS, lastFactOfTheDay: null })));
    render(<EmailCountsPanel />);
    expect(await screen.findByText("None sent yet.")).toBeTruthy();
  });

  it("says it failed and loads on Try again", async () => {
    let fail = true;
    vi.stubGlobal("fetch", vi.fn(async () => (fail ? json(500, {}) : json(200, COUNTS))));
    render(<EmailCountsPanel />);
    await screen.findByTestId("email-counts-failed");
    fail = false;
    fireEvent.click(screen.getByText("Try again"));
    await screen.findByText("Sign-up answer");
    expect(screen.queryByTestId("email-counts-failed")).toBeNull();
  });
});
