/**
 * @purpose Proves a fact sent for review is counted once the server has taken it, with nothing of what was written, and a refused one is not counted.
 * @subsystem facts
 */
import { afterEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const track = vi.hoisted(() => vi.fn());
vi.mock("@/lib/analytics", async (original) => ({ ...(await original<object>()), track }));
vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ user: { id: "u1", captchaVerified: true }, isAuthenticated: true, isLoading: false, can: () => true }) }));
vi.mock("wouter", () => ({ useLocation: () => ["/submit", vi.fn()], useSearch: () => "", Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }));
vi.mock("@/components/layout/Layout", () => ({ Layout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/hooks/use-duplicate-preview", () => ({ useDuplicatePreview: () => ({ duplicate: null, checking: false, clear: vi.fn() }) }));

import SubmitFact from "./SubmitFact";

afterEach(() => { vi.unstubAllGlobals(); track.mockClear(); window.localStorage.clear(); });

async function submitAnswered(status: number) {
  const sent = vi.fn();
  vi.stubGlobal("scrollTo", vi.fn());
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.includes("submit-review")) { sent(); return new Response("{}", { status }); }
    if (url.includes("tokenize")) return new Response(JSON.stringify({ template: "{NAME} once out-ran the weekend." }));
    return new Response("{}");
  }));
  render(<QueryClientProvider client={new QueryClient()}><SubmitFact /></QueryClientProvider>);
  fireEvent.change((await screen.findAllByRole("textbox"))[0]!, { target: { value: "Raena once out-ran the weekend." } });
  fireEvent.click(screen.getByRole("button", { name: /Preview/ }));
  await screen.findByTestId("submit-preview-intro");
  fireEvent.click(screen.getAllByRole("button", { name: /submit/i }).at(-1)!);
  await waitFor(() => expect(sent).toHaveBeenCalledTimes(1));
  await new Promise((done) => setTimeout(done, 50));
}

it("a fact taken for review is counted once, with nothing of what was written", async () => {
  await submitAnswered(200);
  expect(track.mock.calls).toEqual([["submit"]]);
});

it("a refused fact is not counted", async () => {
  await submitAnswered(500);
  expect(track).not.toHaveBeenCalled();
});
