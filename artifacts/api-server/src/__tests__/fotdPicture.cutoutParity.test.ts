/**
 * @purpose Proves the Fact of the Day picture's cut-out is the site's (Issue #1817; plan docs/plans/PLAN_FOTD_PICTURE.md, Testing Plan): for each fixture placement, the server's drawing with the bundled Oswald, on @napi-rs/canvas, matches the browser's drawing of the same placement at the same scale (goldens captured in Chromium by scripts/capture-cutout-goldens.mjs) across the whole overlay — hole, rim, lettering and arrow — within a small per-pixel tolerance; and that the label really is set in Oswald, not a fallback face.
 * @subsystem public-site
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { LABEL_FONT_FAMILY, LABEL_TEXT, type CutoutMask } from "@workspace/api-zod/faceCutout";
import { drawCutoutCanvas, ensureLabelFont } from "../lib/factOfTheDayPicture.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const fixtures = JSON.parse(fs.readFileSync(path.join(here, "fixtures/cutoutParity.json"), "utf8")) as Array<{
  name: string; natural: { w: number; h: number }; maxWidth: number; ground: string; mask: CutoutMask;
}>;

/** A channel differing by more than this counts as a different pixel (anti-aliasing and rasteriser rounding stay under it). */
const CHANNEL_TOLERANCE = 48;
/** At most this share of the picture's pixels may differ: anti-aliased edges between two rasterisers. A label drawn on the canvas's own "middle" line, a few pixels lower than the browser's, differs on about 0.8% (measured 2026-12-10) and fails. */
const MAX_DIFFERING_SHARE = 0.002;

describe("the Fact of the Day cut-out is drawn as the site draws it", () => {
  it("registers the label's face, the site's Oswald 700", () => {
    assert.equal(ensureLabelFont(), true);
    const ctx = createCanvas(10, 10).getContext("2d");
    ctx.font = `700 40px ${LABEL_FONT_FAMILY}`;
    const oswald = ctx.measureText(LABEL_TEXT).width;
    ctx.font = "700 40px NoSuchFace";
    assert.notEqual(Math.round(oswald), Math.round(ctx.measureText(LABEL_TEXT).width), "the label is not in a fallback face");
  });

  for (const f of fixtures) {
    it(`matches the browser's drawing: ${f.name}`, async () => {
      const golden = await loadImage(fs.readFileSync(path.join(here, `fixtures/cutout-golden-${f.name}.png`)));
      const canvas = drawCutoutCanvas({ width: f.natural.w, height: f.natural.h }, f.mask, (ctx, w, h) => { ctx.fillStyle = f.ground; ctx.fillRect(0, 0, w, h); });
      assert.equal(canvas.width, golden.width);
      assert.equal(canvas.height, golden.height);
      const ours = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data;
      const gc = createCanvas(golden.width, golden.height);
      gc.getContext("2d").drawImage(golden, 0, 0);
      const theirs = gc.getContext("2d").getImageData(0, 0, golden.width, golden.height).data;
      let differing = 0, overlay = 0;
      const ground = [1, 3, 5].map((i) => parseInt(f.ground.slice(i, i + 2), 16));
      for (let i = 0; i < ours.length; i += 4) {
        const touched = Math.abs(theirs[i]! - ground[0]!) + Math.abs(theirs[i + 1]! - ground[1]!) + Math.abs(theirs[i + 2]! - ground[2]!) > 6;
        if (touched) overlay++;
        if (Math.max(Math.abs(ours[i]! - theirs[i]!), Math.abs(ours[i + 1]! - theirs[i + 1]!), Math.abs(ours[i + 2]! - theirs[i + 2]!)) > CHANNEL_TOLERANCE) differing++;
      }
      const total = ours.length / 4;
      assert.ok(overlay > total * 0.02, `the golden has a cut-out drawn on it (${overlay} pixels)`);
      assert.ok(differing <= total * MAX_DIFFERING_SHARE, `${differing} of ${total} pixels differ (${(100 * differing / total).toFixed(2)}%), over ${MAX_DIFFERING_SHARE * 100}%`);
    });
  }
});
