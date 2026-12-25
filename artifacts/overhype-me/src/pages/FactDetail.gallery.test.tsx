/**
 * A fact page's Overhypes (Phase 17, increments 3, 4 and 5): Community shows other people's, to react to and not to
 * manage; Mine shows the member's own, public and private, with counts and the owner's controls, and tells a member who
 * cannot keep one private what would. These were read off the capture set (`e2e/capture`) until Issue #1971.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { FactExpansionProvider } from "@/contexts/fact-expansion-context";

const auth = vi.hoisted(() => ({ isAuthenticated: true, isLoading: false, user: { id: "u1", displayName: "Me", eligibility: "eligible" }, accountId: "u1", role: "registered", entitlements: {} as Record<string, { allowed: boolean }>, can: () => false }));
vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => auth }));
vi.mock("@workspace/api-client-react", async (orig) => ({
  ...(await orig<object>()),
  useGetFact: (id: number) => ({ data: { id, text: "{NAME} ran.", hashtags: [], commentCount: 0, canDrawAiImage: true }, isLoading: false, error: null }),
  useListRelatedFacts: () => ({ data: undefined }),
}));
vi.mock("@/hooks/use-identity-gate", () => ({
  useIdentityGate: () => ({ builderReady: true, builderSeed: {}, contentReady: true }),
  useRenderIdentity: () => ({ name: "Me", pronouns: "they/them" }),
  useAskBefore: () => (run: () => void) => run(),
  useAskBeforeSignedIn: () => (_: string, run: () => void) => run(),
}));
vi.mock("@/components/layout/Layout", () => ({ Layout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/components/facts/FactComments", () => ({ FactComments: () => null }));
vi.mock("@/components/facts/hero/HeroFactCard", () => ({ HeroFactCard: () => null }));
vi.mock("@/components/facts/hero/heroPictures", () => ({ useHeroPictures: () => new Map() }));
vi.mock("@/components/reports/ReportControl", () => ({ ReportControl: () => null }));
vi.mock("@/components/AdSlot", () => ({ AdSlot: () => null }));

import FactDetail from "./FactDetail";

const COUNTS = { like: 0, fire: 2, laugh: 1, love: 0, mindblown: 0 };
const overhype = (id: number, slug: string, over: object = {}) => ({
  id, factId: 7, templateId: "t", imageUrl: `/api/overhypes/${slug}/image`, permalinkSlug: slug, isPublic: true, createdById: "u1", createdAt: "2026-12-01T00:00:00Z", aspectRatio: "square",
  originalWidth: 1, originalHeight: 1, uploadFileSizeBytes: 1, madeWithAi: false, reactionCounts: COUNTS, reactionTotal: 3, viewerReactions: [], viewerOwns: true, ...over,
});
const LISTS: Record<string, unknown[]> = {
  community: [overhype(1, "theirs", { createdById: "u2", viewerOwns: false, madeWithAi: true })],
  "my-public": [overhype(2, "mine-public")],
  "my-private": [overhype(3, "mine-private", { isPublic: false })],
};

const open = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><FactExpansionProvider><FactDetail /></FactExpansionProvider></QueryClientProvider>);
const mine = async () => { await screen.findByTestId("fact-overhype-grid"); fireEvent.click(screen.getByRole("button", { name: /^mine/i })); return screen.findAllByTestId("owner-tile-overhype"); };

beforeEach(() => {
  auth.entitlements = {};
  window.history.replaceState(null, "", "/facts/7");
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify({ overhypes: LISTS[new URL(url, "http://x").searchParams.get("visibility") ?? ""] ?? [] }))));
});
afterEach(() => vi.unstubAllGlobals());

it("Community shows someone else's Overhype: its page on a tap, the reactions to press, and nothing to manage", async () => {
  open();
  const grid = await screen.findByTestId("fact-overhype-grid");
  expect(within(grid).getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["/o/theirs"]);
  expect(within(grid).getByRole("group", { name: "Reactions" })).toBeTruthy();
  expect(within(grid).getByTestId("made-with-ai")).toBeTruthy();
  expect(within(grid).queryByTestId("owner-tile-overhype")).toBeNull();
  expect(within(grid).queryByTestId("tile-menu")).toBeNull();
  expect(screen.queryByTestId("fact-private-overhype-hint")).toBeNull();
});

it("Mine shows the member's own, public and private: counts and nothing to press, their controls, Private on the private one alone", async () => {
  open();
  const tiles = await mine();
  expect(tiles.map((t) => within(t).getByRole("link").getAttribute("href"))).toEqual(["/o/mine-public", "/o/mine-private"]);
  expect(tiles.map((t) => within(t).queryAllByTestId("tile-private").length)).toEqual([0, 1]);
  for (const t of tiles) {
    expect(within(t).getByTestId("tile-menu")).toBeTruthy();
    expect(within(within(t).getByRole("list", { name: "Reactions from others" })).getByLabelText("Fire, 2")).toBeTruthy();
    expect(within(t).queryByRole("group", { name: "Reactions" })).toBeNull();
  }
});

it("a member who cannot keep an Overhype private is told what would, with its own offer; one who can is not", async () => {
  open();
  await mine();
  fireEvent.click(within(screen.getByTestId("fact-private-overhype-hint")).getByTestId("fact-private-overhype-upgrade"));
  await waitFor(() => expect(within(screen.getByTestId("unified-upgrade-modal")).getByRole("heading").textContent).toMatch(/keep your Overhypes private/));
});

it("a member who can keep an Overhype private is offered nothing", async () => {
  auth.entitlements = { overhype_private_visibility: { allowed: true } };
  open();
  await mine();
  expect(screen.queryByTestId("fact-private-overhype-hint")).toBeNull();
});
