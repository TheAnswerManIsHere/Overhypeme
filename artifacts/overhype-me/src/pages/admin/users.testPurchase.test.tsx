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
    expect(control.textContent).toContain("(admin default)");
    expect(screen.getByText(/Has no effect in live mode\./)).toBeTruthy();
    fireEvent.click(control);
    await waitFor(() => expect(screen.getByTestId("admin-user-may-test-purchase").getAttribute("aria-checked")).toBe("false"));
    expect(patches).toEqual([{ mayTestPurchase: false }]);
    expect(screen.getByTestId("admin-user-may-test-purchase").textContent).not.toContain("(admin default)");
  });

  it("a failed save keeps the old value and says so", async () => {
    patchReply = { status: 500, body: { error: "Couldn't save. Try again." } };
    const control = await openUser();
    fireEvent.click(control);
    await waitFor(() => expect(screen.getByText("Couldn't save. Try again.")).toBeTruthy());
    expect(screen.getByTestId("admin-user-may-test-purchase").getAttribute("aria-checked")).toBe("true");
  });
});
