/**
 * Where a caption opens on an AI Image whose heads and bubbles are known
 * (docs/plans/PLAN_ONE_BUILDER.md, increment 7), against a plain search that
 * tries every size and every pair of whole-number positions.
 *
 * @purpose Proves automatic caption placement picks the best placement there is (least of the star's head covered, then of the bubbles, then of the other heads, then the larger size, then nearest today's positions) and never breaks the drawing's own rules, over random boxes and captions.
 * @subsystem overhype-studio
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  OVERHYPE_CANVAS_DIMS, captionLayout, clearCaptionPlacement, overhypeCaption, smallestAutomaticSize,
  type OverhypeCanvasAspectRatio, type PictureBox,
} from "@workspace/api-zod";

const measure = (text: string, size: number) => text.length * size * 0.42;
/** The drawing's own ink figures: a line reaches this far above and below its baseline, in ems, and this far past it in pixels. */
const [ASCENT, DESCENT, PAD] = [0.85, 0.25, 3];

/** Repeatable random numbers. */
function numbers(seed: number) {
  let s = seed;
  return () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };
}

interface Case { aspectRatio: OverhypeCanvasAspectRatio; caption: ReturnType<typeof overhypeCaption>; boxes: PictureBox[] }
function randomCase(random: () => number, words: number): Case {
  const text = Array.from({ length: words }, () => "word".repeat(1 + Math.floor(random() * 2))).join(" ");
  const split = Math.floor(random() * (words + 1));
  const all = text.split(" ");
  const box = (kind: PictureBox["kind"]): PictureBox => {
    const [w, h] = [0.1 + random() * 0.6, 0.1 + random() * 0.4];
    return { kind, w, h, x: random() * (1 - w), y: random() * (1 - h) };
  };
  return {
    aspectRatio: (["portrait", "square", "landscape"] as const)[Math.floor(random() * 3)]!,
    caption: overhypeCaption(text, { topText: all.slice(0, split).join(" "), bottomText: all.slice(split).join(" ") }, "David", "he/him"),
    boxes: [box("star"), box("bubble"), ...(random() > 0.5 ? [box("head")] : [])],
  };
}

const reserveBottom = 60;
const inputOf = (c: Case) => {
  const { w, h } = OVERHYPE_CANVAS_DIMS[c.aspectRatio];
  return { aspectRatio: c.aspectRatio, caption: c.caption, reserveBottom, picture: { width: w, height: h } };
};

/** The share of each kind of box under a drawn layout's ink, from its lines' rectangles alone. */
function covered(c: Case, style: { fontSize?: number; topY?: number; bottomY?: number }) {
  const { w, h } = OVERHYPE_CANVAS_DIMS[c.aspectRatio];
  const layout = captionLayout(measure, { ...inputOf(c), style });
  const shares = { star: 0, bubble: 0, head: 0 };
  for (const b of c.boxes) {
    const [x0, x1] = [Math.max(0, (b.x - 0.02) * w), Math.min(w, (b.x + b.w + 0.02) * w)];
    const [y0, y1] = [Math.max(0, (b.y - 0.02) * h), Math.min(h, (b.y + b.h + 0.02) * h)];
    for (const block of layout.blocks) for (const [i, line] of block.lines.entries()) {
      const half = measure(line.map((s) => s.text).join(" "), layout.fontSize) / 2 + PAD;
      const base = block.firstBaseline + i * layout.lineHeight;
      const across = Math.min(x1, w / 2 + half) - Math.max(x0, w / 2 - half);
      const down = Math.min(y1, base + layout.fontSize * DESCENT + PAD) - Math.max(y0, base - layout.fontSize * ASCENT - PAD);
      if (across > 0 && down > 0) shares[b.kind] += (across * down) / ((x1 - x0) * (y1 - y0));
    }
  }
  return { layout, order: [shares.star, shares.bubble, shares.head] };
}
/** Below zero when `a` is the better of two scores, compared part by part. */
const compare = (a: number[], b: number[]) => { for (const [i, v] of a.entries()) if (Math.abs(v - b[i]!) > 1e-6) return v - b[i]!; return 0; };

describe("where a caption opens on an AI Image whose heads and bubbles are known", () => {
  it("is the best placement there is, by a plain search of every size and position", () => {
    const random = numbers(7);
    for (let n = 0; n < 12; n += 1) {
      const c = randomCase(random, 3 + Math.floor(random() * 5));
      const today = covered(c, {});
      const homes = today.layout.blocks.map((b) => b.yPct);
      const scoreOf = (at: ReturnType<typeof covered>) =>
        [...at.order, -at.layout.fontSize, at.layout.blocks.reduce((sum, b, i) => sum + Math.abs(b.yPct - homes[i]!), 0)];
      let best = scoreOf(today);
      for (let fontSize = today.layout.fontSize; fontSize >= smallestAutomaticSize(today.layout.fontSize); fontSize -= 1) {
        // A larger size that clears everything cannot be beaten by a smaller one.
        if (best.slice(0, 3).every((v) => v < 1e-6)) break;
        const two = today.layout.blocks.length === 2;
        for (let topY = 0; topY <= 100; topY += 1) for (let bottomY = two ? topY : 100; bottomY <= 100; bottomY += 1) {
          const style = two ? { fontSize, topY, bottomY } : { fontSize, topY, bottomY: topY };
          const at = covered(c, style);
          // Only what is drawn exactly where it was asked for is a placement of its own.
          const asked = two ? [topY, bottomY] : [topY];
          if (at.layout.fontSize !== fontSize || at.layout.blocks.some((b, i) => Math.abs(b.yPct - asked[i]!) > 1e-6)) continue;
          if (compare(scoreOf(at), best) < 0) best = scoreOf(at);
        }
      }
      const placed = clearCaptionPlacement(measure, { ...inputOf(c), style: {}, boxes: c.boxes })!;
      const got = scoreOf(covered(c, placed));
      assert.ok(Math.abs(compare(got, best)) < 1e-6, `case ${n} (${c.aspectRatio}): ${JSON.stringify(got)} is not the best, ${JSON.stringify(best)}`);
    }
  });

  it("is drawn exactly as placed, within 60% of its usual size, and never covers more than today's place", () => {
    const random = numbers(11);
    for (let n = 0; n < 150; n += 1) {
      const c = randomCase(random, 1 + Math.floor(random() * 40));
      const today = covered(c, {});
      const placed = clearCaptionPlacement(measure, { ...inputOf(c), style: {}, boxes: c.boxes })!;
      const at = covered(c, placed);
      assert.equal(at.layout.fontSize, placed.fontSize, `case ${n}: its size`);
      assert.ok(placed.fontSize <= today.layout.fontSize && placed.fontSize >= Math.min(today.layout.fontSize, smallestAutomaticSize(today.layout.fontSize)), `case ${n}: the size's bounds`);
      for (const b of at.layout.blocks) assert.ok(Math.abs(b.yPct - (b.role === "bottom" ? placed.bottomY : placed.topY)) < 1e-6, `case ${n}: ${b.role} is drawn where it was placed`);
      assert.ok(compare(at.order, today.order) <= 0, `case ${n}: no worse than today`);
    }
  });

  it("leaves a caption alone when there is nothing to avoid, or only a head too small to matter", () => {
    const c = randomCase(numbers(3), 6);
    const at = (boxes: PictureBox[]) => clearCaptionPlacement(measure, { ...inputOf(c), style: {}, boxes });
    assert.equal(at([]), null);
    assert.equal(at([{ kind: "star", x: 0.1, y: 0.1, w: 0.2, h: 0.2 }, { kind: "head", x: 0.5, y: 0.86, w: 0.05, h: 0.05 }])?.fontSize, captionLayout(measure, { ...inputOf(c), style: {} }).fontSize);
  });

  it("takes the largest head for the star's when none is marked", () => {
    const caption = overhypeCaption("one two three four", { topText: "one two", bottomText: "three four" }, "David", "he/him");
    const c: Case = { aspectRatio: "portrait", caption, boxes: [{ kind: "head", x: 0.02, y: 0.4, w: 0.96, h: 0.55 }, { kind: "bubble", x: 0.02, y: 0, w: 0.96, h: 0.4 }] };
    const placed = clearCaptionPlacement(measure, { ...inputOf(c), style: {}, boxes: c.boxes })!;
    const { order } = covered(c, placed);
    assert.ok(order[2]! < 1e-6 && order[1]! > 0, `the head is clear and the bubble gives way: ${JSON.stringify(order)}`);
  });
});
