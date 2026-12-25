/**
 * What the Library passes to each kind of tile (Phase 17, increments 4, 5 and 5b): a member's Overhypes, AI Images and
 * photos, each with its own labels, controls and counts; an Overhype whose fact is off the site is its owner's alone; a
 * refused photo's offer. These were read off the capture set (`e2e/capture`) until Issue #1971. The tile itself is
 * `ImageCard.test.tsx`'s; where its labels sit is the browser's (`e2e/capture/tiles.capture.spec.ts`).
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import Library from "./Library";

vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ isAuthenticated: true, isLoading: false, entitlements: {}, can: () => false, user: { id: "u1" } }) }));
vi.mock("@workspace/api-client-react", () => ({
  useGetMyProfile: () => ({ data: { likedFacts: [], searchHistory: [] }, isLoading: false }),
  getGetMyProfileQueryKey: () => ["my-profile"],
}));
vi.mock("@/components/layout/Layout", () => ({ Layout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/components/library/SubmissionsPanel", () => ({ SubmissionsPanel: () => null, submissionTotal: () => null, useSubmissionCounts: () => ({ data: undefined }) }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
const refusedUpload = vi.hoisted(() => ({ on: false }));
vi.mock("@/components/overhype-builder/hooks/useUploadModeration", async (orig) => {
  const real = await orig<typeof import("@/components/overhype-builder/hooks/useUploadModeration")>();
  const { failureOf } = await import("@/lib/failure-copy");
  const refusal = { status: "error", error: "limit", failure: failureOf(429, { code: "upload_limit_reached", limit: 20 }), upload: vi.fn(), reset: vi.fn() };
  return { ...real, useUploadModeration: () => (refusedUpload.on ? refusal : real.useUploadModeration()) };
});

const NONE = { like: 0, fire: 0, laugh: 0, love: 0, mindblown: 0 };
const NOW = "2026-12-01T00:00:00Z";
const overhype = (id: number, slug: string, over: object = {}) => ({
  id, factId: 7, templateId: "t", imageUrl: `/api/overhypes/${slug}/image`, permalinkSlug: slug, isPublic: true, createdAt: NOW, originalWidth: 1, originalHeight: 1,
  uploadFileSizeBytes: 1, madeWithAi: false, reactionCounts: NONE, reactionTotal: 0, viewerReactions: [], viewerOwns: true, ...over,
});
const aiImage = (id: number, slug: string, over: object = {}) => ({
  id, factId: 7, storagePath: `${slug}.png`, imageType: "member_picture", createdAt: NOW, permalinkSlug: slug, restricted: false, isPublic: true, factOff: null,
  reactionCounts: NONE, reactionTotal: 0, ...over,
});
const upload = (name: string, over: object = {}) => ({ objectPath: `/objects/uploads/${name}.jpg`, width: 900, height: 900, isLowRes: false, fileSizeBytes: 1, createdAt: NOW, isProfile: false, ...over });

const sent: string[] = [];
let lists: { overhypes?: unknown[]; images?: unknown[]; uploads?: unknown[]; pictures?: unknown[] } = {};
function open(tab: string) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Router hook={memoryLocation({ path: `/library?tab=${tab}` }).hook} searchHook={() => `tab=${tab}`}><Library /></Router>
    </QueryClientProvider>,
  );
}
/** One tile's menu, opened, as the words it offers. */
function menuOf(tile: HTMLElement): string[] {
  fireEvent.click(within(tile).getByTestId("tile-menu"));
  return within(screen.getByRole("menu")).getAllByRole("menuitem").map((i) => i.textContent!.trim()).filter((t) => t !== "Cancel");
}

beforeEach(() => {
  sent.length = 0;
  refusedUpload.on = false;
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method) sent.push(`${init.method} ${url}`);
    return new Response(JSON.stringify({ items: [], overhypes: [], images: [], uploads: [], pictures: [], ...lists, nextCursor: null }));
  }));
});
afterEach(() => { lists = {}; vi.unstubAllGlobals(); });

it("My Overhypes: each opens its page, and all but a private one can be shared; Private, Made with AI and counts only on the ones they are true of; Delete deletes that one", async () => {
  lists = { overhypes: [
    overhype(1, "public", { reactionCounts: { ...NONE, fire: 2 }, reactionTotal: 2 }), overhype(2, "private", { isPublic: false }), overhype(3, "ai", { madeWithAi: true }),
  ] };
  open("overhypes");
  const tiles = await screen.findAllByTestId("owner-tile-overhype");
  expect(tiles.map((t) => within(t).getByRole("link").getAttribute("href"))).toEqual(["/o/public", "/o/private", "/o/ai"]);
  const having = (id: string) => tiles.map((t) => within(t).queryAllByTestId(id).length);
  expect(having("tile-share"), "a private Overhype offers no Share (PLAN_SHARING.md, PI-4)").toEqual([1, 0, 1]);
  expect(having("tile-private")).toEqual([0, 1, 0]);
  expect(having("made-with-ai")).toEqual([0, 0, 1]);
  expect(having("library-own-counts"), "counts only where there are some (Q38: 1)").toEqual([1, 0, 0]);
  expect(menuOf(tiles[0]!)).toEqual(["Share", "Download", "Make private Legendary", "Details", "Delete"]);
  fireEvent.click(screen.getByTestId("tile-menu-delete"));
  const confirm = screen.getByTestId("delete-confirm");
  expect(confirm.textContent).toContain("Delete this Overhype?");
  fireEvent.click(within(confirm).getByRole("button", { name: /^delete/i }));
  await waitFor(() => expect(sent).toContain("DELETE /api/overhypes/public"));
});

it("My AI Images: AI is said once for the tab; a private one says so; one still drawing and one that failed open their progress", async () => {
  lists = {
    images: [aiImage(1, "public", { reactionCounts: { ...NONE, love: 4 }, reactionTotal: 4 }), aiImage(2, "private", { isPublic: false })],
    pictures: [
      { attemptId: 81, factId: 7, status: "drawing", reason: null, creditReturned: false, aiImageId: null, imageUrl: null, createdAt: new Date().toISOString() },
      { attemptId: 82, factId: 7, status: "failed", reason: "We couldn't draw this one.", creditReturned: true, aiImageId: null, imageUrl: null, createdAt: new Date().toISOString() },
    ],
  };
  open("ai-images");
  const tiles = await screen.findAllByTestId("owner-tile-ai-image");
  expect(tiles.map((t) => within(t).getByRole("link").getAttribute("href"))).toEqual(["/i/public", "/i/private"]);
  expect(tiles.map((t) => within(t).queryAllByTestId("tile-private").length)).toEqual([0, 1]);
  expect(tiles.map((t) => within(t).queryAllByTestId("library-own-counts").length)).toEqual([1, 0]);
  expect(screen.queryByTestId("made-with-ai"), "no tile repeats it (W23, Issue #1566)").toBeNull();
  expect(screen.getByTestId("my-ai-pictures").textContent).toContain("drawn into a fact by AI");
  expect(screen.getByTestId("my-ai-picture-drawing").getAttribute("href")).toBe("/facts/7/ai-image?attempt=81");
  expect(screen.getByTestId("my-ai-picture-failed").getAttribute("href")).toBe("/facts/7/ai-image?attempt=82");
});

it("an Overhype whose fact is off the site is its owner's alone: it says so, and offers no Share, no switch and no fact; the live one keeps its Share", async () => {
  lists = { images: [aiImage(1, "pulled", { factOff: "pulled" }), aiImage(2, "live")] };
  open("ai-images");
  const [pulled, live] = await screen.findAllByTestId("owner-tile-ai-image") as [HTMLElement, HTMLElement];
  expect(within(live).getByTestId("tile-share")).toBeTruthy();
  expect(within(live).queryByTestId("owner-tile-retained")).toBeNull();
  expect(within(pulled).queryByTestId("tile-share")).toBeNull();
  expect(within(pulled).getByTestId("tile-private")).toBeTruthy();
  expect(within(pulled).getByTestId("owner-tile-retained").textContent).toBe("Only you can see this now");
  expect(menuOf(pulled)).toEqual(["Download", "Details", "Delete"]);
  fireEvent.click(screen.getByTestId("tile-menu-details"));
  expect(screen.getByTestId("tile-details-visibility").textContent).toBe("Only you");
  expect(screen.getByTestId("tile-details-fact-off").textContent).toContain("taken off the site");
  expect(screen.queryByTestId("tile-details-fact")).toBeNull();
});

it("My Photos: Add a photo, who can see them, the profile photo marked and with no menu, any other's Delete alone, and nothing shared", async () => {
  lists = { uploads: [upload("me", { isProfile: true }), upload("other")] };
  open("photos");
  await screen.findByTestId("library-profile-badge");
  expect(screen.getByTestId("library-add-photo")).toBeTruthy();
  expect(screen.getByTestId("library-photos-private").textContent).toContain("Only you can see these");
  expect(screen.queryByTestId("tile-share")).toBeNull();
  const menus = screen.getAllByTestId("tile-menu");
  expect(menus, "the profile photo has none").toHaveLength(1);
  expect(menuOf(document.body)).toEqual(["Delete"]);
});

it("a photo refused at the daily limit says so, with what Legendary raises it to", async () => {
  refusedUpload.on = true;
  lists = { uploads: [upload("one")] };
  open("photos");
  expect((await screen.findByTestId("library-add-photo-error")).textContent).toContain("today's photo upload limit");
  const offer = screen.getByTestId("limit-offer-upload-limit");
  expect(offer.textContent).toContain("200 photos a day");
  fireEvent.click(within(offer).getByTestId("limit-offer-cta"));
  expect(within(screen.getByTestId("unified-upgrade-modal")).getByRole("heading").textContent).toMatch(/upload more photos today/);
});
