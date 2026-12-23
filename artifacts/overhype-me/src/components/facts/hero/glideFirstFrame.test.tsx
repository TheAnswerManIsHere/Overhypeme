/**
 * @purpose Issue #2173: a swipe's glide never starts with a step backwards. The browser hands an animation frame the time that frame began, which can be a little before the finger lifted, and the glide's clock must not run backwards for it.
 * @subsystem public-site
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { HeroFactList } from "./HeroFactList";

vi.mock("./HeroFactCard", () => ({ HeroFactCard: () => <p>a card</p> }));
vi.mock("./heroPictures", () => ({ useHeroPictures: () => new Map() }));
vi.mock("@/contexts/fact-expansion-context", () => ({ useFactExpansion: () => ({ isExpanded: () => false }) }));
vi.mock("@/lib/motion", () => ({ scrollBehavior: () => "smooth" }));

const CARD_PX = 500;
const RELEASED_AT = 1000;
let frames: FrameRequestCallback[] = [];

beforeEach(() => {
  frames = [];
  let y = 0;
  vi.spyOn(window, "scrollY", "get").mockImplementation(() => y);
  vi.spyOn(window, "scrollTo").mockImplementation(((_x: number, to: number) => { y = to; }) as never);
  vi.spyOn(performance, "now").mockReturnValue(RELEASED_AT);
  vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => frames.push(fn));
  vi.stubGlobal("cancelAnimationFrame", () => {});
  // Cards one under another, each CARD_PX tall, moving with the page.
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const list = document.querySelector("[data-test-page]")!;
    const card = [...list.querySelectorAll("p")].findIndex((p) => this.contains(p));
    return new DOMRect(0, Math.max(0, card) * CARD_PX + 12 - y, 390, CARD_PX);
  });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function touch(target: Element, type: string, at: number, clientY: number) {
  const touches = type === "touchend" ? [] : [{ clientX: 100, clientY }];
  const e = Object.assign(new Event(type, { bubbles: true, cancelable: true }), { touches });
  Object.defineProperty(e, "timeStamp", { value: at });
  target.dispatchEvent(e);
}

describe("the first frame of a swipe's glide", () => {
  /** Swipe 100px up in 96 ms, about 1 px a millisecond, then draw one frame that began at `frameAt`. */
  function swipeThenFrame(frameAt: number) {
    const facts = [1, 2, 3].map((id) => ({ id, text: `fact ${id}`, hashtags: [] })) as never;
    const { container } = render(<div data-test-page><HeroFactList facts={facts} ranked={false} slotRef={{ current: null }} /></div>);
    const card = container.querySelector("p")!;
    touch(card, "touchstart", 900, 600);
    touch(card, "touchmove", 948, 550);
    touch(card, "touchmove", 996, 500);
    touch(card, "touchend", 998, 500);
    const released = window.scrollY;
    expect(released).toBe(100);
    expect(frames).toHaveLength(1);
    frames.shift()!(frameAt);
    return window.scrollY - released;
  }

  it("holds the list where the finger left it when the frame began before the release", () => {
    expect(swipeThenFrame(RELEASED_AT - 2)).toBe(0);
  });

  it("moves on toward the next card when the frame began after it", () => {
    expect(swipeThenFrame(RELEASED_AT + 16)).toBeGreaterThan(10);
  });
});
