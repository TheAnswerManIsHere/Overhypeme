/**
 * Queue Health says, in words, where the engine cleanup of members' photos
 * stands (plan docs/plans/PLAN_FRIEND_PHOTO_PROTECTIONS.md, increment 3,
 * intent 8): copies and requests in use, waiting, deleted, and failing, so a
 * cleanup that stalls is seen.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

vi.mock("@/components/admin/AdminLayout", () => ({
  AdminLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

import AdminQueueHealth from "./queueHealth";

function stubApi(engineCleanup: Record<string, number>) {
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/api/admin/queue-health")) {
      return new Response(JSON.stringify({ ts: new Date().toISOString(), queues: [], lanes: [], engineCleanup }), { status: 200 });
    }
    return new Response(JSON.stringify({ rows: [], total: 0 }), { status: 200 });
  }));
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("AdminQueueHealth: photos at the image engine", () => {
  it("states each count, and calls out failures", async () => {
    stubApi({ filesInUse: 2, filesWaiting: 1, filesFailing: 3, filesCleaned: 40, requestsPending: 5, requestsFailing: 4, requestsCleaned: 30, requestsUntraceable: 1 });
    render(<AdminQueueHealth />);
    const section = await screen.findByTestId("engine-cleanup");
    expect(section.textContent).toContain("Copies of members' photos sent to fal.ai: 2 still needed (an Overhype is still being drawn from it, or it was sent for a photo check and is kept for up to 3 days), 1 no longer needed and waiting to be deleted, 40 deleted so far; 3 could not be deleted yet; we try again every 10 minutes.");
    expect(section.textContent).toContain("Drawing requests kept by fal.ai (each holds the photo and the pictures drawn from it): 5 still to be deleted (being drawn, or finished and waiting for the next cleanup), 30 deleted so far; 4 could not be deleted yet; we try again every 10 minutes; 1 could not be traced back to fal.ai, so we can't delete them; fal.ai removes them by itself within 90 days.");
    expect(section.textContent).toContain("When to worry:");
  });

  it("says nothing about failures when there are none", async () => {
    stubApi({ filesInUse: 0, filesWaiting: 0, filesFailing: 0, filesCleaned: 0, requestsPending: 0, requestsFailing: 0, requestsCleaned: 0, requestsUntraceable: 0 });
    render(<AdminQueueHealth />);
    const section = await screen.findByTestId("engine-cleanup");
    expect(section.textContent).not.toContain("we try again");
    expect(section.textContent).not.toContain("traced back");
  });
});
