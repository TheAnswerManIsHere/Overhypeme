/**
 * @purpose A fact's own page shows the G.O.A.T rank the server gives it (Issue #1646, Q23: 1), and none where it gives none.
 * @subsystem public-site
 */
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Route, Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { FactExpansionProvider } from "@/contexts/fact-expansion-context";

let rank: number | undefined;
vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ isAuthenticated: false, isLoading: false, user: null, role: "anonymous", entitlements: {}, can: () => false }) }));
vi.mock("@workspace/api-client-react", async (orig) => ({
  ...(await orig<object>()),
  useGetFact: (id: number) => ({ data: { id, text: "{NAME} ranked fact", hashtags: [], commentCount: 0, rank }, isLoading: false, error: null }),
  useListRelatedFacts: () => ({ data: undefined }),
  useListComments: () => ({ data: { comments: [] }, isLoading: false }),
}));
vi.mock("@/hooks/use-identity-gate", () => ({
  useIdentityGate: () => ({ builderReady: true, builderSeed: {}, contentReady: true }),
  useRenderIdentity: () => ({ name: "Raena", pronouns: "she/her" }),
  useAskBefore: () => (run: () => void) => run(),
  useAskBeforeSignedIn: () => (_: string, run: () => void) => run(),
}));
vi.mock("@/components/layout/Layout", () => ({ Layout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/components/facts/FactActionCluster", () => ({ FactActionCluster: () => null }));
vi.mock("@/components/facts/hero/heroPictures", () => ({ useHeroPictures: () => new Map() }));
vi.mock("@/components/AdSlot", () => ({ AdSlot: () => null }));

import FactDetail from "./FactDetail";

function open() {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ overhypes: [] }))));
  const at = memoryLocation({ path: "/facts/9200" });
  render(
    <QueryClientProvider client={new QueryClient()}><FactExpansionProvider><Router hook={at.hook} searchHook={at.searchHook}>
      <Route path="/facts/:id/:sub?" component={FactDetail} />
    </Router></FactExpansionProvider></QueryClientProvider>,
  );
}
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("shows the rank the server gives the fact", async () => {
  rank = 7;
  open();
  expect(await screen.findByText("#7")).toBeTruthy();
});

it("shows none where the server gives none", async () => {
  rank = undefined;
  open();
  expect((await screen.findAllByText(/ranked fact/)).length).toBeGreaterThan(0);
  expect(screen.queryByText(/^#\d+$/)).toBeNull();
});
