/**
 * The Home hero's stored pick (launch Phase 6, increment 4; review round 2 of
 * PR #1509, Codex 4788868518): a pick stored before the reaction row has no
 * reaction counts, and drawing it crashed Home for that tab with no recovery.
 * Such a pick now counts as no pick: the hero is fetched afresh, once, and the
 * new pick is stored. A current pick still suppresses the fetch, and
 * patchHeroPick updates it in place.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";

const getHeroFact = vi.fn();
vi.mock("@workspace/api-client-react", () => ({ getHeroFact: (...a: unknown[]) => getHeroFact(...a) }));

import { useHeroFact, patchHeroPick } from "./use-hero-fact";

const KEY = "overhype_hero_pick";
const counts = { like: 3, fire: 0, laugh: 0, love: 0, mindblown: 0 };
const current = { id: 7, text: "{NAME} wins.", reactionCounts: counts, reactionTotal: 3, viewerReaction: null, commentCount: 0, shareCount: 0, hashtags: [], createdAt: "2026-12-01T00:00:00Z" };
const legacy = { id: 7, text: "{NAME} wins.", upvotes: 3, downvotes: 0, score: 3, userRating: null, commentCount: 0, shareCount: 0, hashtags: [], createdAt: "2026-12-01T00:00:00Z" };
const fresh = { ...current, id: 8, text: "{NAME} wins again." };

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  getHeroFact.mockReset();
  getHeroFact.mockResolvedValue({ fact: fresh });
});

describe("useHeroFact's stored pick", () => {
  it("treats a pick from before the reaction row as no pick: no fact at first, one fetch, the new pick stored", async () => {
    sessionStorage.setItem(KEY, JSON.stringify(legacy));
    const { result } = renderHook(() => useHeroFact());
    expect(result.current.fact).toBeNull();
    await waitFor(() => expect(result.current.fact?.id).toBe(8));
    expect(getHeroFact).toHaveBeenCalledTimes(1);
    expect(JSON.parse(sessionStorage.getItem(KEY)!).reactionCounts).toEqual(counts);
  });

  it("keeps a current pick and fetches nothing", async () => {
    sessionStorage.setItem(KEY, JSON.stringify(current));
    const { result } = renderHook(() => useHeroFact());
    expect(result.current.fact?.id).toBe(7);
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(getHeroFact).not.toHaveBeenCalled();
  });

  it("patchHeroPick updates the stored pick's reactions, and leaves another fact's pick alone", () => {
    sessionStorage.setItem(KEY, JSON.stringify(current));
    patchHeroPick(9, { reactionTotal: 99 });
    expect(JSON.parse(sessionStorage.getItem(KEY)!).reactionTotal).toBe(3);
    patchHeroPick(7, { reactionCounts: { ...counts, fire: 1 }, reactionTotal: 4, viewerReaction: "fire" });
    expect(JSON.parse(sessionStorage.getItem(KEY)!)).toMatchObject({ id: 7, reactionTotal: 4, viewerReaction: "fire" });
  });
});
