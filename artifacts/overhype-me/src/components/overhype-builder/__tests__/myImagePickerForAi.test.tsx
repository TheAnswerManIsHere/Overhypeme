// My photos on the AI Image page (walk item W13; plan docs/plans/PLAN_WALK_PAGE_CHANGES.md):
// only photos that can be used are listed or picked by default, one line says
// what a photo needs, and pages with nothing to offer are read past. Plain
// Overhypes list every photo.
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

vi.mock("../hooks/useDesktopModality", () => ({ useDesktopModality: () => true }));

import { MyImagePicker } from "../parts/MyImagePicker";

const UNUSABLE = { state: "checked", subject: "unusable" };
const row = (name: string, extra: Record<string, unknown> = {}) => ({ objectPath: `/objects/uploads/${name}.jpg`, isProfile: false, width: 800, height: 800, subjectCheck: { state: "checked", subject: "person" }, ...extra });
const small = (name: string) => row(name, { height: 511 });
const pathOf = (name: string) => ({ kind: "library", objectPath: `/objects/uploads/${name}.jpg` });

let asked: string[] = [];
/** Serves the pages in order; a page given as null fails. */
function serve(...pages: Array<unknown[] | null>) {
  asked = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    asked.push(url);
    const i = Number(new URL(url, "http://x").searchParams.get("cursor") ?? 0);
    const page = pages[i];
    if (!page) return new Response("{}", { status: 500 });
    return new Response(JSON.stringify({ uploads: page, nextCursor: i + 1 < pages.length ? String(i + 1) : null }));
  }));
  return pages;
}
afterEach(() => vi.unstubAllGlobals());

const shown = () => [...document.querySelectorAll("img")].map((i) => /uploads\/(\w+)\.jpg/.exec(i.getAttribute("src")!)![1]);
const forAi = { refused: new Set<string>() };

describe("MyImagePicker for an AI Image", () => {
  it("lists only photos that can be used, starts on the first of them, and says what a photo needs", async () => {
    serve([{ ...small("smallprofile"), isProfile: true }, row("unknown", { width: 0, height: 0 }), row("refused", { subjectCheck: UNUSABLE }), row("edge", { width: 512, height: 900 }), row("pending", { subjectCheck: { state: "pending" } }), row("failed", { subjectCheck: { state: "failed" } })]);
    const onAutoSelect = vi.fn();
    render(<MyImagePicker photoFor="test" forAi={forAi} selected={null} onSelect={vi.fn()} onAutoSelect={onAutoSelect} />);
    await waitFor(() => expect(shown()).toEqual(["edge", "pending", "failed"]));
    await waitFor(() => expect(onAutoSelect.mock.calls).toEqual([[pathOf("edge")]]));
    expect(screen.getByTestId("usable-photos-line").textContent).toContain("at least 512 pixels");
  });

  it("leaves out a photo refused since the list was read", async () => {
    serve([row("first"), row("second")]);
    const { rerender } = render(<MyImagePicker photoFor="test" forAi={forAi} selected={null} onSelect={vi.fn()} />);
    await waitFor(() => expect(shown()).toEqual(["first", "second"]));
    rerender(<MyImagePicker photoFor="test" forAi={{ refused: new Set(["/objects/uploads/first.jpg"]) }} selected={null} onSelect={vi.fn()} />);
    expect(shown()).toEqual(["second"]);
  });

  it("reads past pages with nothing to offer, on opening and on each press for more", async () => {
    serve([small("a")], [small("b"), row("one")], [small("c")], [small("d")], [row("two")], [small("e")]);
    render(<MyImagePicker photoFor="test" forAi={forAi} selected={null} onSelect={vi.fn()} />);
    await waitFor(() => expect(shown()).toEqual(["one"]));
    expect(asked).toHaveLength(2);
    fireEvent.click(screen.getByTestId("my-images-load-more"));
    await waitFor(() => expect(shown()).toEqual(["one", "two"]));
    expect(asked).toHaveLength(5);
    fireEvent.click(screen.getByTestId("my-images-load-more"));
    await waitFor(() => expect(screen.queryByTestId("my-images-load-more")).toBeNull());
    expect(shown()).toEqual(["one", "two"]);
  });

  it("a page that fails is not asked for again by itself, and nothing says the list has ended", async () => {
    const pages = serve([small("a")], null, [row("late")]);
    render(<MyImagePicker photoFor="test" forAi={forAi} selected={null} onSelect={vi.fn()} />);
    await waitFor(() => expect(screen.getByTestId("my-images-load-more").textContent).toBe("More photos didn't load. Try again"));
    await new Promise((r) => setTimeout(r, 50));
    expect(asked).toHaveLength(2);
    expect(screen.queryByText(/none of your photos/i)).toBeNull();
    pages[1] = [small("b")];
    fireEvent.click(screen.getByTestId("my-images-load-more"));
    await waitFor(() => expect(shown()).toEqual(["late"]));
  });

  it("says none can be used, with an upload button, only when every page has been read", async () => {
    serve([small("a")], [row("b", { subjectCheck: UNUSABLE })]);
    render(<MyImagePicker photoFor="test" forAi={forAi} selected={null} onSelect={vi.fn()} />);
    expect(await screen.findByText(/none of your photos can be used/i)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Upload a photo" })).toBeTruthy();
  });

  it("Someone Else leaves out the profile photo and picks nothing by default", async () => {
    serve([row("me", { isProfile: true }), small("a"), row("mary")]);
    const onSelect = vi.fn();
    render(<MyImagePicker photoFor="test" forAi={forAi} selected={null} onSelect={onSelect} forSomeoneElse={{ uploadSlot: null }} />);
    await waitFor(() => expect(shown()).toEqual(["mary"]));
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("for a plain Overhype every photo is listed and can be chosen, the first is the default, and later pages wait for a press", async () => {
    serve([{ ...small("smallprofile"), isProfile: true }, row("refused", { subjectCheck: UNUSABLE })], [row("later")]);
    const onAutoSelect = vi.fn();
    const onSelect = vi.fn();
    render(<MyImagePicker photoFor="test" selected={null} onSelect={onSelect} onAutoSelect={onAutoSelect} />);
    await waitFor(() => expect(shown()).toEqual(["smallprofile", "refused"]));
    await waitFor(() => expect(onAutoSelect.mock.calls).toEqual([[pathOf("smallprofile")]]));
    fireEvent.click(document.querySelectorAll("img")[1]!.closest("button")!);
    expect(onSelect).toHaveBeenCalledWith(pathOf("refused"));
    expect(screen.queryByTestId("usable-photos-line")).toBeNull();
    expect(asked).toHaveLength(1);
  });
});
