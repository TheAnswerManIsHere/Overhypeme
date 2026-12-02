/**
 * @purpose Profile → Email (launch Phase 12, increment 1): the two switches show the member's choices, save one at a time, say when a save failed and offer to try again, and offer a retry when the choices did not load.
 * @subsystem accounts-auth
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { EmailChoicesSection } from "./EmailChoicesSection";

function renderSection() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><EmailChoicesSection /></QueryClientProvider>);
}

const json = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response;

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("EmailChoicesSection", () => {
  it("shows the choices and saves a change", async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => init?.method === "PUT"
      ? json(200, { choices: { fact_of_the_day: false, product_news: false } })
      : json(200, { choices: { fact_of_the_day: true, product_news: false } }));
    vi.stubGlobal("fetch", fetchMock);
    renderSection();
    const fotd = await screen.findByTestId("email-choice-fact_of_the_day");
    expect(fotd.getAttribute("aria-checked")).toBe("true");
    expect(screen.getByTestId("email-choice-product_news").getAttribute("aria-checked")).toBe("false");
    fireEvent.click(fotd);
    await screen.findByTestId("email-choices-saved");
    expect(screen.getByTestId("email-choice-fact_of_the_day").getAttribute("aria-checked")).toBe("false");
    const put = fetchMock.mock.calls.find(([, init]) => init?.method === "PUT");
    expect(JSON.parse(String(put![1]!.body))).toEqual({ topic: "fact_of_the_day", subscribed: false });
  });

  it("says a save failed, keeps the old state, and retries the same change", async () => {
    let fail = true;
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method !== "PUT") return json(200, { choices: { fact_of_the_day: true, product_news: true } });
      if (fail) return json(500, { error: "Could not save your email choice. Try again." });
      return json(200, { choices: { fact_of_the_day: true, product_news: false } });
    });
    vi.stubGlobal("fetch", fetchMock);
    renderSection();
    fireEvent.click(await screen.findByTestId("email-choice-product_news"));
    const failed = await screen.findByTestId("email-choices-save-failed");
    expect(failed.textContent).toContain("Could not save");
    expect(screen.getByTestId("email-choice-product_news").getAttribute("aria-checked")).toBe("true");
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getByTestId("email-choice-product_news").getAttribute("aria-checked")).toBe("false"));
  });

  it("offers a retry when the choices did not load", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(500, {})));
    renderSection();
    await screen.findByTestId("email-choices-load-failed");
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });
});
