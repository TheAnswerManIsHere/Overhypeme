import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { edgesOf, Scroller } from "./Scroller";

const box = (o: Partial<Record<"scrollLeft" | "scrollTop" | "scrollWidth" | "scrollHeight" | "clientWidth" | "clientHeight", number>>) =>
  ({ scrollLeft: 0, scrollTop: 0, scrollWidth: 100, scrollHeight: 100, clientWidth: 100, clientHeight: 100, ...o });

describe("edgesOf", () => {
  it("names each edge with more beyond it, and only those", () => {
    const tall = { scrollHeight: 300 };
    expect(edgesOf(box(tall), "y")).toEqual({ top: false, right: false, bottom: true, left: false });
    expect(edgesOf(box({ ...tall, scrollTop: 100 }), "y")).toEqual({ top: true, right: false, bottom: true, left: false });
    expect(edgesOf(box({ ...tall, scrollTop: 200 }), "y")).toEqual({ top: true, right: false, bottom: false, left: false });
    expect(edgesOf(box({ scrollWidth: 300, scrollLeft: 100 }), "x")).toEqual({ top: false, right: true, bottom: false, left: true });
  });

  it("reads one axis unless it scrolls both ways, and takes a rounded pixel for no scroll", () => {
    const both = { scrollHeight: 300, scrollWidth: 300 };
    expect(edgesOf(box(both), "x").bottom).toBe(false);
    expect(edgesOf(box(both), "both")).toEqual({ top: false, right: true, bottom: true, left: false });
    expect(edgesOf(box({ scrollHeight: 101.5, scrollTop: 1 }), "y")).toEqual({ top: false, right: false, bottom: false, left: false });
  });
});

/** jsdom lays nothing out, so the sizes are given. */
function sized(el: HTMLElement, sizes: Record<string, number>) {
  for (const [k, value] of Object.entries(sizes)) Object.defineProperty(el, k, { configurable: true, value });
}
const cues = () => [...document.querySelectorAll("[data-scroll-cue]")].map((n) => n.getAttribute("data-scroll-cue")).sort();

describe("Scroller", () => {
  it("draws its cue as it is scrolled, and none when everything fits", () => {
    render(<Scroller axis="y" data-testid="area"><p>words</p></Scroller>);
    const area = screen.getByTestId("area");
    expect(cues()).toEqual([]);

    sized(area, { scrollHeight: 300, clientHeight: 100, clientWidth: 100, scrollWidth: 100 });
    fireEvent.scroll(area);
    expect(cues()).toEqual(["bottom"]);
    area.scrollTop = 100;
    fireEvent.scroll(area);
    expect(cues()).toEqual(["bottom", "top"]);
    area.scrollTop = 200;
    fireEvent.scroll(area);
    expect(cues()).toEqual(["top"]);
  });

  it("notices when what is inside it changes", async () => {
    const { rerender } = render(<Scroller axis="y" data-testid="area"><p>one</p></Scroller>);
    sized(screen.getByTestId("area"), { scrollHeight: 300, clientHeight: 100, clientWidth: 100, scrollWidth: 100 });
    await act(async () => { rerender(<Scroller axis="y" data-testid="area"><p>one</p><p>two</p></Scroller>); });
    expect(cues()).toEqual(["bottom"]);
  });

  it("asks for the pictures near the screen, which the fade stops the browser doing, and not for far ones", () => {
    render(<Scroller axis="y" data-testid="area"><img alt="near" loading="lazy" /><img alt="far" loading="lazy" /></Scroller>);
    const area = screen.getByTestId("area");
    const far = screen.getByAltText("far");
    far.getBoundingClientRect = () => ({ top: 9000, bottom: 9100, left: 0, right: 100 }) as DOMRect;
    fireEvent.scroll(area);
    // jsdom keeps the property and the attribute apart, and the component sets the property.
    const asked = (alt: string) => (screen.getByAltText(alt) as HTMLImageElement).loading === "eager";
    expect(asked("near"), "everything fits: the browser does it").toBe(false);
    sized(area, { scrollHeight: 9100, clientHeight: 100, clientWidth: 100, scrollWidth: 100 });
    fireEvent.scroll(area);
    expect(asked("near")).toBe(true);
    expect(asked("far")).toBe(false);
  });

  it("can be reached by keyboard while it scrolls, unless something inside it already can", () => {
    const scroll = (id: string) => {
      const el = screen.getByTestId(id);
      sized(el, { scrollHeight: 300, clientHeight: 100, clientWidth: 100, scrollWidth: 100 });
      fireEvent.scroll(el);
      return el.getAttribute("tabindex");
    };
    render(<><Scroller axis="y" data-testid="words">words</Scroller><Scroller axis="y" data-testid="buttons"><button type="button">A</button></Scroller></>);
    expect(screen.getByTestId("words").getAttribute("tabindex")).toBeNull();
    expect(scroll("words")).toBe("0");
    expect(scroll("buttons")).toBeNull();
  });
});
