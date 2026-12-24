/**
 * The Moderation screen's two lists: Fact Reviews opens by default, and the
 * dashboard's held-comments link opens Comment Reviews. Read in a browser
 * until the test proof (Issue #1971).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

vi.mock("@/components/admin/AdminLayout", () => ({
  AdminLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

import AdminModeration from "./moderation";

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(
    String(url).includes("/comments") ? { comments: [], trustThreshold: 3 } : { reviews: [], total: 0, page: 1, limit: 20 },
  ), { status: 200 })));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.history.replaceState(null, "", "/"); });

const open = (address: string) => {
  window.history.replaceState(null, "", address);
  render(<AdminModeration />);
  return screen.getAllByRole("tab").map((t) => [t.textContent, t.getAttribute("aria-selected")]);
};

describe("the Moderation screen", () => {
  it("opens on Fact Reviews, with its four filters", async () => {
    expect(open("/admin/moderation")).toEqual([["Fact Reviews", "true"], ["Comment Reviews", "false"]]);
    for (const name of ["Pending", "Approved", "Rejected", "All"]) expect(await screen.findByRole("button", { name })).toBeTruthy();
  });

  it("opens Comment Reviews from the dashboard's held-comments link", () => {
    expect(open("/admin/moderation?section=comments")).toEqual([["Fact Reviews", "false"], ["Comment Reviews", "true"]]);
  });
});
