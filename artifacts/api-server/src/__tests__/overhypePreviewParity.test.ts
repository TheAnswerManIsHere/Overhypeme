/**
 * #870: a saved Overhype did not look like the builder's preview — a different
 * crop, different caption line breaks, the name in white instead of orange,
 * and an orange bar, a darkening wash and ghost "OM" letters the preview
 * never drew — because the server had its own renderer, written separately.
 * Both now call one drawing (`drawOverhype`, `@workspace/api-zod`). These tests
 * hold the saved file equal to that drawing given the inputs the preview
 * passes it (`LivePreview.tsx`), and pin the three decorations out.
 *
 * @purpose Proves the server's Overhype render is pixel-for-pixel the shared preview drawing for the same recipe (crop, framing, caption, name colour, watermark), and that no orange bar, wash or ghost letters are drawn.
 * @subsystem overhype-studio
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import sharp from "sharp";
import {
  OVERHYPE_CANVAS_DIMS,
  BRAND_ORANGE,
  DEFAULT_CAPTION_FONT_ID,
  OVERHYPE_NAME_COLOR,
  WATERMARK_FONT_ID,
  watermarkPlacement,
  captionFontById,
  captionFontStack,
  drawOverhype,
  overhypeCaption,
  renderTemplateSegments,
  renderTemplateWithIdentityForms,
  resolveIdentityForms,
  type OverhypeCanvasContext,
} from "@workspace/api-zod";

import { generateOverhypeBuffer } from "../lib/overhypeGenerator.js";
import { storedOverhypeCaption } from "../lib/overhypeComposite.js";
import { SaveOverhypeBody } from "../lib/validators/overhypeBuilder.js";

/** A photo of four solid quadrants, so a crop or pan difference moves colour boundaries. */
function quadrantsJpeg(w: number, h: number): Buffer {
  const c = createCanvas(w, h);
  const ctx = c.getContext("2d");
  const fills = ["#204060", "#406020", "#602040", "#606060"];
  ctx.fillStyle = fills[0]!; ctx.fillRect(0, 0, w / 2, h / 2);
  ctx.fillStyle = fills[1]!; ctx.fillRect(w / 2, 0, w / 2, h / 2);
  ctx.fillStyle = fills[2]!; ctx.fillRect(0, h / 2, w / 2, h / 2);
  ctx.fillStyle = fills[3]!; ctx.fillRect(w / 2, h / 2, w / 2, h / 2);
  return c.toBuffer("image/png");
}

/** What the preview draws for this recipe: LivePreview's inputs to `drawOverhype`, on a canvas at logical size. */
async function previewJpeg(args: {
  photo: Buffer;
  template: string;
  textOptions: { topText?: string; bottomText?: string; topY?: number; bottomY?: number; fontFamily: "block" };
  name: string;
  pronouns: string;
  framing: { x: number; y: number };
}): Promise<Buffer> {
  const dims = OVERHYPE_CANVAS_DIMS.landscape;
  const canvas = createCanvas(dims.w, dims.h);
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  const img = await loadImage(args.photo);
  const caption = captionFontById(args.textOptions.fontFamily);
  const watermark = captionFontById(WATERMARK_FONT_ID);
  drawOverhype(ctx as unknown as OverhypeCanvasContext, {
    image: img,
    drawImage: (image, x, y, w, h) => ctx.drawImage(image, x, y, w, h),
    aspectRatio: "landscape",
    framingOffset: args.framing,
    caption: overhypeCaption(args.template, args.textOptions, args.name, args.pronouns),
    style: args.textOptions,
    captionFont: (size) => `normal ${caption.weight} ${size}px ${captionFontStack(caption)}`,
    captionUnitsPerEm: caption.unitsPerEm,
    watermarkFont: (size) => `${watermark.weight} ${size}px ${captionFontStack(watermark)}`,
  });
  return canvas.toBuffer("image/jpeg", 90);
}

async function raw(buf: Buffer) {
  return sharp(buf).raw().toBuffer({ resolveWithObject: true });
}

describe("#870: the saved Overhype is the preview", () => {
  // A photo exactly the logical width and taller, so the server draws at
  // logical size and the pan has room to move.
  const photo = quadrantsJpeg(1280, 960);
  const template = "{NAME} doesn't wear a watch. {Subj} decides what time it is.";
  const textOptions = {
    topText: "{NAME} doesn't wear a watch.",
    bottomText: "{Subj} decides what time it is.",
    topY: 17,
    bottomY: 88,
    fontFamily: "block" as const,
  };
  const framing = { x: 0, y: -80 };

  it("the server's file is pixel-identical to the preview's drawing of the same recipe", async () => {
    const saved = await generateOverhypeBuffer(
      { type: "image", imageData: photo },
      "unused: the caption below wins",
      textOptions,
      "landscape",
      { offsetX: framing.x, offsetY: framing.y },
      storedOverhypeCaption({ text: template, canonicalText: null }, { displayName: "David Franklin", pronouns: "he/him" }, textOptions),
    );
    const preview = await previewJpeg({ photo, template, textOptions, name: "David Franklin", pronouns: "he/him", framing });

    const a = await raw(saved);
    const b = await raw(preview);
    assert.equal(a.info.width, b.info.width);
    assert.equal(a.info.height, b.info.height);
    assert.ok(a.data.equals(b.data), "saved and preview pixels differ");
  });

  it("draws the name in the name colour", async () => {
    const saved = await generateOverhypeBuffer(
      { type: "image", imageData: photo },
      "",
      { ...textOptions, textEffect: "none" },
      "landscape",
      null,
      storedOverhypeCaption({ text: template, canonicalText: null }, { displayName: "David Franklin", pronouns: "he/him" }, textOptions),
    );
    const { data, info } = await raw(saved);
    let orange = 0;
    for (let i = 0; i < data.length; i += info.channels) {
      const [r, g, b] = [data[i]!, data[i + 1]!, data[i + 2]!];
      if (r > 220 && g > 80 && g < 140 && b < 90) orange++;
    }
    assert.ok(orange > 500, `the name is drawn orange (${orange} orange pixels)`);
  });

  it("draws no orange bar, darkening wash or ghost letters over the photo", async () => {
    const grey = (() => {
      const c = createCanvas(1280, 720);
      const ctx = c.getContext("2d");
      ctx.fillStyle = "#808080";
      ctx.fillRect(0, 0, 1280, 720);
      return c.toBuffer("image/png");
    })();
    // No caption at all: whatever is drawn over the photo is decoration.
    const saved = await generateOverhypeBuffer(
      { type: "image", imageData: grey },
      "",
      { topText: "", bottomText: "" },
      "landscape",
    );
    const { data, info } = await raw(saved);
    const px = (x: number, y: number) => {
      const i = (y * info.width + x) * info.channels;
      return [data[i]!, data[i + 1]!, data[i + 2]!];
    };
    for (const [x, y] of [[4, 360], [6, 100], [640, 360], [1100, 500], [1200, 400]] as const) {
      const [r, g, b] = px(x, y);
      for (const c of [r, g, b]) assert.ok(Math.abs(c - 128) <= 3, `pixel (${x},${y}) is the photo's grey, got ${r},${g},${b}`);
    }
  });
});

describe("#870: caption runs are the renderer's words", () => {
  const templates = [
    "{NAME} doesn't wear a watch. {Subj} decides what time it is.",
    "a {NAME} {keeps|keep} {POSS} promises to {OBJ}.",
    "An {NAME} beat {REFL}; {NAME_POSSESSIVE} fame is {POSS_PRO}.",
    "Nobody is named here, {but|and} set {a, b} stays.",
    "",
  ];
  for (const pronouns of ["he/him", "she/her", "they/them", "xe|xem|xyr|xyrs|xemself|s"]) {
    for (const name of ["David Franklin", "Raena"]) {
      it(`joins to renderTemplateWithIdentityForms (${name}, ${pronouns})`, () => {
        const forms = resolveIdentityForms(name, pronouns);
        for (const t of templates) {
          const runs = renderTemplateSegments(t, forms);
          assert.equal(runs.map((r) => r.text).join(""), renderTemplateWithIdentityForms(t, forms), t);
          for (const r of runs) if (r.isName) assert.ok(r.text === name || r.text === `${name}'s`, r.text);
        }
      });
    }
  }
});

/** A canvas that records what is drawn, with a fixed-width "font" so layout is predictable. */
function recordingContext() {
  const drawn: { text: string; fill: unknown; baseline: string; y: number }[] = [];
  const ctx = {
    fillStyle: "" as unknown, strokeStyle: "" as unknown, lineWidth: 0, font: "", textAlign: "", textBaseline: "",
    shadowColor: "", shadowBlur: 0, shadowOffsetX: 0, shadowOffsetY: 0,
    fillRect() {}, strokeText() {}, save() {}, restore() {},
    fillText(text: string, _x: number, y: number) { drawn.push({ text, fill: ctx.fillStyle, baseline: ctx.textBaseline, y }); },
    measureText(text: string) { return { width: text.length * 10 }; },
  };
  return { ctx, drawn };
}

describe("#872: punctuation stays attached to the name", () => {
  const cases: [string, string][] = [
    ["Nobody beats {NAME}.", "NOBODY BEATS DAVID."],
    ["{NAME}, legend.", "DAVID, LEGEND."],
    ["{NAME_POSSESSIVE} dog bit {OBJ}.", "DAVID'S DOG BIT HIM."],
    ["{NAME}-sized.", "DAVID-SIZED."],
    ["(\"{NAME}\") wins.", "(\"DAVID\") WINS."],
  ];
  for (const [template, expected] of cases) {
    it(`draws "${expected}" with the name in its colour and nothing else`, () => {
      const { ctx, drawn } = recordingContext();
      drawOverhype(ctx as unknown as OverhypeCanvasContext, {
        image: null, drawImage: () => {}, aspectRatio: "landscape",
        caption: overhypeCaption(template, undefined, "David", "he/him"), style: {},
        captionFont: () => "x", watermarkFont: () => "x", watermark: false,
      });
      assert.equal(drawn.map((d) => d.text).join(""), expected);
      for (const d of drawn) {
        assert.equal(d.baseline, "alphabetic");
        const isNamePiece = ["DAVID", "DAVID'S"].includes(d.text.trim());
        assert.equal(d.fill === OVERHYPE_NAME_COLOR, isNamePiece, `${d.text} coloured ${String(d.fill)}`);
      }
    });
  }

  it("wraps the name and its full stop together", () => {
    const { ctx, drawn } = recordingContext();
    // At 10 px a character a line holds 117 characters (1177.6 px): the line
    // fits "<111 a's> David" but not "<111 a's> David.", so the word must move whole.
    const template = `${"a".repeat(111)} {NAME}.`;
    drawOverhype(ctx as unknown as OverhypeCanvasContext, {
      image: null, drawImage: () => {}, aspectRatio: "landscape",
      caption: overhypeCaption(template, undefined, "David", "he/him"), style: { allCaps: false },
      captionFont: () => "x", watermarkFont: () => "x", watermark: false,
    });
    const name = drawn.find((d) => d.text === "David")!;
    const stop = drawn.find((d) => d.text === ".")!;
    const first = drawn[0]!;
    assert.equal(stop.y, name.y, "the full stop is on the name's line");
    assert.notEqual(name.y, first.y, "the name's word wrapped to the next line");
  });
});

describe("the Overhype's name colour and watermark (David, 2026-11-06)", () => {
  it("draws the name in the brand orange, the colour the fact pages use", () => {
    assert.equal(OVERHYPE_NAME_COLOR, BRAND_ORANGE);
  });

  it("draws the watermark in the default caption face", () => {
    assert.equal(WATERMARK_FONT_ID, DEFAULT_CAPTION_FONT_ID);
  });

  const canvas = { w: 1280, h: 720 };
  const base = { canvas, textWidth: 120, fontSize: 21, margin: 22 };

  it("sits in the bottom-right corner when nothing covers it", () => {
    const spot = watermarkPlacement({ ...base, avoid: [] });
    assert.equal(spot.x, 1280 - 22 - 120);
    assert.equal(spot.baseline, 720 - 22);
  });

  it("moves to the bottom-left when the caption covers the bottom right", () => {
    const caption = { x0: 900, x1: 1280, y0: 640, y1: 720 };
    const spot = watermarkPlacement({ ...base, avoid: [caption] });
    assert.equal(spot.x, 22);
    assert.equal(spot.baseline, 720 - 22);
  });

  it("moves up the right edge, clear of the caption, when a caption spans the whole bottom", () => {
    const caption = { x0: 0, x1: 1280, y0: 600, y1: 720 };
    const spot = watermarkPlacement({ ...base, avoid: [caption] });
    assert.equal(spot.x, 1280 - 22 - 120);
    assert.ok(spot.box.y1 <= 600, `watermark box ${JSON.stringify(spot.box)} clears the caption`);
  });

  it("never overlaps any caption line in a drawn Overhype, top and bottom captions included", () => {
    const placed: { text: string; x: number; y: number; font: string }[] = [];
    const ctx = {
      fillStyle: "" as unknown, strokeStyle: "" as unknown, lineWidth: 0, lineJoin: "", font: "", textAlign: "", textBaseline: "",
      shadowColor: "", shadowBlur: 0, shadowOffsetX: 0, shadowOffsetY: 0,
      fillRect() {}, strokeText() {}, save() {}, restore() {},
      fillText(text: string, x: number, y: number) { placed.push({ text, x, y, font: ctx.font }); },
      measureText(text: string) { return { width: text.length * (ctx.font === "wm" ? 10 : 30) }; },
    };
    const words = "word ".repeat(40);
    drawOverhype(ctx as unknown as OverhypeCanvasContext, {
      image: null, drawImage: () => {}, aspectRatio: "landscape",
      caption: overhypeCaption(words, { topText: words, bottomText: words }, "David", "he/him"),
      style: { topY: 10, bottomY: 92 }, captionFont: () => "cap", watermarkFont: () => "wm",
    });
    const mark = placed.find((p) => p.text === "overhype.me")!;
    assert.ok(mark, "the watermark is drawn");
    const markBox = { x0: mark.x, x1: mark.x + 110, y0: mark.y - 21 * 0.85, y1: mark.y + 21 * 0.25 };
    for (const p of placed.filter((q) => q.font === "cap")) {
      const box = { x0: p.x, x1: p.x + p.text.length * 30, y0: p.y - 50 * 0.85, y1: p.y + 50 * 0.25 };
      const hit = box.x0 < markBox.x1 && markBox.x0 < box.x1 && box.y0 < markBox.y1 && markBox.y0 < box.y1;
      assert.ok(!hit, `watermark at (${mark.x}, ${mark.y}) overlaps "${p.text}" at (${p.x}, ${p.y})`);
    }
  });
});

// Issue #1391: a caption colour picked in the builder reached the preview but
// not the saved Overhype, because the save schema stripped `textColor`. This runs
// the builder's options through the save schema and the server renderer, the
// path a saved Overhype takes, and reads the colour off the file.
describe("#1391: the saved Overhype keeps the caption colour the builder chose", () => {
  it("draws the caption in the chosen colour after the save schema", async () => {
    const photo = quadrantsJpeg(1280, 960);
    const template = "{NAME} doesn't wear a watch. {Subj} decides what time it is.";
    const parsed = SaveOverhypeBody.parse({
      factId: 1,
      imageSource: { type: "identity" },
      textOptions: {
        topText: "{NAME} doesn't wear a watch.",
        bottomText: "{Subj} decides what time it is.",
        fontFamily: "block",
        textColor: "#00ffff",
        textEffect: "none",
      },
    });
    const textOptions = parsed.textOptions!;
    const saved = await generateOverhypeBuffer(
      { type: "image", imageData: photo },
      "",
      textOptions,
      "landscape",
      null,
      storedOverhypeCaption({ text: template, canonicalText: null }, { displayName: "David Franklin", pronouns: "he/him" }, textOptions),
    );
    const { data, info } = await raw(saved);
    let cyan = 0;
    for (let i = 0; i < data.length; i += info.channels) {
      const [r, g, b] = [data[i]!, data[i + 1]!, data[i + 2]!];
      if (r < 60 && g > 200 && b > 200) cyan++;
    }
    assert.ok(cyan > 500, `the caption is drawn in the chosen colour (${cyan} cyan pixels)`);
  });
});
