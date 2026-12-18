// Overhypes (plan docs/plans/PLAN_PHASE7_OVERHYPES.md §8): the builder's
// Overhypes tab. The member's finished Overhypes of this fact are offered by
// tap and never applied on their own; one still drawing shows its state and
// links to the Overhype page; with none, the tab says so and links there.
// Nothing here makes an Overhype.
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AiPictureSelector } from "../AiPictureSelector";

afterEach(() => vi.unstubAllGlobals());

function renderSelector(pictures: unknown[], images: unknown[] = [{ id: 41, storagePath: "a.png" }]) {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const body = url.startsWith("/api/users/me/ai-images")
      ? { images, nextCursor: null }
      : url === "/api/member-pictures" ? { pictures, credits: 1 } : {};
    return new Response(JSON.stringify(body), { status: 200 });
  }));
  const onPicture = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <AiPictureSelector factId="3" selectedAiImageId={null} onPicture={onPicture} />
    </QueryClientProvider>,
  );
  return { onPicture };
}

describe("the builder's Overhypes tab", () => {
  it("offers finished Overhypes by tap, never applying one on its own", async () => {
    const { onPicture } = renderSelector([]);
    const pick = await screen.findByRole("button", { name: "Use this Overhype" });
    expect(onPicture).not.toHaveBeenCalled();
    fireEvent.click(pick);
    expect(onPicture).toHaveBeenCalledWith({ aiImageId: 41, imageUrl: "/api/memes/ai-user/image?storagePath=a.png" });
  });

  it("says once, above the thumbnails, that all Overhypes are made with AI, with no pill over each (Issue #1424)", async () => {
    renderSelector([], [{ id: 41, storagePath: "a.png" }, { id: 42, storagePath: "b.png" }]);
    await screen.findAllByRole("button", { name: "Use this Overhype" });
    expect(screen.getAllByText("All Overhypes are made with AI.")).toHaveLength(1);
    expect(screen.queryByTestId("made-with-ai")).toBeNull();
  });

  it("shows an Overhype of this fact still drawing, with a link to its progress page; another fact's is not shown", async () => {
    renderSelector([
      { attemptId: 1, factId: 3, status: "drawing" },
      { attemptId: 2, factId: 9, status: "queued" },
    ]);
    await waitFor(() => expect(screen.getByTestId("ai-picture-drawing").textContent).toContain("Drawing your Overhype"));
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(screen.getByText("Follow it").getAttribute("href")).toBe("/facts/3/overhype?attempt=1"); // its own progress (Phase 17, increment 4)
  });

  it("with none, it says so and links to this fact's Overhype page, and offers no way to make one here", async () => {
    renderSelector([], []);
    const empty = await screen.findByTestId("overhypes-empty");
    expect(empty.textContent).toMatch(/^(You haven't Overhyped this fact yet|No Overhype of this fact yet)\./);
    expect(screen.getByTestId("overhypes-empty-link").getAttribute("href")).toBe("/facts/3/overhype");
    expect(screen.queryByTestId("ai-picture-open")).toBeNull();
  });
});
