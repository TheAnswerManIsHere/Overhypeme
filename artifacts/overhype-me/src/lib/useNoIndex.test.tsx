// The robots meta a Someone Else Overhype's page carries (plan PLAN_FRIEND_PHOTO_PROTECTIONS.md, intent 7).
import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { useNoIndex, NO_INDEX_CONTENT } from "./useNoIndex";

function Page({ noIndex }: { noIndex?: boolean }) {
  useNoIndex(noIndex);
  return null;
}
const robots = () => document.head.querySelectorAll('meta[name="robots"]');

describe("useNoIndex", () => {
  it("adds the robots meta only while the server says so, and removes it when the page leaves", () => {
    const { rerender, unmount } = render(<Page noIndex={false} />);
    expect(robots()).toHaveLength(0);
    rerender(<Page noIndex />);
    expect(robots()).toHaveLength(1);
    expect(robots()[0]!.getAttribute("content")).toBe(NO_INDEX_CONTENT);
    unmount();
    expect(robots()).toHaveLength(0);
  });
  it("a Me Overhype's page carries none", () => {
    render(<Page />);
    expect(robots()).toHaveLength(0);
  });
});
