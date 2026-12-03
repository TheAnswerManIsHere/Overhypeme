/**
 * The reaction row (launch Phase 6, increment 4; plan PLAN_PHASE6_THE_LOOP.md,
 * Admin/User UX Impact): switching moves a count rather than adding one; the
 * member's own choice is marked; tapping it again clears it; a failed write
 * restores the previous state and says so; 👎 shows no count. Review round 1
 * of PR #1509: the compact form opens its picker; one save per item is in
 * flight at a time, across copies; a saved reaction refreshes every cached
 * view of the item, the Home hero's stored pick included.
 *
 * The mutation is a real TanStack mutation over a controllable request, so
 * the pending rule and the mutation-level refresh run as they do in the app.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, act, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider, useMutation } from "@tanstack/react-query";
import type { ReactNode } from "react";

type Vars = { targetType: string; targetId: number; data: { reaction: string | null } };
type Deferred = { vars: Vars; resolve: (v: unknown) => void; reject: (e: unknown) => void };
let requests: Deferred[] = [];
vi.mock("@workspace/api-client-react", () => ({
  getGetMyProfileQueryKey: () => ["/api/users/me"],
  useSetReaction: (options?: { mutation?: Record<string, unknown> }) =>
    useMutation({
      ...(options?.mutation ?? {}),
      mutationFn: (vars: Vars) => new Promise((resolve, reject) => { requests.push({ vars, resolve, reject }); }),
    } as never),
}));
vi.mock("@/hooks/use-identity-gate", () => ({ useAskBeforeSignedIn: () => (_href: string, run: () => void) => run() }));
vi.mock("@/hooks/use-read-only", () => ({ useReadOnly: () => false }));
const toast = vi.fn();
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast }) }));
const patchHeroPick = vi.fn();
vi.mock("@/hooks/use-hero-fact", () => ({ patchHeroPick: (...a: unknown[]) => patchHeroPick(...a) }));
vi.mock("@/components/ai-picture/pictureApi", () => ({ pictureKeys: { overhype: (slug: string) => ["overhypes", slug] } }));

import { ReactionRow, applyReaction, EMPTY_COUNTS, syncAfterReaction } from "./ReactionRow";

let client: QueryClient;
/** Let the mutation start its request (TanStack runs it a tick after mutate). */
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const wrap = (ui: ReactNode) => render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
const saved = (counts: Partial<typeof EMPTY_COUNTS>, viewerReaction: string | null) => {
  const reactionCounts = { ...EMPTY_COUNTS, ...counts };
  return { reactionCounts, reactionTotal: Object.values(reactionCounts).reduce((a, b) => a + b, 0), viewerReaction };
};

beforeEach(() => {
  requests = [];
  toast.mockClear();
  patchHeroPick.mockClear();
  client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
});

describe("applyReaction", () => {
  it("moves a count on a switch, adds one on a first reaction, removes one on a clear, and never counts 👎", () => {
    const c = { ...EMPTY_COUNTS, like: 2 };
    expect(applyReaction(c, "like", "fire")).toEqual({ ...EMPTY_COUNTS, like: 1, fire: 1 });
    expect(applyReaction(c, null, "love")).toEqual({ ...EMPTY_COUNTS, like: 2, love: 1 });
    expect(applyReaction(c, "like", null)).toEqual({ ...EMPTY_COUNTS, like: 1 });
    expect(applyReaction(c, "like", "dislike")).toEqual({ ...EMPTY_COUNTS, like: 1 });
    expect(applyReaction(c, "dislike", null)).toEqual(c);
  });
});

describe("ReactionRow", () => {
  const row = () => wrap(<ReactionRow targetType="fact" targetId={5} initialCounts={{ ...EMPTY_COUNTS, like: 2 }} initialViewerReaction="like" />);

  it("marks the member's own reaction, and switching moves the count", async () => {
    row();
    expect(screen.getByTestId("reaction-like").getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByTitle("Fire"));
    await flush();
    expect(requests.map((r) => r.vars)).toEqual([{ targetType: "fact", targetId: 5, data: { reaction: "fire" } }]);
    expect(screen.getByTestId("reaction-like").textContent).toContain("1");
    expect(screen.getByTestId("reaction-fire").textContent).toContain("1");
    expect(screen.getByTestId("reaction-fire").getAttribute("aria-pressed")).toBe("true");
  });

  it("tapping your own reaction clears it", async () => {
    row();
    fireEvent.click(screen.getByTitle("Like"));
    await flush();
    expect(requests[0]!.vars.data).toEqual({ reaction: null });
    expect(screen.getByTestId("reaction-like").getAttribute("aria-pressed")).toBe("false");
  });

  it("a failed write restores the previous state and says so", async () => {
    row();
    fireEvent.click(screen.getByTitle("Love"));
    await flush();
    await act(async () => { requests[0]!.reject(new Error("500")); });
    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Your reaction wasn't saved" })));
    expect(screen.getByTestId("reaction-like").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("reaction-like").textContent).toContain("2");
    expect(screen.getByTestId("reaction-love").textContent).not.toMatch(/\d/);
  });

  it("👎 shows no count", () => {
    row();
    fireEvent.click(screen.getByTitle("Not for me"));
    expect(screen.getByTestId("reaction-dislike").textContent).not.toMatch(/\d/);
    expect(screen.getByTestId("reaction-like").textContent).toContain("1");
  });

  it("one save per item at a time, across every copy of its row, for a switch, a clear and 👎 alike", async () => {
    wrap(
      <>
        <div data-testid="hero"><ReactionRow targetType="fact" targetId={5} initialCounts={EMPTY_COUNTS} initialViewerReaction={null} /></div>
        <div data-testid="feed"><ReactionRow targetType="fact" targetId={5} initialCounts={EMPTY_COUNTS} initialViewerReaction={null} /></div>
        <div data-testid="other"><ReactionRow targetType="fact" targetId={6} initialCounts={EMPTY_COUNTS} initialViewerReaction={null} /></div>
      </>,
    );
    const within = (id: string, title: string) => screen.getByTestId(id).querySelector(`[title="${title}"]`) as HTMLElement;
    fireEvent.click(within("hero", "Fire"));
    await waitFor(() => expect(within("feed", "Fire").getAttribute("aria-disabled")).toBe("true"));
    fireEvent.click(within("hero", "Funny"));
    fireEvent.click(within("feed", "Not for me"));
    await flush();
    expect(requests).toHaveLength(1);
    fireEvent.click(within("other", "Love"));
    await flush();
    expect(requests).toHaveLength(2);

    await act(async () => { requests[0]!.resolve(saved({ fire: 1 }, "fire")); });
    await waitFor(() => expect(within("hero", "Fire").getAttribute("aria-disabled")).toBeNull());
    fireEvent.click(within("hero", "Fire"));
    await flush();
    expect(requests).toHaveLength(3);
    expect(requests[2]!.vars.data).toEqual({ reaction: null });
  });

  it("the compact form opens its picker and saves, with and without stopPropagation", async () => {
    for (const stop of [false, true]) {
      // A fresh client: the first pass's save is still in flight, and the
      // one-save-per-item rule would rightly refuse the second.
      client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
      requests = [];
      const outer = vi.fn();
      const { unmount } = wrap(
        <div onClick={outer}>
          <ReactionRow compact stopPropagation={stop} targetType="comment" targetId={9} initialCounts={EMPTY_COUNTS} initialViewerReaction={null} />
        </div>,
      );
      fireEvent.click(screen.getByTestId("reaction-open"));
      expect(screen.getByTestId("reaction-open").getAttribute("aria-expanded")).toBe("true");
      fireEvent.click(await screen.findByTitle("Funny"));
      await flush();
      expect(requests.map((r) => r.vars)).toEqual([{ targetType: "comment", targetId: 9, data: { reaction: "laugh" } }]);
      if (stop) expect(outer).not.toHaveBeenCalled();
      unmount();
    }
  });

  it("a saved reaction refreshes every cached view of the item, even after the row has gone", async () => {
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const { unmount } = row();
    fireEvent.click(screen.getByTitle("Fire"));
    await flush();
    unmount();
    await act(async () => { requests[0]!.resolve(saved({ fire: 1, like: 1 }, "fire")); });
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ["/api/users/me"] }));
    expect(patchHeroPick).toHaveBeenCalledWith(5, expect.objectContaining({ viewerReaction: "fire", reactionTotal: 2 }));
  });
});

describe("syncAfterReaction", () => {
  const keys = [
    ["/api/facts", { sort: "top" }], ["/api/facts/5"], ["/api/facts/5/related"], ["/api/facts/5/comments", { sort: "top" }],
    ["/api/users/me"], ["listFactMemes", 5, "community", "top"], ["meme-page", "abc"], ["profile-my-memes"], ["overhypes", "o1"],
    ["something-else"],
  ];
  const refreshed = (type: "fact" | "meme" | "comment" | "overhype") => {
    const c = new QueryClient();
    for (const k of keys) c.setQueryData(k, { x: 1 });
    syncAfterReaction(c, type, 5, saved({}, null) as never);
    return keys.filter((k) => c.getQueryState(k)?.isInvalidated).map((k) => k[0]);
  };

  it("refreshes exactly the views that show each kind of item", () => {
    expect(refreshed("fact")).toEqual(["/api/facts", "/api/facts/5", "/api/facts/5/related", "/api/users/me"]);
    expect(refreshed("comment")).toEqual(["/api/facts/5/comments"]);
    expect(refreshed("meme")).toEqual(["listFactMemes", "meme-page", "profile-my-memes"]);
    expect(refreshed("overhype")).toEqual(["overhypes"]);
  });
});
