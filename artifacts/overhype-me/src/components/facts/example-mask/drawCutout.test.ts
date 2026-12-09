/**
 * The face cut-out's label (Issue #1780; plan PLAN_EXAMPLE_MASK_LABEL.md): it always reads "YOUR FACE HERE", in the one colour the placement carries (white when it carries none), with whichever of the dark and the light outline stands out more against that colour.
 */
import { describe, expect, it } from "vitest";
import { contrastRatio, DEFAULT_LABEL_COLOR, drawCutout, drawLabel, labelColorOf, labelOutlineFor } from "./drawCutout";

const INK = "#0b0b0d", CREAM = "#f6ecd4";

type Call = [string, ...unknown[]];
const GRADIENT = { addColorStop: () => undefined };
function recorder(): CanvasRenderingContext2D & { calls: Call[] } {
  const calls: Call[] = [];
  const props: Record<string, unknown> = {};
  return new Proxy(props, {
    get(_t, k: string) {
      if (k === "calls") return calls;
      if (k in props) return props[k];
      if (k === "measureText") return (s: string) => ({ width: s.length * 10 });
      if (k === "createRadialGradient") return () => GRADIENT;
      return (...a: unknown[]) => { calls.push([k, ...a]); };
    },
    set(_t, k: string, v) { calls.push(["set", k, v]); props[k] = v; return true; },
  }) as never;
}

/** The label's text calls, each with the fill or stroke colour current when it ran. */
function labelCalls(calls: Call[]): string[] {
  let fill = "", stroke = "";
  const out: string[] = [];
  for (const c of calls) {
    if (c[0] === "set" && c[1] === "fillStyle") fill = String(c[2]);
    if (c[0] === "set" && c[1] === "strokeStyle") stroke = String(c[2]);
    if (c[0] === "fillText") out.push(`fill ${c[1]} ${fill}`);
    if (c[0] === "strokeText") out.push(`stroke ${c[1]} ${stroke}`);
  }
  return out;
}

const placement = { oval: { x: 0.4, y: 0.2, w: 0.2, h: 0.3 }, label: { x: 0.1, y: 0.7, w: 0.5, h: 0.1 }, bend: null };

describe("the label's colour", () => {
  it("is white when the placement carries none, and the picked colour otherwise", () => {
    expect(labelColorOf({})).toBe(DEFAULT_LABEL_COLOR);
    expect(DEFAULT_LABEL_COLOR).toBe("#ffffff");
    expect(labelColorOf({ labelColor: "#FF6600" })).toBe("#ff6600");
    expect(labelColorOf({ labelColor: "red" })).toBe(DEFAULT_LABEL_COLOR);
  });

  it("gets whichever outline stands out more, across light, dark and mid-tone fills", () => {
    // [fill, expected outline]: orange and a mid grey keep the dark outline (where a brightness cut-off would have given them the light one).
    const cases: [string, string][] = [["#ffffff", INK], ["#000000", CREAM], ["#ff6600", INK], ["#aaaaaa", INK], ["#1a237e", CREAM]];
    for (const [fill, outline] of cases) {
      expect(labelOutlineFor(fill), fill).toBe(outline);
      const other = outline === INK ? CREAM : INK;
      expect(contrastRatio(fill, outline)).toBeGreaterThanOrEqual(contrastRatio(fill, other));
    }
    expect(contrastRatio("#ff6600", INK)).toBeCloseTo(6.7, 1);
  });

  it("draws the whole label in one colour, with its outline under it", () => {
    for (const [fill, outline] of [["#ffffff", INK], ["#000000", CREAM], ["#ff6600", INK]]) {
      const ctx = recorder();
      drawLabel(ctx, { x: 0, y: 0, w: 400, h: 40 }, fill);
      expect(labelCalls(ctx.calls)).toEqual([`stroke YOUR FACE HERE ${outline}`, `fill YOUR FACE HERE ${fill}`]);
    }
  });

  it("is what the whole cut-out draws, white for an old placement and the picked colour for a new one", () => {
    const old = recorder();
    drawCutout(old, placement, 1000, 1000);
    expect(labelCalls(old.calls)).toEqual([`stroke YOUR FACE HERE ${INK}`, "fill YOUR FACE HERE #ffffff"]);
    const black = recorder();
    drawCutout(black, { ...placement, labelColor: "#000000" }, 1000, 1000);
    expect(labelCalls(black.calls)).toEqual([`stroke YOUR FACE HERE ${CREAM}`, "fill YOUR FACE HERE #000000"]);
  });

  it("keeps the arrow orange with its dark outline whatever the label's colour", () => {
    const a = recorder(), b = recorder();
    drawCutout(a, placement, 1000, 1000);
    drawCutout(b, { ...placement, labelColor: "#000000" }, 1000, 1000);
    // Everything before the label's lettering (the hole and the arrow) is identical, and the arrow is filled orange.
    const firstText = (calls: Call[]) => calls.findIndex((c) => c[0] === "set" && c[1] === "font");
    expect(b.calls.slice(0, firstText(b.calls))).toEqual(a.calls.slice(0, firstText(a.calls)));
    expect(b.calls.slice(0, firstText(b.calls))).toContainEqual(["set", "fillStyle", "#ff6600"]);
  });
});
