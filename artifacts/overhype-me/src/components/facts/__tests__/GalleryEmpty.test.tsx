/** Walk item W2 (Issue #1566): an empty Community tab claims there are no Overhypes only when there are none. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { CommunityGalleryEmpty, communityEmptyState, type GalleryList } from "../GalleryEmpty";

afterEach(cleanup);
const has = (count: number): GalleryList => ({ count, failed: false });
const waiting: GalleryList = { count: undefined, failed: false };
const failed: GalleryList = { count: undefined, failed: true };

describe("communityEmptyState", () => {
  it.each([
    ["signed out, no Overhypes", has(0), [], "none"],
    ["signed in, no Overhypes at all", has(0), [has(0), has(0)], "none"],
    ["a public one of yours", has(0), [has(1), has(0)], "only-yours"],
    ["a private one of yours", has(0), [has(0), has(2)], "only-yours"],
    ["yours known while the other list still loads", has(0), [has(1), waiting], "only-yours"],
    ["Community still loading", waiting, [has(1), has(0)], "loading"],
    ["one of your lists still loading", has(0), [has(0), waiting], "loading"],
    ["Community failed", failed, [has(1), has(0)], "failed"],
    ["one of your lists failed", has(0), [has(0), failed], "failed"],
  ] as const)("%s", (_label, community, mine, state) => {
    expect(communityEmptyState(community, mine)).toBe(state);
  });
});

describe("CommunityGalleryEmpty", () => {
  it("points at Mine, and never says the fact has no Overhypes, when the only ones are yours", () => {
    render(<CommunityGalleryEmpty state="only-yours" onRetry={() => {}} />);
    expect(screen.getByTestId("fact-gallery-empty").textContent).toBe("No Overhypes from anyone else yet. What you made is under Mine.");
  });

  it("offers a retry when a list failed", () => {
    const onRetry = vi.fn();
    render(<CommunityGalleryEmpty state="failed" onRetry={onRetry} />);
    fireEvent.click(screen.getByTestId("fact-gallery-retry"));
    expect(onRetry).toHaveBeenCalledOnce();
  });
});
