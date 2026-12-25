// The AI Images a member already has of a fact (plans
// docs/plans/PLAN_PHASE7_OVERHYPES.md §8 and PLAN_ONE_BUILDER.md): offered by
// tap and never applied on their own, nothing shown when there are none, and a
// list that cannot be read says so.
import { describe, it, expect, vi, afterEach } from "vitest";
import { cleanup, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AiPictureSelector } from "../AiPictureSelector";

afterEach(() => vi.unstubAllGlobals());

function renderSelector(pictures: unknown[], images: unknown[] = [{ id: 41, storagePath: "a.png", permalinkSlug: "aB3" }], { listFails }: { listFails?: () => boolean } = {}) {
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
      <AiPictureSelector factId="3" onPicture={onPicture} />
    </QueryClientProvider>,
  );
  return { onPicture };
}

describe("the AI Images already drawn of a fact", () => {
  it("offers them by tap, never applying one on its own", async () => {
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

  it("a list that can't be read says so, and Try again brings the pictures back; with none, nothing is shown", async () => {
    let failing = true;
    renderSelector([], undefined, { listFails: () => failing });
    expect((await screen.findByRole("alert")).textContent).toContain("We couldn't load your AI Images.");
    failing = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByRole("button", { name: "Use this AI Image" });
    expect(screen.queryByRole("alert")).toBeNull();
    cleanup();

    renderSelector([], []);
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.length).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByTestId("overhypes-tab")).toBeNull();
  });
});
