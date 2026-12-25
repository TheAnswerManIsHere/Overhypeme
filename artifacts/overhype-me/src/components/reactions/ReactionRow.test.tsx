/**
 * The reaction row (launch Phase 6, increment 4; several per person since
 * Issue #1625, plan PLAN_REACTIONS_MULTI.md): each reaction is a switch — any
 * of the five together, 👎 alone (turning it on clears the five, and turning
 * on any of the five clears it); each count moves by one; the member's own are
 * marked; a failed write restores the whole previous set and counts and says
 * so; 👎 shows no count; a tap on the row never reaches a card around it. One
 * save per item is in flight at a time, across copies; a saved reaction
 * refreshes every cached view of the item. On the viewer's own item the row
 * shows the counts others gave and nothing to press (Phase 17, increment 3); a
 * write refused as their own (a stale screen) says so plainly and refreshes.
 *
 * The mutation is a real TanStack mutation over a controllable request, so
 * the pending rule and the mutation-level refresh run as they do in the app.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, act, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider, useMutation } from "@tanstack/react-query";
import type { ReactNode } from "react";

type Vars = { target: string; targetId: number; data: { reaction: string; on: boolean } };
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
vi.mock("@/components/ai-picture/pictureApi", () => ({ pictureKeys: { aiImage: (slug: string) => ["ai-images", slug] } }));

import { ReactionRow, applyReactions, nextSet, EMPTY_COUNTS, syncAfterReaction } from "./ReactionRow";

let client: QueryClient;
/** Let the mutation start its request (TanStack runs it a tick after mutate). */
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const wrap = (ui: ReactNode) => render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
const saved = (counts: Partial<typeof EMPTY_COUNTS>, viewerReactions: string[]) => {
  const reactionCounts = { ...EMPTY_COUNTS, ...counts };
  return { reactionCounts, reactionTotal: Object.values(reactionCounts).reduce((a, b) => a + b, 0), viewerReactions };
};

beforeEach(() => {
  requests = [];
  toast.mockClear();
  client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
});

describe("nextSet", () => {
  it("adds and removes one of the five without touching the others, and is idempotent", () => {
    expect(nextSet(["like"], "fire", true)).toEqual(["like", "fire"]);
    expect(nextSet(["like", "fire"], "like", false)).toEqual(["fire"]);
    expect(nextSet(["like", "fire"], "fire", true)).toEqual(["like", "fire"]);
    expect(nextSet([], "love", false)).toEqual([]);
  });
  it("keeps 👎 exclusive both ways", () => {
    expect(nextSet(["like", "fire", "love"], "dislike", true)).toEqual(["dislike"]);
    expect(nextSet(["dislike"], "laugh", true)).toEqual(["laugh"]);
    expect(nextSet(["dislike"], "dislike", false)).toEqual([]);
  });
});

describe("applyReactions", () => {
  it("moves each count by one as the set changes, and never counts 👎", () => {
    const c = { ...EMPTY_COUNTS, like: 2, fire: 1 };
    expect(applyReactions(c, ["like"], ["like", "fire"])).toEqual({ ...EMPTY_COUNTS, like: 2, fire: 2 });
    expect(applyReactions(c, ["like", "fire"], ["dislike"])).toEqual({ ...EMPTY_COUNTS, like: 1 });
    expect(applyReactions(c, ["dislike"], ["love"])).toEqual({ ...EMPTY_COUNTS, like: 2, fire: 1, love: 1 });
    expect(applyReactions(c, ["dislike"], [])).toEqual(c);
  });
});

describe("ReactionRow", () => {
  const row = () => wrap(<ReactionRow ownContent={false} targetType="fact" targetId={5} initialCounts={{ ...EMPTY_COUNTS, like: 2 }} initialViewerReactions={["like"]} />);

  it("marks the member's own reactions, and adding another keeps the first", async () => {
    row();
    expect(screen.getByTestId("reaction-like").getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByTitle("Fire"));
    await flush();
    expect(requests.map((r) => r.vars)).toEqual([{ target: "facts", targetId: 5, data: { reaction: "fire", on: true } }]);
    expect(screen.getByTestId("reaction-like").textContent).toContain("2");
    expect(screen.getByTestId("reaction-like").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("reaction-fire").textContent).toContain("1");
    expect(screen.getByTestId("reaction-fire").getAttribute("aria-pressed")).toBe("true");
  });

  it("tapping one of your own turns only that one off", async () => {
    row();
    fireEvent.click(screen.getByTitle("Like"));
    await flush();
    expect(requests[0]!.vars.data).toEqual({ reaction: "like", on: false });
    expect(screen.getByTestId("reaction-like").getAttribute("aria-pressed")).toBe("false");
  });

  it("the saved set from the server replaces the row's guess", async () => {
    row();
    fireEvent.click(screen.getByTitle("Fire"));
    await flush();
    await act(async () => { requests[0]!.resolve(saved({ like: 2, fire: 1, love: 1 }, ["like", "fire", "love"])); });
    await waitFor(() => expect(screen.getByTestId("reaction-love").getAttribute("aria-pressed")).toBe("true"));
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

  it("👎 shows no count and clears the five; any of the five clears 👎", async () => {
    row();
    fireEvent.click(screen.getByTitle("Not for me"));
    expect(screen.getByTestId("reaction-dislike").textContent).not.toMatch(/\d/);
    expect(screen.getByTestId("reaction-dislike").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("reaction-like").getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByTestId("reaction-like").textContent).toContain("1");
    await flush();
    await act(async () => { requests[0]!.resolve(saved({ like: 1 }, ["dislike"])); });
    await waitFor(() => expect(screen.getByTitle("Funny").getAttribute("aria-disabled")).toBeNull());
    fireEvent.click(screen.getByTitle("Funny"));
    expect(screen.getByTestId("reaction-dislike").getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByTestId("reaction-laugh").getAttribute("aria-pressed")).toBe("true");
  });

  it("one save per item at a time, across every copy of its row, for a switch, a clear and 👎 alike", async () => {
    wrap(
      <>
        <div data-testid="hero"><ReactionRow ownContent={false} targetType="fact" targetId={5} initialCounts={EMPTY_COUNTS} initialViewerReactions={[]} /></div>
        <div data-testid="feed"><ReactionRow ownContent={false} targetType="fact" targetId={5} initialCounts={EMPTY_COUNTS} initialViewerReactions={[]} /></div>
        <div data-testid="other"><ReactionRow ownContent={false} targetType="fact" targetId={6} initialCounts={EMPTY_COUNTS} initialViewerReactions={[]} /></div>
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

    await act(async () => { requests[0]!.resolve(saved({ fire: 1 }, ["fire"])); });
    await waitFor(() => expect(within("hero", "Fire").getAttribute("aria-disabled")).toBeNull());
    fireEvent.click(within("hero", "Fire"));
    await flush();
    expect(requests).toHaveLength(3);
    expect(requests[2]!.vars.data).toEqual({ reaction: "fire", on: false });
  });

  it("shows the full row directly, and with stopPropagation no tap on it reaches the card around it", async () => {
    const outer = vi.fn();
    wrap(
      <div onClick={outer}>
        <ReactionRow ownContent={false} stopPropagation targetType="comment" targetId={9} initialCounts={EMPTY_COUNTS} initialViewerReactions={[]} />
      </div>,
    );
    expect(screen.queryByTestId("reaction-open")).toBeNull();
    for (const t of ["Like", "Fire", "Funny", "Love", "Mind blown", "Not for me"]) expect(screen.getByTitle(t)).toBeTruthy();
    fireEvent.click(screen.getByTitle("Funny"));
    fireEvent.click(screen.getByRole("group", { name: "Reactions" }));
    await flush();
    expect(requests.map((r) => r.vars)).toEqual([{ target: "comments", targetId: 9, data: { reaction: "laugh", on: true } }]);
    expect(outer).not.toHaveBeenCalled();
  });

  it("a saved reaction refreshes every cached view of the item, even after the row has gone", async () => {
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const { unmount } = row();
    fireEvent.click(screen.getByTitle("Fire"));
    await flush();
    unmount();
    await act(async () => { requests[0]!.resolve(saved({ fire: 1, like: 2 }, ["like", "fire"])); });
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ["/api/users/me"] }));
  });
});

describe("ReactionRow on the viewer's own item", () => {
  it("shows the counts others gave, with nothing to press and no 👎", () => {
    wrap(<ReactionRow ownContent targetType="overhype" targetId={3} initialCounts={{ ...EMPTY_COUNTS, like: 2, love: 1 }} initialViewerReactions={[]} />);
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(screen.getByRole("list", { name: "Reactions from others" })).toBeTruthy();
    expect(screen.getByLabelText("Like, 2")).toBeTruthy();
    expect(screen.getByLabelText("Love, 1")).toBeTruthy();
    expect(screen.queryByTitle("Fire")).toBeNull();
    expect(screen.queryByTitle("Not for me")).toBeNull();
  });

  it("says when there are none yet", () => {
    wrap(<ReactionRow ownContent targetType="comment" targetId={3} initialCounts={EMPTY_COUNTS} initialViewerReactions={[]} />);
    expect(screen.getByTestId("reaction-counts").textContent).toBe("No reactions yet");
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  it("a write refused as the viewer's own, from a stale screen, restores the row, says so plainly and refreshes the item", async () => {
    const invalidate = vi.spyOn(client, "invalidateQueries");
    wrap(<ReactionRow ownContent={false} targetType="overhype" targetId={3} initialCounts={EMPTY_COUNTS} initialViewerReactions={[]} />);
    fireEvent.click(screen.getByTitle("Fire"));
    await flush();
    await act(async () => { requests[0]!.reject({ status: 403, data: { error: "Own content takes no reaction from its owner", code: "OWN_CONTENT" } }); });
    await waitFor(() => expect(toast).toHaveBeenCalled());
    expect(toast.mock.calls[0]![0].description).toBe("This is yours. Others can react to it, but you can't.");
    expect(screen.getByTitle("Fire").getAttribute("aria-pressed")).toBe("false");
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["overhype-page"] });
  });
});

describe("syncAfterReaction", () => {
  const keys = [
    ["/api/facts", { sort: "top" }], ["/api/facts/5"], ["/api/facts/5/related"], ["/api/facts/5/comments", { sort: "top" }],
    ["/api/users/me"], ["my-liked", "/api/users/me/liked"], ["my-liked", "/api/users/me/liked?q=moon"], ["listFactOverhypes", 5, "community", "top"], ["overhype-page", "abc"], ["profile-my-overhypes"], ["ai-images", "o1"],
    ["something-else"],
  ];
  const refreshed = (type: "fact" | "overhype" | "comment" | "ai_image") => {
    const c = new QueryClient();
    for (const k of keys) c.setQueryData(k, { x: 1 });
    syncAfterReaction(c, type, 5);
    return keys.filter((k) => c.getQueryState(k)?.isInvalidated).map((k) => k[0]);
  };

  it("refreshes exactly the views that show each kind of item", () => {
    // The Library's Liked list, under every filter, follows a fact reaction (PR #1658 round 1).
    expect(refreshed("fact")).toEqual(["/api/facts", "/api/facts/5", "/api/facts/5/related", "/api/users/me", "my-liked", "my-liked"]);
    expect(refreshed("comment")).toEqual(["/api/facts/5/comments"]);
    expect(refreshed("overhype")).toEqual(["listFactOverhypes", "overhype-page", "profile-my-overhypes"]);
    expect(refreshed("ai_image")).toEqual(["ai-images"]);
  });
});
