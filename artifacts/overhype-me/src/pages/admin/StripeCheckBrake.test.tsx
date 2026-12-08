/**
 * @purpose The payment check's brake on Billing (Issue #1707): it shows the stored limit with its bounds, saves a new one through the lever route, shows the server's refusal, and says plainly when it cannot load.
 * @subsystem payments
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StripeCheckBrake } from "./StripeCheckBrake";

afterEach(() => vi.unstubAllGlobals());

const BRAKE_ROW = {
  key: "stripe_check_removal_brake", value: "5", valueLabel: null, dataType: "integer", label: "Payment check: members one run may remove",
  description: "The daily check against Stripe always restores access or credits.", minValue: 0, maxValue: 1000, isPublic: false, updatedAt: null,
};
const LIVE_ROW = { ...BRAKE_ROW, key: "stripe_live_mode", value: "false", dataType: "boolean", label: "Stripe live mode", minValue: null, maxValue: null };

describe("StripeCheckBrake", () => {
  it("shows the stored limit and its bounds, and only the brake, not Stripe live mode", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => [BRAKE_ROW, LIVE_ROW] }) as Response));
    render(<StripeCheckBrake />);
    expect(await screen.findByText("Payment check: members one run may remove")).toBeTruthy();
    expect((screen.getByRole("spinbutton") as HTMLInputElement).value).toBe("5");
    expect(screen.getByText("0–1000")).toBeTruthy();
    expect(screen.queryByText("Stripe live mode")).toBeNull();
  });

  it("saves a new limit through the lever route", async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "PATCH") return { ok: true, status: 200, json: async () => ({ value: "12" }) } as Response;
      return { ok: true, status: 200, json: async () => [BRAKE_ROW] } as Response;
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<StripeCheckBrake />);
    fireEvent.change(await screen.findByRole("spinbutton"), { target: { value: "12" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.getByText("Saved")).toBeTruthy());
    const patch = fetchMock.mock.calls.find(([, init]) => init?.method === "PATCH")!;
    expect(patch[0]).toBe("/api/admin/config/stripe_check_removal_brake");
    expect(JSON.parse(String(patch[1]!.body))).toEqual({ value: "12" });
  });

  it("shows the server's refusal and keeps the typed value", async () => {
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) =>
      init?.method === "PATCH"
        ? ({ ok: false, status: 400, json: async () => ({ error: "Value must be at most 1000" }) } as Response)
        : ({ ok: true, status: 200, json: async () => [BRAKE_ROW] } as Response)));
    render(<StripeCheckBrake />);
    fireEvent.change(await screen.findByRole("spinbutton"), { target: { value: "5000" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Value must be at most 1000")).toBeTruthy();
    expect((screen.getByRole("spinbutton") as HTMLInputElement).value).toBe("5000");
  });

  it("says plainly when the limit cannot be loaded, and offers to try again", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 500, json: async () => ({}) }) as Response));
    render(<StripeCheckBrake />);
    expect((await screen.findByRole("alert")).textContent).toContain("The payment check's limit could not be loaded.");
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });
});
