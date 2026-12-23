// The minimum photo size in the photo picker (plan docs/plans/PLAN_MIN_PHOTO_SIZE.md):
// for AI work, only a photo known to meet 512 px on its shorter side can be
// chosen or picked by default; a smaller one, or one of unknown size, is
// greyed out and says why when tapped. Plain memes are unchanged.
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { PHOTO_SIZE_UNREADABLE_MESSAGE, PHOTO_TOO_SMALL_MESSAGE } from "@workspace/api-zod";

vi.mock("../hooks/useMyImages", () => ({
  useMyImages: () => ({
    isLoading: false,
    rows: [
      { objectPath: "/objects/uploads/small-profile.jpg", isProfile: true, width: 800, height: 511 },
      { objectPath: "/objects/uploads/unknown.jpg", isProfile: false, width: 0, height: 0 },
      { objectPath: "/objects/uploads/edge.jpg", isProfile: false, width: 512, height: 900 },
    ],
  }),
}));
vi.mock("../hooks/useDesktopModality", () => ({ useDesktopModality: () => true }));

import { MyImagePicker } from "../parts/MyImagePicker";

const tiles = () => screen.getAllByRole("button").filter((b) => b.querySelector("img"));

describe("MyImagePicker for AI work", () => {
  it("picks the first photo that meets the minimum by default, never a smaller one", () => {
    const onAutoSelect = vi.fn();
    render(<MyImagePicker photoFor="test" forAi selected={null} onSelect={vi.fn()} onAutoSelect={onAutoSelect} />);
    expect(onAutoSelect).toHaveBeenCalledTimes(1);
    expect(onAutoSelect).toHaveBeenCalledWith({ kind: "library", objectPath: "/objects/uploads/edge.jpg" });
  });

  it("greys out a small photo and one of unknown size: a tap says why and chooses nothing", () => {
    const onSelect = vi.fn();
    render(<MyImagePicker photoFor="test" forAi selected={null} onSelect={onSelect} onAutoSelect={vi.fn()} />);
    expect(screen.getAllByTestId("my-image-unavailable")).toHaveLength(2);
    fireEvent.click(tiles()[0]!);
    expect(screen.getByTestId("my-images-unavailable-note").textContent).toBe(PHOTO_TOO_SMALL_MESSAGE);
    fireEvent.click(tiles()[1]!);
    expect(screen.getByTestId("my-images-unavailable-note").textContent).toBe(PHOTO_SIZE_UNREADABLE_MESSAGE);
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.click(tiles()[2]!);
    expect(onSelect).toHaveBeenCalledWith({ kind: "library", objectPath: "/objects/uploads/edge.jpg" });
  });

  it("for a plain meme every photo stays choosable and the first is the default, as before", () => {
    const onAutoSelect = vi.fn();
    const onSelect = vi.fn();
    render(<MyImagePicker photoFor="test" selected={null} onSelect={onSelect} onAutoSelect={onAutoSelect} />);
    expect(onAutoSelect).toHaveBeenCalledWith({ kind: "library", objectPath: "/objects/uploads/small-profile.jpg" });
    expect(screen.queryAllByTestId("my-image-unavailable")).toHaveLength(0);
    fireEvent.click(tiles()[1]!);
    expect(onSelect).toHaveBeenCalledWith({ kind: "library", objectPath: "/objects/uploads/unknown.jpg" });
  });
});
