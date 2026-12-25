// Overhypes (plan docs/plans/PLAN_PHASE7_OVERHYPES.md §8): the builder's
// Overhypes tab. The member's finished Overhypes of this fact are offered by
// tap and never applied on their own; one still drawing shows its state and
// links to the Overhype page; with none, the tab says so and links there.
// Nothing here makes an Overhype.
import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AiPictureSelector } from "../AiPictureSelector";

afterEach(() => vi.unstubAllGlobals());

function renderSelector(pictures: unknown[], images: unknown[] = [{ id: 41, storagePath: "a.png", permalinkSlug: "aB3" }], { drawnOnly = false, listFails }: { drawnOnly?: boolean; listFails?: () => boolean } = {}) {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (listFails?.() && url.startsWith("/api/users/me/ai-images")) return new Response("{}", { status: 500 });
    const body = url.startsWith("/api/users/me/ai-images")
      ? { images, nextCursor: null }
      : url === "/api/member-pictures" ? { pictures, credits: 1 } : {};
    return new Response(JSON.stringify(body), { status: 200 });
  }));
  const onPicture = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <AiPictureSelector factId="3" selectedAiImageId={null} onPicture={onPicture} drawnOnly={drawnOnly} />
    </QueryClientProvider>,
  );
  return { onPicture };
}

describe("the builder's Overhypes tab", () => {
  it("offers finished Overhypes by tap, never applying one on its own", async () => {
    const { onPicture } = renderSelector([]);
    const pick = await screen.findByRole("button", { name: "Use this AI Image" });
    expect(onPicture).not.toHaveBeenCalled();
    fireEvent.click(pick);
    // Strict: toHaveBeenCalledWith passes over a field that is undefined, which hid an address read under the wrong name.
    expect(onPicture.mock.calls).toStrictEqual([[{ aiImageId: 41, imageUrl: "/api/memes/ai-user/image?storagePath=a.png", slug: "aB3" }]]);
  });

  it("puts no Made with AI pill over a thumbnail, which would cover it (Issue #1424)", async () => {
    renderSelector([], [{ id: 41, storagePath: "a.png" }, { id: 42, storagePath: "b.png" }]);
    await screen.findAllByRole("button", { name: "Use this AI Image" });
    expect(screen.queryByTestId("made-with-ai")).toBeNull();
  });

  it("shows an Overhype of this fact still drawing, with a link to its progress page; another fact's is not shown", async () => {
    renderSelector([
      { attemptId: 1, factId: 3, status: "drawing" },
      { attemptId: 2, factId: 9, status: "queued" },
    ]);
    await waitFor(() => expect(screen.getByTestId("ai-picture-drawing").textContent).toContain("Drawing your AI Image"));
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

  it("on the drawing page, a list that can't be read says so, and Try again brings the pictures back; with none, nothing is shown", async () => {
    let failing = true;
    renderSelector([], undefined, { drawnOnly: true, listFails: () => failing });
    expect((await screen.findByRole("alert")).textContent).toContain("We couldn't load your AI Images.");
    failing = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByRole("button", { name: "Use this AI Image" });
    expect(screen.queryByRole("alert")).toBeNull();
    cleanup();

    renderSelector([], [], { drawnOnly: true });
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.length).toBeGreaterThan(1));
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByTestId("overhypes-tab")).toBeNull();
  });
});
