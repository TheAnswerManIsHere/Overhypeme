/**
 * A dashboard link opened as a full page load (a new tab, a bookmark) lands
 * on its section even when the sign-in answer arrives after the screen has
 * rendered its loading state (PR #1958, Codex round 2, 4954016120): the
 * scrolling pane mounts only once sign-in resolves, and the landing must
 * start then rather than give up because the pane was missing at first.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render } from "@testing-library/react";

const auth = { isAuthenticated: true, isLoading: true, logout: vi.fn(), role: "admin", realRole: "admin" };
vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => auth }));
vi.mock("@/hooks/use-sign-out", () => ({ useSignOut: () => vi.fn() }));

import { AdminLayout } from "./AdminLayout";

let scrolled: string[];
beforeEach(() => {
  scrolled = [];
  Element.prototype.scrollIntoView = vi.fn(function (this: Element) { scrolled.push(this.id); });
  vi.stubGlobal("fetch", vi.fn(async () => new Response("null", { status: 200 })));
  auth.isLoading = true;
});
afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

const flush = () => act(async () => { await Promise.resolve(); });

describe("AdminLayout lands on a #section after a late sign-in", () => {
  it("starts looking once the pane mounts, and lands on a section already there", async () => {
    window.history.replaceState(null, "", "/admin/operations#incidents");
    const page = () => <AdminLayout title="Operations"><section id="incidents">Recent incidents</section></AdminLayout>;
    const { rerender } = render(page());
    await flush();
    expect(scrolled).toEqual([]);
    auth.isLoading = false; // the sign-in answer arrives
    rerender(page());
    await flush();
    expect(scrolled).toEqual(["incidents"]);
  });

  it("lands on a section whose data arrives after the late sign-in", async () => {
    window.history.replaceState(null, "", "/admin/operations#incidents");
    const { rerender } = render(<AdminLayout title="Operations"><p>Reading…</p></AdminLayout>);
    await flush();
    auth.isLoading = false;
    rerender(<AdminLayout title="Operations"><p>Reading…</p></AdminLayout>);
    await flush();
    expect(scrolled).toEqual([]);
    rerender(<AdminLayout title="Operations"><section id="incidents">Recent incidents</section></AdminLayout>);
    await flush();
    expect(scrolled).toEqual(["incidents"]);
  });
});
