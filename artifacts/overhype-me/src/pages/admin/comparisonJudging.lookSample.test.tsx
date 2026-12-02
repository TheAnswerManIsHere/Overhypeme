/**
 * "Use as the <look> sample" on an evaluation picture (launch Phase 7,
 * increment 6): shown only on a styled panel; it posts the picture's blind
 * token and says, in words, that the sample is set or why it was refused.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { UseAsLookSample } from "./comparisonJudging";

const TOKEN = "aaaaaaaaaaaaaaaa";

afterEach(() => vi.unstubAllGlobals());

describe("UseAsLookSample", () => {
  it("shows nothing on a panel with no look", () => {
    const { container } = render(<UseAsLookSample panelId={1} token={TOKEN} lookStyleId="none" label="A" />);
    expect(container.textContent).toBe("");
  });

  it("posts the picture's token and confirms the sample", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ lookStyleId: "anime", previewImagePath: "/objects/look-samples/anime-1.png" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    render(<UseAsLookSample panelId={7} token={TOKEN} lookStyleId="anime" label="A" />);
    fireEvent.click(screen.getByTestId("look-sample-A"));
    await waitFor(() => expect(screen.getByTestId("look-sample-done-A").textContent).toBe("Now the anime sample members see."));
    expect(fetchMock).toHaveBeenCalledWith("/api/admin/comparison/panels/7/look-sample", expect.objectContaining({ method: "POST", body: JSON.stringify({ token: TOKEN }) }));
  });

  it("says why a picture was refused", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "look_sample_refused", refusal: "That picture was not drawn on the engine members' styled pictures use (Nano Banana 2.1), so it would not show what they get." }), { status: 409 })));
    render(<UseAsLookSample panelId={7} token={TOKEN} lookStyleId="anime" label="B" />);
    fireEvent.click(screen.getByTestId("look-sample-B"));
    await waitFor(() => expect(screen.getByTestId("look-sample-error-B").textContent).toMatch(/^Not set: .*Nano Banana 2\.1/));
  });
});
