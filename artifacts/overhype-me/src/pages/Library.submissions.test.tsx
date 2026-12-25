/**
 * The Library's Submissions tab on its page (plan PLAN_LIBRARY_SUBMISSIONS.md): the type and status tabs, the
 * address that holds the view so a reload and Back return to it, the filter, and Load more. It was a browser test
 * (`e2e/librarySubmissions.spec.ts`) until Issue #1971 showed nothing in it needed a browser: jsdom keeps the address
 * and its history. What the server answers is `api-server/src/__tests__/routes.users.submissions.test.ts`'s.
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { MySubmission } from "@workspace/api-client-react";
import Library from "./Library";

const PAGE = 24;
const server = vi.hoisted(() => ({ lists: {} as Record<string, MySubmission[]> }));
const matching = (key: string, q?: string) => (server.lists[key] ?? []).filter((i) => !q || i.text.toLowerCase().includes(q.toLowerCase()));

vi.mock("@workspace/replit-auth-web", () => ({ useAuth: () => ({ isAuthenticated: true, isLoading: false }) }));
vi.mock("@/components/layout/Layout", () => ({ Layout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock("@workspace/api-client-react", () => ({
  useGetMyProfile: () => ({ data: { likedFacts: [], searchHistory: [] }, isLoading: false }),
  getGetMyProfileQueryKey: () => ["my-profile"],
  getGetMySubmissionCountsQueryKey: (p?: unknown) => ["counts", p],
  getListMySubmissionsQueryKey: (p?: unknown) => ["list", p],
  getMySubmissionCounts: async (p?: { q?: string }) => {
    const shape = (q?: string) => ({
      facts: { review: matching("facts:review", q).length, live: 0, declined: matching("facts:declined", q).length, gone: 0 },
      comments: { review: matching("comments:review", q).length, live: 0, declined: 0, gone: 0 },
    });
    return { totals: shape(), matches: p?.q ? shape(p.q) : null };
  },
  listMySubmissions: async (p: { type: string; status: string; q?: string; cursor?: string }) => {
    const all = matching(`${p.type}:${p.status}`, p.q);
    const start = Number(p.cursor ?? 0);
    return { items: all.slice(start, start + PAGE), nextCursor: start + PAGE < all.length ? String(start + PAGE) : null };
  },
}));

const blank: Omit<MySubmission, "kind" | "id" | "text"> = {
  hashtags: [], createdAt: "2026-11-01T00:00:00.000Z", decidedAt: null, progress: null, reason: null,
  teamNote: null, fact: null, factId: null, factText: null, factLive: null, hidden: null,
};

const open = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Library /></QueryClientProvider>,
);
/** What a reload does: a new page, a new cache, the same address. */
const reload = () => { cleanup(); open(); };
const tab = (list: "Submission type" | "Status", name: RegExp) => within(screen.getByRole("tablist", { name: list })).getByRole("tab", { name });
const chosen = (list: "Submission type" | "Status", name: RegExp) => waitFor(() => expect(tab(list, name).getAttribute("aria-selected")).toBe("true"));
const params = () => new URLSearchParams(window.location.search);
const filter = (words: string) => fireEvent.change(screen.getByRole("textbox", { name: /filter your facts/i }), { target: { value: words } });

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ items: [], images: [], uploads: [], overhypes: [], pictures: [], nextCursor: null }))));
  server.lists = {
    "facts:review": Array.from({ length: 30 }, (_, i) => ({ ...blank, kind: "review" as const, id: 1000 + i, text: `{NAME} pending fact ${i + 1}${i === 4 ? " about the moon" : ""}`, progress: "first_look" as const })),
    "facts:declined": [
      { ...blank, kind: "review", id: 2000, text: "{NAME} declined about the moon", reason: "lame", teamNote: "Not quite." },
      { ...blank, kind: "review", id: 2001, text: "{NAME} declined two" },
    ],
    "comments:review": [{ ...blank, kind: "comment", id: 3000, text: "my only comment", factId: 1, factText: "{NAME} x", factLive: true, hidden: false }],
  };
  window.history.replaceState(null, "", "/library?tab=submitted");
});
afterEach(() => vi.unstubAllGlobals());

it("opens on facts under review with the whole count, a page at a time, and Load more reaches the end", async () => {
  open();
  await screen.findByText("{NAME} pending fact 24");
  await chosen("Submission type", /facts/i);
  await chosen("Status", /under review/i);
  expect(screen.getByRole("button", { name: /submissions \(33\)/i })).toBeTruthy();
  expect(screen.queryByText("{NAME} pending fact 25")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "LOAD MORE" }));
  await screen.findByText("{NAME} pending fact 30");
  expect(screen.queryByRole("button", { name: "LOAD MORE" })).toBeNull();
  expect(screen.getAllByText("{NAME} pending fact 1")).toHaveLength(1);
});

it("the address holds the view: a reload keeps it, and Back returns to it from the other type", async () => {
  open();
  await screen.findByText("{NAME} pending fact 1");
  fireEvent.click(tab("Status", /declined/i));
  await screen.findByText("Not quite.");
  expect(params().get("status")).toBe("declined");

  reload();
  await screen.findByText("{NAME} declined two");
  await chosen("Status", /declined/i);

  fireEvent.click(tab("Submission type", /comments/i));
  await screen.findByText("my only comment");
  expect(params().get("status"), "the other type starts at its own first status").toBeNull();
  act(() => window.history.back());
  await screen.findByText("{NAME} declined two");
  await chosen("Submission type", /facts/i);
  await chosen("Status", /declined/i);
});

it("a filter narrows the list and every status's count, survives a status change, and says what it looked at when nothing matches", async () => {
  window.history.replaceState(null, "", "/library?tab=submitted&status=declined");
  open();
  await screen.findByText("{NAME} declined two");
  filter("moon");
  await waitFor(() => expect(params().get("q")).toBe("moon"));
  await waitFor(() => expect(tab("Status", /under review/i).textContent).toContain("1 of 30"));
  expect(tab("Status", /declined/i).textContent).toContain("1 of 2");
  await waitFor(() => expect(screen.queryByText("{NAME} declined two")).toBeNull());
  await screen.findByText("{NAME} declined about the moon");

  fireEvent.click(tab("Status", /under review/i));
  await screen.findByText("{NAME} pending fact 5 about the moon");
  expect(screen.queryByText("{NAME} pending fact 1")).toBeNull();
  filter("zebra");
  await screen.findByText(/names and pronouns/i);
  fireEvent.click(screen.getByRole("button", { name: "CLEAR FILTER" }));
  await screen.findByText("{NAME} pending fact 1");
  expect(params().has("q")).toBe(false);
});
