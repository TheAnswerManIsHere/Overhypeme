/**
 * @purpose Admin → Users' "May make test purchases" control (Issue #1604): it shows the effective value and "(admin default)" while no one has chosen, saves an explicit choice on its own with one PATCH, and on a failed save keeps the old value and says so.
 * @subsystem payments
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";

vi.mock("@/components/admin/AdminLayout", () => ({ AdminLayout: ({ children }: { children: ReactNode }) => <div>{children}</div> }));

import AdminUsers from "./users";

const base = {
  id: "u-1", email: "tester@test.local", displayName: "Tess Tester", profileImageUrl: null, isAdmin: true, isActive: true,
  suspendedAt: null, suspendedReason: null, handle: null, membershipTier: "registered", pronouns: null, stripeCustomerId: null,
  emailVerifiedAt: "2026-12-01T00:00:00Z", onboardingCompletedAt: "2026-12-01T00:00:00Z", dateOfBirth: "1990-01-01",
  ageRefusedAt: null, monthlyGenerationLimitOverrideUsd: null, createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z",
  mayTestPurchase: true, mayTestPurchaseIsDefault: true,
};

let patches: unknown[] = [];
let patchReply: { status: number; body: unknown };

beforeEach(() => {
  patches = [];
  patchReply = { status: 200, body: { success: true, user: { ...base, mayTestPurchase: false, mayTestPurchaseIsDefault: false } } };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    if (url.startsWith("/api/admin/users?")) return new Response(JSON.stringify({ users: [base], total: 1, page: 1, limit: 50 }));
    if (url === "/api/admin/users/u-1" && method === "PATCH") {
      patches.push(JSON.parse(String(init!.body)));
      return new Response(JSON.stringify(patchReply.body), { status: patchReply.status });
    }
    return new Response(JSON.stringify({}), { status: 404 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

async function openUser() {
  render(<AdminUsers />);
  fireEvent.click(await screen.findByText("Tess Tester"));
  return screen.findByTestId("admin-user-may-test-purchase");
}

describe("Admin → Users: May make test purchases", () => {
  it("shows the admin default, and saves an explicit choice on its own", async () => {
    const control = await openUser();
    expect(control.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText("(admin default)")).toBeTruthy();
    expect(screen.getByText(/Has no effect in live mode\./)).toBeTruthy();
    fireEvent.click(control);
    await waitFor(() => expect(screen.getByTestId("admin-user-may-test-purchase").getAttribute("aria-checked")).toBe("false"));
    expect(patches).toEqual([{ mayTestPurchase: false }]);
    expect(screen.queryByText("(admin default)")).toBeNull();
  });

  it("a failed save keeps the old value and says so", async () => {
    patchReply = { status: 500, body: { error: "Couldn't save. Try again." } };
    const control = await openUser();
    fireEvent.click(control);
    await waitFor(() => expect(screen.getByText("Couldn't save. Try again.")).toBeTruthy());
    expect(screen.getByTestId("admin-user-may-test-purchase").getAttribute("aria-checked")).toBe("true");
  });
});

describe("Admin → Users: a slow result never lands on another account (PR #1608, review round 1)", () => {
  const other = { ...base, id: "u-2", email: "bea@test.local", displayName: "Bea Other", isAdmin: false, mayTestPurchase: false, mayTestPurchaseIsDefault: true };
  let release: (r: Response) => void;
  let saves: Array<{ url: string; body: unknown }>;

  beforeEach(() => {
    saves = [];
    vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      if (url.startsWith("/api/admin/users?")) return Promise.resolve(new Response(JSON.stringify({ users: [base, other], total: 2, page: 1, limit: 50 })));
      if (method === "PATCH") {
        saves.push({ url, body: JSON.parse(String(init!.body)) });
        // The first PATCH (on Tess) is held until the test releases it.
        if (saves.length === 1) return new Promise<Response>((r) => { release = r; });
        return Promise.resolve(new Response(JSON.stringify({ success: true, user: other })));
      }
      return Promise.resolve(new Response(JSON.stringify({}), { status: 404 }));
    }));
  });

  for (const [name, act] of [
    ["the switch", () => fireEvent.click(screen.getByTestId("admin-user-may-test-purchase"))],
    ["Save", () => fireEvent.click(screen.getByTestId("admin-user-save"))],
  ] as const) {
    it(`${name}: Tess's late result updates her row, and the editor stays on Bea; the next Save targets Bea`, async () => {
      render(<AdminUsers />);
      fireEvent.click(await screen.findByText("Tess Tester"));
      await screen.findByTestId("admin-user-may-test-purchase");
      act();
      await waitFor(() => expect(saves).toHaveLength(1));
      fireEvent.click(screen.getAllByText("Bea Other")[0]);
      await waitFor(() => expect(screen.getByDisplayValue("bea@test.local")).toBeTruthy());
      release(new Response(JSON.stringify({ success: true, user: { ...base, mayTestPurchase: false, mayTestPurchaseIsDefault: false } })));
      await new Promise((r) => setTimeout(r, 0));
      expect(screen.getByDisplayValue("bea@test.local")).toBeTruthy();
      expect(screen.queryByDisplayValue("tester@test.local")).toBeNull();
      fireEvent.click(screen.getByTestId("admin-user-save"));
      await waitFor(() => expect(saves).toHaveLength(2));
      expect(saves[1]!.url).toBe("/api/admin/users/u-2");
    });
  }
});
