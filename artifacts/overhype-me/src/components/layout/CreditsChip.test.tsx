/**
 * @purpose The header's credits chip (#1502): a link to the credit pack in every state of the read, a number only once the balance is known (never a zero standing in for loading or a failed read), a below-zero balance written with a minus, the smallest statement asked for, and a fresh read when a spend or purchase invalidates the shared credits key.
 * @subsystem membership
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { CreditsChip, chipBalance } from "./CreditsChip";
import { MY_CREDITS_QUERY_KEY } from "@/components/account/creditsQuery";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function renderChip() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><CreditsChip /></QueryClientProvider>);
  return client;
}

const ok = (balance: number) => ({ ok: true, status: 200, json: async () => ({ balance, lines: [], hasOlder: false }) }) as Response;

describe("CreditsChip", () => {
  it("is a link to the credit pack while loading, and shows no number", () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));
    renderChip();
    const chip = screen.getByTestId("nav-credits-chip");
    expect(chip.getAttribute("href")).toBe("/pricing#credits");
    expect(chip.getAttribute("data-state")).toBe("loading");
    expect(chip.textContent).not.toMatch(/\d/);
    expect(screen.queryByTestId("nav-credits-balance")).toBeNull();
  });

  it("stays a link to the credit pack after a failed read, and never shows 0", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 500, json: async () => ({ error: "boom" }) }) as Response));
    renderChip();
    const chip = screen.getByTestId("nav-credits-chip");
    await waitFor(() => expect(chip.getAttribute("data-state")).toBe("failed"));
    expect(chip.getAttribute("href")).toBe("/pricing#credits");
    expect(chip.textContent).not.toMatch(/\d/);
    expect(chip.getAttribute("aria-label")).toBe("Your credits. Get more credits");
  });

  it.each([[7, "7", "7 credits"], [1, "1", "1 credit"], [0, "0", "0 credits"], [-3, "−3", "−3 credits"], [123456, "123456", "123456 credits"]])(
    "shows a balance of %i as %s, named in its label",
    async (balance, shown, named) => {
      vi.stubGlobal("fetch", vi.fn(async () => ok(balance)));
      renderChip();
      expect((await screen.findByTestId("nav-credits-balance")).textContent).toBe(shown);
      expect(screen.getByTestId("nav-credits-chip").getAttribute("aria-label")).toBe(`${named}. Get more credits`);
    },
  );

  it("asks for the smallest statement, and reads again when the shared credits key is invalidated", async () => {
    let balance = 5;
    const fetchFn = vi.fn(async (_url: string) => ok(balance));
    vi.stubGlobal("fetch", fetchFn);
    const client = renderChip();
    expect((await screen.findByTestId("nav-credits-balance")).textContent).toBe("5");
    expect(fetchFn.mock.calls[0][0]).toBe("/api/me/credits?limit=1");
    balance = 4;
    await act(async () => { await client.invalidateQueries({ queryKey: MY_CREDITS_QUERY_KEY }); });
    await waitFor(() => expect(screen.getByTestId("nav-credits-balance").textContent).toBe("4"));
  });

  it("writes a below-zero balance with a true minus sign", () => {
    expect(chipBalance(-12)).toBe("−12");
    expect(chipBalance(12)).toBe("12");
  });
});
