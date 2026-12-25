/**
 * @purpose Proves the drawn marks (plan docs/plans/PLAN_OVERHYPE_WHO_2.md, Q39–Q41): "Made with AI" is drawn lower left on every AI-drawn picture whatever the watermark choice, never overlaps "overhype.me", and keeps every caption clear of it however the caption is positioned; a photo Overhype draws no AI mark and is laid out exactly as before; and the server's rendered Overhype and marked AI Image carry the mark in their pixels.
 * @subsystem overhype-studio
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import {
  OVERHYPE_CANVAS_DIMS,
  MADE_WITH_AI_TEXT,
  OVERHYPE_WATERMARK_TEXT,
  drawOverhype,
  drawPictureMarks,
  overhypeCaption,
  type OverhypeCanvasAspectRatio,
  type OverhypeCanvasContext,
} from "@workspace/api-zod";
import { generateOverhypeBuffer, markPictureBuffer } from "../lib/overhypeGenerator.js";

type Placed = { text: string; x: number; y: number; size: number; font: string };

/** A canvas recording every text run with its font size; widths are half an em per character. */
function recordingContext() {
  const placed: Placed[] = [];
  const sizeOf = (font: string) => Number(/(\d+(?:\.\d+)?)/.exec(font)?.[1] ?? NaN);
  const noop = () => {};
  const ctx = {
    fillStyle: "" as unknown, strokeStyle: "" as unknown, lineWidth: 0, lineJoin: "", font: "", textAlign: "", textBaseline: "",
    shadowColor: "", shadowBlur: 0, shadowOffsetX: 0, shadowOffsetY: 0,
    fillRect: noop, strokeText: noop, save: noop, restore: noop,
    beginPath: noop, moveTo: noop, quadraticCurveTo: noop, closePath: noop, fill: noop, stroke: noop,
    fillText(text: string, x: number, y: number) { placed.push({ text, x, y, size: sizeOf(ctx.font), font: ctx.font }); },
    measureText(text: string) { return { width: text.length * sizeOf(ctx.font) * 0.5 }; },
  };
  return { ctx: ctx as unknown as OverhypeCanvasContext, placed };
}

const RATIOS: OverhypeCanvasAspectRatio[] = ["portrait", "square", "landscape"];
const draw = (aspectRatio: OverhypeCanvasAspectRatio, opts: { madeWithAi?: boolean; watermark?: boolean; bottomY?: number; words?: number } = {}) => {
  const { ctx, placed } = recordingContext();
  const text = "word ".repeat(opts.words ?? 12).trim();
  drawOverhype(ctx, {
    image: null, drawImage: () => {}, aspectRatio,
    caption: overhypeCaption(text, { topText: "", bottomText: text }, "David", "he/him"),
    style: { bottomY: opts.bottomY ?? 88 },
    captionFont: (s) => `cap:${s}`, watermarkFont: (s) => `wm:${s}`,
    ...(opts.madeWithAi !== undefined ? { madeWithAi: opts.madeWithAi } : {}),
    ...(opts.watermark !== undefined ? { watermark: opts.watermark } : {}),
  });
  return placed;
};
const box = (p: Placed) => ({ x0: p.x, x1: p.x + p.text.length * p.size * 0.5, y0: p.y - p.size * 0.85, y1: p.y + p.size * 0.25 });

describe("Made with AI, on the shared drawing", () => {
  it("is drawn lower left on an AI-drawn picture, with or without overhype.me, and never overlaps it", () => {
    for (const ratio of RATIOS) {
      const { w, h } = OVERHYPE_CANVAS_DIMS[ratio];
      for (const watermark of [true, false]) {
        const placed = draw(ratio, { madeWithAi: true, watermark });
        const ai = placed.find((p) => p.text === MADE_WITH_AI_TEXT);
        assert.ok(ai, `${ratio}: Made with AI drawn (watermark ${watermark})`);
        assert.ok(ai!.x < w / 4 && ai!.y > h * 0.9, `${ratio}: in the lower left`);
        const wm = placed.find((p) => p.text === OVERHYPE_WATERMARK_TEXT);
        assert.equal(Boolean(wm), watermark, `${ratio}: overhype.me follows the choice`);
        if (wm) {
          const a = box(ai!); const b = box(wm);
          assert.ok(!(a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1), `${ratio}: the marks do not overlap`);
        }
        const wmSize = Math.round(13 * Math.min(w, h) / 450);
        assert.ok(ai!.size < wmSize && ai!.size >= 10, `${ratio}: smaller than the watermark, still readable`);
      }
    }
  });

  it("keeps a bottom caption clear of it, wherever the caption is put", () => {
    for (const ratio of RATIOS) {
      for (const bottomY of [80, 88, 95, 100]) {
        const placed = draw(ratio, { madeWithAi: true, bottomY, words: 30 });
        const ai = placed.find((p) => p.text === MADE_WITH_AI_TEXT)!;
        const lowestCaption = Math.max(...placed.filter((p) => p.font.startsWith("cap:")).map((p) => box(p).y1));
        assert.ok(lowestCaption <= box(ai).y0, `${ratio} at ${bottomY}%: the caption ends above the mark`);
      }
    }
  });

  it("is never drawn on a photo Overhype, whose layout is exactly as before", () => {
    for (const ratio of RATIOS) {
      const plain = draw(ratio, { bottomY: 100, words: 30 });
      assert.equal(plain.some((p) => p.text === MADE_WITH_AI_TEXT), false);
      assert.deepEqual(draw(ratio, { bottomY: 100, words: 30, madeWithAi: false }), plain, "madeWithAi false draws the same as before it existed");
    }
  });

  it("drawPictureMarks puts both marks on a bare picture, Made with AI always", () => {
    for (const watermark of [true, false]) {
      const { ctx, placed } = recordingContext();
      drawPictureMarks(ctx, { w: 1024, h: 1536 }, { watermark, watermarkFont: (s) => `wm:${s}` });
      assert.ok(placed.some((p) => p.text === MADE_WITH_AI_TEXT));
      assert.equal(placed.some((p) => p.text === OVERHYPE_WATERMARK_TEXT), watermark);
    }
  });
});

describe("Made with AI, in the server's pixels", () => {
  /** Mean brightness of a region: the mark's light fill raises it over a black picture. */
  async function brightness(buf: Buffer, region: { left: number; top: number; width: number; height: number }) {
    const { data } = await sharp(buf).extract(region).greyscale().raw().toBuffer({ resolveWithObject: true });
    return data.reduce((a, b) => a + b, 0) / data.length;
  }
  const black = (w: number, h: number) => sharp({ create: { width: w, height: h, channels: 3, background: "#000" } }).png().toBuffer();

  it("the marked AI Image carries it lower left, and overhype.me only when chosen", async () => {
    const original = await black(1024, 1536);
    const corner = { left: 0, top: 1536 - 90, width: 300, height: 90 };
    const right = { left: 1024 - 300, top: 1536 - 90, width: 300, height: 90 };
    const both = await markPictureBuffer(original, { watermark: true });
    const aiOnly = await markPictureBuffer(original, { watermark: false });
    assert.ok(await brightness(both, corner) > 5, "Made with AI drawn lower left");
    assert.ok(await brightness(aiOnly, corner) > 5, "and kept without the watermark");
    assert.ok(await brightness(both, right) > 5, "overhype.me drawn lower right");
    assert.ok(await brightness(aiOnly, right) < 2, "and left off when removed");
  });

  it("an Overhype on an AI picture carries it; an Overhype on a photo does not", async () => {
    const bg = { type: "image" as const, imageData: await black(1280, 720) };
    const corner = (buf: Buffer) => sharp(buf).metadata().then((m) => ({ left: 0, top: m.height! - Math.round(m.height! / 12), width: Math.round(m.width! / 5), height: Math.round(m.height! / 12) }));
    const ai = await generateOverhypeBuffer(bg, "", {}, "landscape", null, undefined, undefined, { madeWithAi: true });
    const photo = await generateOverhypeBuffer(bg, "", {}, "landscape", null, undefined, undefined, {});
    assert.ok(await brightness(ai, await corner(ai)) > 5);
    assert.ok(await brightness(photo, await corner(photo)) < 2);
  });
});
