/**
 * @purpose The one-card-per-gesture list driven by a wheel, a touchpad, keys, a held mouse button and, on the lists outside the Facts page, a finger at its edges, on a page whose clock and layout the test owns (Issue #1971): recorded wheel events replayed at their own pace against the real hook, without a browser. What only a browser shows (its own scrolling and momentum, zoom, focus) is e2e/factsPhone.spec.ts and e2e/acceptance/factListOneAtATime.spec.ts.
 * @subsystem public-site
 */
import fs from "node:fs";
import path from "node:path";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { FactCardList } from "./FactCardList";
import { HeroFactList } from "./HeroFactList";

vi.mock("./HeroFactCard", () => ({ HeroFactCard: ({ fact }: { fact: { id: number } }) => <p data-card={fact.id}><button>Share {fact.id}</button></p> }));
vi.mock("./heroPictures", () => ({ useHeroPictures: () => new Map() }));
let commentsOpenOn: number | null = null;
vi.mock("@/contexts/fact-expansion-context", () => ({ useFactExpansion: () => ({ isExpanded: (id: number) => id === commentsOpenOn }) }));
vi.mock("@/lib/motion", () => ({ scrollBehavior: () => "smooth" }));

/** Wheel events recorded on a real device: [ms since the first, deltaY, deltaMode, wheelDeltaY]. */
type Recorded = [number, number, number, number][];
const REC = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../../../e2e/fixtures/windowsChromeWheel.json"), "utf8")) as Record<"wheelOneClick" | "wheelSpinDown" | "wheelSpinUp" | "touchpadSwipeThenSwipeWhileCoasting", Recorded>;

// A desktop page: bars to 200px, the first card 24px below them, so it rests with the page 12px down.
const [SCREEN, BAR, CARD, PITCH] = [900, 200, 410, 422];
/** How far down the page the first card starts. */
let first = 224;
let y = 0;
/** How much the first card has grown since it was drawn (a late picture, comments arriving in it), and how much the second has. */
let grown = [0, 0];
let observers = new Set<() => void>();
const resized = () => observers.forEach((cb) => cb());
/** Everywhere the page has been. */
let been: number[] = [];
/** iOS Safari places a sticky bar against a layout it updates after a scroll, not with it: for a while its box still says where it sat before (Issue #1728). */
const LAG_MS = 120;
let moves: [number, number][] = [];
const lagged = () => moves.findLast(([t]) => t <= performance.now() - LAG_MS)?.[1] ?? moves[0]?.[1] ?? y;
const rest = (i: number) => first + i * PITCH - BAR - 12;

function put(to: number) {
  const next = Math.max(0, to);
  if (next === y) return;
  if (!moves.length) moves.push([-Infinity, y]);
  y = next;
  moves.push([performance.now(), y]);
  been.push(y);
  requestAnimationFrame(() => window.dispatchEvent(new Event("scroll"))); // as a browser does, a frame later
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["performance", "requestAnimationFrame", "cancelAnimationFrame", "setTimeout", "clearTimeout", "Date"] });
  y = 0; first = 224; been = []; moves = []; grown = [0, 0]; commentsOpenOn = null; observers = new Set();
  vi.stubGlobal("ResizeObserver", class { constructor(private cb: () => void) { observers.add(cb); } observe() {} disconnect() { observers.delete(this.cb); } });
  vi.stubGlobal("innerHeight", SCREEN);
  vi.spyOn(window, "scrollY", "get").mockImplementation(() => y);
  vi.spyOn(window, "scrollTo").mockImplementation(((_x: number, to: number) => put(to)) as never);
  vi.spyOn(window, "scrollBy").mockImplementation(((_x: number, by: number) => put(y + by)) as never);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) { return this.dataset.bar ? BAR : 0; });
  vi.spyOn(document.documentElement, "scrollHeight", "get").mockReturnValue(20_000);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    if ((this as HTMLElement).dataset?.bar) return new DOMRect(0, lagged() - y, 680, BAR);
    const card = this.closest("[data-card]") ?? this.querySelector("[data-card]");
    if ((this as HTMLElement).dataset?.testid === "hero-fact-list" || !card) return new DOMRect(0, first - y, 680, CARD);
    const i = Number((card as HTMLElement).dataset.card) - 1;
    const above = grown.slice(0, i).reduce((a, b) => a + b, 0);
    if (this.tagName === "BUTTON") return new DOMRect(0, first + i * PITCH + above + 370 - y, 100, 30); // the action row, at the card's foot
    return new DOMRect(0, first + i * PITCH + above - y, 680, CARD + (grown[i] ?? 0));
  });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function Page({ facts }: { facts: never }) {
  const bar = useRef<HTMLDivElement>(null);
  return <><div ref={bar} data-bar="1" style={{ top: "0px" }} /><HeroFactList facts={facts} ranked={false} slotRef={bar} /></>;
}
/** Opens the page with `count` cards, the page at card `at`'s resting place (from 0), or at its very top. */
function open(count: number, at?: number) {
  const facts = Array.from({ length: count }, (_, i) => ({ id: i + 1, text: `fact ${i + 1}`, hashtags: [] })) as never;
  if (at != null) y = rest(at);
  const view = render(<Page facts={facts} />);
  return { again: () => view.rerender(<Page facts={facts} />) };
}
const wait = (ms: number) => vi.advanceTimersByTime(ms);
/** The card at rest, from 0, once everything has stopped; null while none is. */
function resting(): number | null {
  wait(1500);
  const i = Math.round((y - rest(0)) / PITCH);
  return i >= 0 && Math.abs(y - rest(i)) < 1 ? i : null;
}
/** One wheel event; the page scrolls by it when the list leaves it to the browser. */
function wheel(deltaY: number, wheelDeltaY = -1.2 * deltaY, deltaMode = 0) {
  const e = new WheelEvent("wheel", { deltaY, deltaMode, bubbles: true, cancelable: true });
  Object.defineProperty(e, "wheelDeltaY", { value: wheelDeltaY });
  Object.defineProperty(e, "timeStamp", { value: performance.now() });
  if (document.querySelector("[data-card]")!.dispatchEvent(e)) put(y + deltaY);
}
function replay(events: Recorded) {
  let at = 0;
  for (const [t, deltaY, mode, wd] of events) { wait(t - at); at = t; wheel(deltaY, wd, mode); }
}
function clicks(n: number, gapMs: number, dir = 1) {
  for (let i = 0; i < n; i++) { wheel(100 * dir); wait(gapMs); }
}
function key(k: string, target: Element = document.body, init: KeyboardEventInit = {}) {
  const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(e);
  return e.defaultPrevented;
}
function pointer(type: string, buttons: number) {
  window.dispatchEvent(Object.assign(new Event(type), { pointerType: "mouse", buttons }));
}

/** A finger from y0 to y1 in 96 ms, the page following it where the list leaves it to the browser. How many moves the list took. */
function swipe(y0: number, y1: number, held?: () => void) {
  let taken = 0, was = y0;
  const send = (type: string, clientY: number) => {
    const e = Object.assign(new Event(type, { bubbles: true, cancelable: true }), { touches: type === "touchend" ? [] : [{ clientX: 100, clientY }] });
    Object.defineProperty(e, "timeStamp", { value: performance.now() });
    document.querySelector("[data-card]")!.dispatchEvent(e);
    return e.defaultPrevented;
  };
  send("touchstart", y0);
  for (let i = 1; i <= 6; i++) {
    wait(16);
    const to = y0 + ((y1 - y0) * i) / 6;
    if (send("touchmove", to)) taken++; else put(y + was - to);
    was = to;
  }
  held?.();
  send("touchend", y1);
  return taken;
}

describe("a mouse wheel that clicks", () => {
  it("moves a card for every click of a spin, with no dead spell, and stops at the last card (Issue #1752)", () => {
    open(12);
    clicks(3, 40);
    expect(resting()).toBe(3);
    clicks(1, 0);
    expect(resting()).toBe(4);
    clicks(2, 40, -1);
    expect(resting()).toBe(2);
    clicks(15, 30);
    expect(resting()).toBe(11);
  });

  it("counts clicks that come before the first card has landed, from the top of the page (PR #1759, round 1)", () => {
    open(12);
    clicks(3, 0);
    expect(resting()).toBe(3);
  });

  it("glides on through a fast run without running past its card and coming back (PR #1759, round 1)", () => {
    open(12, 1);
    clicks(8, 25);
    expect(resting()).toBe(9);
    expect(Math.max(...been)).toBeLessThanOrEqual(rest(9) + 1);
  });

  it("carries its speed from one click into the next", () => {
    open(12, 1);
    clicks(1, 100);
    const [before] = been.slice(-2), speed = been.at(-1)! - before!;
    clicks(1, 17);
    expect(been.at(-1)! - been.at(-2)!, "the page has not stopped to start again").toBeGreaterThan(speed * 0.8);
  });

  it("whose clicks arrive as many small events moves one card a click, spinning included (Issue #1773)", () => {
    open(20);
    replay(REC.wheelOneClick);
    expect(resting()).toBe(1);
    replay(REC.wheelSpinDown); // 11 clicks' worth
    expect(resting()).toBe(12);
    replay(REC.wheelSpinUp); // 14 clicks' worth: stops at the first card
    expect(resting()).toBe(0);
  });
});

describe("a finger on the Facts page", () => {
  it("each swipe glides one way to the next card and slows into place, though the bar's box lags the page as on iOS Safari (Issue #1728)", () => {
    open(12, 1);
    for (const [y0, y1, to] of [[700, 560, 2], [560, 700, 1]] as const) {
      swipe(y0, y1);
      const from = been.length - 1;
      expect(resting()).toBe(to);
      const steps = been.slice(from + 1).map((at, i) => (at - been[from + i]!) * Math.sign(y0 - y1));
      expect(steps.length, "it glides").toBeGreaterThan(5);
      expect(Math.min(...steps), "never back the other way").toBeGreaterThanOrEqual(0);
      expect(steps.at(-1)!).toBeLessThan(Math.max(...steps) / 4);
    }
  });
});

describe("a touchpad", () => {
  const swipe = REC.touchpadSwipeThenSwipeWhileCoasting.filter(([t]) => t < 880); // the first swipe and its coasting tail, up the list
  it("moves one card a swipe, its coasting tail included; a separate swipe moves one more", () => {
    open(12, 4);
    replay(swipe);
    expect(resting()).toBe(3);
    replay(swipe);
    expect(resting()).toBe(2);
  });

  it("moves one more card for a swipe made while the last is still coasting (Issue #1774)", () => {
    open(12, 4);
    replay(REC.touchpadSwipeThenSwipeWhileCoasting);
    expect(resting()).toBe(2);
  });

  it("stays at the last card through a burst; a new gesture down leaves the list, and nothing pulls it back", () => {
    open(2, 0);
    for (let i = 0; i < 20; i++) { wheel(30, -90); wait(16); }
    expect(resting()).toBe(1);
    wheel(400, -1200);
    expect(resting()).toBeNull();
    expect(y).toBe(rest(1) + 400);
  });
});

describe("the keys", () => {
  it("move one card each way, and leave a focused control its own", () => {
    open(12, 0);
    for (const [k, to] of [["ArrowDown", 1], ["PageDown", 2], [" ", 3], ["ArrowUp", 2], ["PageUp", 1]] as const) {
      expect(key(k)).toBe(true);
      expect(resting(), k).toBe(to);
    }
    expect(key(" ", document.querySelector("button")!), "Space on a button is the button's").toBe(false);
    expect(resting()).toBe(1);
  });
});

describe("a mouse button held on the page (its scroll bar dragged, Issue #1753)", () => {
  it("leaves the page where it is dragged, pauses included, and settles on a card once let go", () => {
    open(12, 0);
    pointer("pointerdown", 1);
    for (const to of [300, 620, 780, 1150]) {
      put(to);
      wait(400); // longer than the list's own wait
      expect(y).toBe(to);
    }
    pointer("pointerup", 0);
    expect(resting()).toBe(3);
  });
});

describe("with a fact's comments open", () => {
  it("the wheel is the page's own and nothing snaps; closed, one click moves one card", () => {
    commentsOpenOn = 2;
    const page = open(12, 1);
    wheel(120);
    wait(1500);
    expect(y).toBe(rest(1) + 120);
    commentsOpenOn = null;
    page.again();
    clicks(1, 0);
    expect(resting()).toBe(2);
  });

  it("comments arriving, or a post refreshing them, leave the page where the reader put it (PR #1750, round 1)", () => {
    const page = open(12, 0);
    clicks(1, 0);
    expect(resting()).toBe(1);
    commentsOpenOn = 2;
    page.again();
    wheel(200);
    wait(1500);
    grown = [0, 300];
    resized();
    wait(1500);
    expect(y).toBe(rest(1) + 200);
    grown = [120, 300]; // a picture above, though, moves the card and the page with it
    resized();
    expect(y).toBe(rest(1) + 120);
  });
});

// A browser that keeps the reader's place by itself (Chromium's scroll anchoring) hides both of these; Safari has none.
describe("a picture arriving late in a card above, which grows", () => {
  it("leaves the fact at rest where it was", () => {
    open(12, 0);
    clicks(2, 40);
    expect(resting()).toBe(2);
    grown = [120, 0];
    resized();
    wait(1500);
    expect(y).toBe(rest(2) + 120);
  });

  it("mid-glide, the glide still lands on its fact", () => {
    open(12, 1);
    clicks(1, 100);
    grown = [120, 0];
    resized();
    // Read as the glide ends, before the list's own settling could put it right.
    for (let still = 0, last = y, i = 0; still < 4 && i < 200; last = y, i++) { wait(16); still = y === last ? still + 1 : 0; }
    expect(y).toBe(rest(2) + 120);
  });

  it.each([["early in the glide", 100], ["in its last moments, the card all but at rest", 600]])("%s, the card never jumps on screen: it goes on to its place from where it was (Issue #2337)", (_when, after) => {
    open(12, 1);
    clicks(1, after);
    const onScreen = () => first + 2 * PITCH + grown[0]! - y;
    let was = onScreen();
    expect(was).toBeGreaterThan(BAR + 12); // still gliding
    grown = [120, 0];
    resized();
    for (let i = 0; i < 100; i++) {
      expect(onScreen()).toBeLessThanOrEqual(was + 0.5);
      was = onScreen();
      wait(16);
    }
    expect(y).toBe(rest(2) + 120);
  });
});

describe("the screen turning far down the list, which changes the height of every card above (Issue #2287)", () => {
  /** Opened at card `at`'s neighbour and moved to it, so the list itself has brought it to rest. */
  const restAt = (at: number) => { open(12, at - 1); wheel(100); expect(resting()).toBe(at); };

  it("keeps the fact at rest though its place is more than a screen away, and again on turning back", () => {
    restAt(8);
    for (const by of [-1267, 0, 1267]) {
      grown = [by, 0];
      resized();
      wait(1500);
      expect(y).toBe(rest(8) + by);
    }
  });

  it("keeps it where the browser first cuts the page short and says so before the cards are measured", () => {
    restAt(11);
    grown = [-1700, 0];
    put(rest(11) - 700); // the foot of the shorter page
    wait(32);
    resized();
    wait(1500);
    expect(y).toBe(rest(11) - 1700);
  });

  it("leaves a reader who has gone more than a screen past the last fact where they are", () => {
    restAt(11);
    const at = rest(11) + SCREEN + 300;
    put(at);
    wait(1500);
    grown = [-200, 0];
    resized();
    wait(1500);
    expect(y).toBe(at);
  });
});

describe("a control the Tab key reaches (Issue #2216)", () => {
  /** Tab lands on fact `i`'s Share button; `:focus-visible` is the browser's to say. */
  function tabTo(i: number) {
    const button = document.querySelectorAll("button")[i]!;
    vi.spyOn(button, "matches").mockReturnValue(true);
    button.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
  }
  it("behind the bars comes out from behind them, and no further, where its card is taller than the screen", () => {
    vi.stubGlobal("innerHeight", 520); // 320px between the bars and the foot, for a card of 410
    open(12, 0);
    put(410); // the first card's Share button, 370px down it, is behind the bars
    tabTo(0);
    wait(1500);
    const top = document.querySelector("button")!.getBoundingClientRect().top;
    expect(top).toBe(BAR + 12);
  });
});

describe("while a dialog holds the page", () => {
  it("a wheel and the keys move no card", () => {
    open(12, 1);
    document.body.setAttribute("data-scroll-locked", "1");
    try {
      expect(key("ArrowDown")).toBe(false);
      const e = new WheelEvent("wheel", { deltaY: 100, bubbles: true, cancelable: true });
      document.querySelector("[data-card]")!.dispatchEvent(e);
      expect(e.defaultPrevented).toBe(false);
      expect(resting()).toBe(1);
    } finally { document.body.removeAttribute("data-scroll-locked"); }
  });
});

describe("the lists on other pages, whose ends are the page's own (Issue #2202), by touch", () => {
  /** The list part-way down its page, `above` px short of its first card's resting place. */
  function openShortOf(above: number) {
    first = 824;
    y = rest(0) - above;
    const draw = () => <><header data-bar="1" data-sticky-nav style={{ position: "sticky", top: "0px" }} /><FactCardList oneAtATime facts={Array.from({ length: 7 }, (_, i) => ({ id: i + 1, text: `fact ${i + 1}`, hashtags: [] })) as never} /></>;
    const view = render(draw());
    return { again: () => view.rerender(draw()) };
  }
  it("a swipe begun a hair above the first fact counts as begun at it, and moves on to the second", () => {
    openShortOf(30);
    swipe(700, 560);
    expect(resting()).toBe(1);
  });

  it("a swipe begun further above is the page's own, and where it stops a fact settles; the next is the list's", () => {
    openShortOf(70);
    expect(swipe(700, 560)).toBe(0);
    expect(resting()).toBe(0);
    expect(swipe(700, 560)).toBeGreaterThan(0);
    expect(resting()).toBe(1);
  });

  it("a swipe back from the foot of the page is the page's own, settles on a fact, and the next moves one", () => {
    openShortOf(0);
    put(rest(6) + 300);
    wait(1500);
    expect(y, "nothing pulls the reader off the foot").toBe(rest(6) + 300);
    expect(swipe(300, 700)).toBe(0);
    expect(resting()).toBe(6);
    expect(swipe(400, 540)).toBeGreaterThan(0);
    expect(resting()).toBe(5);
  });

  it("nothing settles under a finger resting on the glass; once it lifts, a fact does", () => {
    openShortOf(300);
    swipe(700, 560, () => {
      const under = y;
      wait(600); // longer than the list's own wait
      expect(y).toBe(under);
      put(rest(1) + 60); // still held, the page scrolls on into the facts
      wait(600);
      expect(y).toBe(rest(1) + 60);
    });
    expect(resting()).toBe(1);
  });

  it("once the reader has gone back above the facts, a picture arriving late moves nothing", () => {
    openShortOf(0);
    swipe(700, 560);
    expect(resting()).toBe(1);
    swipe(400, 540);
    expect(resting()).toBe(0);
    expect(swipe(300, 560)).toBe(0);
    wait(1500);
    const left = y;
    expect(left).toBeLessThan(rest(0) - 200);
    grown = [150, 0];
    resized();
    wait(1500);
    expect(y).toBe(left);
  });

  it("a finger put down mid-glide holds the page where it is", () => {
    openShortOf(0);
    swipe(700, 560);
    wait(80);
    swipe(500, 500, () => {
      const caught = y;
      expect(caught).toBeLessThan(rest(1) - 10);
      wait(600);
      expect(y).toBe(caught);
    });
  });

  it("the page drawing itself again mid-glide neither stops nor hurries the glide", () => {
    const page = openShortOf(0);
    swipe(700, 560);
    wait(80);
    const at = y;
    page.again();
    wait(16);
    expect(y).toBeGreaterThan(at);
    expect(y, "still on its way").toBeLessThan(rest(1) - 10);
    expect(resting()).toBe(1);
  });
});
