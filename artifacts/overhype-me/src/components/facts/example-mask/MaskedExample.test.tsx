/**
 * The face cut-out where the public sees it (Issue #1733; plan PLAN_EXAMPLE_MASK_HARDENING.md): the overlay lands on the picture's own pixels for a contained or covering frame and is clipped to the picture; every public drawer draws what the editor's preview draws for the same placement and framing, whatever name the visitor gave; a placed example shows a loading shimmer until painted, the plain picture (reported once) when it cannot be drawn, and the cut-out again when late lettering arrives; frames far from the screen let go of their drawing; a member's own picture is never covered; there is no switch.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ExampleFaceMask } from "@workspace/api-client-react";
import { FONT_DEADLINE_MS, MaskedExampleImage, overlayFrame, paintOverlay, resetCutoutReports, resetLabelFont, type Fit } from "./MaskedExample";
import { drawCutout } from "./drawCutout";
import { maskForRegion, visibleRegion } from "./geometry";

const captureMessage = vi.fn();
vi.mock("@/lib/sentry", () => ({ Sentry: { captureMessage: (...a: unknown[]) => captureMessage(...a) } }));
vi.mock("@/hooks/use-identity-gate", () => ({ useRenderIdentity: () => ({ name: "Sam", pronouns: "she/her", isFallback: false }) }));
vi.mock("@/hooks/use-record-display", () => ({ useRecordDisplay: () => undefined }));
vi.mock("@/contexts/fact-expansion-context", () => ({ useFactExpansion: () => ({ isExpanded: () => false, toggle: () => undefined, getDraft: () => "", setDraft: () => undefined }) }));
vi.mock("../FactActionCluster", () => ({ FactActionCluster: () => null }));
vi.mock("../FactComments", () => ({ FactComments: () => null }));
let short = false;
let mobile = true;
vi.mock("@/hooks/use-mobile", () => ({ useShortScreen: () => short, useIsMobile: () => mobile }));

type Call = [string, ...unknown[]];
const GRADIENT = { addColorStop: () => undefined };
/** A 2D context that records every call and property set, in order. */
function recorder(): CanvasRenderingContext2D & { calls: Call[] } {
  const calls: Call[] = [];
  const props: Record<string, unknown> = {};
  return new Proxy(props, {
    get(_t, k: string) {
      if (k === "calls") return calls;
      if (k in props) return props[k];
      if (k === "measureText") return (s: string) => ({ width: s.length * 10 });
      if (k === "createRadialGradient") return (...a: unknown[]) => { calls.push(["createRadialGradient", ...a]); return GRADIENT; };
      return (...a: unknown[]) => { calls.push([k, ...a]); };
    },
    set(_t, k: string, v) { calls.push(["set", k, v]); props[k] = v; return true; },
  }) as never;
}

/** The calls `paintOverlay` made inside its transform: what was drawn, in the picture's own pixels. */
function drawnPart(calls: Call[]): Call[] {
  const setT = calls.map((c, i) => (c[0] === "setTransform" ? i : -1)).filter((i) => i >= 0);
  const last = calls.map((c) => c[0]).lastIndexOf("restore");
  return calls.slice(setT[2] + 1, last);
}

const NAT = { w: 1000, h: 1500 };
const legacy: ExampleFaceMask = { oval: { x: 0.4, y: 0.2, w: 0.2, h: 0.3 }, label: null, bend: null };
const turned: ExampleFaceMask = { oval: { x: 0.3, y: 0.1, w: 0.3, h: 0.25 }, label: { x: 0.05, y: 0.7, w: 0.5, h: 0.08 }, bend: { x: 0.2, y: 0.5 }, rotation: 35, tip: 120 };
/** A turned oval near the picture's right edge, whose rim strokes run past it. */
const edge: ExampleFaceMask = { oval: { x: 0.78, y: 0.3, w: 0.22, h: 0.3 }, label: { x: 0.1, y: 0.8, w: 0.5, h: 0.08 }, bend: null, rotation: 30, tip: null };

function editorDraw(mask: ExampleFaceMask): Call[] {
  const ctx = recorder();
  drawCutout(ctx, mask, NAT.w, NAT.h);
  return ctx.calls;
}
function overlayDraw(mask: ExampleFaceMask, box: { w: number; h: number }, fit: Fit, dpr = 1) {
  const ctx = recorder();
  paintOverlay(ctx, mask, NAT, box, fit, dpr);
  return ctx.calls;
}

describe("the overlay's framing", () => {
  it("lands the picture's pixels where object-fit puts them, for contain and cover", () => {
    // A 1000×1500 picture in a 400×300 frame.
    const c = overlayFrame(1000, 1500, 400, 300, "contain");
    expect(c.scale).toBeCloseTo(0.2);
    expect(c.dx).toBeCloseTo(100);
    expect(c.dy).toBeCloseTo(0);
    expect(c.clip).toEqual({ x: 100, y: 0, w: 200, h: 300 });
    const v = overlayFrame(1000, 1500, 400, 300, "cover");
    expect(v.scale).toBeCloseTo(0.4);
    expect(v.dy).toBeCloseTo(-150);
    expect(v.clip).toEqual({ x: 0, y: 0, w: 400, h: 300 });
    // A frame the picture's own shape is the identity, scaled.
    const same = overlayFrame(1000, 1500, 200, 300, "contain");
    expect([same.scale, same.dx, same.dy]).toEqual([0.2, 0, 0]);
  });

  it("clips to the picture, so an edge-crossing placement draws nothing into a letterbox", () => {
    const calls = overlayDraw(edge, { w: 400, h: 300 }, "contain", 2);
    const rect = calls.find((c) => c[0] === "rect");
    expect(rect).toEqual(["rect", 100, 0, 200, 300]);
    expect(calls.findIndex((c) => c[0] === "clip")).toBeLessThan(calls.findIndex((c) => c[0] === "ellipse"));
    // The drawing transform: device pixels × the picture's scale, offset to the picture.
    const t = calls.filter((c) => c[0] === "setTransform").at(-1)!;
    expect(t).toEqual(["setTransform", 0.4, 0, 0, 0.4, 200, 0]);
  });
});

describe("every drawer draws what the editor previews", () => {
  for (const [name, mask] of [["a version 1 placement (defaults)", legacy], ["a turned oval with a swung tip", turned], ["an edge-crossing placement", edge]] as const) {
    it(`${name}: a whole-picture frame at any size and density`, () => {
      expect(drawnPart(overlayDraw(mask, { w: NAT.w, h: NAT.h }, "contain"))).toEqual(editorDraw(mask));
      expect(drawnPart(overlayDraw(mask, { w: 320, h: 480 }, "contain", 2))).toEqual(editorDraw(mask));
      expect(drawnPart(overlayDraw(mask, { w: 640, h: 360 }, "contain", 1.5))).toEqual(editorDraw(mask));
    });
    it(`${name}: a cropping frame keeps the label and bend in view`, () => {
      const frame = { w: 400, h: 300 };
      const shown = maskForRegion(mask, visibleRegion(NAT.w, NAT.h, frame.w / frame.h));
      expect(drawnPart(overlayDraw(mask, frame, "cover", 2))).toEqual(editorDraw(shown));
    });
  }
});

// ---- The component ----

let contexts: Array<ReturnType<typeof recorder>> = [];
let ioCallbacks: Array<{ el: Element; cb: (e: Array<{ isIntersecting: boolean }>) => void }> = [];
const FRAME = { width: 400, height: 300 };

beforeEach(() => {
  contexts = [];
  ioCallbacks = [];
  short = false;
  captureMessage.mockClear();
  resetCutoutReports();
  resetLabelFont();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
    const ctx = recorder();
    contexts.push(ctx);
    return ctx as never;
  });
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(() => ({ ...FRAME, x: 0, y: 0, top: 0, left: 0, right: FRAME.width, bottom: FRAME.height, toJSON: () => undefined }) as DOMRect);
  Object.defineProperty(document, "fonts", { configurable: true, value: { load: () => Promise.resolve([]) } });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  // @ts-expect-error test stub
  delete globalThis.IntersectionObserver;
});

/** Give each picture its natural size and load it. */
async function loadPictures() {
  for (const img of Array.from(document.querySelectorAll<HTMLImageElement>("[data-testid=masked-example] img"))) {
    Object.defineProperty(img, "naturalWidth", { configurable: true, value: NAT.w });
    Object.defineProperty(img, "naturalHeight", { configurable: true, value: NAT.h });
    fireEvent.load(img);
  }
  await act(async () => { await Promise.resolve(); });
}
const states = () => screen.getAllByTestId("masked-example").map((e) => e.getAttribute("data-mask-state"));
const lastDrawn = () => drawnPart(contexts.at(-1)!.calls);

describe("a placed example on the page", () => {
  it("shows the loading shimmer with the picture hidden until the cut-out is painted, then the picture with it", async () => {
    render(<MaskedExampleImage src="/a.png" faceMask={turned} alt="" />);
    expect(states()).toEqual(["preparing"]);
    expect(screen.getByTestId("masked-example-loading")).toBeTruthy();
    expect(screen.getByTestId("masked-example").querySelector("img")!.style.visibility).toBe("hidden");
    await loadPictures();
    expect(states()).toEqual(["drawn"]);
    expect(screen.queryByTestId("masked-example-loading")).toBeNull();
    expect(screen.getByTestId("masked-example").querySelector("img")!.style.visibility).toBe("");
    expect(lastDrawn()).toEqual(editorDraw(turned));
    expect(captureMessage).not.toHaveBeenCalled();
  });

  it("shows an example with no placement as it is: no shimmer, no overlay, no tag, no switch", () => {
    render(<MaskedExampleImage src="/c.png" faceMask={null} alt="" />);
    expect(states()).toEqual(["none"]);
    expect(screen.queryByTestId("masked-example-loading")).toBeNull();
    expect(screen.queryByTestId("masked-example-overlay")).toBeNull();
    expect(screen.queryByTestId("no-oval-tag")).toBeNull();
    expect(screen.queryByTestId("mask-switch")).toBeNull();
  });

  it("waits for late lettering, shows the plain picture past the deadline (reported once), and the cut-out when it arrives", async () => {
    vi.useFakeTimers();
    let arrive!: () => void;
    Object.defineProperty(document, "fonts", { configurable: true, value: { load: () => new Promise<void>((ok) => { arrive = ok; }) } });
    render(<><MaskedExampleImage src="/a.png" faceMask={legacy} alt="" /><MaskedExampleImage src="/b.png" faceMask={legacy} alt="" /></>);
    await loadPictures();
    expect(states()).toEqual(["preparing", "preparing"]);
    await act(async () => { vi.advanceTimersByTime(FONT_DEADLINE_MS + 10); });
    expect(states()).toEqual(["fallback", "fallback"]);
    expect(screen.queryByTestId("masked-example-loading")).toBeNull();
    expect(captureMessage).toHaveBeenCalledTimes(1);
    expect(captureMessage.mock.calls[0][0]).toContain("font-timeout");
    await act(async () => { arrive(); await Promise.resolve(); });
    expect(states()).toEqual(["drawn", "drawn"]);
  });

  it("shows the plain picture, reported once, when the lettering fails to load", async () => {
    Object.defineProperty(document, "fonts", { configurable: true, value: { load: () => Promise.reject(new Error("blocked")) } });
    render(<MaskedExampleImage src="/a.png" faceMask={legacy} alt="" />);
    await loadPictures();
    expect(states()).toEqual(["fallback"]);
    expect(screen.getByTestId("masked-example").querySelector("img")!.style.visibility).toBe("");
    expect(captureMessage.mock.calls.map((c) => String(c[0]))).toEqual(["Face cut-out not drawn: font-failed"]);
  });

  // Codex round 1 on PR #1769: a picture that failed left the shimmer up for good.
  it("shows the plain picture, reported once, when the picture fails with the lettering ready, and draws a valid replacement", async () => {
    const onError = vi.fn();
    const { rerender } = render(<MaskedExampleImage src="/gone.png" faceMask={turned} alt="" onError={onError} />);
    await act(async () => { await Promise.resolve(); });
    const img = () => screen.getByTestId("masked-example").querySelector("img")!;
    fireEvent.error(img());
    await act(async () => { await Promise.resolve(); });
    expect(states()).toEqual(["fallback"]);
    expect(screen.queryByTestId("masked-example-loading")).toBeNull();
    expect(img().style.visibility).toBe("");
    expect(onError).toHaveBeenCalledTimes(1);
    expect(captureMessage.mock.calls.map((c) => String(c[0]))).toEqual(["Face cut-out not drawn: image-failed"]);
    rerender(<MaskedExampleImage src="/a.png" faceMask={turned} alt="" onError={onError} />);
    expect(states()).toEqual(["preparing"]);
    await loadPictures();
    expect(states()).toEqual(["drawn"]);
    expect(lastDrawn()).toEqual(editorDraw(turned));
  });

  it("shows the plain picture, reported, when the picture is already broken when it is first read", async () => {
    const complete = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "complete");
    const currentSrc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "currentSrc");
    Object.defineProperty(HTMLImageElement.prototype, "complete", { configurable: true, get: () => true });
    Object.defineProperty(HTMLImageElement.prototype, "currentSrc", { configurable: true, get() { return (this as HTMLImageElement).src; } });
    try {
      render(<MaskedExampleImage src="/gone.png" faceMask={turned} alt="" />);
      await act(async () => { await Promise.resolve(); });
      expect(states()).toEqual(["fallback"]);
      expect(screen.queryByTestId("masked-example-loading")).toBeNull();
      expect(captureMessage.mock.calls.map((c) => String(c[0]))).toEqual(["Face cut-out not drawn: image-failed"]);
    } finally {
      if (complete) Object.defineProperty(HTMLImageElement.prototype, "complete", complete); else delete (HTMLImageElement.prototype as { complete?: boolean }).complete;
      if (currentSrc) Object.defineProperty(HTMLImageElement.prototype, "currentSrc", currentSrc); else delete (HTMLImageElement.prototype as { currentSrc?: string }).currentSrc;
    }
  });

  it("shows the plain picture, reported, when the phone cannot make a canvas", async () => {
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockImplementation(() => null);
    render(<MaskedExampleImage src="/a.png" faceMask={legacy} alt="" />);
    await loadPictures();
    expect(states()).toEqual(["fallback"]);
    expect(String(captureMessage.mock.calls[0][0])).toContain("no-canvas");
  });

  it("shows the plain picture, reported, when drawing throws", async () => {
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockImplementation(() => ({ setTransform: () => { throw new Error("boom"); } }) as never);
    render(<MaskedExampleImage src="/a.png" faceMask={legacy} alt="" />);
    await loadPictures();
    expect(states()).toEqual(["fallback"]);
    expect(String(captureMessage.mock.calls[0][0])).toContain("draw-error");
    expect((screen.getByTestId("masked-example-overlay") as HTMLCanvasElement).width).toBe(0);
  });

  it("lets go of the drawing of frames far from the screen and draws them again on return", async () => {
    class IO {
      constructor(private cb: (e: Array<{ isIntersecting: boolean }>) => void) {}
      observe(el: Element) { ioCallbacks.push({ el, cb: this.cb }); }
      disconnect() {}
    }
    // @ts-expect-error test stub
    globalThis.IntersectionObserver = IO;
    const N = 8;
    render(<>{Array.from({ length: N }, (_, i) => <MaskedExampleImage key={i} src={`/${i}.png`} faceMask={legacy} alt="" />)}</>);
    await loadPictures();
    const canvases = () => screen.getAllByTestId("masked-example-overlay") as HTMLCanvasElement[];
    const held = () => canvases().filter((c) => c.width > 0).length;
    // Nothing is drawn before a frame nears the screen.
    expect(held()).toBe(0);
    // The first three near the screen; then the list moves on to the next three.
    await act(async () => { ioCallbacks.slice(0, 3).forEach(({ cb }) => cb([{ isIntersecting: true }])); });
    expect(held()).toBe(3);
    await act(async () => {
      ioCallbacks.slice(0, 3).forEach(({ cb }) => cb([{ isIntersecting: false }]));
      ioCallbacks.slice(3, 6).forEach(({ cb }) => cb([{ isIntersecting: true }]));
    });
    expect(held()).toBe(3);
    expect(canvases().slice(0, 3).every((c) => c.width === 0)).toBe(true);
    // Back again: drawn again.
    await act(async () => { ioCallbacks[0].cb([{ isIntersecting: true }]); });
    expect(canvases()[0].width).toBe(FRAME.width);
    expect(held()).toBe(4);
  });
});

describe("the public callers", () => {
  const fact = { id: 5, text: "{NAME} wins.", hashtags: [], rank: 1, commentCount: 0 } as never;
  const examplePicture = (shape: "portrait" | "landscape") => ({ factId: 5, imageUrl: "/ex.png", source: "example", shape, faceMask: turned }) as never;

  async function drawnBy(ui: React.ReactElement): Promise<Call[]> {
    render(ui);
    await loadPictures();
    expect(states()).toEqual(["drawn"]);
    return lastDrawn();
  }
  const frame = { w: FRAME.width, h: FRAME.height };
  const asCover = editorDrawOf(maskForRegion(turned, visibleRegion(NAT.w, NAT.h, frame.w / frame.h)));
  function editorDrawOf(m: ExampleFaceMask) { return editorDraw(m); }

  it("the hero card, portrait: the covering frame's drawing", async () => {
    const { HeroFactCard } = await import("../hero/HeroFactCard");
    expect(await drawnBy(<HeroFactCard fact={fact} showRank={false} picture={examplePicture("portrait")} />)).toEqual(asCover);
  });
  it("the hero card from tablet width up, portrait: the whole picture's drawing", async () => {
    mobile = false;
    const { HeroFactCard } = await import("../hero/HeroFactCard");
    try {
      expect(await drawnBy(<HeroFactCard fact={fact} showRank={false} picture={examplePicture("portrait")} />)).toEqual(editorDraw(turned));
    } finally { mobile = true; }
  });
  it("the hero card, landscape: the whole picture's drawing", async () => {
    const { HeroFactCard } = await import("../hero/HeroFactCard");
    expect(await drawnBy(<HeroFactCard fact={fact} showRank={false} picture={examplePicture("landscape")} />)).toEqual(editorDraw(turned));
  });
  it("the hero card on a phone held sideways: drawn too, portrait covering and landscape whole", async () => {
    short = true;
    const { HeroFactCard } = await import("../hero/HeroFactCard");
    const { unmount } = render(<HeroFactCard fact={fact} showRank={false} picture={examplePicture("portrait")} />);
    await loadPictures();
    expect(states()).toEqual(["drawn"]);
    expect(lastDrawn()).toEqual(asCover);
    unmount();
    expect(await drawnBy(<HeroFactCard fact={fact} showRank={false} picture={examplePicture("landscape")} />)).toEqual(editorDraw(turned));
  });
  it("the fact page's examples: the whole picture's drawing, clipped with the picture's rounding", async () => {
    const { FactExamples } = await import("../FactExamples");
    const ex = { gagId: 1, imageUrl: "/ex.png", description: null, faceMask: turned } as never;
    expect(await drawnBy(<FactExamples factId={5} examples={[ex]} signedIn={false} name="Sam" />)).toEqual(editorDraw(turned));
    expect(screen.getByTestId("masked-example").className).toContain("rounded-[10px]");
    expect(screen.getByTestId("masked-example").className).toContain("overflow-hidden");
    expect(screen.queryByTestId("mask-switch")).toBeNull();
  });
  it("the label's colour the moderator picked (Issue #1780): the fact page draws what the editor draws", async () => {
    const coloured: ExampleFaceMask = { ...turned, labelColor: "#000000" };
    const { FactExamples } = await import("../FactExamples");
    const ex = { gagId: 1, imageUrl: "/ex.png", description: null, faceMask: coloured } as never;
    const drawn = await drawnBy(<FactExamples factId={5} examples={[ex]} signedIn={false} name="Sam" />);
    expect(drawn).toEqual(editorDraw(coloured));
    expect(drawn).toContainEqual(["set", "fillStyle", "#000000"]);
    expect(drawn).toContainEqual(["fillText", "YOUR FACE HERE", expect.any(Number), expect.any(Number)]);
  });
  it("never covers a member's own picture on the hero card", async () => {
    const { HeroFactCard } = await import("../hero/HeroFactCard");
    for (const s of [false, true]) {
      short = s;
      const { container, unmount } = render(<HeroFactCard fact={fact} showRank={false} picture={{ factId: 5, imageUrl: "/own.png", source: "own", shape: "portrait", faceMask: turned } as never} />);
      expect(container.querySelector("[data-testid=masked-example]")).toBeNull();
      expect(container.querySelector("img[src='/own.png']")).toBeTruthy();
      unmount();
    }
  });
});
