/**
 * @purpose Proves a signed-out visitor's Overhype button on a card that cannot tell whether the fact can be drawn asks first, falls back to the making page when it cannot be told, and moves nobody who has gone elsewhere meanwhile (docs/plans/PLAN_MAKING_PAGES.md, PI-10, MNC-4).
 */
import type { ReactNode } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useMake } from "./use-make";

vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ isAuthenticated: false, status: "resolved" }) }));
let answer: (r: Response) => void;
const press = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const hook = renderHook(() => useMake(7, null), { wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> });
  act(() => hook.result.current.make());
  return hook;
};
const fact = (canDrawAiImage: boolean) => new Response(JSON.stringify({ id: 7, canDrawAiImage }), { headers: { "content-type": "application/json" } });
const at = () => window.location.pathname;

beforeEach(() => {
  window.history.pushState({}, "", "/goat");
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((ok) => { answer = ok; })));
});

it.each([
  ["can be drawn: Create account", () => fact(true), "/signup"],
  ["has nothing to draw: its own page, which offers their own photo", () => fact(false), "/facts/7/ai-image"],
  ["cannot be read: the page decides", () => new Response("{}", { status: 500 }), "/facts/7/ai-image"],
])("a fact that %s", async (_what, reply, to) => {
  const { result } = press();
  expect(result.current.asking).toBe(true);
  expect(at()).toBe("/goat");
  await act(async () => answer(reply()));
  await waitFor(() => expect(at()).toBe(to));
});

it("an answer that comes once they have gone elsewhere moves nobody", async () => {
  press();
  window.history.pushState({}, "", "/library");
  await act(async () => { answer(fact(true)); await new Promise((r) => setTimeout(r, 20)); });
  expect(at()).toBe("/library");
});
