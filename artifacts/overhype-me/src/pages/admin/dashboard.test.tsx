/**
 * The admin dashboard draws every section of what it read, in David's order,
 * and each status tile, a whole "Needs you" row and the spending figures are
 * links. What a tile, row or number says is `dashboardModel.test.ts`; where a
 * link lands the reader is `e2e/dashboardLinks.spec.ts` (Issue #1971).
 */
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";

vi.mock("@/components/admin/AdminLayout", () => ({
  AdminLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("@/components/admin/SeedInvitesTile", () => ({ SeedInvitesTile: () => null }));
vi.mock("@/components/admin/EmailCountsPanel", () => ({ EmailCountsPanel: () => null }));

import AdminDashboard from "./index";
import type { DashboardData } from "./dashboardModel";

const ok = <T,>(data: T) => ({ status: "ok" as const, data });
const none = { count: 0, oldest: null };
const DATA: DashboardData = {
  checkedAt: "2026-12-03T12:00:00Z",
  strip: {
    site: ok({ healthy: true, ongoingIncidents: 0 }),
    readOnly: ok({ enforcing: "off", status: "ok" }),
    ai: ok({ enforcing: "running", paused: false }),
    background: ok({ stuckQueues: 0, heldJobs: 0, failedEmails: 0, judged: true }),
    stripe: ok({ mode: "test", paymentsHealthy: true }),
  },
  needsYou: {
    safety: ok(none), disputes: ok({ source: "stripe", count: 0, nextDueBy: null }), triage: ok(none),
    rendersAwaiting: ok({ ...none, capped: false }), readyToPublish: ok({ ...none, capped: false }), stuck: ok({ ...none, capped: false }),
    heldComments: ok({ count: 2, oldest: "2026-12-03T09:00:00Z" }), failedEmails: ok({ count: 0, since: null }),
  },
  pipeline: ok({ stages: { triage: none, reading: none, gags: none, test_renders: none }, liveThisWeek: 0 }),
  spending: ok({ todayUsd: 1, unpaidTodayUsd: 0, tripwireTodayUsd: 5, monthUsd: 9, monthIncomplete: false }),
};

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("draws its sections in order, and what each shows is a link to the screen that deals with it", async () => {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => url === "/api/admin/dashboard" ? new Response(JSON.stringify(DATA), { status: 200 }) : new Response("{}", { status: 500 })));
  render(<AdminDashboard />);
  const strip = await screen.findByTestId("dashboard-strip");
  expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.firstChild?.textContent)).toEqual(["Needs you", "Moderation pipeline", "The numbers", "Spending today"]);
  expect(within(strip).getAllByRole("link").map((a) => a.dataset["testid"])).toEqual(["strip-site", "strip-readOnly", "strip-ai", "strip-background", "strip-stripe"]);
  // The row is one link: its title and its button are inside it.
  const row = within(screen.getByTestId("needs-comments")).getByRole("link");
  expect(row.getAttribute("href")).toBe("/admin/moderation?section=comments");
  expect(row.textContent).toBe(screen.getByTestId("needs-comments").textContent);
  expect(screen.getByTestId("spending-link").getAttribute("href")).toBe("/admin/costs");
});
