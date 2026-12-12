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
      if (fail) return json(500, { error: "Could not save your email choice. Try again.", memberMessage: "Could not save your email choice. Try again." });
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

  it("while a spam report stands, says so, keeps an off switch off, and still lets an on one be turned off (launch Phase 12, increment 4)", async () => {
    const blocked = { reason: "complaint", message: "Blocked after a spam report from this address. Contact support to turn these back on." };
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => init?.method === "PUT"
      ? json(200, { choices: { fact_of_the_day: false, product_news: false }, blocked })
      : json(200, { choices: { fact_of_the_day: true, product_news: false }, blocked }));
    vi.stubGlobal("fetch", fetchMock);
    renderSection();
    expect((await screen.findByTestId("email-choices-blocked")).textContent).toContain("spam report");
    expect(screen.getByTestId("email-choice-product_news").hasAttribute("disabled")).toBe(true);
    const fotd = screen.getByTestId("email-choice-fact_of_the_day");
    expect(fotd.hasAttribute("disabled")).toBe(false);
    fireEvent.click(fotd);
    await screen.findByTestId("email-choices-saved");
    expect(screen.getByTestId("email-choice-fact_of_the_day").hasAttribute("disabled")).toBe(true);
  });

  it("a refused switch-on shows why and offers no retry", async () => {
    const blocked = { reason: "hard_bounce", message: "Emails to this address bounced, so we've stopped them. Change your email address to turn these back on." };
    let refused = false;
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === "PUT") { refused = true; return json(409, { error: blocked.message, blocked }); }
      return json(200, { choices: { fact_of_the_day: false, product_news: false }, blocked: refused ? blocked : null });
    }));
    renderSection();
    fireEvent.click(await screen.findByTestId("email-choice-product_news"));
    expect((await screen.findByTestId("email-choices-blocked")).textContent).toContain("bounced");
    expect(screen.queryByTestId("email-choices-save-failed")).toBeNull();
    expect(screen.getByTestId("email-choice-product_news").getAttribute("aria-checked")).toBe("false");
  });

  it("offers a retry when the choices did not load", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(500, {})));
    renderSection();
    await screen.findByTestId("email-choices-load-failed");
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });
});
