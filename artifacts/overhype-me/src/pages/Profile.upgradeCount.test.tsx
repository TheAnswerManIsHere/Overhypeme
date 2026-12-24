/**
 * @purpose Proves a membership bought on Stripe is counted once Profile has confirmed it, by the checkout it came from, and a refused confirmation counts nothing.
 * @subsystem membership
 */
import { afterEach, expect, it, vi } from "vitest";
import { render, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const trackUpgradeOnce = vi.hoisted(() => vi.fn());
vi.mock("@/lib/analytics", async (original) => ({ ...(await original<object>()), trackUpgradeOnce }));
vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ isAuthenticated: true, isLoading: false, role: "registered", realRole: "registered", user: { id: "u1" }, refreshUser: async () => true }) }));
// The profile itself never arrives: confirming a purchase does not wait for it.
vi.mock("@workspace/api-client-react", async (original) => ({ ...(await original<object>()), useGetMyProfile: () => ({ data: undefined, isLoading: true }) }));
vi.mock("@/components/layout/Layout", () => ({ Layout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));

import Profile from "./Profile";

afterEach(() => {
  vi.unstubAllGlobals();
  trackUpgradeOnce.mockClear();
  window.history.replaceState(null, "", "/");
});

/** Comes back from Stripe, and waits for the confirmation to be answered with `status`. */
async function backFromStripe(status: number, body: unknown) {
  const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", fetchMock);
  window.history.replaceState(null, "", "/profile?checkout=success&session_id=cs_test_1");
  const page = render(<QueryClientProvider client={new QueryClient()}><Profile /></QueryClientProvider>);
  await waitFor(() => expect(fetchMock.mock.calls.map(([url, init]) => [url, init?.body])).toEqual([["/api/stripe/checkout/confirm", JSON.stringify({ sessionId: "cs_test_1" })]]));
  await new Promise((done) => setTimeout(done, 50));
  page.unmount();
}

it("a confirmed membership is counted, by its checkout", async () => {
  await backFromStripe(200, { tier: "legendary" });
  expect(trackUpgradeOnce.mock.calls).toEqual([["cs_test_1"]]);
});

it("a refused confirmation counts nothing", async () => {
  await backFromStripe(403, {});
  expect(trackUpgradeOnce).not.toHaveBeenCalled();
});
