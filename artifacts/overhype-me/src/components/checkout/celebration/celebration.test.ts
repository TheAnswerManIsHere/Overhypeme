/**
 * @purpose The celebrations' machine checks (docs/plans/PLAN_PURCHASE_CELEBRATION.md): how long it lasts touched and untouched, one coin for each Hy, the flash limit, and names that fit.
 * @subsystem membership
 */
import { describe, expect, it } from "vitest";
import { createPile } from "./coins";
import { breakName } from "./lettering";
import { dealShow } from "@/components/ai-picture/show/deal";
import { celebrates, DIRECTIONS, secondLine } from "./purchase";
import { createFlashLimit, createTimeline, LEGENDARY, PACK, type Shape } from "./timeline";

const DT = 1 / 60;
/** Plays it with a tap at each of `taps`; answers when the finale came and when it ended. */
function play(shape: Shape, taps: number[] = []) {
  const line = createTimeline(shape), left = [...taps];
  while (!line.over && line.t < 60) { const tap = left.length > 0 && line.t >= left[0]!; if (tap) left.shift(); line.tick(DT, false, tap); }
  return { finale: line.finaleAt!, end: line.t };
}

describe("how long it lasts", () => {
  it("untouched: Legendary about 12.5 seconds, a pack about 5.5", () => {
    expect(play(LEGENDARY).end).toBeCloseTo(12.4, 1); expect(play(PACK).end).toBeCloseTo(5.3, 1);
  });
  it("an early tap changes nothing about the finale or the end", () => {
    expect(play(LEGENDARY, [0.5])).toEqual(play(LEGENDARY)); expect(play(PACK, [0.5])).toEqual(play(PACK));
  });
  it("a tap once the finale is near sets it off, and what follows is still whole", () => {
    const { finale, end } = play(LEGENDARY, [6.6]);
    expect(finale).toBeCloseTo(6.6, 1); expect(end - finale).toBeCloseTo(LEGENDARY.tail, 1);
  });
  it("playing near the end holds it open until three seconds after the last touch", () => {
    expect(play(LEGENDARY, [10, 12]).end).toBeCloseTo(15, 1); expect(play(PACK, [4.5]).end).toBeCloseTo(7.5, 1);
  });
});

it("takes turns: any five purchases in a row are five different celebrations", () => {
  for (let seed = 0; seed < 40; seed++) for (let from = 0; from < 7; from++) expect(new Set([0, 1, 2, 3, 4].map((i) => dealShow(seed, DIRECTIONS.length, from + i))).size).toBe(5);
});

describe("the coins", () => {
  it.each([10, 20, 30, 240, 990])("%i Hy pours exactly that many, however often it is asked", (n) => {
    const half: [number, number] = [0.5, 1.08], pile = createPile(n, half);
    for (let t = 0; t < 2.5; t += DT) { pile.pour(Math.ceil((n * t) / 0.5), half); pile.step(DT, half, [0, -13], [], 0); }
    expect(pile.poured).toBe(n); expect(pile.coins).toHaveLength(n);
    for (const c of pile.coins) { expect(Math.abs(c.x)).toBeLessThanOrEqual(half[0] + 0.01); expect(c.y).toBeGreaterThanOrEqual(-half[1] - 0.01); }
  });
});

it("never flashes the whole screen more than three times in a second", () => {
  const may = createFlashLimit(); let through: number[] = [];
  for (let t = 0; t < 5; t += 0.05) if (may(t)) through.push(t);
  for (const t of through) expect(through.filter((x) => x >= t && x < t + 1).length).toBeLessThanOrEqual(3);
});

it("breaks a name into at most three lines and loses no word", () => {
  for (const n of ["Cher", "Casey Morgan", "Maximiliana Featherstonehaugh-Cholmondeley", "Ana de la Cruz y Fuentes"]) {
    const lines = breakName(n);
    expect(lines.length).toBeLessThanOrEqual(3); expect(lines.join(" ").replace("- ", "-")).toBe(n.toUpperCase());
  }
});

describe("what is celebrated is the server's word", () => {
  it("a pack and a membership, with the exact Hy", () => {
    expect(celebrates({ kind: "pack", sessionId: "cs_1", hy: 30 }, "cs_1", "w")).toEqual({ legendary: false, hy: 30, period: null, words: "w" });
    const year = celebrates({ kind: "membership", sessionId: "cs_1", hy: 240, period: "year" }, "cs_1", "w")!;
    expect(secondLine(year, "Casey")).toBe("Casey, with 240 Hy for the year.");
  });
  it("anything missing, inconsistent or for another session is nothing, never a guess", () => {
    for (const c of [undefined, null, {}, { kind: "pack", sessionId: "cs_1" }, { kind: "pack", sessionId: "cs_2", hy: 10 }, { kind: "pack", sessionId: "cs_1", hy: 0 }, { kind: "membership", sessionId: "cs_1", hy: 20 }, { kind: "gift", sessionId: "cs_1", hy: 20 }]) expect(celebrates(c, "cs_1", "w")).toBeNull();
  });
});
