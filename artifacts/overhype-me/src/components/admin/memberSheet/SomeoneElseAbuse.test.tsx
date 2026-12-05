/**
 * @purpose The member sheet's Someone Else abuse indication (plan docs/plans/PLAN_FRIEND_PHOTO_PROTECTIONS.md, increment 4, intent 9): a turned-off account shows "Someone Else turned off for abuse" with the date, who and the report; the restore needs a reason, posts it once and then shows Someone Else on again; an account it never applied to shows nothing on the Overview.
 * @subsystem legal-safety
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { SomeoneElseAbuse, type SomeoneElseAbuseView } from "./SomeoneElseAbuse";

afterEach(() => vi.unstubAllGlobals());

const RESTRICTED: SomeoneElseAbuseView = {
  restricted: { placedAt: "2026-12-05T10:00:00.000Z", placedBy: "David", report: { id: 42, reference: "R-16", receivedAt: "2026-12-04T09:00:00.000Z", targetKind: "overhype" } },
  lastRestored: null,
};
const CLEAR: SomeoneElseAbuseView = { restricted: null, lastRestored: { at: "2026-12-05T11:00:00.000Z", by: "David", reason: "mistaken" } };

function stub(views: SomeoneElseAbuseView[]) {
  const posts: unknown[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      expect(url).toBe("/api/admin/users/u1/someone-else/restore");
      posts.push(JSON.parse(String(init.body)));
      return { ok: true, status: 200, json: async () => ({ restored: true }) } as Response;
    }
    expect(url).toBe("/api/admin/users/u1/someone-else");
    const next = views.length > 1 ? views.shift()! : views[0]!;
    return { ok: true, status: 200, json: async () => next } as Response;
  }));
  return posts;
}

describe("SomeoneElseAbuse", () => {
  it("says clearly that Someone Else was turned off for abuse, when, by whom and after which report", async () => {
    stub([RESTRICTED]);
    render(<SomeoneElseAbuse memberId="u1" />);
    const notice = await screen.findByTestId("someone-else-abuse-notice");
    expect(notice.textContent).toContain("Someone Else turned off for abuse");
    expect(notice.textContent).toContain("by David");
    expect(notice.textContent).toContain("report R-16");
    expect(notice.textContent).toContain("an Overhype");
  });

  it("restores only with a reason, then shows it on again", async () => {
    const posts = stub([RESTRICTED, CLEAR]);
    render(<SomeoneElseAbuse memberId="u1" />);
    const button = await screen.findByTestId("someone-else-restore");
    expect((button as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Restore Someone Else for this account/), { target: { value: "mistaken" } });
    fireEvent.click(button);
    await waitFor(() => expect(screen.getByTestId("someone-else-last-restored").textContent).toContain("mistaken"));
    expect(posts).toEqual([{ reason: "mistaken" }]);
    expect(screen.queryByTestId("someone-else-abuse-notice")).toBeNull();
  });

  it("shows nothing on the Overview for an account it does not apply to", async () => {
    stub([CLEAR]);
    const { container } = render(<SomeoneElseAbuse memberId="u1" compact />);
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalled());
    expect(container.textContent).toBe("");
  });
});
