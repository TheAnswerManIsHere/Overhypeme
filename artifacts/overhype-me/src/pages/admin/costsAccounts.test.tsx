// PLAN_AI_SPEND_ALERT.md, PI-7: the Costs page's list of today's accounts at $5 or more.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AccountsTodayPanel } from "./costsAccounts";

const answer = (status: number, body: unknown) => vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status })));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("today's accounts using the most AI", () => {
  it("shows each one's spending, its stop, whether it is stopped, and links to its member sheet", async () => {
    answer(200, { accounts: [
      { userId: "u-1", email: "a@test.local", spentUsd: 12.01, stopUsd: 10, stopped: true },
      { userId: "u-2", email: null, spentUsd: 6, stopUsd: 10, stopped: false },
      { userId: "u-3", email: "c@test.local", spentUsd: 5.5, stopUsd: 0, stopped: true },
    ] });
    render(<AccountsTodayPanel />);
    const first = await screen.findByTestId("costs-account-u-1");
    expect(first.textContent).toContain("$12.01");
    expect(first.textContent).toContain("$10.00");
    expect(first.textContent).toContain("Stopped until tomorrow");
    expect(first.querySelector("a")!.getAttribute("href")).toBe("/admin/users?member=u-1&tab=billing");
    expect(screen.getByTestId("costs-account-u-2").textContent).toContain("Running");
    expect(screen.getByTestId("costs-account-u-2").textContent).toContain("u-2");
    expect(screen.getByTestId("costs-account-u-3").textContent).toContain("turned off");
  });

  it("says when there are none, and offers a retry when it cannot be read", async () => {
    answer(500, { error: "x" });
    render(<AccountsTodayPanel />);
    const retry = await screen.findByRole("button", { name: "Retry" });
    answer(200, { accounts: [] });
    fireEvent.click(retry);
    expect(await screen.findByText("No account has reached $5 today.")).toBeTruthy();
  });
});
