/**
 * @purpose Where focus goes on the admin screens after a key is pressed (Issues #1596 and #1618): a confirmation or a form that opens in place takes focus, and Cancel gives it back to the button that opened it; an action that takes its own row away leaves focus on the list, not on the page's body. Missed Stripe events, Reports, its Copyright tab, and Moderation's comments. That a tab group moves by the arrow keys is `src/__tests__/keyboardHandlers.guard.test.ts`'s, and what a window does with focus is `src/lib/focusFoundation.test.tsx`'s.
 * @subsystem frontend-shell
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";

vi.mock("@/components/admin/AdminLayout", () => ({ AdminLayout: ({ children }: { children: ReactNode }) => <div>{children}</div> }));

import { MissedStripeEventsPanel } from "./MissedStripeEventsPanel";
import AdminModeration from "./moderation";
import AdminReports from "./reports";

/** Answers each request by its path; `sent` holds what was posted, in order. */
let sent: Array<{ path: string; body: unknown }>;
function answering(answer: (path: string) => unknown) {
  sent = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const path = url.split("?")[0]!;
    if (init?.method === "POST") sent.push({ path, body: init.body ? JSON.parse(String(init.body)) : null });
    return new Response(JSON.stringify(answer(url)), { status: 200 });
  }));
}

/** Presses a button as Enter does: from where focus is, which must be the button. */
function press(button: HTMLElement) {
  button.focus();
  act(() => { fireEvent.click(button); });
}

beforeEach(() => {
  window.history.replaceState(null, "", "/admin");
  // jsdom lays nothing out: every element counts as on screen.
  vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("a missed Stripe event", () => {
  it("Replay asks with focus on its answer, Cancel gives focus back, and replaying the only one leaves focus on the panel", async () => {
    let events = [{ id: "evt_1", type: "checkout.session.completed", created: "2026-12-12T00:00:00.000Z" }];
    answering((url) => {
      if (url.endsWith("/replay")) { events = []; return { outcome: "processed" }; }
      return { status: "ok", unprocessed: events.length, events, mode: "test" };
    });
    render(<MissedStripeEventsPanel />);
    press(await screen.findByRole("button", { name: "Replay" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Replay event" }));
    press(screen.getByRole("button", { name: "Cancel" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Replay" }));
    press(screen.getByRole("button", { name: "Replay" }));
    press(screen.getByRole("button", { name: "Replay event" }));
    await screen.findByText(/Every event Stripe sent has been processed/);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId("missed-stripe-events")));
  });
});

const REPORT = {
  id: 801, reference: "R-801", targetKind: "fact", targetKey: "501", existed: true,
  preview: { text: "Alex counted to infinity. Twice.", slug: null, factId: 501 },
  category: "spam", intimate: false, intake: "member", details: "Looks like spam", form: null,
  reporter: { memberId: "m1" }, status: "open", createdAt: "2026-12-12T00:00:00.000Z", deadlineAt: null,
  assessed: false, resolution: null, resolutionNote: null, closedAt: null, quarantineId: null,
  restrictions: [], preservation: "none", addressDismissed: 0, itemReports: 1, ownerReports: 1,
  ownerId: null, ownerStrikes: null, copies: [],
};

describe("Reports", () => {
  it("a confirmation's note takes focus, Cancel gives it back, and dismissing the only report sends the note and leaves focus on the list", async () => {
    let open = [REPORT];
    answering((url) => {
      if (url.endsWith("/dismiss")) { open = []; return { ok: true }; }
      return { reports: open };
    });
    render(<AdminReports />);
    press(await screen.findByTestId("uphold-open"));
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Note (recorded)" }));
    press(screen.getByRole("button", { name: "Cancel" }));
    expect(document.activeElement).toBe(screen.getByTestId("uphold-open"));
    press(screen.getByTestId("dismiss-open"));
    fireEvent.change(screen.getByRole("textbox", { name: "Note (recorded)" }), { target: { value: "Not spam" } });
    press(screen.getByTestId("dismiss-confirm"));
    await screen.findByText("No reports are waiting.");
    expect(sent).toEqual([{ path: "/api/admin/reports/801/dismiss", body: { note: "Not spam" } }]);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId("reports-list")));
  });

  it("the form for a copyright notice that came by post takes focus, and Cancel gives it back", async () => {
    answering((url) => (url.includes("/copyright") ? { notices: [], nextBefore: null } : { reports: [] }));
    render(<AdminReports />);
    fireEvent.click(screen.getByRole("tab", { name: "Copyright" }));
    const enter = await screen.findByRole("button", { name: /enter a notice that came by email or post/i });
    press(enter);
    const form = screen.getByTestId("enter-notice");
    expect(form.contains(document.activeElement)).toBe(true);
    press(within(form).getByRole("button", { name: "Cancel" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /enter a notice that came by email or post/i }));
  });
});

describe("Moderation's comments", () => {
  const comment = (id: number, text: string) => ({
    id, factId: 501, text, createdAt: "2026-12-03T00:00:00.000Z", holdReason: "new_member", aiSuggestion: null, aiReason: null,
    authorId: "u1", authorFirstName: "Kim", authorLastName: null, authorDisplayName: "Kim", authorEmail: "kim@example.test",
  });

  it("Reject opens a window that holds focus and Escape closes; approving the last comment leaves focus on the list", async () => {
    window.history.replaceState(null, "", "/admin/moderation?section=comments");
    answering((url) => (url.endsWith("/pending") ? { comments: [comment(71, "First comment")], trustThreshold: 3 } : { success: true }));
    render(<AdminModeration />);
    fireEvent.click(screen.getByTestId("moderation-section-comments"));
    const reject = await screen.findByRole("button", { name: "Reject" });
    press(reject);
    const dialog = screen.getByRole("dialog", { name: "Reject comment" });
    expect(dialog.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(reject);
    press(screen.getByRole("button", { name: "Approve" }));
    await screen.findByText("No comments waiting");
    expect(sent.map((s) => s.path)).toEqual(["/api/admin/comments/71/approve"]);
    expect(document.activeElement).toBe(screen.getByTestId("comment-reviews"));
  });
});
