/**
 * #870: the builder's preview is drawn by the same routine as the saved file
 * (`drawOverhype`, `@workspace/api-zod`). The server side of that is held
 * pixel-for-pixel in the api-server's `overhypePreviewParity.test.ts`, given the
 * inputs this component passes; this test pins those inputs.
 *
 * @purpose Proves LivePreview draws through the shared drawOverhype with the recipe's caption runs, aspect ratio, pan, style and catalogue font strings, and draws the caption once its face has loaded and the watermark once its own has, independently.
 * @subsystem overhype-studio
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render } from "@testing-library/react";
import { overhypeCaption } from "@workspace/api-zod";
import { resetCaptionFontsForTest } from "@/lib/captionFontLoader";

const drawOverhype = vi.fn();
vi.mock("@workspace/api-zod", async (orig) => ({ ...(await orig<typeof import("@workspace/api-zod")>()), drawOverhype: (...a: unknown[]) => drawOverhype(...a) }));

const { LivePreview } = await import("../parts/LivePreview");

let faces: { family: string; resolve: () => void }[] = [];
beforeEach(() => {
  drawOverhype.mockReset();
  resetCaptionFontsForTest();
  faces = [];
  class FakeFontFace {
    constructor(public family: string) {}
    load() {
      return new Promise<FakeFontFace>((resolve) => faces.push({ family: this.family, resolve: () => resolve(this) }));
    }
  }
  vi.stubGlobal("FontFace", FakeFontFace);
  Object.defineProperty(document, "fonts", { configurable: true, value: { add: vi.fn() } });
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { cb(0); return 1; });
  vi.stubGlobal("cancelAnimationFrame", () => {});
  HTMLCanvasElement.prototype.getContext = vi.fn(() => ({ drawImage: vi.fn() })) as never;
});
afterEach(() => vi.unstubAllGlobals());

const textOptions = { topText: "{NAME} doesn't wear a watch.", bottomText: "{Subj} decides.", topY: 20, fontFamily: "serif" };

describe("#870: LivePreview draws through the shared drawing", () => {
  it("passes the recipe, and draws the caption once its face loads and the watermark once its own does", async () => {
    render(
      <LivePreview factText="{NAME} doesn't wear a watch. {Subj} decides." name="David Franklin" pronouns="he/him"
        backgroundUrl={null} textOptions={textOptions} aspectRatio="portrait" framingOffset={{ x: 12, y: -30 }} />,
    );
    const before = drawOverhype.mock.calls.at(-1)![1];
    expect(before.watermark).toBe(false);
    expect(before.caption).toEqual({ mode: "single", text: [] });

    // The caption face alone: the caption draws, the watermark waits (#872).
    await act(async () => faces.find((f) => f.family === "OH Serif")!.resolve());
    const captionOnly = drawOverhype.mock.calls.at(-1)![1];
    expect(captionOnly.watermark).toBe(false);
    expect(captionOnly.caption.mode).toBe("split");

    await act(async () => faces.find((f) => f.family === "OH Block")!.resolve());
    expect(faces.map((f) => f.family).sort()).toEqual(["OH Block", "OH Serif"]);

    const input = drawOverhype.mock.calls.at(-1)![1];
    expect(input.aspectRatio).toBe("portrait");
    expect(input.framingOffset).toEqual({ x: 12, y: -30 });
    expect(input.style).toBe(textOptions);
    expect(input.watermark).toBe(true);
    expect(input.caption).toEqual(overhypeCaption("{NAME} doesn't wear a watch. {Subj} decides.", textOptions, "David Franklin", "he/him"));
    expect(input.caption.top[0]).toEqual({ text: "David Franklin", isName: true });
    expect(input.captionFont(50)).toBe('normal 700 50px "OH Serif", sans-serif');
    // The watermark is drawn in the default caption face, whatever face the caption uses.
    expect(input.watermarkFont(21)).toBe('400 21px "OH Block", sans-serif');
  });

  it("an AI Image is drawn here like a photo, with Made with AI on the canvas; the caption waits for the marks' face, so it never jumps or shows a fallback (Issue #1399)", async () => {
    const { container } = render(
      <LivePreview factText="{NAME} doesn't wear a watch. {Subj} decides." name="David Franklin" pronouns="he/him"
        backgroundUrl="/api/overhypes/ai-picture/77/original?factId=5" textOptions={textOptions} aspectRatio="portrait" madeWithAi />,
    );
    expect(container.querySelector("canvas")!.getAttribute("data-made-with-ai")).toBe("true");
    // The caption face alone: an AI Image's caption still waits for the marks' face.
    await act(async () => faces.find((f) => f.family === "OH Serif")!.resolve());
    const waiting = drawOverhype.mock.calls.at(-1)![1];
    expect(waiting.caption).toEqual({ mode: "single", text: [] });
    expect(waiting.madeWithAi).toBe(false);

    await act(async () => faces.find((f) => f.family === "OH Block")!.resolve());
    const input = drawOverhype.mock.calls.at(-1)![1];
    expect(input.madeWithAi).toBe(true);
    expect(input.watermark).toBe(true);
    expect(input.caption.mode).toBe("split");
  });

  it("a photo never draws Made with AI", async () => {
    render(
      <LivePreview factText="{NAME} decides." name="Ann" pronouns="she/her"
        backgroundUrl={null} textOptions={textOptions} aspectRatio="portrait" />,
    );
    await act(async () => faces.forEach((f) => f.resolve()));
    expect(drawOverhype.mock.calls.at(-1)![1].madeWithAi).toBe(false);
  });
});
