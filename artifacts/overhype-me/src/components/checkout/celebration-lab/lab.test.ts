/**
 * @purpose The celebration lab's machine checks (prototype, #2186): how long it lasts touched and untouched, one coin for each Hy, the flash limit, and names that fit.
 * @subsystem membership
 */
import { describe, expect, it } from "vitest";
import { createPile } from "./coins";
import { breakName } from "./lettering";
import { PURCHASES } from "./purchase";
import { createFlashLimit, createTimeline, LEGENDARY, PACK, type Shape } from "./timeline";

const DT = 1 / 60;
/** Plays it with a tap at each of `taps`; answers when the finale came and when it ended. */
function play(shape: Shape, taps: number[] = []) {
  const line = createTimeline(shape), left = [...taps];
  while (!line.over && line.t < 60) { const tap = left.length > 0 && line.t >= left[0]!; if (tap) left.shift(); line.tick(DT, false, tap); }
  return { finale: line.finaleAt!, end: line.t };
}

describe("how long it lasts", () => {
  it("untouched: Legendary 6 to 8 seconds, a pack about 2", () => {
    expect(play(LEGENDARY).end).toBeGreaterThan(6); expect(play(LEGENDARY).end).toBeLessThan(8);
    expect(play(PACK).end).toBeGreaterThan(1.8); expect(play(PACK).end).toBeLessThan(2.4);
  });
  it("an early tap changes nothing about the finale or the end", () => {
    expect(play(LEGENDARY, [0.5])).toEqual(play(LEGENDARY));
  });
  it("a tap once the finale is near sets it off, and what follows is still whole", () => {
    const { finale, end } = play(LEGENDARY, [4.2]);
    expect(finale).toBeCloseTo(4.2, 1); expect(end - finale).toBeCloseTo(LEGENDARY.tail, 1); expect(end).toBeGreaterThan(6);
  });
  it("playing near the end holds it open until two seconds after the last touch", () => {
    expect(play(LEGENDARY, [7, 8.5]).end).toBeCloseTo(10.5, 1);
    expect(play(PACK, [1.9]).end).toBeCloseTo(3.9, 1);
  });
});

describe("the coins", () => {
  it.each([["legendary", 20], ["pack1", 10], ["pack3", 30], ["pack99", 990]] as const)("%s pours exactly %i, however often it is asked", (id, n) => {
    const half: [number, number] = [0.5, 1.08], pile = createPile(PURCHASES[id].hy, half);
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
